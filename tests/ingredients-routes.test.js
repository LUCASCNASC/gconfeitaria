import assert from 'node:assert/strict'
import session from 'express-session'
import request from 'supertest'
import test from 'node:test'
import { createApp } from '../src/server/app.js'
import { hashPassword } from '../src/server/passwords.js'

const password = await hashPassword('senha-de-teste')
const input = { name: 'Farinha', description: '', is_active: true, measurement_unit_id: '1', brand_ids: ['1', '2'] }

function setup(query = async () => ({ rows: [] })) {
  const db = { query, release() {} }
  const pool = {
    async query(sql, params) {
      if (sql.includes('lower(u.username)')) return { rows: [{ id: '7', username: 'teste', password, is_active: true, role: 'ATENDENTE' }] }
      if (sql.startsWith('SELECT u.id, u.username, u.password')) return { rows: [{ id: '7', username: 'teste', password, role: 'ATENDENTE' }] }
      return query(sql, params)
    },
    async connect() { return db },
  }
  return createApp({ pool, sessionStore: new session.MemoryStore(), sessionSecret: 'test-secret-with-more-than-32-characters' })
}

async function login(app) {
  const agent = request.agent(app)
  assert.equal((await agent.post('/api/auth/login').send({ username: 'teste', password: 'senha-de-teste' })).status, 200)
  return agent
}

test('ingredientes e unidades exigem autenticação', async () => {
  const app = setup()
  for (const response of [
    await request(app).get('/api/ingredients'), await request(app).get('/api/ingredients/1'),
    await request(app).post('/api/ingredients').send(input), await request(app).put('/api/ingredients/1').send(input),
    await request(app).delete('/api/ingredients/1'), await request(app).get('/api/measurement-units'),
  ]) assert.equal(response.status, 401)
})

test('valida campos, IDs e limite de marcas antes de acessar o banco', async () => {
  const agent = await login(setup(async () => { throw new Error('Não deve acessar ingredientes') }))
  for (const body of [
    { ...input, name: ' ' }, { ...input, name: 'x'.repeat(151) }, { ...input, description: 1 },
    { ...input, is_active: 'true' }, { ...input, measurement_unit_id: '' }, { ...input, brand_ids: ['1', '1'] },
    { ...input, brand_ids: Array.from({ length: 11 }, (_, i) => String(i + 1)) },
    { ...input, brand_ids: [1] }, { ...input, brand_ids: ['9223372036854775808'] }, { ...input, extra: true },
  ]) assert.equal((await agent.post('/api/ingredients').send(body)).status, 400)
  assert.equal((await agent.get('/api/ingredients/0')).status, 400)
})

test('cria e edita de zero a dez marcas em transação e exclui logicamente', async () => {
  const calls = []
  const agent = await login(setup(async (sql, params) => {
    calls.push({ sql, params })
    if (sql.startsWith('SELECT id FROM measurement_unit')) return { rows: [{ id: '1' }] }
    if (sql.startsWith('SELECT id FROM brands')) return { rows: params[0].map((id) => ({ id })) }
    if (sql.startsWith('INSERT INTO ingredients') || sql.startsWith('SELECT id FROM ingredients') || sql.startsWith('SELECT id, id_measurement_unit')) return { rows: [{ id: '5', measurement_unit_id: '1', is_active: true }] }
    if (sql.startsWith('SELECT i.id')) return { rows: [{ id: '5', brands: [] }] }
    if (sql.startsWith('UPDATE ingredients SET deleted_at')) return { rows: [{ id: '5' }] }
    return { rows: [] }
  }))
  const ids = Array.from({ length: 10 }, (_, i) => String(i + 1))
  assert.equal((await agent.post('/api/ingredients').send({ ...input, brand_ids: ids })).status, 201)
  assert.deepEqual(calls.find(({ sql }) => sql.startsWith('INSERT INTO ingredient_brands')).params, ['5', ids])
  assert.equal(calls.at(-1).sql, 'COMMIT')
  calls.length = 0
  assert.equal((await agent.put('/api/ingredients/5').send({ ...input, brand_ids: [] })).status, 200)
  assert.equal(calls.find(({ sql }) => sql.startsWith('UPDATE ingredients SET name')).params[4], null)
  assert.ok(calls.some(({ sql }) => sql.startsWith('DELETE FROM ingredient_brands')))
  assert.equal(calls.some(({ sql }) => sql.startsWith('INSERT INTO ingredient_brands')), false)
  assert.equal(calls.at(-1).sql, 'COMMIT')
  assert.equal((await agent.delete('/api/ingredients/5')).status, 204)
})

test('referência ausente reverte a transação e item ausente retorna 404', async () => {
  const calls = []
  const agent = await login(setup(async (sql) => {
    calls.push(sql)
    if (sql.startsWith('SELECT id FROM measurement_unit')) return { rows: [{ id: '1' }] }
    return { rows: [] }
  }))
  assert.equal((await agent.post('/api/ingredients').send(input)).status, 400)
  assert.equal(calls.at(-1), 'ROLLBACK')
  assert.equal(calls.some((sql) => sql.startsWith('INSERT INTO ingredients')), false)
  assert.equal((await agent.get('/api/ingredients/5')).status, 404)
  assert.equal((await agent.put('/api/ingredients/5').send(input)).status, 404)
  assert.equal(calls.at(-1), 'ROLLBACK')
  assert.equal((await agent.delete('/api/ingredients/5')).status, 404)
})

test('marca inativa bloqueia o ingrediente até ser reativada ou removida', async () => {
  const agent = await login(setup(async (sql) => {
    if (sql.startsWith('SELECT id FROM measurement_unit')) return { rows: [{ id: '1' }] }
    if (sql.startsWith('SELECT id FROM brands')) {
      assert.match(sql, /is_active = true.*FOR SHARE/)
      return { rows: [] }
    }
    return { rows: [] }
  }))
  const response = await agent.post('/api/ingredients').send(input)
  assert.equal(response.status, 400)
  assert.match(response.body.error, /Reative-as ou remova-as/)
})

test('produto excluído ainda impede excluir ingrediente, sem bloquear a edição', async () => {
  const calls = []
  const agent = await login(setup(async (sql, params) => {
    calls.push({ sql, params })
    if (sql.startsWith('SELECT id FROM ingredients')) return { rows: [{ id: '5' }] }
    if (sql.startsWith('SELECT id, id_measurement_unit')) return { rows: [{ id: '5', measurement_unit_id: '1', is_active: true }] }
    if (sql.startsWith('SELECT p.id::text AS id, p.name')) return { rows: params[1] ? [{ id: '10', name: 'Bolo', deleted: true }] : [] }
    if (sql.startsWith('SELECT id FROM measurement_unit')) return { rows: [{ id: '1' }] }
    if (sql.startsWith('SELECT id FROM brands')) return { rows: params[0].map((id) => ({ id })) }
    if (sql.startsWith('SELECT i.id')) return { rows: [{ id: '5', brands: [] }] }
    return { rows: [] }
  }))
  const blocked = await agent.delete('/api/ingredients/5')
  assert.equal(blocked.status, 409)
  assert.equal(blocked.body.recipes[0].deleted, true)
  assert.equal((await agent.put('/api/ingredients/5').send(input)).status, 200)
  assert.deepEqual(calls.filter(({ sql }) => sql.startsWith('SELECT p.id::text AS id, p.name')).map(({ params }) => params[1]), [true, false])
})

test('preço de custo é opcional, validado e preservado ou removido explicitamente', async () => {
  const calls = []
  const agent = await login(setup(async (sql, params) => {
    calls.push({ sql, params })
    if (sql.startsWith('SELECT id FROM measurement_unit')) return { rows: [{ id: '1' }] }
    if (sql.startsWith('SELECT id FROM brands')) return { rows: params[0].map((id) => ({ id })) }
    if (sql.startsWith('INSERT INTO ingredients') || sql.startsWith('SELECT id FROM ingredients') || sql.startsWith('SELECT id, id_measurement_unit')) return { rows: [{ id: '5', measurement_unit_id: '1', is_active: true }] }
    if (sql.startsWith('SELECT i.id')) return { rows: [{ id: '5', cost_price: '12.34', brands: [] }] }
    return { rows: [] }
  }))
  for (const value of ['0', '0,00', '-1', '0,001', '100000000', '', 1]) {
    assert.equal((await agent.post('/api/ingredients').send({ ...input, cost_price: value })).status, 400)
  }
  const created = await agent.post('/api/ingredients').send({ ...input, cost_price: '0,01' })
  assert.equal(created.status, 201)
  assert.equal(calls.find(({ sql }) => sql.startsWith('INSERT INTO ingredients')).params[5], '0.01')
  assert.equal(created.body.ingredient.cost_price, '12.34')
  calls.length = 0
  assert.equal((await agent.put('/api/ingredients/5').send({ ...input, cost_price: '99999999,99' })).status, 200)
  assert.deepEqual(calls.find(({ sql }) => sql.startsWith('UPDATE ingredients SET name')).params.slice(6, 8), [true, '99999999.99'])
  calls.length = 0
  assert.equal((await agent.put('/api/ingredients/5').send(input)).status, 200)
  assert.deepEqual(calls.find(({ sql }) => sql.startsWith('UPDATE ingredients SET name')).params.slice(6, 8), [false, null])
  calls.length = 0
  assert.equal((await agent.put('/api/ingredients/5').send({ ...input, cost_price: null })).status, 200)
  assert.deepEqual(calls.find(({ sql }) => sql.startsWith('UPDATE ingredients SET name')).params.slice(6, 8), [true, null])
})

test('fator de conversão aceita decimais positivos e pode ser preservado ou removido', async () => {
  const calls = []
  const agent = await login(setup(async (sql, params) => {
    calls.push({ sql, params })
    if (sql.startsWith('SELECT id FROM measurement_unit')) return { rows: [{ id: '1' }] }
    if (sql.startsWith('SELECT id FROM brands')) return { rows: params[0].map((id) => ({ id })) }
    if (sql.startsWith('INSERT INTO ingredients') || sql.startsWith('SELECT id, id_measurement_unit')) return { rows: [{ id: '5', measurement_unit_id: '1', is_active: true }] }
    if (sql.startsWith('SELECT i.id')) return { rows: [{ id: '5', conversion_factor: '1000', brands: [] }] }
    return { rows: [] }
  }))
  for (const value of ['0', '000', '-1', '0,0001', '1000000000', '1e3', '', 0, -1, 0.0001, 9007199254740992, true]) {
    assert.equal((await agent.post('/api/ingredients').send({ ...input, conversion_factor: value })).status, 400)
  }
  const created = await agent.post('/api/ingredients').send({ ...input, conversion_factor: '001000' })
  assert.equal(created.status, 201)
  assert.equal(created.body.ingredient.conversion_factor, '1000')
  assert.equal(calls.find(({ sql }) => sql.startsWith('INSERT INTO ingredients')).params[6], '1000.000')
  assert.equal((await agent.get('/api/ingredients/5')).body.ingredient.conversion_factor, '1000')
  assert.equal((await agent.get('/api/ingredients')).body.ingredients[0].conversion_factor, '1000')
  calls.length = 0
  assert.equal((await agent.put('/api/ingredients/5').send({ ...input, conversion_factor: 12 })).status, 200)
  assert.deepEqual(calls.find(({ sql }) => sql.startsWith('UPDATE ingredients SET name')).params.slice(8, 10), [true, '12.000'])
  calls.length = 0
  assert.equal((await agent.put('/api/ingredients/5').send({ ...input, conversion_factor: '0,500' })).status, 200)
  assert.deepEqual(calls.find(({ sql }) => sql.startsWith('UPDATE ingredients SET name')).params.slice(8, 10), [true, '0.500'])
  calls.length = 0
  assert.equal((await agent.put('/api/ingredients/5').send({ ...input, conversion_factor: 1.5 })).status, 200)
  assert.deepEqual(calls.find(({ sql }) => sql.startsWith('UPDATE ingredients SET name')).params.slice(8, 10), [true, '1.500'])
  calls.length = 0
  assert.equal((await agent.put('/api/ingredients/5').send(input)).status, 200)
  assert.deepEqual(calls.find(({ sql }) => sql.startsWith('UPDATE ingredients SET name')).params.slice(8, 10), [false, null])
  calls.length = 0
  assert.equal((await agent.put('/api/ingredients/5').send({ ...input, conversion_factor: null })).status, 200)
  assert.deepEqual(calls.find(({ sql }) => sql.startsWith('UPDATE ingredients SET name')).params.slice(8, 10), [true, null])
})

test('unidade da receita é validada e não pode ser alterada enquanto vinculada', async () => {
  const calls = []
  let linked = false
  const agent = await login(setup(async (sql, params) => {
    calls.push({ sql, params })
    if (sql.startsWith('SELECT id, id_measurement_unit')) return { rows: [{ id: '5', measurement_unit_id: '1', recipe_measurement_unit_id: '2', conversion_factor: '1000', is_active: true }] }
    if (sql.startsWith('SELECT p.id::text AS id, p.name')) return { rows: linked ? [{ id: '10', name: 'Bolo' }] : [] }
    if (sql.startsWith('SELECT id FROM measurement_unit')) return { rows: params[0] === '3' ? [] : [{ id: params[0] }] }
    if (sql.startsWith('SELECT id FROM brands')) return { rows: params[0].map((id) => ({ id })) }
    if (sql.startsWith('SELECT i.id')) return { rows: [{ id: '5', recipe_measurement_unit_id: '2', recipe_measurement_unit_name: 'Grama (g)', brands: [] }] }
    return { rows: [] }
  }))
  assert.equal((await agent.put('/api/ingredients/5').send({ ...input, recipe_measurement_unit_id: '3' })).status, 400)
  const updated = await agent.put('/api/ingredients/5').send({ ...input, recipe_measurement_unit_id: '2' })
  assert.equal(updated.status, 200)
  assert.equal(updated.body.ingredient.recipe_measurement_unit_name, 'Grama (g)')
  assert.deepEqual(calls.filter(({ sql }) => sql.startsWith('UPDATE ingredients SET name')).at(-1).params.slice(10), [true, '2'])
  linked = true
  assert.equal((await agent.put('/api/ingredients/5').send({ ...input, recipe_measurement_unit_id: null })).status, 409)
  assert.equal((await agent.put('/api/ingredients/5').send({ ...input, conversion_factor: null })).status, 409)
  assert.equal((await agent.put('/api/ingredients/5').send({ ...input, conversion_factor: '500' })).status, 200)
})

test('ingrediente em receitas não pode ser excluído, perder preço ou mudar unidade e exige confirmação para inativar', async () => {
  const calls = []
  const agent = await login(setup(async (sql, params) => {
    calls.push({ sql, params })
    if (sql.startsWith('SELECT id, id_measurement_unit')) return { rows: [{ id: '5', measurement_unit_id: '1', is_active: true }] }
    if (sql.startsWith('SELECT id FROM ingredients')) return { rows: [{ id: '5' }] }
    if (sql.startsWith('SELECT p.id::text AS id, p.name')) return { rows: [{ id: '10', name: 'Bolo' }, { id: '11', name: 'Torta' }] }
    if (sql.startsWith('SELECT id FROM measurement_unit')) return { rows: [{ id: '1' }] }
    if (sql.startsWith('SELECT id FROM brands')) return { rows: params[0].map((id) => ({ id })) }
    if (sql.startsWith('SELECT i.id')) return { rows: [{ id: '5', brands: [] }] }
    return { rows: [] }
  }))
  const deleted = await agent.delete('/api/ingredients/5')
  assert.equal(deleted.status, 409)
  assert.deepEqual(deleted.body.recipes.map((recipe) => recipe.name), ['Bolo', 'Torta'])
  assert.equal(calls.at(-1).sql, 'ROLLBACK')
  assert.equal((await agent.put('/api/ingredients/5').send({ ...input, cost_price: null })).status, 409)
  assert.equal((await agent.put('/api/ingredients/5').send({ ...input, measurement_unit_id: '2' })).status, 409)
  const inactive = await agent.put('/api/ingredients/5').send({ ...input, is_active: false, cost_price: '4,50' })
  assert.equal(inactive.status, 409)
  assert.equal(inactive.body.code, 'confirm_inactivation')
  assert.equal((await agent.put('/api/ingredients/5').send({ ...input, is_active: false, cost_price: '4,50', confirm_inactivation: true })).status, 200)
  assert.equal((await agent.put('/api/ingredients/5').send({ ...input, cost_price: '5,00' })).status, 200)
})
