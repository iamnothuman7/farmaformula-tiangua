import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { HttpError } from './http.mjs';

export const defaults = {
  heroDescription: 'Fórmulas personalizadas e atendimento de perto, aqui na Serra da Ibiapaba.',
  whatsapp: '5588993006216',
  address: 'Entrada pela Rua 31 de Julho, ao lado do Supermercado Pinheiro. Tianguá, Ceará.',
  hours: '',
  notice: '',
};

export const assetPath = /^\/assets\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(?:avif|gif|jpe?g|png|svg|webp|woff2|txt)$/i;
const assetImagePath = /^\/assets\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(?:jpe?g|png|webp)$/i;
export const mediaPath = /^\/media\/[0-9a-f]{64}\.(?:webp|jpg|png)$/;

const categories = new Set(['cosmeticos', 'higiene', 'perfumaria']);
const statuses = new Set(['draft', 'preview', 'published', 'archived']);
const idPattern = /^[-a-z0-9]{1,80}$/;
const controlCharacters = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u;
const maximumProducts = 160;

export function isPublicProduct({ status }) {
  return status === 'published' || status === 'preview';
}

function field(value, label, limit) {
  if (typeof value !== 'string' || value.length > limit || controlCharacters.test(value)) {
    throw new HttpError(400, `${label} deve ter até ${limit} caracteres de texto.`);
  }
  return value.trim();
}

function normalizeSettings(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    throw new HttpError(400, 'As configurações do site são obrigatórias.');
  }

  const normalized = {
    heroDescription: field(settings.heroDescription, 'Descrição da abertura', 400),
    whatsapp: field(settings.whatsapp, 'WhatsApp', 13),
    address: field(settings.address, 'Endereço', 220),
    hours: field(settings.hours, 'Horário', 220),
    notice: field(settings.notice, 'Aviso', 600),
  };

  if (normalized.whatsapp && !/^55[1-9][0-9][2-9][0-9]{7,8}$/.test(normalized.whatsapp)) {
    throw new HttpError(400, 'Informe o WhatsApp com 55, DDD e número, usando apenas dígitos.');
  }
  return normalized;
}

function normalizeProduct(product, index, ids, root) {
  const label = `Produto ${index + 1}`;
  if (!product || typeof product !== 'object' || typeof product.id !== 'string' ||
    !idPattern.test(product.id) || ids.has(product.id)) {
    throw new HttpError(400, `${label} tem um identificador inválido ou repetido.`);
  }
  ids.add(product.id);
  if (!categories.has(product.category) || !statuses.has(product.status)) {
    throw new HttpError(400, `${label} tem categoria ou situação inválida.`);
  }

  const normalized = {
    id: product.id,
    name: field(product.name, `${label}, nome`, 120),
    brand: field(product.brand, `${label}, marca`, 100),
    category: product.category,
    size: field(product.size, `${label}, apresentação`, 60),
    description: field(product.description, `${label}, descrição`, 700),
    verification: field(product.verification, `${label}, verificação`, 500),
    image: field(product.image, `${label}, imagem`, 170),
    status: product.status,
  };

  if (normalized.image) {
    if (!mediaPath.test(normalized.image) && !existingAssetImage(normalized.image, root)) {
      throw new HttpError(400, `${label} precisa usar uma imagem disponível no site.`);
    }
  }
  if (normalized.status === 'published' &&
    (!normalized.name || !normalized.brand || !normalized.description || !normalized.verification)) {
    throw new HttpError(400, `${label} precisa de nome, marca, descrição e verificação antes de ser publicado.`);
  }
  if (normalized.status === 'preview' && (!normalized.name || !normalized.image)) {
    throw new HttpError(400, `${label} precisa de nome e imagem para aparecer como teste.`);
  }
  return normalized;
}

function existingAssetImage(image, root) {
  if (!assetImagePath.test(image)) return false;
  const file = join(root, image.slice(1));
  return existsSync(file) && statSync(file).isFile();
}

export function normalizeSnapshot(value, root) {
  if (!Number.isSafeInteger(value.revision) || value.revision < 0) {
    throw new HttpError(400, 'A revisão do formulário é inválida.');
  }
  if (!Array.isArray(value.products) || value.products.length > maximumProducts) {
    throw new HttpError(400, `O catálogo aceita até ${maximumProducts} produtos.`);
  }
  const ids = new Set();
  return {
    revision: value.revision,
    settings: normalizeSettings(value.settings),
    products: value.products.map((item, index) => normalizeProduct(item, index, ids, root)),
  };
}

export function openContentStore(directory) {
  const database = new DatabaseSync(join(directory, 'site.sqlite'));
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS site_content (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      revision INTEGER NOT NULL,
      snapshot TEXT NOT NULL
    );
  `);
  database.prepare('INSERT OR IGNORE INTO site_content (id, revision, snapshot) VALUES (1, 0, ?)')
    .run(JSON.stringify({ settings: defaults, products: [] }));

  const get = database.prepare('SELECT revision, snapshot FROM site_content WHERE id = 1');
  const update = database.prepare(`
    UPDATE site_content
    SET revision = revision + 1, snapshot = ?
    WHERE id = 1 AND revision = ?
    RETURNING revision
  `);

  return {
    read() {
      const { revision, snapshot } = get.get();
      return { revision, ...JSON.parse(snapshot) };
    },
    write({ revision, settings, products }) {
      const row = update.get(JSON.stringify({ settings, products }), revision);
      if (!row) {
        throw new HttpError(409, 'Outra versão foi salva primeiro. Recarregue o conteúdo antes de salvar novamente.');
      }
      return { revision: row.revision, settings, products };
    },
  };
}
