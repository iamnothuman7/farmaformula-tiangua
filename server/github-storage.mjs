import { createHash } from 'node:crypto';
import { defaults } from './content.mjs';
import { HttpError } from './http.mjs';
import { maximumImageBytes } from './images.mjs';

const defaultSnapshot = { revision: 0, settings: defaults, products: [] };
const snapshotPath = 'site.json';
const api = 'https://api.github.com';
const apiVersion = '2022-11-28';
const jsonMediaType = 'application/vnd.github+json';
const rawMediaType = 'application/vnd.github.raw+json';
const maxSnapshotBytes = 960_000;
const cacheDuration = 60_000;
const maximumImageCacheBytes = 16 * 1024 * 1024;

function unavailable() {
  return new HttpError(503, 'O armazenamento do site está indisponível. Tente novamente em instantes.');
}

function conflict() {
  return new HttpError(409, 'Outra versão foi salva primeiro. Recarregue o conteúdo antes de salvar novamente.');
}

function discard(response) {
  void response.body?.cancel().catch(() => {});
}

export function openGitHubStore(repository, token, fetcher = fetch) {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/.test(repository) ||
    !/^github_pat_[A-Za-z0-9_]+$/.test(token)) {
    throw new Error('Configure GITHUB_DATA_REPOSITORY e um token fine-grained em GITHUB_DATA_TOKEN.');
  }

  const repoPath = `/repos/${repository.split('/').map(encodeURIComponent).join('/')}`;
  let privateUntil = 0;
  let verification;
  let snapshot;
  let refreshing;
  let generation = 0;
  let pendingWrite = Promise.resolve();
  const imageCache = new Map();
  let imageCacheBytes = 0;

  async function request(endpoint, { method = 'GET', accept = jsonMediaType, data } = {}) {
    try {
      return await fetcher(api + endpoint, {
        method,
        headers: {
          Accept: accept,
          Authorization: `Bearer ${token}`,
          'User-Agent': 'farmaformula-tiangua',
          'X-GitHub-Api-Version': apiVersion,
          ...(data ? { 'Content-Type': 'application/json' } : {}),
        },
        body: data ? JSON.stringify(data) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw unavailable();
    }
  }

  async function parse(response) {
    try {
      return await response.json();
    } catch {
      throw unavailable();
    }
  }

  function ensurePrivate() {
    if (privateUntil > Date.now()) return Promise.resolve();
    verification ??= (async () => {
      const response = await request(repoPath);
      if (!response.ok) {
        discard(response);
        throw unavailable();
      }
      if ((await parse(response)).private !== true) throw unavailable();
      privateUntil = Date.now() + cacheDuration;
    })().finally(() => { verification = null; });
    return verification;
  }

  function pathFor(path) {
    return `${repoPath}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
  }

  async function getFile(path, accept) {
    await ensurePrivate();
    return request(`${pathFor(path)}?ref=main`, { accept });
  }

  async function load() {
    const response = await getFile(snapshotPath);
    if (response.status === 404) {
      discard(response);
      privateUntil = 0;
      await ensurePrivate();
      return { sha: null, value: defaultSnapshot };
    }
    if (!response.ok) {
      discard(response);
      throw unavailable();
    }
    const file = await parse(response);
    if (file.type !== 'file' || file.encoding !== 'base64' || typeof file.content !== 'string' ||
      !/^[a-f0-9]{40}$/.test(file.sha ?? '')) throw unavailable();
    try {
      const value = JSON.parse(Buffer.from(file.content, 'base64').toString('utf8'));
      if (!Number.isSafeInteger(value.revision) || value.revision < 0 ||
        !value.settings || typeof value.settings !== 'object' || !Array.isArray(value.products)) {
        throw unavailable();
      }
      return { sha: file.sha, value };
    } catch {
      throw unavailable();
    }
  }

  function remember(value) {
    snapshot = { value, until: Date.now() + cacheDuration };
  }

  function read({ fresh = false } = {}) {
    if (fresh) return load().then(({ value }) => value);
    if (snapshot?.until > Date.now()) return Promise.resolve(snapshot.value);
    if (refreshing) return refreshing;
    const startedAt = generation;
    refreshing = load().then(({ value }) => {
      if (generation === startedAt) {
        remember(value);
        return value;
      }
      return snapshot.value;
    }).finally(() => { refreshing = null; });
    return refreshing;
  }

  function serialize(operation) {
    const next = pendingWrite.then(operation);
    pendingWrite = next.catch(() => {});
    return next;
  }

  function rememberImage(url, bytes) {
    if (imageCache.has(url)) return;
    while (imageCache.size >= 80 || imageCacheBytes + bytes.length > maximumImageCacheBytes) {
      const oldest = imageCache.keys().next().value;
      imageCacheBytes -= imageCache.get(oldest).length;
      imageCache.delete(oldest);
    }
    imageCache.set(url, bytes);
    imageCacheBytes += bytes.length;
  }

  async function readImage(url) {
    if (imageCache.has(url)) return imageCache.get(url);
    const response = await getFile(url.slice(1), rawMediaType);
    if (response.status === 404) {
      discard(response);
      return null;
    }
    if (!response.ok || Number(response.headers.get('content-length')) > maximumImageBytes) {
      discard(response);
      throw unavailable();
    }
    const reader = response.body?.getReader();
    if (!reader) throw unavailable();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > maximumImageBytes) {
          await reader.cancel();
          throw unavailable();
        }
        chunks.push(value);
      }
    } catch {
      throw unavailable();
    }
    const bytes = Buffer.concat(chunks, size);
    const digest = createHash('sha256').update(bytes).digest('hex');
    if (url.slice('/media/'.length).split('.')[0] !== digest) throw unavailable();
    rememberImage(url, bytes);
    return bytes;
  }

  return {
    read,
    readImage,
    write({ revision, settings, products }) {
      return serialize(async () => {
        const prior = await load();
        if (prior.value.revision !== revision) throw conflict();
        const value = { revision: revision + 1, settings, products };
        const bytes = Buffer.from(JSON.stringify(value), 'utf8');
        if (bytes.length > maxSnapshotBytes) throw new HttpError(413, 'O catálogo excede o tamanho permitido.');

        const response = await request(pathFor(snapshotPath), {
          method: 'PUT',
          data: {
            branch: 'main',
            message: 'Atualizar conteúdo do site',
            content: bytes.toString('base64'),
            ...(prior.sha ? { sha: prior.sha } : {}),
          },
        });
        discard(response);
        if (response.status === 409 || response.status === 422) throw conflict();
        if (!response.ok) throw unavailable();
        generation += 1;
        remember(value);
        return value;
      });
    },
    writeImage(url, bytes) {
      return serialize(async () => {
        if (await readImage(url)) return;
        const response = await request(pathFor(url.slice(1)), {
          method: 'PUT',
          data: { branch: 'main', message: 'Adicionar foto de catálogo', content: bytes.toString('base64') },
        });
        discard(response);
        if (!response.ok && !([409, 422].includes(response.status) && await readImage(url))) {
          throw unavailable();
        }
        rememberImage(url, bytes);
      });
    },
  };
}
