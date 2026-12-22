
import { HttpError } from './http.js';

const MAX_ATTEMPTS = 5;
const WINDOW_SECONDS = 15 * 60;

const now = () => Math.floor(Date.now() / 1000);

// Перевірка, чи не заблоковано вхід
export async function checkLoginLimit(db, email) {
  const row = await db.prepare(
    `SELECT blocked_until
     FROM login_attempts
     WHERE email = ?`
  ).bind(email).first();

  if (row && row.blocked_until > now()) {
    throw new HttpError(
      429,
      'Too many login attempts. Try again later.'
    );
  }
}

// Запис невдалої спроби входу
export async function recordFailedLogin(db, email) {
  const currentTime = now();
  const windowStart = currentTime - WINDOW_SECONDS;

  const row = await db.prepare(
    `INSERT INTO login_attempts
       (email, attempts, first_attempt_at, blocked_until)
     VALUES (?, 1, ?, 0)
     ON CONFLICT(email) DO UPDATE SET
       attempts = CASE
         WHEN login_attempts.first_attempt_at <= ?
           THEN 1
         ELSE login_attempts.attempts + 1
       END,
       first_attempt_at = CASE
         WHEN login_attempts.first_attempt_at <= ?
           THEN ?
         ELSE login_attempts.first_attempt_at
       END,
       blocked_until = CASE
         WHEN login_attempts.first_attempt_at > ?
              AND login_attempts.attempts >= ?
           THEN ?
         ELSE 0
       END
     RETURNING attempts, blocked_until`
  ).bind(
    email,
    currentTime,
    windowStart,
    windowStart,
    currentTime,
    windowStart,
    MAX_ATTEMPTS - 1,
    currentTime + WINDOW_SECONDS
  ).first();

  if (row.blocked_until > currentTime) {
    throw new HttpError(
      429,
      'Too many login attempts. Try again later.'
    );
  }
}

// Очищення лічильника після успішного входу
export async function clearLoginLimit(db, email) {
  await db.prepare(
    `DELETE FROM login_attempts WHERE email = ?`
  ).bind(email).run();
}
