import express from 'express'
import { normalizePrice } from '../shared/product-validation.js'
import { normalizeQuantity } from '../shared/recipe-price.js'

const validId = (id) => typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n

class IngredientError extends Error {
  constructor(status, message, recipes = undefined, code = undefined) {
    super(message)
    this.status = status
    this.recipes = recipes
    this.code = code
  }
}

function parseInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((key) => !['name', 'description', 'is_active', 'measurement_unit_id', 'recipe_measurement_unit_id', 'brand_ids', 'cost_price', 'conversion_factor', 'confirm_inactivation'].includes(key))) {
    throw new IngredientError(400, 'Informe os dados do ingrediente.')
  }
  if (typeof body.name !== 'string' || !body.name.trim()) throw new IngredientError(400, 'O nome é obrigatório.')
  if (Array.from(body.name.trim()).length > 150) throw new IngredientError(400, 'O nome deve ter no máximo 150 caracteres.')
  if (body.description != null && typeof body.description !== 'string') throw new IngredientError(400, 'A descrição deve ser um texto.')
  if (typeof body.is_active !== 'boolean') throw new IngredientError(400, 'Informe um status válido.')
  if (body.confirm_inactivation !== undefined && typeof body.confirm_inactivation !== 'boolean') throw new IngredientError(400, 'Confirmação inválida.')
  let costPrice = body.cost_price
  if (costPrice !== undefined && costPrice !== null) {
    costPrice = normalizePrice(costPrice)
    if (costPrice === null) throw new IngredientError(400, 'O preço de custo deve estar entre 0,01 e 99999999,99, com até duas casas decimais.')
  }
  let conversionFactor = body.conversion_factor
  if (conversionFactor !== undefined && conversionFactor !== null) {
    if (typeof conversionFactor === 'number' && Number.isFinite(conversionFactor)) conversionFactor = String(conversionFactor)
    conversionFactor = normalizeQuantity(conversionFactor)
    if (!conversionFactor) throw new IngredientError(400, 'A quantidade no pacote deve ser positiva, até 999999999,999 e ter no máximo três casas decimais.')
  }
  if (!validId(body.measurement_unit_id)) throw new IngredientError(400, 'Selecione uma unidade de medida.')
  if (body.recipe_measurement_unit_id != null && !validId(body.recipe_measurement_unit_id)) {
    throw new IngredientError(400, 'Selecione uma unidade de medida válida para a receita.')
  }
  if (!Array.isArray(body.brand_ids) || body.brand_ids.length > 10 ||
      body.brand_ids.some((id) => !validId(id)) || new Set(body.brand_ids).size !== body.brand_ids.length) {
    throw new IngredientError(400, 'Selecione até dez marcas distintas.')
  }
  return { name: body.name.trim(), description: body.description?.trim() || null, is_active: body.is_active,
    measurement_unit_id: body.measurement_unit_id, recipe_measurement_unit_id: body.recipe_measurement_unit_id,
    brand_ids: body.brand_ids, cost_price: costPrice, conversion_factor: conversionFactor,
    confirm_inactivation: body.confirm_inactivation === true }
}

async function ingredientRecipes(db, id, includeDeleted = false) {
  const result = await db.query(
    `SELECT p.id::text AS id, p.name, (p.deleted_at IS NOT NULL) AS deleted FROM product_ingredients pi
     JOIN products p ON p.id = pi.product_id
     WHERE pi.ingredient_id = $1 AND ($2::boolean OR p.deleted_at IS NULL) ORDER BY p.name, p.id`, [id, includeDeleted],
  )
  return result.rows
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
  if (data.recipe_measurement_unit_id != null) {
    const recipeUnit = await db.query('SELECT id FROM measurement_unit WHERE id = $1 AND deleted_at IS NULL FOR SHARE', [data.recipe_measurement_unit_id])
    if (!recipeUnit.rows.length) throw new IngredientError(400, 'Selecione uma unidade de medida disponível para a receita.')
  }
  const brands = await db.query('SELECT id FROM brands WHERE id = ANY($1::bigint[]) AND deleted_at IS NULL AND is_active = true ORDER BY id FOR SHARE', [data.brand_ids])
  if (brands.rows.length !== data.brand_ids.length) throw new IngredientError(400, 'Há marcas inativas ou indisponíveis. Reative-as ou remova-as antes de salvar.')
}

async function readIngredients(db, id) {
  const result = await db.query(
    `SELECT i.id::text AS id, i.name, i.description, i.cost_price::text AS cost_price,
       i.conversion_factor::text AS conversion_factor, i.is_active, i.created_at,
       i.id_measurement_unit::text AS measurement_unit_id, u.name AS measurement_unit_name,
       i.id_recipe_measurement_unit::text AS recipe_measurement_unit_id, ru.name AS recipe_measurement_unit_name,
       COALESCE((SELECT json_agg(json_build_object('id', b.id::text, 'name', b.name) ORDER BY ib.brand_id)
         FROM ingredient_brands ib JOIN brands b ON b.id = ib.brand_id
         WHERE ib.ingredient_id = i.id), '[]'::json) AS brands
     FROM ingredients i JOIN measurement_unit u ON u.id = i.id_measurement_unit
     LEFT JOIN measurement_unit ru ON ru.id = i.id_recipe_measurement_unit AND ru.deleted_at IS NULL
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

  router.get('/:id/recipes', async (req, res, next) => {
    try {
      if (!validId(req.params.id)) throw new IngredientError(400, 'ID inválido.')
      const [ingredient] = await readIngredients(pool, req.params.id)
      if (!ingredient) throw new IngredientError(404, 'Ingrediente não encontrado.')
      res.json({ recipes: await ingredientRecipes(pool, req.params.id) })
    } catch (error) { next(error) }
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
          `INSERT INTO ingredients (name, description, is_active, id_measurement_unit, id_brand, cost_price, conversion_factor, id_recipe_measurement_unit)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id::text AS id`,
          [data.name, data.description, data.is_active, data.measurement_unit_id, data.brand_ids[0] ?? null, data.cost_price ?? null,
            data.conversion_factor ?? null, data.recipe_measurement_unit_id ?? null],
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
        const current = await db.query('SELECT id, id_measurement_unit::text AS measurement_unit_id, id_recipe_measurement_unit::text AS recipe_measurement_unit_id, conversion_factor::text AS conversion_factor, is_active FROM ingredients WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [req.params.id])
        if (!current.rows.length) throw new IngredientError(404, 'Ingrediente não encontrado.')
        const recipes = await ingredientRecipes(db, req.params.id)
        if (recipes.length) {
          // Keep recipe inputs stable while allowing price and factor updates.
          if (current.rows[0].measurement_unit_id !== data.measurement_unit_id || data.cost_price === null) {
            throw new IngredientError(409, 'Não é possível alterar a unidade ou remover o preço de um ingrediente usado em receitas.', recipes, 'ingredient_in_use')
          }
          if ((current.rows[0].conversion_factor != null && data.conversion_factor === null) ||
              (current.rows[0].recipe_measurement_unit_id != null && data.recipe_measurement_unit_id !== undefined &&
               data.recipe_measurement_unit_id !== current.rows[0].recipe_measurement_unit_id)) {
            throw new IngredientError(409, 'Não é possível remover o fator ou alterar a unidade da receita de um ingrediente usado em receitas.', recipes, 'ingredient_in_use')
          }
          if (current.rows[0].is_active && !data.is_active && !data.confirm_inactivation) {
            throw new IngredientError(409, 'Este ingrediente faz parte de receitas. Confirme a inativação.', recipes, 'confirm_inactivation')
          }
        }
        await validateReferences(db, data)
        await db.query(
          `UPDATE ingredients SET name = $1, description = $2, is_active = $3, id_measurement_unit = $4,
           id_brand = $5, cost_price = CASE WHEN $7::boolean THEN $8::numeric ELSE cost_price END,
           conversion_factor = CASE WHEN $9::boolean THEN $10::numeric ELSE conversion_factor END,
           id_recipe_measurement_unit = CASE WHEN $11::boolean THEN $12::bigint ELSE id_recipe_measurement_unit END,
           updated_at = NOW() WHERE id = $6`,
          [data.name, data.description, data.is_active, data.measurement_unit_id, data.brand_ids[0] ?? null, req.params.id,
            data.cost_price !== undefined, data.cost_price ?? null, data.conversion_factor !== undefined, data.conversion_factor ?? null,
            data.recipe_measurement_unit_id !== undefined, data.recipe_measurement_unit_id ?? null],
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
      await transaction(pool, async (db) => {
        const current = await db.query('SELECT id FROM ingredients WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [req.params.id])
        if (!current.rows.length) throw new IngredientError(404, 'Ingrediente não encontrado.')
        // Deleted products still retain ingredient links and therefore block deletion.
        const recipes = await ingredientRecipes(db, req.params.id, true)
        if (recipes.length) throw new IngredientError(409, 'Este ingrediente não pode ser excluído porque está vinculado a produtos, inclusive excluídos. Remova os vínculos quando possível.', recipes, 'ingredient_in_use')
        await db.query('UPDATE ingredients SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1 AND deleted_at IS NULL RETURNING id', [req.params.id])
      })
      res.status(204).end()
    } catch (error) { next(error) }
  })

  router.use((error, req, res, next) => {
    if (error instanceof IngredientError) return res.status(error.status).json({ error: error.message, recipes: error.recipes, code: error.code })
    next(error)
  })
  return router
}
