import express from 'express'

const validId = (id) => typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n

class CatalogError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

const references = {
  categories: {
    sql: 'SELECT 1 FROM products WHERE category_id = $1 AND deleted_at IS NULL LIMIT 1',
    message: 'Esta categoria não pode ser excluída porque está vinculada a produtos. Altere ou exclua os produtos antes de tentar novamente.',
  },
  menus: {
    sql: 'SELECT 1 FROM menu_procuct mp JOIN products p ON p.id = mp.product_id WHERE mp.menu_id = $1 AND mp.deleted_at IS NULL AND p.deleted_at IS NULL LIMIT 1',
    message: 'Este menu não pode ser excluído porque está vinculado a produtos. Altere ou exclua os produtos antes de tentar novamente.',
  },
  brands: {
    sql: `SELECT 1 FROM ingredients i WHERE i.deleted_at IS NULL AND
      (i.id_brand = $1 OR EXISTS (SELECT 1 FROM ingredient_brands ib WHERE ib.ingredient_id = i.id AND ib.brand_id = $1)) LIMIT 1`,
    message: 'Esta marca não pode ser excluída porque está vinculada a ingredientes. Altere ou exclua os ingredientes antes de tentar novamente.',
  },
}

export function createCatalogRouter(pool, { table, singular, plural, subject, notFound, nameMax, descriptionMax, statusColumn }) {
  const router = express.Router()
  const fields = `id::text AS id, name, description, created_at, ${statusColumn} AS is_active`

  async function transaction(operation) {
    const db = await pool.connect()
    try {
      await db.query('BEGIN')
      // Serialize catalog writes while checking names and linked records.
      await db.query(`LOCK TABLE ${table} IN SHARE ROW EXCLUSIVE MODE`)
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

  async function checkName(db, name, id) {
    // The C collation keeps uniqueness case-sensitive, matching the catalog policy.
    const existing = await db.query(
      `SELECT 1 FROM ${table} WHERE name COLLATE "C" = $1 COLLATE "C" AND deleted_at IS NULL AND ($2::bigint IS NULL OR id <> $2) LIMIT 1`,
      [name, id],
    )
    if (existing.rows.length) throw new CatalogError(409, `Já existe um registro ${subject} com este nome. Escolha outro nome.`)
  }

  function validate(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some((key) => !['name', 'description', 'is_active'].includes(key))) {
      return { error: `Informe os dados ${subject}.` }
    }
    if (typeof body.name !== 'string' || !body.name.trim()) return { error: 'O nome é obrigatório.' }
    if (Array.from(body.name.trim()).length > nameMax) return { error: `O nome deve ter no máximo ${nameMax} caracteres.` }
    if (body.description != null && typeof body.description !== 'string') return { error: 'A descrição deve ser um texto.' }
    const description = body.description?.trim() || null
    if (descriptionMax && description && Array.from(description).length > descriptionMax) return { error: `A descrição deve ter no máximo ${descriptionMax} caracteres.` }
    if (body.is_active !== undefined && typeof body.is_active !== 'boolean') return { error: 'Informe um status válido.' }
    return { name: body.name.trim(), description, is_active: body.is_active ?? true }
  }

  router.get('/', async (req, res, next) => {
    try {
      const result = await pool.query(`SELECT ${fields} FROM ${table} WHERE deleted_at IS NULL ORDER BY id`)
      res.json({ [plural]: result.rows })
    } catch (error) { next(error) }
  })

  router.get('/:id', async (req, res, next) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: 'ID inválido.' })
    try {
      const result = await pool.query(`SELECT ${fields} FROM ${table} WHERE id = $1 AND deleted_at IS NULL`, [req.params.id])
      if (!result.rows.length) return res.status(404).json({ error: notFound })
      res.json({ [singular]: result.rows[0] })
    } catch (error) { next(error) }
  })

  router.post('/', async (req, res, next) => {
    const data = validate(req.body)
    if (data.error) return res.status(400).json({ error: data.error })
    try {
      const result = await transaction(async (db) => {
        await checkName(db, data.name, null)
        return db.query(
          `INSERT INTO ${table} (name, description, ${statusColumn}) VALUES ($1, $2, $3) RETURNING ${fields}`,
          [data.name, data.description, data.is_active],
        )
      })
      res.status(201).json({ [singular]: result.rows[0] })
    } catch (error) { next(error) }
  })

  router.put('/:id', async (req, res, next) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: 'ID inválido.' })
    const data = validate(req.body)
    if (data.error) return res.status(400).json({ error: data.error })
    if (req.body.is_active === undefined) return res.status(400).json({ error: `Informe o status ${subject}.` })
    try {
      const result = await transaction(async (db) => {
        const current = await db.query(`SELECT id FROM ${table} WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [req.params.id])
        if (!current.rows.length) throw new CatalogError(404, notFound)
        await checkName(db, data.name, req.params.id)
        return db.query(
          `UPDATE ${table} SET name = $1, description = $2, ${statusColumn} = $3, updated_at = NOW()
           WHERE id = $4 AND deleted_at IS NULL RETURNING ${fields}`,
          [data.name, data.description, data.is_active, req.params.id],
        )
      })
      res.json({ [singular]: result.rows[0] })
    } catch (error) { next(error) }
  })

  router.delete('/:id', async (req, res, next) => {
    if (!validId(req.params.id)) return res.status(400).json({ error: 'ID inválido.' })
    try {
      await transaction(async (db) => {
        const current = await db.query(`SELECT id FROM ${table} WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [req.params.id])
        if (!current.rows.length) throw new CatalogError(404, notFound)
        const linked = await db.query(references[table].sql, [req.params.id])
        if (linked.rows.length) throw new CatalogError(409, references[table].message)
        await db.query(`UPDATE ${table} SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1 AND deleted_at IS NULL RETURNING id`, [req.params.id])
      })
      res.status(204).end()
    } catch (error) { next(error) }
  })

  router.use((error, req, res, next) => {
    if (error instanceof CatalogError) return res.status(error.status).json({ error: error.message })
    if (error.code === '23505' && error.constraint === `${table}_name_live_exact_idx`) {
      return res.status(409).json({ error: `Já existe um registro ${subject} com este nome. Escolha outro nome.` })
    }
    next(error)
  })

  return router
}
