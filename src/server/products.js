import express from 'express'
import { MAX_PRODUCT_PHOTO_BYTES, normalizePrice } from '../shared/product-validation.js'
import { normalizeMarkup, normalizeQuantity } from '../shared/recipe-price.js'

const validId = (id) => typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n

class ProductError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function parseInput(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((key) => !['name', 'code', 'description', 'sale_price', 'cost_price', 'markup', 'is_active', 'category_id', 'menu_ids', 'photo', 'ingredients'].includes(key))) {
    throw new ProductError(400, 'Informe os dados do produto.')
  }
  if (typeof body.name !== 'string' || !body.name.trim()) throw new ProductError(400, 'O nome é obrigatório.')
  if (Array.from(body.name.trim()).length > 150) throw new ProductError(400, 'O nome deve ter no máximo 150 caracteres.')
  for (const field of ['code', 'description']) {
    if (body[field] != null && typeof body[field] !== 'string') throw new ProductError(400, `O campo ${field} deve ser um texto.`)
  }
  const code = body.code?.trim() || null
  if (code && Array.from(code).length > 50) throw new ProductError(400, 'O código deve ter no máximo 50 caracteres.')
  const salePrice = body.sale_price == null || body.sale_price === '' ? null : normalizePrice(body.sale_price)
  const costPrice = body.cost_price == null || body.cost_price === '' ? null : normalizePrice(body.cost_price)
  if ((body.sale_price != null && body.sale_price !== '' && !salePrice) ||
      (body.cost_price != null && body.cost_price !== '' && !costPrice)) throw new ProductError(400, 'Informe preços maiores que zero com até duas casas decimais.')
  const markup = body.markup === undefined ? undefined : normalizeMarkup(body.markup)
  if (markup === null) throw new ProductError(400, 'Informe um markup não negativo com até duas casas decimais.')
  let ingredients
  if (body.ingredients !== undefined) {
    if (!Array.isArray(body.ingredients)) throw new ProductError(400, 'Informe os ingredientes da receita.')
    ingredients = body.ingredients.map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item) ||
          Object.keys(item).some((key) => !['ingredient_id', 'quantity'].includes(key)) ||
          !validId(item.ingredient_id) || !normalizeQuantity(item.quantity)) {
        throw new ProductError(400, 'Informe ingredientes distintos e quantidades positivas com até três casas decimais.')
      }
      return { ingredient_id: item.ingredient_id, quantity: normalizeQuantity(item.quantity) }
    })
    if (new Set(ingredients.map((item) => item.ingredient_id)).size !== ingredients.length) {
      throw new ProductError(400, 'Cada ingrediente pode ser adicionado apenas uma vez.')
    }
  }
  if (typeof body.is_active !== 'boolean') throw new ProductError(400, 'Informe um status válido.')
  if (!validId(body.category_id)) throw new ProductError(400, 'Selecione uma categoria.')
  if (!Array.isArray(body.menu_ids) || body.menu_ids.length < 1 || body.menu_ids.length > 2 ||
      body.menu_ids.some((id) => !validId(id)) || new Set(body.menu_ids).size !== body.menu_ids.length) {
    throw new ProductError(400, 'Selecione um ou dois menus distintos.')
  }
  return {
    name: body.name.trim(), code, description: body.description?.trim() || null,
    sale_price: salePrice, cost_price: costPrice, markup, is_active: body.is_active,
    category_id: body.category_id, menu_ids: body.menu_ids,
    ingredients, photo: body.photo === undefined || body.photo === null ? body.photo : parsePhoto(body.photo),
  }
}

function photoType(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  return null
}

function parsePhoto(value) {
  if (typeof value !== 'string') throw new ProductError(400, 'Selecione uma foto JPEG ou PNG válida.')
  const match = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value)
  if (!match || match[2].length % 4 !== 0 || match[2].length > Math.ceil(MAX_PRODUCT_PHOTO_BYTES / 3) * 4) {
    throw new ProductError(400, 'Selecione uma foto JPEG ou PNG de até 3 MiB.')
  }
  const bytes = Buffer.from(match[2], 'base64')
  if (bytes.length > MAX_PRODUCT_PHOTO_BYTES || bytes.toString('base64') !== match[2] || photoType(bytes) !== match[1]) {
    throw new ProductError(400, 'Selecione uma foto JPEG ou PNG de até 3 MiB.')
  }
  return bytes
}

async function validateReferences(db, data) {
  const category = await db.query('SELECT id FROM categories WHERE id = $1 AND deleted_at IS NULL AND is_active = true FOR SHARE', [data.category_id])
  if (!category.rows.length) throw new ProductError(400, 'A categoria está inativa ou indisponível. Reative-a ou selecione outra categoria.')
  const menus = await db.query('SELECT id FROM menus WHERE id = ANY($1::bigint[]) AND deleted_at IS NULL AND is_active = true ORDER BY id FOR SHARE', [data.menu_ids])
  if (menus.rows.length !== data.menu_ids.length) throw new ProductError(400, 'Há menus inativos ou indisponíveis. Reative-os ou selecione outros menus.')
}

async function readProducts(db, id) {
  // Calculate recipe costs in integer cents so rounding is consistent across the API.
  const result = await db.query(
    `SELECT p.id::text AS id, p.name, p.code, p.description,
       ROUND(div(cost.cents * (10000 + p.markup * 100) * 2 + 10000, 20000) / 100, 2)::text AS sale_price,
       ROUND(cost.cents / 100, 2)::text AS cost_price, ROUND(p.markup, 2)::text AS markup,
       COALESCE(pricing.incomplete, false) AS cost_calculation_incomplete,
       p.is_active, p.created_at, p.category_id::text AS category_id,
       c.name AS category_name,
       COALESCE((SELECT json_agg(json_build_object('ingredient_id', i.id::text, 'name', i.name,
         'quantity', pi.quantity::text, 'cost_price', i.cost_price::text, 'measurement_unit_name', u.name,
         'conversion_factor', i.conversion_factor::text, 'recipe_measurement_unit_name', ru.name,
         'is_active', i.is_active) ORDER BY i.name, i.id)
         FROM product_ingredients pi JOIN ingredients i ON i.id = pi.ingredient_id
         JOIN measurement_unit u ON u.id = i.id_measurement_unit
         LEFT JOIN measurement_unit ru ON ru.id = i.id_recipe_measurement_unit AND ru.deleted_at IS NULL
         WHERE pi.product_id = p.id), '[]'::json) AS ingredients,
       EXISTS (SELECT 1 FROM file_product f WHERE f.id = p.id_file AND f.id_product = p.id AND f.deleted_at IS NULL) AS has_photo,
       COALESCE((SELECT json_agg(json_build_object('id', m.id::text, 'name', m.name)
         ORDER BY mp.id) FROM menu_procuct mp JOIN menus m ON m.id = mp.menu_id
         WHERE mp.product_id = p.id AND mp.deleted_at IS NULL), '[]'::json) AS menus
     FROM products p LEFT JOIN categories c ON c.id = p.category_id
     LEFT JOIN LATERAL (
       SELECT COUNT(*) AS ingredient_count,
         BOOL_OR(i.cost_price IS NULL OR i.cost_price::text !~ '^[0-9]+\\.[0-9]{2}$' OR i.cost_price <= 0
           OR i.conversion_factor IS NULL OR i.conversion_factor::text !~ '^[0-9]{1,9}(\\.[0-9]{1,3})?$'
           OR i.conversion_factor <= 0 OR ru.id IS NULL) AS incomplete,
         SUM(CASE WHEN i.cost_price::text ~ '^[0-9]+\\.[0-9]{2}$' AND i.cost_price > 0
           AND i.conversion_factor::text ~ '^[0-9]{1,9}(\\.[0-9]{1,3})?$'
           AND i.conversion_factor > 0 AND ru.id IS NOT NULL
           THEN div(i.cost_price * 100 * pi.quantity * 2 + i.conversion_factor,
             i.conversion_factor * 2) END) AS cents
       FROM product_ingredients pi JOIN ingredients i ON i.id = pi.ingredient_id
       LEFT JOIN measurement_unit ru ON ru.id = i.id_recipe_measurement_unit AND ru.deleted_at IS NULL
       WHERE pi.product_id = p.id
     ) pricing ON true
     LEFT JOIN LATERAL (
       SELECT CASE WHEN pricing.ingredient_count = 0 THEN p.cost_price * 100
         WHEN pricing.incomplete THEN NULL ELSE pricing.cents END AS cents
     ) cost ON true
     WHERE p.deleted_at IS NULL AND ($1::bigint IS NULL OR p.id = $1) ORDER BY p.id`,
    [id],
  )
  return result.rows
}

async function replaceIngredients(db, productId, ingredients) {
  if (ingredients === undefined) {
    // Omitted recipes are preserved, but inactive or deleted items must be resolved first.
    const current = await db.query(
      `SELECT i.is_active, i.deleted_at FROM product_ingredients pi
       JOIN ingredients i ON i.id = pi.ingredient_id WHERE pi.product_id = $1 ORDER BY i.id FOR SHARE OF i`, [productId],
    )
    if (current.rows.some((row) => row.is_active === false || row.deleted_at)) {
      throw new ProductError(400, 'Há ingredientes inativos ou indisponíveis na receita. Reative-os ou remova-os antes de salvar.')
    }
    return
  }
  const ids = ingredients.map((item) => item.ingredient_id)
  if (ids.length) {
    const result = await db.query(
      `SELECT i.id::text AS id, i.cost_price::text AS cost_price, i.conversion_factor::text AS conversion_factor,
         ru.id::text AS recipe_measurement_unit_id FROM ingredients i
       LEFT JOIN measurement_unit ru ON ru.id = i.id_recipe_measurement_unit AND ru.deleted_at IS NULL
       WHERE i.id = ANY($1::bigint[]) AND i.deleted_at IS NULL AND i.is_active = true ORDER BY i.id FOR SHARE OF i`, [ids],
    )
    if (result.rows.length !== ids.length || result.rows.some((row) =>
      !normalizePrice(row.cost_price) || !normalizeQuantity(row.conversion_factor) || !row.recipe_measurement_unit_id)) {
      throw new ProductError(400, 'Verifique os ingredientes: reative os inativos ou remova-os e informe preço de custo, fator de conversão e unidade para a receita.')
    }
  } else {
    await db.query(
      `UPDATE products SET cost_price = NULL WHERE id = $1
       AND EXISTS (SELECT 1 FROM product_ingredients WHERE product_id = $1)`, [productId],
    )
  }
  await db.query('DELETE FROM product_ingredients WHERE product_id = $1', [productId])
  for (const item of ingredients) {
    await db.query('INSERT INTO product_ingredients (product_id, ingredient_id, quantity) VALUES ($1, $2, $3)',
      [productId, item.ingredient_id, item.quantity])
  }
}

async function replacePhoto(db, productId, photo) {
  // Undefined preserves the current photo; null explicitly removes it.
  if (photo === undefined) return
  await db.query('UPDATE file_product SET deleted_at = NOW() WHERE id = (SELECT id_file FROM products WHERE id = $1) AND id_product = $1 AND deleted_at IS NULL', [productId])
  let photoId = null
  if (photo !== null) {
    const result = await db.query('INSERT INTO file_product (id_product, file_data) VALUES ($1, $2) RETURNING id', [productId, photo])
    photoId = result.rows[0].id
  }
  await db.query('UPDATE products SET id_file = $1 WHERE id = $2', [photoId, productId])
}

async function replaceMenus(db, productId, menuIds) {
  await db.query('UPDATE menu_procuct SET deleted_at = NOW() WHERE product_id = $1 AND deleted_at IS NULL AND NOT (menu_id = ANY($2::bigint[]))', [productId, menuIds])
  for (const menuId of menuIds) {
    await db.query(
      `INSERT INTO menu_procuct (product_id, menu_id)
       SELECT $1, $2 WHERE NOT EXISTS
         (SELECT 1 FROM menu_procuct WHERE product_id = $1 AND menu_id = $2 AND deleted_at IS NULL)`,
      [productId, menuId],
    )
  }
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

export function createProductsRouter(pool) {
  const router = express.Router()
  const productJson = express.json({ limit: 4400000 })

  router.get('/', async (req, res, next) => {
    try { res.json({ products: await readProducts(pool, null) }) } catch (error) { next(error) }
  })

  router.get('/:id/photo', async (req, res, next) => {
    try {
      if (!validId(req.params.id)) throw new ProductError(400, 'ID inválido.')
      const result = await pool.query(
        `SELECT f.file_data FROM products p JOIN file_product f ON f.id = p.id_file AND f.id_product = p.id
         WHERE p.id = $1 AND p.deleted_at IS NULL AND f.deleted_at IS NULL`,
        [req.params.id],
      )
      if (!result.rows.length) throw new ProductError(404, 'Foto não encontrada.')
      const bytes = result.rows[0].file_data
      if (process.env.VERCEL && bytes.length > 4400000) throw new ProductError(413, 'Esta foto antiga excede o limite da hospedagem; substitua-a por uma foto de até 3 MiB.')
      const type = photoType(bytes)
      if (!type) throw new ProductError(422, 'A foto armazenada não é um JPEG ou PNG válido.')
      res.set('Cache-Control', 'no-store').type(type).send(bytes)
    } catch (error) { next(error) }
  })

  router.get('/:id', async (req, res, next) => {
    try {
      if (!validId(req.params.id)) throw new ProductError(400, 'ID inválido.')
      const [product] = await readProducts(pool, req.params.id)
      if (!product) throw new ProductError(404, 'Produto não encontrado.')
      res.json({ product })
    } catch (error) { next(error) }
  })

  router.post('/', productJson, async (req, res, next) => {
    try {
      const data = parseInput(req.body)
      const product = await transaction(pool, async (db) => {
        await validateReferences(db, data)
        const result = await db.query(
          `INSERT INTO products (name, code, description, sale_price, cost_price, is_active, category_id, markup)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id::text AS id`,
          [data.name, data.code, data.description, data.sale_price, data.cost_price, data.is_active, data.category_id, data.markup ?? '0.00'],
        )
        await replaceMenus(db, result.rows[0].id, data.menu_ids)
        await replaceIngredients(db, result.rows[0].id, data.ingredients)
        await replacePhoto(db, result.rows[0].id, data.photo)
        return (await readProducts(db, result.rows[0].id))[0]
      })
      res.status(201).json({ product })
    } catch (error) { next(error) }
  })

  router.put('/:id', productJson, async (req, res, next) => {
    try {
      if (!validId(req.params.id)) throw new ProductError(400, 'ID inválido.')
      const data = parseInput(req.body)
      const product = await transaction(pool, async (db) => {
        const current = await db.query('SELECT id FROM products WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [req.params.id])
        if (!current.rows.length) throw new ProductError(404, 'Produto não encontrado.')
        await validateReferences(db, data)
        await db.query(
          `UPDATE products SET name = $1, code = $2, description = $3,
           sale_price = CASE WHEN $9::boolean THEN $4::numeric ELSE sale_price END,
           cost_price = CASE WHEN $10::boolean THEN $5::numeric ELSE cost_price END,
           markup = CASE WHEN $11::boolean THEN $12::numeric ELSE markup END,
           is_active = $6, category_id = $7, updated_at = NOW() WHERE id = $8`,
          [data.name, data.code, data.description, data.sale_price, data.cost_price, data.is_active, data.category_id, req.params.id,
            req.body.sale_price !== undefined, req.body.cost_price !== undefined, data.markup !== undefined, data.markup ?? null],
        )
        await replaceMenus(db, req.params.id, data.menu_ids)
        await replaceIngredients(db, req.params.id, data.ingredients)
        await replacePhoto(db, req.params.id, data.photo)
        return (await readProducts(db, req.params.id))[0]
      })
      res.json({ product })
    } catch (error) { next(error) }
  })

  router.delete('/:id', async (req, res, next) => {
    try {
      if (!validId(req.params.id)) throw new ProductError(400, 'ID inválido.')
      await transaction(pool, async (db) => {
        const result = await db.query('UPDATE products SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1 AND deleted_at IS NULL RETURNING id', [req.params.id])
        if (!result.rows.length) throw new ProductError(404, 'Produto não encontrado.')
        await db.query('UPDATE menu_procuct SET deleted_at = NOW() WHERE product_id = $1 AND deleted_at IS NULL', [req.params.id])
        await db.query('UPDATE file_product SET deleted_at = NOW() WHERE id = (SELECT id_file FROM products WHERE id = $1) AND id_product = $1 AND deleted_at IS NULL', [req.params.id])
      })
      res.status(204).end()
    } catch (error) { next(error) }
  })

  router.use((error, req, res, next) => {
    if (error instanceof ProductError) return res.status(error.status).json({ error: error.message })
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'A solicitação excede o limite permitido para a foto.' })
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido.' })
    next(error)
  })
  return router
}
