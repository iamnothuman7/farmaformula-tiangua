import { traversalFrames } from './product-sequence-manifest.js';
import { mobileFrameCounts } from './product-poses.js';

const directory = new URL('./assets/frasco-retina/', import.meta.url);
const tileSize = 768;
const lastStage = traversalFrames.length - 1;

function requestImage(name, priority) {
  const image = new Image();
  image.decoding = 'async';
  image.fetchPriority = priority;
  return new Promise((resolve, reject) => {
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = new URL(name, directory).href;
  });
}

async function decodeImage(image) {
  try {
    await image.decode?.();
  } catch {
    // Keep the image drawable on WebKit versions that reject its decode promise.
  }
  return image;
}

function nearestFrame(frames, target) {
  let next = 1;
  while (next < frames.length && frames[next][0] < target) next += 1;
  if (next === frames.length) return frames[next - 1];
  const previous = frames[next - 1];
  return target - previous[0] <= frames[next][0] - target ? previous : frames[next];
}

export function createProductSequence(view, onChange) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) return null;
  view.replaceChildren(canvas);

  const sheets = traversalFrames.map((frames) => ({ frames, pending: null, image: null }));
  let activeStage;
  let requested = false;
  let decoding = false;
  let shown;
  let pixelsWide;
  let pixelsHigh;
  let contextLost = false;
  let poster;
  let landing;

  function resize({ width, height }) {
    const density = Math.min(devicePixelRatio || 1, 3, 960 / Math.max(width, height));
    const nextWidth = Math.max(1, Math.round(width * density));
    const nextHeight = Math.max(1, Math.round(height * density));
    if (nextWidth === pixelsWide && nextHeight === pixelsHigh) return;
    pixelsWide = nextWidth;
    pixelsHigh = nextHeight;
    onChange();
  }

  resize({ width: view.clientWidth, height: view.clientHeight });
  new ResizeObserver(([entry]) => resize(entry.contentRect)).observe(view);

  function decodeNextSheet() {
    if (decoding) return;
    const sheet = sheets[activeStage].pending ? sheets[activeStage] : sheets.find(({ pending }) => pending);
    if (!sheet) return;
    const image = sheet.pending;
    sheet.pending = null;
    decoding = true;
    decodeImage(image).then((decoded) => {
      sheet.image = decoded;
      decoding = false;
      if (sheet === sheets[activeStage]) onChange();
      decodeNextSheet();
    });
  }

  function warmSheets() {
    if (requested) return;
    requested = true;
    // Download all three stages together so a swipe never starts a new download.
    // Serialize decoding to keep large transparent sheets out of the same paint cycle.
    for (const [stage, sheet] of sheets.entries()) {
      requestImage('poses-etapa-' + (stage + 1) + '.webp', stage === activeStage ? 'auto' : 'low')
        .then((image) => { sheet.pending = image; decodeNextSheet(); }, () => {});
    }
  }

  function paint(image, stage, position, crop) {
    const key = stage + ':' + position + (crop ? ':sheet' : ':still');
    if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
      canvas.width = pixelsWide;
      canvas.height = pixelsHigh;
      shown = undefined;
    }
    if (shown === key) return true;

    context.clearRect(0, 0, pixelsWide, pixelsHigh);
    if (crop) {
      const [, x, y, width, height, destinationX, destinationY] = crop;
      const scaleX = pixelsWide / tileSize;
      const scaleY = pixelsHigh / tileSize;
      context.drawImage(image, x, y, width, height,
        destinationX * scaleX, destinationY * scaleY, width * scaleX, height * scaleY);
    } else {
      context.drawImage(image, 0, 0, pixelsWide, pixelsHigh);
    }
    view.dataset.stage = String(stage);
    view.dataset.frame = String(position);
    shown = key;
    return true;
  }

  canvas.addEventListener('contextlost', () => {
    contextLost = true;
    shown = undefined;
    onChange();
  });
  canvas.addEventListener('contextrestored', () => {
    contextLost = false;
    onChange();
  });
  requestImage('poster.webp', 'high').then(decodeImage).then((image) => { poster = image; onChange(); }, () => {});
  requestImage('pouso.webp', 'auto').then(decodeImage).then((image) => { landing = image; onChange(); }, () => {});

  return {
    draw(stage, progress) {
      activeStage = stage;
      warmSheets();
      if (contextLost) return false;

      const lastFrame = mobileFrameCounts[stage] - 1;
      const atLanding = stage === lastStage && progress >= 1;
      if (atLanding && landing) return paint(landing, stage, 'pouso');
      if (stage === 0 && progress <= 0 && poster) return paint(poster, stage, 'poster');

      const sheet = sheets[stage];
      if (sheet.image) {
        const crop = nearestFrame(sheet.frames, progress * lastFrame);
        return paint(sheet.image, stage, atLanding ? 'pouso' : crop[0], crop);
      }

      // Keep the previous sharp pose on a cold connection while the next sheet decodes.
      if (atLanding) return false;
      if (shown !== undefined) return true;
      return stage === 0 && poster ? paint(poster, stage, 'poster') : false;
    },
  };
}
