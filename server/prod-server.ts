import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import {
  deleteSession,
  fetchCaptcha,
  fetchEnrolledCourses,
  fetchLocateDate,
  fetchSelectionData,
  getSession,
  loginJwch,
} from './jwch-client';

const PORT = Number(process.env.PORT || 3980);
const HOST = process.env.HOST || '127.0.0.1';
const RAW_BASE = process.env.BASE_PATH || '/fzu-course';
const BASE_PATH = RAW_BASE === '/' ? '' : RAW_BASE.replace(/\/$/, '');
const DIST_DIR = path.resolve(process.cwd(), 'dist');
const SESSION_COOKIE = 'jwch_helper_sid';
const COOKIE_PATH = BASE_PATH || '/';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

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
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(data));
}

function isSecureRequest(req: IncomingMessage): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return proto === 'https' || process.env.COOKIE_SECURE === '1';
}

function setSessionCookie(req: IncomingMessage, res: ServerResponse, value: string, maxAge: number) {
  const secure = isSecureRequest(req) ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE}=${encodeURIComponent(value)}; Path=${COOKIE_PATH}; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`,
  );
}

async function handleApi(req: IncomingMessage, res: ServerResponse, apiPath: string, url: URL) {
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies[SESSION_COOKIE];

  try {
    if (apiPath === '/api/jwch/locate-date' && req.method === 'GET') {
      const data = await fetchLocateDate();
      return sendJson(res, 200, { ok: true, data });
    }

    if (apiPath === '/api/jwch/captcha' && req.method === 'GET') {
      const data = await fetchCaptcha();
      return sendJson(res, 200, { ok: true, data });
    }

    if (apiPath === '/api/jwch/login' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const session = await loginJwch({
        studentId: String(body.studentId || ''),
        password: String(body.password || ''),
        captcha: body.captcha ? String(body.captcha) : undefined,
        captchaToken: body.captchaToken ? String(body.captchaToken) : undefined,
      });
      setSessionCookie(req, res, session.sid, 604800);
      return sendJson(res, 200, {
        ok: true,
        data: { studentId: session.studentId, profile: session.profile ?? null },
      });
    }

    if (apiPath === '/api/jwch/logout' && req.method === 'POST') {
      deleteSession(sid);
      setSessionCookie(req, res, '', 0);
      return sendJson(res, 200, { ok: true });
    }

    if (apiPath === '/api/jwch/session' && req.method === 'GET') {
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
      return sendJson(res, 401, { ok: false, error: '未登录或会话已过期，请重新登录教务处' });
    }

    if (apiPath === '/api/jwch/courses' && req.method === 'GET') {
      const term = url.searchParams.get('term') || undefined;
      const data = await fetchEnrolledCourses(session, term);
      return sendJson(res, 200, { ok: true, data });
    }

    if (apiPath === '/api/jwch/selection' && req.method === 'GET') {
      const data = await fetchSelectionData(session);
      return sendJson(res, 200, { ok: true, data });
    }

    return sendJson(res, 404, { ok: false, error: '未知接口' });
  } catch (err) {
    const message = err instanceof Error ? err.message : '服务内部错误';
    if (message === 'SESSION_EXPIRED') {
      deleteSession(sid);
      setSessionCookie(req, res, '', 0);
      return sendJson(res, 401, { ok: false, error: '教务处会话已过期，请重新登录' });
    }
    return sendJson(res, 500, { ok: false, error: message });
  }
}

function serveStatic(res: ServerResponse, relPath: string) {
  const safePath = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
  let filePath = path.join(DIST_DIR, safePath);

  if (!filePath.startsWith(DIST_DIR)) {
    res.statusCode = 403;
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    // SPA fallback to index.html for non-asset paths
    if (!path.extname(safePath)) {
      filePath = path.join(DIST_DIR, 'index.html');
    } else {
      res.statusCode = 404;
      res.end('Not Found');
      return;
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  res.statusCode = 200;
  res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
  if (ext === '.html') {
    res.setHeader('Cache-Control', 'no-cache');
  } else if (safePath.startsWith('assets')) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  }
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  let pathname = decodeURIComponent(url.pathname);

  // Redirect /fzu-course -> /fzu-course/
  if (BASE_PATH && pathname === BASE_PATH) {
    res.statusCode = 301;
    res.setHeader('Location', `${BASE_PATH}/${url.search}`);
    res.end();
    return;
  }

  // Strip base path if present (supports reverse proxies that either keep or strip prefix)
  let relPath = pathname;
  if (BASE_PATH && pathname.startsWith(`${BASE_PATH}/`)) {
    relPath = pathname.slice(BASE_PATH.length);
  } else if (BASE_PATH && !pathname.startsWith('/api/')) {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }

  if (relPath.startsWith('/api/jwch/')) {
    await handleApi(req, res, relPath, url);
    return;
  }

  serveStatic(res, relPath === '/' ? 'index.html' : relPath.replace(/^\/+/, ''));
});

server.listen(PORT, HOST, () => {
  console.log(`fzu-course server listening on http://${HOST}:${PORT}${BASE_PATH || '/'}`);
});
