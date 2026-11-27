import { createHash, randomUUID } from 'node:crypto';
import { access, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { HttpError } from './http.mjs';

export const maximumImageBytes = 2 * 1024 * 1024;
export const imageFormats = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpeg'],
  ['image/webp', 'webp'],
]);

const maximumInputSide = 5000;
const maximumOutputSide = 1400;
const maximumConversions = 2;
let activeConversions = 0;

sharp.cache(false);

export async function optimizeImage(bytes, format) {
  if (activeConversions >= maximumConversions) {
    throw new HttpError(429, 'Há outras fotos sendo processadas. Tente novamente em instantes.');
  }
  activeConversions += 1;

  try {
    const input = sharp(bytes, {
      limitInputPixels: maximumInputSide ** 2,
      failOn: 'warning',
      sequentialRead: true,
    });
    const { format: detected, width, height, pages = 1 } = await input.metadata();
    if (detected !== format || !width || !height || width > maximumInputSide ||
      height > maximumInputSide || pages !== 1) {
      throw new HttpError(400, 'Selecione uma foto válida com até 5.000 pixels por lado.');
    }

    const encode = (side) => input.clone()
      .autoOrient()
      .resize(side, side, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 84, alphaQuality: 80, effort: 4 })
      .timeout({ seconds: 12 })
      .toBuffer();

    let result = await encode(maximumOutputSide);
    if (result.length > maximumImageBytes) result = await encode(1100);
    if (result.length > maximumImageBytes) throw new HttpError(413, 'A foto otimizada excede 2 MB.');

    const digest = createHash('sha256').update(result).digest('hex');
    return { url: `/media/${digest}.webp`, bytes: result };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'Não foi possível ler a foto. Selecione um arquivo JPEG, PNG ou WebP válido.');
  } finally {
    activeConversions -= 1;
  }
}

export async function storeImage(directory, url, bytes) {
  const filename = url.slice('/media/'.length);
  const destination = join(directory, filename);
  try {
    await access(destination);
    return;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const tempPath = join(directory, `${randomUUID()}.tmp`);
  try {
    await writeFile(tempPath, bytes, { flag: 'wx', mode: 0o600 });
    await rename(tempPath, destination);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}
