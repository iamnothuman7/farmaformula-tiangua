export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function json(response, status, value) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(value));
}

export function contentType(request) {
  return request.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
}

export function readBody(request, maximum) {
  if (Number(request.headers['content-length']) > maximum) {
    request.resume();
    throw new HttpError(413, 'O arquivo ou formulário excede o tamanho permitido.');
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    request.on('data', (chunk) => {
      total += chunk.length;
      if (total > maximum) {
        chunks.length = 0;
        reject(new HttpError(413, 'O arquivo ou formulário excede o tamanho permitido.'));
      } else {
        chunks.push(chunk);
      }
    });
    request.on('end', () => {
      if (total <= maximum) resolve(Buffer.concat(chunks, total));
    });
    request.on('error', reject);
    request.on('aborted', () => reject(new HttpError(400, 'A solicitação foi interrompida.')));
  });
}

export async function readJson(request, maximum) {
  if (contentType(request) !== 'application/json') {
    request.resume();
    throw new HttpError(415, 'Envie os dados em JSON.');
  }
  const bytes = await readBody(request, maximum);
  try {
    const value = JSON.parse(bytes.toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw new HttpError(400, 'O formulário contém dados inválidos.');
  }
}
