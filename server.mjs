import { createReadStream, mkdirSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createAdminAuth } from './server/authorization.mjs';
import { assetPath, defaults, isPublicProduct, mediaPath, normalizeSnapshot, openContentStore } from './server/content.mjs';
import { openGitHubStore } from './server/github-storage.mjs';
import { openGitHubGitStore } from './server/github-git-storage.mjs';
import { contentType, HttpError, json, readBody, readJson } from './server/http.mjs';
import { imageFormats, maximumImageBytes, optimizeImage, storeImage } from './server/images.mjs';

const root = fileURLToPath(new URL('./', import.meta.url));
const publicOrigin = 'https://farmaformula-tiangua.onrender.com';
const sharingPath = '/compartilhar';
const currentCover = '/assets/capa-compartilhamento-a0a39890.jpg';
const priorCover = '/assets/capa-compartilhamento.jpg';
const onRender = process.env.RENDER === 'true';
const secure = onRender || process.env.NODE_ENV === 'production';
const {
  GITHUB_DATA_REPOSITORY: repository,
  GITHUB_DATA_TOKEN: repositoryToken,
  GITHUB_DATA_SSH_KEY_B64: repositoryKey,
} = process.env;
let store = null;

if (repository && repositoryToken) {
  store = openGitHubStore(repository, repositoryToken);
} else if (repository && repositoryKey) {
  store = openGitHubGitStore(repository, repositoryKey);
} else if (!onRender) {
  const dataDirectory = process.env.DATA_DIR ? resolve(process.env.DATA_DIR) : join(root, '.local-data');
  const mediaDirectory = join(dataDirectory, 'media');
  mkdirSync(mediaDirectory, { recursive: true, mode: 0o700 });
  store = {
    ...openContentStore(dataDirectory),
    async readImage(url) {
      try {
        return await readFile(join(mediaDirectory, url.slice('/media/'.length)));
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
    writeImage(url, bytes) {
      return storeImage(mediaDirectory, url, bytes);
    },
  };
} else {
  console.warn('O armazenamento GitHub não foi configurado. O site está em exibição e o painel está desativado.');
}

const auth = createAdminAuth({ onRender, secure, hasStorage: Boolean(store) });
const staticPages = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/site.js', 'site.js'],
  ['/product-3d.js', 'product-3d.js'],
  ['/product-poses.js', 'product-poses.js'],
  ['/product-order.js', 'product-order.js'],
  ['/product-sequence.js', 'product-sequence.js'],
  ['/product-sequence-manifest.js', 'product-sequence-manifest.js'],
  ['/styles.css', 'styles.css'],
  ['/assets/tres.module.js', 'assets/tres.module.js'],
  ['/admin/', 'admin/index.html'],
  ['/admin/index.html', 'admin/index.html'],
  ['/admin/admin.css', 'admin/admin.css'],
  ['/admin/admin.js', 'admin/admin.js'],
]);
const mimeTypes = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.avif', 'image/avif'],
  ['.gif', 'image/gif'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'],
  ['.woff2', 'font/woff2'],
]);
const csp = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "media-src 'self'",
  "frame-src https://www.openstreetmap.org",
  "base-uri 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

function securityHeaders(response) {
  response.setHeader('Content-Security-Policy', csp);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.setHeader('X-Frame-Options', 'DENY');
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (secure) response.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

function requireMethods(request, response, allowed) {
  if (allowed.includes(request.method)) return;
  response.setHeader('Allow', allowed.join(', '));
  throw new HttpError(405, 'Método inválido para este endereço.');
}

async function publicContent() {
  const { settings, products } = await store?.read() ?? { settings: defaults, products: [] };
  return {
    settings,
    products: products
      .filter(isPublicProduct)
      .map(({ id, name, brand, category, size, description, image, status }) =>
        ({ id, name, brand, category, size, description, image, status })),
  };
}

async function adminSession(request, response) {
  requireMethods(request, response, ['GET', 'POST', 'DELETE']);
  if (request.method === 'GET') {
    json(response, 200, { authenticated: Boolean(auth.session(request)), configured: auth.configured });
    return;
  }

  auth.requireOrigin(request);
  if (request.method === 'DELETE') {
    auth.clearSession(request, response);
    json(response, 200, { authenticated: false, configured: auth.configured });
    return;
  }

  auth.requireConfigured();
  auth.beforeLogin(request);
  const { password } = await readJson(request, 4 * 1024);
  auth.login(request, response, password);
  json(response, 200, { authenticated: true, configured: true });
}

async function adminContent(request, response) {
  requireMethods(request, response, ['GET', 'PUT']);
  auth.requireConfigured();
  const token = auth.requireSession(request);
  if (request.method === 'GET') {
    json(response, 200, await store.read({ fresh: true }));
    return;
  }

  auth.requireOrigin(request);
  auth.beforeWrite(token);
  const input = await readJson(request, 2 * 1024 * 1024);
  auth.requireSession(request);
  const snapshot = normalizeSnapshot(input, root);
  const current = await store.read({ fresh: true });
  if (current.revision !== snapshot.revision) {
    throw new HttpError(409, 'Outra versão foi salva primeiro. Recarregue o conteúdo antes de salvar novamente.');
  }
  const usedImages = new Set(current.products.map(({ image }) => image));
  const newImages = new Set(snapshot.products.map(({ image }) => image)
    .filter((image) => mediaPath.test(image) && !usedImages.has(image)));
  for (const url of newImages) {
    if (!await store.readImage(url)) throw new HttpError(400, 'Uma foto do catálogo não está disponível.');
  }
  auth.requireSession(request);
  json(response, 200, await store.write(snapshot));
}

async function adminImage(request, response) {
  requireMethods(request, response, ['POST']);
  auth.requireConfigured();
  const token = auth.requireSession(request);
  auth.requireOrigin(request);
  auth.beforeWrite(token);
  const format = imageFormats.get(contentType(request));
  if (!format) throw new HttpError(415, 'Selecione uma imagem JPEG, PNG ou WebP.');
  const input = await readBody(request, maximumImageBytes);
  auth.requireSession(request);
  const { url, bytes } = await optimizeImage(input, format);
  auth.requireSession(request);
  await store.writeImage(url, bytes);
  json(response, 201, { url });
}

async function serveFile(request, response, file, cache) {
  const info = await stat(file).catch((error) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  });
  if (!info?.isFile()) throw new HttpError(404, 'Página ou arquivo não encontrado.');
  const etag = `"${info.size.toString(16)}-${Math.trunc(info.mtimeMs).toString(16)}"`;
  response.setHeader('Cache-Control', cache);
  response.setHeader('ETag', etag);
  if (cache !== 'no-store' && request.headers['if-none-match'] === etag) {
    response.writeHead(304).end();
    return;
  }

  response.writeHead(200, {
    'Content-Type': mimeTypes.get(extname(file).toLowerCase()),
    'Content-Length': info.size,
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }
  await pipeline(createReadStream(file), response);
}

async function shareHomepage(request, response) {
  const shareUrl = publicOrigin + sharingPath;
  const page = await readFile(join(root, 'index.html'), 'utf8');
  const html = page
    .replace('rel="canonical" href="' + publicOrigin + '/"', 'rel="canonical" href="' + shareUrl + '"')
    .replace('property="og:url" content="' + publicOrigin + '/"', 'property="og:url" content="' + shareUrl + '"');

  response.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(html),
    'Cache-Control': 'no-cache',
  }).end(request.method === 'HEAD' ? undefined : html);
}

async function route(request, response, url) {
  if (url === sharingPath) {
    requireMethods(request, response, ['GET', 'HEAD']);
    return shareHomepage(request, response);
  }
  if (url === sharingPath + '/') {
    requireMethods(request, response, ['GET', 'HEAD']);
    response.writeHead(308, { Location: sharingPath }).end();
    return;
  }
  if (url === currentCover || url === priorCover) {
    requireMethods(request, response, ['GET', 'HEAD']);
    response.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    const cache = url === currentCover ? 'public, max-age=31536000, immutable' : 'public, max-age=300';
    return serveFile(request, response, join(root, currentCover.slice(1)), cache);
  }
  if (url === '/healthz') {
    requireMethods(request, response, ['GET', 'HEAD']);
    json(response, 200, { status: 'ok' });
    return;
  }
  if (url === '/api/site') {
    requireMethods(request, response, ['GET']);
    json(response, 200, await publicContent());
    return;
  }
  if (url === '/api/admin/session') return adminSession(request, response);
  if (url === '/api/admin/content') return adminContent(request, response);
  if (url === '/api/admin/images') return adminImage(request, response);

  if (url.startsWith('/admin/') || url === '/admin') {
    response.setHeader('X-Robots-Tag', 'noindex, nofollow');
    response.setHeader('Referrer-Policy', 'no-referrer');
  }
  if (url === '/admin') {
    requireMethods(request, response, ['GET', 'HEAD']);
    response.writeHead(308, { Location: '/admin/', 'Cache-Control': 'no-store' }).end();
    return;
  }
  if (staticPages.has(url)) {
    requireMethods(request, response, ['GET', 'HEAD']);
    return serveFile(request, response, join(root, staticPages.get(url)), url.startsWith('/admin') ? 'no-store' : 'no-cache');
  }
  if (assetPath.test(url)) {
    requireMethods(request, response, ['GET', 'HEAD']);
    return serveFile(request, response, join(root, url.slice(1)), 'public, max-age=86400');
  }
  if (store && mediaPath.test(url)) {
    requireMethods(request, response, ['GET', 'HEAD']);
    const { products } = await store.read();
    const visible = products.some((product) => isPublicProduct(product) && product.image === url);
    if (!visible && !auth.session(request)) throw new HttpError(404, 'Página ou arquivo não encontrado.');
    const cache = visible ? 'public, no-cache' : 'no-store';
    const etag = `"${url.slice('/media/'.length)}"`;
    if (visible && request.headers['if-none-match'] === etag) {
      response.writeHead(304, { 'Cache-Control': cache, ETag: etag }).end();
      return;
    }
    const bytes = await store.readImage(url);
    if (!bytes) throw new HttpError(404, 'Página ou arquivo não encontrado.');
    response.writeHead(200, {
      'Cache-Control': cache,
      'Content-Type': mimeTypes.get(extname(url)),
      'Content-Length': bytes.length,
      'ETag': etag,
    }).end(request.method === 'HEAD' ? undefined : bytes);
    return;
  }
  throw new HttpError(404, 'Página ou arquivo não encontrado.');
}

const server = createServer({ requestTimeout: 20_000, headersTimeout: 10_000 }, async (request, response) => {
  securityHeaders(response);
  try {
    const { pathname } = new URL(request.url, 'http://localhost');
    await route(request, response, pathname);
  } catch (error) {
    if (response.headersSent) {
      response.destroy();
      return;
    }
    if (!(error instanceof HttpError)) console.error(error);
    json(response, error.status ?? 500, {
      error: error instanceof HttpError ? error.message : 'Não foi possível completar a solicitação.',
    });
  }
});
server.maxHeadersCount = 64;
server.listen(Number(process.env.PORT ?? 4173), '0.0.0.0', () => {
  console.log(`Farmafórmula Tianguá disponível na porta ${server.address().port}.`);
});
