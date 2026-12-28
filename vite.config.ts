import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import {
  deleteSession,
  fetchCaptcha,
  fetchEnrolledCourses,
  fetchLocateDate,
  fetchSelectionData,
  getSession,
  loginJwch,
} from './server/jwch-client';

const SESSION_COOKIE = 'jwch_helper_sid';

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, data: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function jwchApiPlugin(): Plugin {
  return {
    name: 'jwch-api-proxy',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/api/jwch/')) return next();

        const url = new URL(req.url, 'http://localhost');
        const cookies = parseCookies(req.headers.cookie);
        const sid = cookies[SESSION_COOKIE];

        try {
          if (url.pathname === '/api/jwch/locate-date' && req.method === 'GET') {
            const data = await fetchLocateDate();
            return sendJson(res, 200, { ok: true, data });
          }

          if (url.pathname === '/api/jwch/captcha' && req.method === 'GET') {
            const data = await fetchCaptcha();
            return sendJson(res, 200, { ok: true, data });
          }

          if (url.pathname === '/api/jwch/login' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const session = await loginJwch({
              studentId: String(body.studentId || ''),
              password: String(body.password || ''),
              captcha: body.captcha ? String(body.captcha) : undefined,
              captchaToken: body.captchaToken ? String(body.captchaToken) : undefined,
            });
            res.setHeader(
              'Set-Cookie',
              `${SESSION_COOKIE}=${encodeURIComponent(session.sid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`,
            );
            return sendJson(res, 200, {
              ok: true,
              data: {
                studentId: session.studentId,
                profile: session.profile ?? null,
              },
            });
          }

          if (url.pathname === '/api/jwch/logout' && req.method === 'POST') {
            deleteSession(sid);
            res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
            return sendJson(res, 200, { ok: true });
          }

          if (url.pathname === '/api/jwch/session' && req.method === 'GET') {
            const session = getSession(sid);
            if (!session) return sendJson(res, 200, { ok: true, data: { loggedIn: false } });
            return sendJson(res, 200, {
              ok: true,
              data: {
                loggedIn: true,
                studentId: session.studentId,
                profile: session.profile ?? null,
              },
            });
          }

          const session = getSession(sid);
          if (!session) {
            return sendJson(res, 401, { ok: false, error: '未登录或会话已过期，请重新连接教务处' });
          }

          if (url.pathname === '/api/jwch/courses' && req.method === 'GET') {
            const term = url.searchParams.get('term') || undefined;
            const data = await fetchEnrolledCourses(session, term);
            return sendJson(res, 200, { ok: true, data });
          }

          if (url.pathname === '/api/jwch/selection' && req.method === 'GET') {
            const data = await fetchSelectionData(session);
            return sendJson(res, 200, { ok: true, data });
          }

          return sendJson(res, 404, { ok: false, error: '未知接口' });
        } catch (err) {
          const message = err instanceof Error ? err.message : '服务内部错误';
          if (message === 'SESSION_EXPIRED') {
            deleteSession(sid);
            res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
            return sendJson(res, 401, { ok: false, error: '教务处会话已过期，请重新登录' });
          }
          return sendJson(res, 500, { ok: false, error: message });
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), jwchApiPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    watch: {
      ignored: ['**/.jwch-sessions.json'],
    },
  },
});
