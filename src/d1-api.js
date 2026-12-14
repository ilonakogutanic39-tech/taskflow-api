
const origins = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
])

const resources = {
  projects: ['name', 'description'],
  tasks: [
    'title',
    'description',
    'status',
    'priority',
    'projectId',
    'dueDate',
  ],
}

const statuses = ['todo', 'in_progress', 'done']
const priorities = ['low', 'medium', 'high']

class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function textField(value, name, max, required = false) {
  if (typeof value !== 'string') {
    throw new ApiError(400, `${name}: expected string`)
  }

  const result = value.trim()

  if ((required && !result) || result.length > max) {
    throw new ApiError(400, `${name}: invalid length`)
  }

  return result
}

function validateDate(value) {
  if (value === null || value === undefined || value === '') {
    return null
  }

  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    throw new ApiError(400, 'Invalid dueDate')
  }

  const [year, month, day] = value.split('-').map(Number)

  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  date.setUTCHours(0, 0, 0, 0)

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day
  ) {
    throw new ApiError(400, 'Invalid dueDate')
  }

  return value
}

async function readBody(request) {
  const contentType = request.headers.get('Content-Type') || ''

  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    throw new ApiError(415, 'Expected application/json')
  }

  let body

  try {
    body = await request.json()
  } catch {
    throw new ApiError(400, 'Invalid JSON')
  }

  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body)
  ) {
    throw new ApiError(400, 'Expected JSON object')
  }

  return body
}

async function validate(db, resource, input) {
  const description = textField(
    input.description ?? '',
    'description',
    2000,
  )

  if (resource === 'projects') {
    return {
      name: textField(input.name, 'name', 100, true),
      description,
    }
  }

  const title = textField(input.title, 'title', 150, true)
  const status = input.status ?? 'todo'
  const priority = input.priority ?? 'medium'
  const projectId = input.projectId ?? null
  const dueDate = validateDate(input.dueDate)

  if (!statuses.includes(status)) {
    throw new ApiError(400, 'Invalid status')
  }

  if (!priorities.includes(priority)) {
    throw new ApiError(400, 'Invalid priority')
  }

  if (projectId !== null) {
    if (typeof projectId !== 'string' || !projectId.trim()) {
      throw new ApiError(400, 'Invalid projectId')
    }

    const project = await db
      .prepare('SELECT id FROM projects WHERE id = ?')
      .bind(projectId)
      .first()

    if (!project) {
      throw new ApiError(400, 'Project not found')
    }
  }

  return {
    title,
    description,
    status,
    priority,
    projectId,
    dueDate,
  }
}

function integerParameter(params, name, min, max) {
  const value = params.get(name)

  if (value === null) {
    return null
  }

  if (!/^\d+$/.test(value)) {
    throw new ApiError(400, `Invalid ${name}`)
  }

  const number = Number(value)

  if (
    !Number.isSafeInteger(number) ||
    number < min ||
    number > max
  ) {
    throw new ApiError(400, `Invalid ${name}`)
  }

  return number
}

// Екрануємо спеціальні символи LIKE, щоб % та _
// у пошуковому тексті сприймалися як звичайні символи.
function escapeLike(value) {
  return value
    .replace(/!/g, '!!')
    .replace(/%/g, '!%')
    .replace(/_/g, '!_')
}

async function listRecords(request, db, resource, json) {
  const params = new URL(request.url).searchParams
  const conditions = []
  const values = []

  if (resource === 'tasks') {
    const status = params.get('status')

    if (status !== null) {
      if (!statuses.includes(status)) {
        throw new ApiError(400, 'Invalid status')
      }

      conditions.push('status = ?')
      values.push(status)
    }

    const query = params.get('q')

    if (query !== null) {
      if (query.length > 150) {
        throw new ApiError(400, 'Invalid search query')
      }

      if (query.trim()) {
        conditions.push("title LIKE ? ESCAPE '!'")
        values.push(`%${escapeLike(query.trim())}%`)
      }
    }
  }

  const limit = integerParameter(params, 'limit', 1, 100)
  const offset = integerParameter(
    params,
    'offset',
    0,
    2147483647,
  )

  let sql = `SELECT * FROM ${resource}`

  if (conditions.length) {
    sql += ` WHERE ${conditions.join(' AND ')}`
  }

  sql += ' ORDER BY createdAt DESC, id DESC'

  if (limit !== null) {
    sql += ' LIMIT ?'
    values.push(limit)

    if (offset !== null) {
      sql += ' OFFSET ?'
      values.push(offset)
    }
  } else if (offset !== null) {
    sql += ' LIMIT -1 OFFSET ?'
    values.push(offset)
  }

  const statement = db.prepare(sql)
  const result = values.length
    ? await statement.bind(...values).all()
    : await statement.all()

  return json({ data: result.results })
}

async function getStatistics(db, json) {
  const result = await db
    .prepare(
      `SELECT status, COUNT(*) AS count
       FROM tasks
       GROUP BY status`,
    )
    .all()

  const statistics = {
    todo: 0,
    in_progress: 0,
    done: 0,
  }

  for (const row of result.results) {
    if (statuses.includes(row.status)) {
      statistics[row.status] = row.count
    }
  }

  return json({ data: statistics })
}

async function crud(request, db, resource, id, json) {
  const fields = resources[resource]
  const method = request.method

  if (method === 'GET' && !id) {
    return listRecords(request, db, resource, json)
  }

  if (method === 'GET' && id) {
    const row = await db
      .prepare(`SELECT * FROM ${resource} WHERE id = ?`)
      .bind(id)
      .first()

    if (!row) {
      throw new ApiError(404, 'Not found')
    }

    return json({ data: row })
  }

  if (method === 'POST' && !id) {
    const body = await validate(
      db,
      resource,
      await readBody(request),
    )

    const now = new Date().toISOString()
    const columns = [
      'id',
      ...fields,
      'createdAt',
      'updatedAt',
    ]

    const values = fields.map((key) => body[key])
    const marks = columns.map(() => '?').join(', ')

    const row = await db
      .prepare(
        `INSERT INTO ${resource} (${columns.join(', ')})
         VALUES (${marks}) RETURNING *`,
      )
      .bind(crypto.randomUUID(), ...values, now, now)
      .first()

    return json({ data: row }, 201)
  }

  if (method === 'PUT' && id) {
    const body = await validate(
      db,
      resource,
      await readBody(request),
    )

    const assignments = fields
      .map((key) => `${key} = ?`)
      .join(', ')

    const row = await db
      .prepare(
        `UPDATE ${resource}
         SET ${assignments}, updatedAt = ?
         WHERE id = ? RETURNING *`,
      )
      .bind(
        ...fields.map((key) => body[key]),
        new Date().toISOString(),
        id,
      )
      .first()

    if (!row) {
      throw new ApiError(404, 'Not found')
    }

    return json({ data: row })
  }

  if (method === 'DELETE' && id) {
    const result = await db
      .prepare(`DELETE FROM ${resource} WHERE id = ?`)
      .bind(id)
      .run()

    if (!result.meta.changes) {
      throw new ApiError(404, 'Not found')
    }

    return new Response(null, {
      status: 204,
      headers: json.headers,
    })
  }

  throw new ApiError(405, 'Method not allowed')
}

export async function handleApi(request, env) {
  const origin = request.headers.get('Origin')

  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  })

  if (origins.has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin)
    headers.set(
      'Access-Control-Allow-Methods',
      'GET, POST, PUT, DELETE, OPTIONS',
    )
    headers.set(
      'Access-Control-Allow-Headers',
      'Content-Type',
    )
  }

  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers,
    })

  json.headers = headers

  try {
    if (origin && !origins.has(origin)) {
      throw new ApiError(403, 'Origin not allowed')
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers,
      })
    }

    const path = new URL(request.url).pathname

    if (path === '/api/health' && request.method === 'GET') {
      await env.DB.prepare('SELECT 1 AS ok').first()

      return json({
        status: 'ok',
        database: 'connected',
      })
    }

    if (path === '/api/statistics') {
      if (request.method !== 'GET') {
        throw new ApiError(405, 'Method not allowed')
      }

      return getStatistics(env.DB, json)
    }

    const match =
      /^\/api\/(projects|tasks)(?:\/([^/]+))?\/?$/.exec(path)

    if (!match) {
      throw new ApiError(404, 'Route not found')
    }

    return await crud(
      request,
      env.DB,
      match[1],
      match[2],
      json,
    )
  } catch (error) {
    if (error instanceof ApiError) {
      return json({ error: error.message }, error.status)
    }

    console.error(error)

    return json({
      error: 'Internal server error',
    }, 500)
  }
}
