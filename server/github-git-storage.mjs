import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaults, mediaPath } from './content.mjs';
import { HttpError } from './http.mjs';
import { maximumImageBytes } from './images.mjs';

const branch = 'refs/heads/main';
const snapshotPath = 'site.json';
const maxSnapshotBytes = 960_000;
const cacheDuration = 60_000;
const hostKey = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl';

function unavailable() {
  return new HttpError(503, 'O armazenamento do site está indisponível. Tente novamente em instantes.');
}

function conflict() {
  return new HttpError(409, 'Outra versão foi salva primeiro. Recarregue o conteúdo antes de salvar novamente.');
}

function gitEnvironment(directory) {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !/^(?:GIT_|GITHUB_DATA_|SSH_AUTH_SOCK$|SSH_AGENT_PID$|ADMIN_PASSWORD$|RENDER_API_KEY$)/i.test(name)));
  return {
    ...inherited,
    GIT_CONFIG_GLOBAL: join(directory, 'empty_config'),
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Farmafórmula Tianguá',
    GIT_COMMITTER_NAME: 'Farmafórmula Tianguá',
    GIT_AUTHOR_EMAIL: 'farmaformula-tiangua@users.noreply.github.com',
    GIT_COMMITTER_EMAIL: 'farmaformula-tiangua@users.noreply.github.com',
    LC_ALL: 'C',
  };
}

function runGit(args, { cwd, env, input, maximum = 16_384, allowFailure = false }) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, {
      cwd, env, timeout: 18_000, maxBuffer: maximum, encoding: 'buffer', windowsHide: true,
    }, (error, stdout, stderr) => {
      if (!error) resolve(stdout);
      else if (allowFailure) resolve(null);
      else {
        const operation = args[0] === '-c' ? args[4] : args[0];
        const detail = stderr?.toString('utf8') ?? '';
        const reason = error.killed ? 'timeout' :
          /Permission denied \(publickey\)/i.test(detail) ? 'ssh-denied' :
          /Host key verification failed/i.test(detail) ? 'host-key' :
          /not found|cannot run ssh/i.test(detail) ? 'command-or-repository-unavailable' :
          /connection|broken pipe/i.test(detail) ? 'connection' : 'command-failed';
        console.warn(`[armazenamento] Git ${operation}: ${reason}`);
        reject(unavailable());
      }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

function gitId(value) {
  const id = value.toString('ascii').trim();
  if (!/^[a-f0-9]{40}$/.test(id)) throw unavailable();
  return id;
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function gitBlobId(bytes) {
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

function mediaDigest(url) {
  if (!mediaPath.test(url)) throw new HttpError(400, 'A foto do catálogo não está disponível.');
  return url.slice('/media/'.length).split('.')[0];
}

export function openGitStore({ remote, prepare = async () => ({}), verify = async () => {} }) {
  let checkout;
  let head;
  let cachedSnapshot;
  let queue = Promise.resolve();

  function serialize(operation) {
    const next = queue.then(operation);
    queue = next.catch(() => {});
    return next;
  }

  async function initialize() {
    const directory = await mkdtemp(join(tmpdir(), 'farmaformula-git-'));
    try {
      await writeFile(join(directory, 'empty_config'), '', { mode: 0o600, flag: 'wx' });
      const env = { ...gitEnvironment(directory), ...await prepare(directory) };
      const repository = join(directory, 'data.git');
      await runGit([
        'clone', '--bare', '--single-branch', '--branch=main', '--depth=1',
        '--filter=blob:none', '--no-tags', '--template=', '--', remote, repository,
      ], { cwd: directory, env });
      checkout = { cwd: repository, env: { ...env, GIT_INDEX_FILE: join(directory, 'index') } };
      process.once('exit', () => {
        try {
          rmSync(directory, { recursive: true, force: true });
        } catch {
          // The temporary checkout will also be discarded when the instance stops.
        }
      });
      return gitId(await command(['rev-parse', '--verify', branch]));
    } catch {
      checkout = null;
      await rm(directory, { recursive: true, force: true }).catch(() => {});
      throw unavailable();
    }
  }

  function command(args, options) {
    return runGit(['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args], { ...checkout, ...options });
  }

  function setHead(id) {
    head = { id, until: Date.now() + cacheDuration };
    return id;
  }

  async function currentHead(fresh = false) {
    if (!fresh && head?.until > Date.now()) return head.id;
    await verify();
    if (!checkout) return setHead(await initialize());
    await command(['fetch', '--depth=1', '--filter=blob:none', '--no-tags', 'origin', branch]);
    return setHead(gitId(await command(['rev-parse', '--verify', 'FETCH_HEAD'])));
  }

  async function fileId(commit, filename) {
    const tree = await command(['ls-tree', '-z', commit, '--', filename]);
    if (!tree.length) return null;
    const entry = tree.toString('utf8').match(/^100(?:644|755) blob ([a-f0-9]{40})\t([^\0]+)\0$/u);
    if (!entry || entry[2] !== filename) throw unavailable();
    return entry[1];
  }

  async function readSnapshot(commit) {
    if (cachedSnapshot?.commit === commit) return cachedSnapshot.value;
    const blob = await fileId(commit, snapshotPath);
    let value = { revision: 0, settings: { ...defaults }, products: [] };
    if (blob) {
      const bytes = await command(['cat-file', 'blob', blob], { maximum: maxSnapshotBytes });
      try {
        value = JSON.parse(bytes.toString('utf8'));
        if (!Number.isSafeInteger(value?.revision) || value.revision < 0 ||
          !value.settings || typeof value.settings !== 'object' || !Array.isArray(value.products)) throw unavailable();
      } catch {
        throw unavailable();
      }
    }
    cachedSnapshot = { commit, value };
    return value;
  }

  async function saveFile(base, filename, bytes, message) {
    const blob = gitId(await command(['hash-object', '-w', '--stdin'], { input: bytes }));
    await command(['read-tree', base]);
    await command(['update-index', '--add', '--cacheinfo', `100644,${blob},${filename}`]);
    const tree = gitId(await command(['write-tree', '--missing-ok']));
    const commit = gitId(await command([
      'commit-tree', tree, '-p', base, '-m', message, '-m', `Operação: ${randomUUID()}`,
    ]));
    const pushed = await command(['push', '--no-force', 'origin', `${commit}:${branch}`], { allowFailure: true });
    if (pushed === null) {
      const remoteHead = await currentHead(true);
      if (remoteHead !== commit) {
        if (remoteHead !== base) throw conflict();
        throw unavailable();
      }
    }
    return setHead(commit);
  }

  return {
    read({ fresh = false } = {}) {
      if (!fresh && head?.until > Date.now() && cachedSnapshot?.commit === head.id) {
        return Promise.resolve(cachedSnapshot.value);
      }
      return serialize(async () => readSnapshot(await currentHead(fresh)));
    },
    write({ revision, settings, products }) {
      return serialize(async () => {
        const parent = await currentHead(true);
        const previous = await readSnapshot(parent);
        if (previous.revision !== revision) throw conflict();
        const value = { revision: revision + 1, settings, products };
        const bytes = Buffer.from(JSON.stringify(value), 'utf8');
        if (bytes.length > maxSnapshotBytes) throw new HttpError(413, 'O catálogo excede o tamanho permitido.');
        const commit = await saveFile(parent, snapshotPath, bytes, 'Atualizar conteúdo do site');
        cachedSnapshot = { commit, value };
        return value;
      });
    },
    readImage(url) {
      return serialize(async () => {
        const digest = mediaDigest(url);
        const commit = await currentHead();
        const blob = await fileId(commit, url.slice(1));
        if (!blob) return null;
        const bytes = await command(['cat-file', 'blob', blob], { maximum: maximumImageBytes });
        if (sha256(bytes) !== digest) throw unavailable();
        return bytes;
      });
    },
    writeImage(url, bytes) {
      return serialize(async () => {
        if (bytes.length > maximumImageBytes || sha256(bytes) !== mediaDigest(url)) throw unavailable();
        const filename = url.slice(1);
        const parent = await currentHead(true);
        const expected = gitBlobId(bytes);
        const existing = await fileId(parent, filename);
        if (existing) {
          if (existing !== expected) throw unavailable();
          return;
        }
        try {
          const commit = await saveFile(parent, filename, bytes, 'Adicionar foto de catálogo');
          if (cachedSnapshot?.commit === parent) cachedSnapshot = { commit, value: cachedSnapshot.value };
        } catch (error) {
          if (error.status === 409 && await fileId(head.id, filename) === expected) return;
          throw error;
        }
      });
    },
  };
}

function shellQuote(value) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

export function openGitHubGitStore(repository, encodedPrivateKey) {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]*\/[A-Za-z0-9_.-]+$/.test(repository) ||
    typeof encodedPrivateKey !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(encodedPrivateKey) ||
    encodedPrivateKey.length > 12_000) {
    throw new Error('Configure o repositório e a chave SSH privada em base64 para o armazenamento.');
  }
  const key = Buffer.from(encodedPrivateKey, 'base64').toString('ascii').replaceAll('\r\n', '\n').trim();
  if (!/^-----BEGIN OPENSSH PRIVATE KEY-----\n[A-Za-z0-9+/=\n]+\n-----END OPENSSH PRIVATE KEY-----$/u.test(key)) {
    throw new Error('A chave de armazenamento precisa estar no formato privado OpenSSH.');
  }

  let privacyValidUntil = 0;
  return openGitStore({
    remote: `ssh://git@ssh.github.com:443/${repository}.git`,
    async verify() {
      if (privacyValidUntil > Date.now()) return;
      let status;
      try {
        const response = await fetch(`https://api.github.com/repos/${repository}`, {
          headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'farmaformula-tiangua' },
          redirect: 'manual',
          signal: AbortSignal.timeout(5000),
        });
        void response.body?.cancel().catch(() => {});
        status = response.status;
        if (status === 403 || status === 429) {
          // An anonymous API quota is shared by services using the same outbound IP.
          const fallback = await fetch(`https://github.com/${repository}`, {
            headers: { 'User-Agent': 'farmaformula-tiangua' },
            redirect: 'manual',
            signal: AbortSignal.timeout(5000),
          });
          void fallback.body?.cancel().catch(() => {});
          status = fallback.status;
        }
        if (status !== 404) throw unavailable();
        privacyValidUntil = Date.now() + 10 * cacheDuration;
      } catch {
        console.warn(`[armazenamento] Verificação de privacidade indisponível (${status ?? 'rede'})`);
        throw unavailable();
      }
    },
    async prepare(directory) {
      const identity = join(directory, 'identity');
      const knownHosts = join(directory, 'known_hosts');
      const emptyConfig = join(directory, 'empty_config');
      await writeFile(identity, key + '\n', { mode: 0o600, flag: 'wx' });
      await writeFile(knownHosts, `[ssh.github.com]:443 ${hostKey}\n`, { mode: 0o600, flag: 'wx' });
      const ssh = [
        'ssh', '-F', emptyConfig, '-i', identity,
        '-o', 'BatchMode=yes',
        '-o', 'ConnectTimeout=8',
        '-o', 'IdentitiesOnly=yes',
        '-o', 'IdentityAgent=none',
        '-o', 'ClearAllForwardings=yes',
        '-o', 'StrictHostKeyChecking=yes',
        '-o', 'HostKeyAlgorithms=ssh-ed25519',
        '-o', `UserKnownHostsFile=${knownHosts}`,
        '-o', `GlobalKnownHostsFile=${emptyConfig}`,
      ];
      return { GIT_SSH_VARIANT: 'ssh', GIT_SSH_COMMAND: ssh.map(shellQuote).join(' ') };
    },
  });
}
