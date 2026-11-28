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
    if (sql.startsWith('INSERT INTO ingredients') || sql.startsWith('SELECT id FROM ingredients')) return { rows: [{ id: '5' }] }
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
