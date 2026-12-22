
import { HttpError, json, body, text } from './http.js';

const statuses = ['todo', 'in_progress', 'done'];
const priorities = ['low', 'medium', 'high'];

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function choice(value, allowed) {
  if (!allowed.includes(value)) {
    throw new HttpError(400, 'Invalid value');
  }

  return value;
}

function optionalText(value, max) {
  return text(value ?? '', max, false);
}

function validateDueDate(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, 'Invalid due date');
  }

  const date = new Date(`${value}T00:00:00Z`);

  if (
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new HttpError(400, 'Invalid due date');
  }

  return value;
}

async function projectValues(data) {
  return {
    name: text(data.name, 120),
    description: optionalText(data.description, 2000),
  };
}

async function taskValues(db, data, ownerId) {
  const projectId = data.projectId ?? null;

  if (projectId !== null) {
    if (typeof projectId !== 'string' ||
        !uuidPattern.test(projectId)) {
      throw new HttpError(400, 'Invalid project');
    }

    const project = await db.prepare(
      `SELECT id FROM projects
       WHERE id = ? AND owner_id = ?`
    ).bind(projectId, ownerId).first();

    if (!project) {
      throw new HttpError(404, 'Project not found');
    }
  }

  return {
    title: text(data.title, 160),
    description: optionalText(data.description, 2000),
    status: choice(data.status ?? 'todo', statuses),
    priority: choice(data.priority ?? 'medium', priorities),
    projectId,
    dueDate: validateDueDate(data.dueDate),
  };
}

async function getOwnedRecord(db, table, id, ownerId) {
  const row = await db.prepare(
    `SELECT * FROM ${table}
     WHERE id = ? AND owner_id = ?`
  ).bind(id, ownerId).first();

  if (!row) {
    throw new HttpError(404, 'Not found');
  }

  return row;
}

export async function resourceRoute(request, db, path, ownerId) {
  const match = path.match(
    /^\/api\/(tasks|projects)(?:\/([^/]+))?$/
  );

  if (!match) {
    throw new HttpError(404, 'Not found');
  }

  const table = match[1];
  const id = match[2] ?? null;
  const method = request.method;

  if (id !== null && !uuidPattern.test(id)) {
    throw new HttpError(400, 'Invalid id');
  }

  // Перегляд списку тільки власних записів
  if (method === 'GET' && id === null) {
    const { results } = await db.prepare(
      `SELECT * FROM ${table}
       WHERE owner_id = ?
       ORDER BY createdAt DESC`
    ).bind(ownerId).all();

    return json(results);
  }

  // Перегляд одного власного запису
  if (method === 'GET' && id !== null) {
    const row = await getOwnedRecord(
      db, table, id, ownerId
    );

    return json(row);
  }

  // Створення нового проєкту або завдання
  if (method === 'POST' && id === null) {
    const data = await body(request);
    const newId = crypto.randomUUID();
    const now = new Date().toISOString();

    if (table === 'projects') {
      const values = await projectValues(data);

      const row = await db.prepare(
        `INSERT INTO projects
         (id, name, description, createdAt, updatedAt, owner_id)
         VALUES (?, ?, ?, ?, ?, ?)
         RETURNING *`
      ).bind(
        newId,
        values.name,
        values.description,
        now,
        now,
        ownerId
      ).first();

      return json(row, 201);
    }

    const values = await taskValues(db, data, ownerId);

    const row = await db.prepare(
      `INSERT INTO tasks
       (id, title, description, status, priority,
        projectId, createdAt, updatedAt, dueDate, owner_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING *`
    ).bind(
      newId,
      values.title,
      values.description,
      values.status,
      values.priority,
      values.projectId,
      now,
      now,
      values.dueDate,
      ownerId
    ).first();

    return json(row, 201);
  }

  // Редагування тільки власного запису
  if (method === 'PUT' && id !== null) {
    await getOwnedRecord(db, table, id, ownerId);

    const data = await body(request);
    const now = new Date().toISOString();

    if (table === 'projects') {
      const values = await projectValues(data);

      const row = await db.prepare(
        `UPDATE projects
         SET name = ?, description = ?, updatedAt = ?
         WHERE id = ? AND owner_id = ?
         RETURNING *`
      ).bind(
        values.name,
        values.description,
        now,
        id,
        ownerId
      ).first();

      if (!row) {
        throw new HttpError(404, 'Not found');
      }

      return json(row);
    }

    const values = await taskValues(db, data, ownerId);

    const row = await db.prepare(
      `UPDATE tasks
       SET title = ?, description = ?, status = ?,
           priority = ?, projectId = ?, dueDate = ?,
           updatedAt = ?
       WHERE id = ? AND owner_id = ?
       RETURNING *`
    ).bind(
      values.title,
      values.description,
      values.status,
      values.priority,
      values.projectId,
      values.dueDate,
      now,
      id,
      ownerId
    ).first();

    if (!row) {
      throw new HttpError(404, 'Not found');
    }

    return json(row);
  }

  // Видалення тільки власного запису
  if (method === 'DELETE' && id !== null) {
    if (table === 'projects') {
      const task = await db.prepare(
        `SELECT id FROM tasks
         WHERE projectId = ? AND owner_id = ?
         LIMIT 1`
      ).bind(id, ownerId).first();

      if (task) {
        throw new HttpError(409, 'Project is not empty');
      }
    }

    const result = await db.prepare(
      `DELETE FROM ${table}
       WHERE id = ? AND owner_id = ?`
    ).bind(id, ownerId).run();

    if (!result.meta.changes) {
      throw new HttpError(404, 'Not found');
    }

    return json({ ok: true });
  }

  throw new HttpError(405, 'Method not allowed');
}
