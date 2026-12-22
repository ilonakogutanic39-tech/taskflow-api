
import { HttpError, json } from './http.js';
import { authRoute, currentUser } from './auth.js';
import { resourceRoute } from './resources.js';

const allowedOrigins = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

function addHeaders(response, origin) {
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Vary', 'Origin');

  if (allowedOrigins.has(origin)) {
    response.headers.set('Access-Control-Allow-Origin', origin);
    response.headers.set(
      'Access-Control-Allow-Methods',
      'GET, POST, PUT, DELETE, OPTIONS'
    );
    response.headers.set(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization'
    );
  }

  return response;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin');

    try {
      if (origin && !allowedOrigins.has(origin)) {
        throw new HttpError(403, 'Origin not allowed');
      }

      if (request.method === 'OPTIONS') {
        return addHeaders(
          new Response(null, { status: 204 }),
          origin
        );
      }

      const path = new URL(request.url).pathname;

      if (path === '/api/health' && request.method === 'GET') {
        await env.DB.prepare('SELECT 1 AS ok').first();

        return addHeaders(
          json({
            status: 'ok',
            database: 'connected',
          }),
          origin
        );
      }

      if (path.startsWith('/api/auth/')) {
        const response = await authRoute(
          request,
          env.DB,
          path
        );

        return addHeaders(response, origin);
      }

      if (/^\/api\/(tasks|projects)(?:\/|$)/.test(path)) {
        const user = await currentUser(request, env.DB);

        const response = await resourceRoute(
          request,
          env.DB,
          path,
          user.id
        );

        return addHeaders(response, origin);
      }

      throw new HttpError(404, 'Not found');
    } catch (error) {
      if (error instanceof HttpError) {
        return addHeaders(
          json({ error: error.message }, error.status),
          origin
        );
      }

      console.error('Request failed:', error.name);

      return addHeaders(
        json({ error: 'Internal server error' }, 500),
        origin
      );
    }
  },
};
