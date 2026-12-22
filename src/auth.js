
import {
  randomBytes,
  scrypt,
  timingSafeEqual,
  createHash,
} from 'node:crypto';
import { promisify } from 'node:util';
import { Buffer } from 'node:buffer';
import { HttpError, body, json } from './http.js';
import {
  checkLoginLimit,
  recordFailedLogin,
  clearLoginLimit,
} from './loginLimit.js';

const derive = promisify(scrypt);

const hashToken = (token) =>
  createHash('sha256').update(token).digest('hex');

const now = () => Math.floor(Date.now() / 1000);

async function key(password, salt) {
  return derive(password, Buffer.from(salt, 'hex'), 32, {
    N: 16384,
    r: 8,
    p: 5,
    maxmem: 64 * 1024 * 1024,
  });
}

function credentials(data) {
  const email =
    typeof data.email === 'string'
      ? data.email.trim().toLowerCase()
      : '';

  const password = data.password;

  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    typeof password !== 'string' ||
    password.length < 12 ||
    password.length > 128
  ) {
    throw new HttpError(400, 'Invalid email or password');
  }

  return { email, password };
}

async function startSession(db, user) {
  const token = randomBytes(32).toString('hex');

  await db
    .prepare('DELETE FROM sessions WHERE expires_at <= ?')
    .bind(now())
    .run();

  await db
    .prepare(
      `INSERT INTO sessions
       (token_hash, user_id, expires_at)
       VALUES (?, ?, ?)`
    )
    .bind(hashToken(token), user.id, now() + 28800)
    .run();

  return {
    token,
    user: {
      id: user.id,
      email: user.email,
    },
  };
}

export async function currentUser(request, db) {
  const token = request.headers
    .get('Authorization')
    ?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];

  if (!token) {
    throw new HttpError(401, 'Unauthorized');
  }

  const user = await db
    .prepare(
      `SELECT u.id, u.email
       FROM sessions s
       JOIN users u ON s.user_id = u.id
       WHERE s.token_hash = ?
       AND s.expires_at > ?`
    )
    .bind(hashToken(token), now())
    .first();

  if (!user) {
    throw new HttpError(401, 'Unauthorized');
  }

  return {
    ...user,
    tokenHash: hashToken(token),
  };
}

export async function authRoute(request, db, path) {
  const method = request.method;

  if (path === '/api/auth/register' && method === 'POST') {
    const { email, password } = credentials(await body(request));

    const salt = randomBytes(16).toString('hex');
    const passwordHash = (await key(password, salt)).toString('hex');

    const user = {
      id: crypto.randomUUID(),
      email,
    };

    const result = await db
      .prepare(
        `INSERT INTO users
         (id, email, password_hash, salt)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(email) DO NOTHING`
      )
      .bind(user.id, email, passwordHash, salt)
      .run();

    if (!result.meta.changes) {
      throw new HttpError(409, 'Email already registered');
    }

    return json(await startSession(db, user), 201);
  }

  if (path === '/api/auth/login' && method === 'POST') {
    const { email, password } = credentials(await body(request));

    // Перевірка кількості невдалих спроб
    await checkLoginLimit(db, email);

    const user = await db
      .prepare('SELECT * FROM users WHERE email = ?')
      .bind(email)
      .first();

    const actual = await key(
      password,
      user?.salt ?? '00'.repeat(16)
    );

    const expected = Buffer.from(
      user?.password_hash ?? '00'.repeat(32),
      'hex'
    );

    if (!timingSafeEqual(actual, expected) || !user) {
      // Зберігаємо невдалу спробу в D1
      await recordFailedLogin(db, email);

      throw new HttpError(401, 'Invalid credentials');
    }

    // Після правильного входу очищаємо лічильник
    await clearLoginLimit(db, email);

    return json(await startSession(db, user));
  }

  if (path === '/api/auth/me' && method === 'GET') {
    const { id, email } = await currentUser(request, db);

    return json({ id, email });
  }

  if (path === '/api/auth/logout' && method === 'POST') {
    const { tokenHash } = await currentUser(request, db);

    await db
      .prepare('DELETE FROM sessions WHERE token_hash = ?')
      .bind(tokenHash)
      .run();

    return json({ ok: true });
  }

  throw new HttpError(404, 'Not found');
}
