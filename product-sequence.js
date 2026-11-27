import { mobileFrameCounts } from './product-poses.js';

const directory = new URL('./assets/frasco-retina/', import.meta.url);
const tileSize = 768;
const tilesPerAtlas = 4;
const previewTileSize = 256;
const previewColumns = 7;
const framesPerPreview = 4;
const maximumDecodes = 2;
const lastStage = mobileFrameCounts.length - 1;
const offsets = mobileFrameCounts.map((_, stage) => mobileFrameCounts.slice(0, stage).reduce((a, b) => a + b, 0));
const atlasNames = mobileFrameCounts.flatMap((count, stage) =>
  Array.from({ length: count / tilesPerAtlas }, (_, index) =>
    'etapa-' + (stage + 1) + '-' + String(index + 1).padStart(2, '0') + '.webp'));

function readImage(name, priority) {
  const image = new Image();
  image.decoding = 'async';
  image.fetchPriority = priority;
  return new Promise((resolve, reject) => {
    image.onload = () => {
      // Some WebKit versions reject decode() for otherwise drawable WebP images.
      const ready = image.decode?.() ?? Promise.resolve();
      ready.catch(() => {}).then(() => resolve(image));
    };
    image.onerror = reject;
    image.src = new URL(name, directory).href;
  });
}

export function createProductSequence(view, onChange) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) return null;
  view.replaceChildren(canvas);

  const atlases = new Map();
  let requested;
  let shown;
  let shownStage;
  let pixelsWide;
  let pixelsHigh;
  let contextLost = false;
  let poster;
  let landing;
  let preview;
  let keep = [];
  let loading = 0;
  let direction = 1;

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

  function paint(image, key, stage, position, tile = 0, size = image.naturalWidth, columns = 1) {
    if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
      canvas.width = pixelsWide;
      canvas.height = pixelsHigh;
      shown = undefined;
    }
    if (shown !== key) {
      const x = (tile % columns) * size;
      const y = Math.floor(tile / columns) * size;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, x, y, size, size, 0, 0, canvas.width, canvas.height);
      view.dataset.stage = String(stage);
      view.dataset.frame = position;
      shown = key;
      shownStage = stage;
    }
    return true;
  }

  function manageAtlases() {
    for (const [key, entry] of atlases) {
      // Leave the request alive while WebKit prepares its image. A fast swipe may
      // change the requested frame before the original HTTP request completes.
      if (!entry.loading && !keep.includes(key)) atlases.delete(key);
    }
    for (const key of keep) {
      if (loading >= maximumDecodes) break;
      if (atlases.has(key)) continue;
      const entry = { image: null, loading: true };
      atlases.set(key, entry);
      loading += 1;
      readImage(atlasNames[key], key === keep[0] ? 'high' : 'auto')
        .then((image) => { entry.image = image; }, () => {})
        .finally(() => {
          entry.loading = false;
          loading -= 1;
          manageAtlases();
          onChange();
        });
    }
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
  readImage('poster.webp', 'high').then((image) => { poster = image; onChange(); }, () => {});
  readImage('pouso.webp', 'low').then((image) => { landing = image; onChange(); }, () => {});
  readImage('amostra.webp', 'auto').then((image) => { preview = image; onChange(); }, () => {});

  return {
    draw(stage, progress) {
      const lastFrame = mobileFrameCounts[stage] - 1;
      const frame = Math.round(progress * lastFrame);
      const absoluteFrame = offsets[stage] + frame;
      const key = Math.floor(absoluteFrame / tilesPerAtlas);
      const atLanding = stage === lastStage && frame === lastFrame;

      if (requested !== absoluteFrame) {
        if (requested !== undefined) direction = Math.sign(absoluteFrame - requested);
        requested = absoluteFrame;
        keep = (atLanding ? [key, key - 1].filter((value) => atlases.has(value)) : [key, key + direction, key - direction])
          .filter((value) => value >= 0 && value < atlasNames.length);
        manageAtlases();
      }

      if (contextLost) return false;
      if (atLanding && landing) return paint(landing, 'pouso', stage, 'pouso');
      if (absoluteFrame === 0 && poster) return paint(poster, 'poster', stage, 'poster');

      const atlas = atlases.get(key)?.image;
      if (atlas) return paint(atlas, absoluteFrame, stage, String(frame), absoluteFrame % tilesPerAtlas, tileSize, 2);
      if (atLanding) return false;

      // A stage-wide low-weight preview covers fast flicks while its HD group arrives.
      if (preview) {
        const nearestPreview = Math.min(Math.floor(lastFrame / framesPerPreview), Math.round(frame / framesPerPreview));
        const tile = offsets[stage] / framesPerPreview + nearestPreview;
        return paint(preview, 'preview:' + tile, stage, 'preview:' + nearestPreview, tile, previewTileSize, previewColumns);
      }
      if (stage === 0 && poster) return paint(poster, 'poster', stage, 'poster');
      return shown !== undefined && shownStage === stage;
    },
  };
}
