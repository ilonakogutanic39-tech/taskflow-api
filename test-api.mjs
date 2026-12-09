import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const base = 'http://localhost:8787'
const origin = 'http://127.0.0.1:5173'
const request = (path, opts) => fetch(base + path, opts)
const post = (body) => ({
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
  body: typeof body === 'string' ? body : JSON.stringify(body),
})
const valid = { title: '  Перевірити HTTP API  ', status: 'todo', priority: 'high' }
const cors = { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } }
const tests = [
  ['Health', '/api/health', undefined, 200, d => d.status === 'ok' && d.service === 'taskflow-api'],
  ['All tasks', '/api/tasks', undefined, 200, d => d.total === 3 && d.data.length === 3],
  ['Filter status', '/api/tasks?status=done', undefined, 200, d => d.total === 1 && d.data[0].id === 1],
  ['Search kanban', '/api/tasks?q=kanban', undefined, 200, d => d.total === 1 && d.data[0].id === 2],
  ['Task #1', '/api/tasks/1', undefined, 200, d => d.data.id === 1],
  ['Missing ID', '/api/tasks/999', undefined, 404, d => d.error === 'Not Found'],
  ['Invalid status filter', '/api/tasks?status=invalid', undefined, 422, d => !!d.fields.status],
  ['Valid POST', '/api/tasks/validate', post(valid), 200, d => d.valid && d.normalized.title === valid.title.trim()],
  ['Empty title', '/api/tasks/validate', post({title:' '}), 422, d => !!d.fields.title],
  ['Malformed JSON', '/api/tasks/validate', post('{'), 400, d => d.error === 'Bad Request'],
  ['DELETE not allowed', '/api/tasks', {method:'DELETE'}, 405, (d,r) => r.headers.get('allow') === 'GET, OPTIONS'],
  ['CORS OPTIONS', '/api/tasks/validate', cors, 204, (d,r) => r.headers.get('access-control-allow-origin') === origin && r.headers.get('access-control-allow-headers').toLowerCase().includes('content-type')],
  ['Title > 120', '/api/tasks/validate', post({title:'a'.repeat(121)}), 422, d => !!d.fields.title],
  ['Description > 500', '/api/tasks/validate', post({title:'test',description:'a'.repeat(501)}), 422, d => !!d.fields.description],
  ['Unknown POST status', '/api/tasks/validate', post({title:'test',status:'invalid'}), 422, d => !!d.fields.status],
  ['Unknown POST priority', '/api/tasks/validate', post({title:'test',priority:'urgent'}), 422, d => !!d.fields.priority],
  ['Unknown route', '/api/unknown', undefined, 404, d => d.error === 'Not Found'],
  ['Filter priority', '/api/tasks?priority=high', undefined, 200, d => d.total === 1 && d.data[0].id === 2],
  ['Invalid priority filter', '/api/tasks?priority=urgent', undefined, 422, d => !!d.fields.priority],
  ['Pagination', '/api/tasks?limit=1&offset=1', undefined, 200, d => d.total === 3 && d.data.length === 1 && d.data[0].id === 2],
  ['Negative offset + fractional limit', '/api/tasks?offset=-1&limit=1.5', undefined, 422, d => !!d.fields.offset && !!d.fields.limit],
  ['Zero limit', '/api/tasks?limit=0', undefined, 200, d => d.total === 3 && d.data.length === 0],
  ['Statistics', '/api/stats', undefined, 200, d => d.total === 3 && d.byStatus.todo === 1 && d.byStatus.progress === 1 && d.byStatus.done === 1],
  ['No POST persistence', '/api/tasks', undefined, 200, d => d.total === 3 && d.data.every(task => task.title !== valid.title.trim())],
  ['Disallowed CORS origin', '/api/tasks/validate', { ...cors, headers: { ...cors.headers, Origin:'http://127.0.0.1:5174' } }, 403, (d,r) => !r.headers.has('access-control-allow-origin')],
]
let failures = 0
for (const [label, path, opts, expected, verify] of tests) {
  try {
    const response = await request(path, opts)
    assert.equal(response.status, expected)
    const type = response.headers.get('content-type')
    const data = type?.includes('application/json') ? await response.json() : null
    if (data) assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.ok(verify(data,response))
    console.log('PASS', label, response.status, JSON.stringify(data))
  } catch (error) {
    failures++
    console.error('FAIL', label, error.message)
  }
}
try {
  const source = await readFile(new URL('../TaskFlow/src/services/taskflowApi.js', import.meta.url), 'utf8')
  const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(source.replace('import.meta.env.', '({}).')).toString('base64')
  const api = await import(moduleUrl)
  assert.equal((await api.getTasks({priority:'high'})).data[0].id,2)
  await assert.rejects(api.getTask(999), {status:404})
  const originalFetch = globalThis.fetch
  try {
    globalThis.fetch = (url, {signal}) => new Promise((resolve,reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), {once:true})
    })
    await assert.rejects(api.getHealth({timeoutMs:10}), {code:'API_TIMEOUT'})
  } finally { globalThis.fetch = originalFetch }
  console.log('PASS Client results, HTTP error and timeout (controlled test)')
} catch (error) {
  failures++
  console.error('FAIL Client',error.message)
}
console.log(failures ? 'Failed checks: ' + failures : 'All 26 checks passed')
process.exitCode = failures ? 1 : 0
