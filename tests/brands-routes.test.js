import assert from 'node:assert/strict'
import session from 'express-session'
import request from 'supertest'
import test from 'node:test'
import { createApp } from '../src/server/app.js'
import { hashPassword } from '../src/server/passwords.js'

const password = await hashPassword('senha-de-teste')
const brand = { id: '5', name: 'Marca teste', description: null, is_active: true, created_at: '2026-01-01T12:00:00.000Z' }

function setup(query = async () => ({ rows: [] }), checks = {}) {
  const db = {
    async query(sql, params) {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql) || sql.startsWith('LOCK TABLE')) return { rows: [] }
      if (sql.startsWith('SELECT 1 FROM brands')) return checks.name ? checks.name(sql, params) : { rows: [] }
      if (sql.startsWith('SELECT 1 FROM ingredients')) return checks.references ? checks.references(sql, params) : { rows: [] }
      return query(sql, params)
    },
    release() {},
  }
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

test('marcas exigem autenticação em todas as operações', async () => {
  const app = setup()
  for (const response of [
    await request(app).get('/api/brands'), await request(app).get('/api/brands/5'),
    await request(app).post('/api/brands').send({ name: 'Teste' }),
    await request(app).put('/api/brands/5').send({ name: 'Teste', is_active: true }),
    await request(app).delete('/api/brands/5'),
  ]) assert.equal(response.status, 401)
})

test('valida campos e oferece CRUD com exclusão lógica', async () => {
  const calls = []
  const agent = await login(setup(async (sql, params) => { calls.push({ sql, params }); return { rows: [brand] } }))
  for (const input of [{ name: ' ' }, { name: 'a'.repeat(101) }, { name: 'Teste', is_active: 'false' }, { name: 'Teste', description: 1 }]) {
    assert.equal((await agent.post('/api/brands').send(input)).status, 400)
  }
  assert.equal(calls.length, 0)
  const created = await agent.post('/api/brands').send({ name: ' Marca teste ', description: ' ', is_active: false })
  assert.equal(created.status, 201)
  assert.equal(created.body.brand.id, '5')
  assert.match(calls.at(-1).sql, /INSERT INTO brands/)
  assert.deepEqual(calls.at(-1).params, ['Marca teste', null, false])
  assert.equal((await agent.get('/api/brands')).body.brands[0].id, '5')
  assert.equal((await agent.get('/api/brands/5')).body.brand.id, '5')
  assert.equal((await agent.put('/api/brands/5').send({ name: 'Teste' })).status, 400)
  assert.equal((await agent.put('/api/brands/5').send({ name: 'Editada', description: 'Descrição', is_active: true })).status, 200)
  assert.deepEqual(calls.at(-1).params, ['Editada', 'Descrição', true, '5'])
  assert.equal((await agent.delete('/api/brands/5')).status, 204)
  assert.match(calls.at(-1).sql, /deleted_at = NOW\(\)/)
})

test('IDs inválidos e marcas ausentes são rejeitados', async () => {
  const agent = await login(setup())
  assert.equal((await agent.get('/api/brands/0')).status, 400)
  assert.equal((await agent.get('/api/brands/5')).status, 404)
  assert.equal((await agent.put('/api/brands/5').send({ name: 'Teste', is_active: true })).status, 404)
  assert.equal((await agent.delete('/api/brands/5')).status, 404)
})

test('exclusão considera vínculos atuais e legados de ingredientes não excluídos', async () => {
  let linked = true
  const agent = await login(setup(async (sql) => {
    if (sql.startsWith('SELECT id FROM brands') || sql.startsWith('UPDATE brands')) return { rows: [brand] }
    return { rows: [] }
  }, {
    references: async (sql) => {
      assert.match(sql, /i\.deleted_at IS NULL/)
      assert.match(sql, /i\.id_brand = \$1/)
      assert.match(sql, /ingredient_brands/)
      return { rows: linked ? [{}] : [] }
    },
  }))
  const blocked = await agent.delete('/api/brands/5')
  assert.equal(blocked.status, 409)
  assert.match(blocked.body.error, /ingredientes/)
  linked = false
  assert.equal((await agent.delete('/api/brands/5')).status, 204)
})
