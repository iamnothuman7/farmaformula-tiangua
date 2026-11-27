import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { HttpError } from './http.mjs';

const idleLimit = 30 * 60 * 1000;
const sessionLimit = 8 * 60 * 60 * 1000;
const loginWindow = 15 * 60 * 1000;
const writeWindow = 60 * 1000;
const maximumSessions = 256;

function configuredOrigin(value) {
  if (!value) return null;
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
    url.pathname !== '/' || url.search || url.hash) {
    throw new Error('PUBLIC_ORIGIN e RENDER_EXTERNAL_URL precisam indicar somente a origem pública.');
  }
  return url.origin;
}

function rateLimit(entries, key, now, maximum, windowLength) {
  let entry = entries.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + windowLength };
    entries.set(key, entry);
  }
  if (entry.count >= maximum) {
    throw new HttpError(429, 'Muitas solicitações. Aguarde alguns minutos e tente de novo.');
  }
  entry.count += 1;
}

export function createAdminAuth({ onRender, secure, hasStorage }) {
  const password = process.env.ADMIN_PASSWORD ?? '';
  const configured = hasStorage && password.trim().length >= 16 && password.length <= 512;
  const passwordHash = configured ? createHash('sha256').update(password).digest() : null;
  const publicOrigins = new Set([
    configuredOrigin(process.env.PUBLIC_ORIGIN),
    configuredOrigin(process.env.RENDER_EXTERNAL_URL),
  ].filter(Boolean));
  const cookieName = secure ? '__Host-farmaformula_admin' : 'farmaformula_admin';
  const sessions = new Map();
  const logins = new Map();
  const writes = new Map();
  let nextCleanup = 0;

  function cleanup(now) {
    if (now < nextCleanup) return;
    nextCleanup = now + 60 * 1000;
    for (const [token, session] of sessions) {
      if (session.idleUntil <= now || session.expiresAt <= now) sessions.delete(token);
    }
    for (const entries of [logins, writes]) {
      for (const [key, entry] of entries) {
        if (entry.resetAt <= now) entries.delete(key);
      }
    }
  }

  function cookieToken(request) {
    const cookie = request.headers.cookie?.split(';').find((part) => part.trim().startsWith(`${cookieName}=`));
    const token = cookie?.trim().slice(cookieName.length + 1);
    return /^[A-Za-z0-9_-]{43}$/.test(token ?? '') ? token : null;
  }

  function session(request) {
    const now = Date.now();
    cleanup(now);
    const token = cookieToken(request);
    const entry = sessions.get(token);
    if (!entry) return null;
    if (entry.idleUntil <= now || entry.expiresAt <= now) {
      sessions.delete(token);
      return null;
    }
    entry.idleUntil = Math.min(now + idleLimit, entry.expiresAt);
    return token;
  }

  function setCookie(response, token, seconds) {
    const secureFlag = secure ? '; Secure' : '';
    response.setHeader('Set-Cookie', `${cookieName}=${token}; Max-Age=${seconds}; Path=/; HttpOnly; SameSite=Strict${secureFlag}`);
  }

  function clearSession(request, response) {
    const token = cookieToken(request);
    if (token) {
      sessions.delete(token);
      writes.delete(token);
    }
    setCookie(response, '', 0);
  }

  function requestAddress(request) {
    if (onRender) {
      const address = request.headers['x-forwarded-for']?.split(',').at(-1)?.trim();
      if (isIP(address ?? '')) return address;
    }
    return request.socket.remoteAddress ?? 'unknown';
  }

  return {
    configured,
    session,
    clearSession,
    requireConfigured() {
      if (!configured) throw new HttpError(503, 'O acesso administrativo precisa ser configurado no servidor.');
    },
    requireOrigin(request) {
      if (publicOrigins.has(request.headers.origin)) return;
      if (!secure) {
        const port = request.socket.localPort;
        const suffix = port === 80 ? '' : `:${port}`;
        if ([`http://localhost${suffix}`, `http://127.0.0.1${suffix}`, `http://[::1]${suffix}`]
          .includes(request.headers.origin)) return;
      }
      throw new HttpError(403, 'Abra o painel pelo endereço oficial do site para continuar.');
    },
    beforeLogin(request) {
      const now = Date.now();
      cleanup(now);
      rateLimit(logins, requestAddress(request), now, 8, loginWindow);
      rateLimit(logins, 'all', now, 60, loginWindow);
    },
    login(request, response, attempt) {
      if (typeof attempt !== 'string' || attempt.length > 512 ||
        !timingSafeEqual(createHash('sha256').update(attempt).digest(), passwordHash)) {
        throw new HttpError(401, 'Senha incorreta.');
      }

      const previousToken = cookieToken(request);
      if (previousToken) {
        sessions.delete(previousToken);
        writes.delete(previousToken);
      }
      if (sessions.size >= maximumSessions) sessions.delete(sessions.keys().next().value);
      const token = randomBytes(32).toString('base64url');
      const now = Date.now();
      sessions.set(token, { idleUntil: now + idleLimit, expiresAt: now + sessionLimit });
      setCookie(response, token, sessionLimit / 1000);
    },
    requireSession(request) {
      const token = session(request);
      if (!token) throw new HttpError(401, 'Acesse o painel novamente para continuar.');
      return token;
    },
    beforeWrite(token) {
      rateLimit(writes, token, Date.now(), 40, writeWindow);
    },
  };
}
