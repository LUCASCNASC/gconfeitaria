import express from 'express'

const validId = (id) => typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n

class IngredientError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function parseInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((key) => !['name', 'description', 'is_active', 'measurement_unit_id', 'brand_ids'].includes(key))) {
    throw new IngredientError(400, 'Informe os dados do ingrediente.')
  }
  if (typeof body.name !== 'string' || !body.name.trim()) throw new IngredientError(400, 'O nome é obrigatório.')
  if (Array.from(body.name.trim()).length > 150) throw new IngredientError(400, 'O nome deve ter no máximo 150 caracteres.')
  if (body.description != null && typeof body.description !== 'string') throw new IngredientError(400, 'A descrição deve ser um texto.')
  if (typeof body.is_active !== 'boolean') throw new IngredientError(400, 'Informe um status válido.')
  if (!validId(body.measurement_unit_id)) throw new IngredientError(400, 'Selecione uma unidade de medida.')
  if (!Array.isArray(body.brand_ids) || body.brand_ids.length > 10 ||
      body.brand_ids.some((id) => !validId(id)) || new Set(body.brand_ids).size !== body.brand_ids.length) {
    throw new IngredientError(400, 'Selecione até dez marcas distintas.')
  }
  return { name: body.name.trim(), description: body.description?.trim() || null, is_active: body.is_active,
    measurement_unit_id: body.measurement_unit_id, brand_ids: body.brand_ids }
}

async function transaction(pool, operation) {
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    const result = await operation(db)
    await db.query('COMMIT')
    return result
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  } finally {
    db.release()
  }
}

async function validateReferences(db, data) {
  const unit = await db.query('SELECT id FROM measurement_unit WHERE id = $1 AND deleted_at IS NULL FOR SHARE', [data.measurement_unit_id])
  if (!unit.rows.length) throw new IngredientError(400, 'Selecione uma unidade de medida disponível.')
  const brands = await db.query('SELECT id FROM brands WHERE id = ANY($1::bigint[]) AND deleted_at IS NULL ORDER BY id FOR SHARE', [data.brand_ids])
  if (brands.rows.length !== data.brand_ids.length) throw new IngredientError(400, 'Selecione marcas disponíveis.')
}

async function readIngredients(db, id) {
  const result = await db.query(
    `SELECT i.id::text AS id, i.name, i.description, i.is_active, i.created_at,
       i.id_measurement_unit::text AS measurement_unit_id, u.name AS measurement_unit_name,
       COALESCE((SELECT json_agg(json_build_object('id', b.id::text, 'name', b.name) ORDER BY ib.brand_id)
         FROM ingredient_brands ib JOIN brands b ON b.id = ib.brand_id
         WHERE ib.ingredient_id = i.id), '[]'::json) AS brands
     FROM ingredients i JOIN measurement_unit u ON u.id = i.id_measurement_unit
     WHERE i.deleted_at IS NULL AND ($1::bigint IS NULL OR i.id = $1) ORDER BY i.id`,
    [id],
  )
  return result.rows
}

async function replaceBrands(db, id, brandIds) {
  await db.query('DELETE FROM ingredient_brands WHERE ingredient_id = $1', [id])
  if (brandIds.length) {
    await db.query('INSERT INTO ingredient_brands (ingredient_id, brand_id) SELECT $1, unnest($2::bigint[])', [id, brandIds])
  }
}

export function createIngredientsRouter(pool) {
  const router = express.Router()

  router.get('/', async (req, res, next) => {
    try { res.json({ ingredients: await readIngredients(pool, null) }) } catch (error) { next(error) }
  })

  router.get('/:id', async (req, res, next) => {
    try {
      if (!validId(req.params.id)) throw new IngredientError(400, 'ID inválido.')
      const [ingredient] = await readIngredients(pool, req.params.id)
      if (!ingredient) throw new IngredientError(404, 'Ingrediente não encontrado.')
      res.json({ ingredient })
    } catch (error) { next(error) }
  })

  router.post('/', async (req, res, next) => {
    try {
      const data = parseInput(req.body)
      const ingredient = await transaction(pool, async (db) => {
        await validateReferences(db, data)
        const result = await db.query(
          `INSERT INTO ingredients (name, description, is_active, id_measurement_unit, id_brand)
           VALUES ($1, $2, $3, $4, $5) RETURNING id::text AS id`,
          [data.name, data.description, data.is_active, data.measurement_unit_id, data.brand_ids[0] ?? null],
        )
        await replaceBrands(db, result.rows[0].id, data.brand_ids)
        return (await readIngredients(db, result.rows[0].id))[0]
      })
      res.status(201).json({ ingredient })
    } catch (error) { next(error) }
  })

  router.put('/:id', async (req, res, next) => {
    try {
      if (!validId(req.params.id)) throw new IngredientError(400, 'ID inválido.')
      const data = parseInput(req.body)
      const ingredient = await transaction(pool, async (db) => {
        const current = await db.query('SELECT id FROM ingredients WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [req.params.id])
        if (!current.rows.length) throw new IngredientError(404, 'Ingrediente não encontrado.')
        await validateReferences(db, data)
        await db.query(
          `UPDATE ingredients SET name = $1, description = $2, is_active = $3, id_measurement_unit = $4,
           id_brand = $5, updated_at = NOW() WHERE id = $6`,
          [data.name, data.description, data.is_active, data.measurement_unit_id, data.brand_ids[0] ?? null, req.params.id],
        )
        await replaceBrands(db, req.params.id, data.brand_ids)
        return (await readIngredients(db, req.params.id))[0]
      })
      res.json({ ingredient })
    } catch (error) { next(error) }
  })

  router.delete('/:id', async (req, res, next) => {
    try {
      if (!validId(req.params.id)) throw new IngredientError(400, 'ID inválido.')
      const result = await pool.query('UPDATE ingredients SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1 AND deleted_at IS NULL RETURNING id', [req.params.id])
      if (!result.rows.length) throw new IngredientError(404, 'Ingrediente não encontrado.')
      res.status(204).end()
    } catch (error) { next(error) }
  })

  router.use((error, req, res, next) => {
    if (error instanceof IngredientError) return res.status(error.status).json({ error: error.message })
    next(error)
  })
  return router
}
