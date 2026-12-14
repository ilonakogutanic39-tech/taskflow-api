// Дані для локальної перевірки; POST не змінює цей масив.
const tasks = [
  { id: 1, title: 'Підготувати макет інтерфейсу', description: 'Перевірити компоненти Framework7', status: 'done', priority: 'medium' },
  { id: 2, title: 'Реалізувати Kanban-дошку', description: 'Налаштувати колонки за статусами', status: 'progress', priority: 'high' },
  { id: 3, title: 'Перевірити роботу офлайн', description: 'Протестувати дані в IndexedDB', status: 'todo', priority: 'low' },
]
const statuses = ['todo', 'progress', 'done']
const priorities = ['low', 'medium', 'high']
const origins = new Set(['http://localhost:5173', 'http://127.0.0.1:5173'])

function getPageValue(params, field, fallback, errors) {
  const raw = params.get(field)
  if (raw === null) return fallback
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    errors[field] = 'Очікується ціле невід’ємне число.'
    return fallback
  }
  return Number(raw)
}

function validateTask(payload) {
  const fields = {}
  const title = typeof payload.title === 'string' ? payload.title.trim() : ''
  const description = typeof payload.description === 'string' ? payload.description.trim() : ''
  const status = payload.status ?? 'todo'
  const priority = payload.priority ?? 'medium'
  if (title.length < 1 || title.length > 120) fields.title = 'Назва повинна містити від 1 до 120 символів.'
  if (typeof payload.description !== 'undefined' && typeof payload.description !== 'string')
    fields.description = 'Опис повинен бути текстом.'
  else if (description.length > 500) fields.description = 'Опис не може перевищувати 500 символів.'
  if (!statuses.includes(status)) fields.status = 'Недопустимий статус завдання.'
  if (!priorities.includes(priority)) fields.priority = 'Недопустимий пріоритет завдання.'
  return { fields, normalized: { title, description, status, priority } }
}

export default {
  async fetch(request) {
    const url = new URL(request.url)
    const path = url.pathname.replace(/\/+$/, '') || '/'
    const origin = request.headers.get('Origin')
    const cors = {
      Vary: 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '600',
    }
    if (origins.has(origin)) cors['Access-Control-Allow-Origin'] = origin

    function json(body, status = 200, extraHeaders = {}) {
      return new Response(JSON.stringify(body), {
        status,
        headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders },
      })
    }
    const invalid = (fields) => json({ error: 'Validation Error', fields }, 422)
    const notFound = (message) => json({ error: 'Not Found', message }, 404)

    const match = path.match(/^\/api\/tasks\/(\d+)$/)
    const method = path === '/api/tasks/validate' ? 'POST'
      : match || ['/api/health', '/api/tasks', '/api/stats'].includes(path) ? 'GET' : null

    if (request.method === 'OPTIONS' && path.startsWith('/api/')) {
      return new Response(null, { status: origin && !origins.has(origin) ? 403 : 204, headers: cors })
    }
    if (!method) return notFound('Маршрут не знайдено.')
    if (request.method !== method) {
      return json({ error: 'Method Not Allowed', message: 'HTTP-метод не підтримується.' }, 405, { Allow: method + ', OPTIONS' })
    }
    if (path === '/api/health') return json({ status: 'ok', service: 'taskflow-api' })

    if (path === '/api/tasks') {
      const fields = {}
      const params = url.searchParams
      const status = params.get('status') ?? ''
      const priority = params.get('priority') ?? ''
      const q = (params.get('q') ?? '').trim().toLowerCase()
      if (status && !statuses.includes(status)) fields.status = 'Невідомий статус фільтра.'
      if (params.has('priority') && !priorities.includes(priority)) fields.priority = 'Невідомий пріоритет фільтра.'
      const limit = getPageValue(params, 'limit', null, fields)
      const offset = getPageValue(params, 'offset', 0, fields)
      if (Object.keys(fields).length) return invalid(fields)

      const filtered = tasks.filter(task =>
        (!status || task.status === status) &&
        (!priority || task.priority === priority) &&
        (!q || (task.title + ' ' + task.description).toLowerCase().includes(q))
      )
      const data = filtered.slice(offset, limit === null ? undefined : offset + limit)
      return json({ data, total: filtered.length })
    }
    if (match) {
      const task = tasks.find(item => item.id === Number(match[1]))
      return task ? json({ data: task }) : notFound('Завдання не знайдено.')
    }
    if (path === '/api/stats') {
      const byStatus = { todo: 0, progress: 0, done: 0 }
      for (const task of tasks) byStatus[task.status]++
      return json({ total: tasks.length, byStatus })
    }

    let payload
    try {
      payload = await request.json()
    } catch {
      return json({ error: 'Bad Request', message: 'Некоректний JSON.' }, 400)
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload))
      return json({ error: 'Bad Request', message: 'Очікується JSON-об’єкт.' }, 400)
    const { fields, normalized } = validateTask(payload)
    if (Object.keys(fields).length) return invalid(fields)
    return json({ valid: true, normalized, message: 'Дані перевірено. Збереження до D1 буде в роботі № 10.' })
  },
}
