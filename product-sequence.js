import { mobileFrameCounts } from './product-poses.js';

const directory = new URL('./assets/frasco-movel/', import.meta.url);
const stillNames = ['poster.webp', 'etapa-2-poster.webp', 'etapa-3-poster.webp', 'pouso.webp'];
const atlasColumns = 4;
const atlasRows = 2;
const tilesPerAtlas = atlasColumns * atlasRows;
const lastStage = mobileFrameCounts.length - 1;

function readImage(name, priority, isAtlas = false) {
  const image = new Image();
  image.alt = '';
  image.decoding = 'async';
  image.draggable = false;
  image.fetchPriority = priority;
  image.className = isAtlas ? 'product-atlas' : 'product-still';
  image.src = new URL(name, directory).href;
  return image;
}

function atlasName(stage, frame) {
  const fileNumber = String(1 + Math.floor(frame / tilesPerAtlas)).padStart(2, '0');
  return 'etapa-' + (stage + 1) + '-' + fileNumber + '.webp';
}

function adjacentFrame(stage, frame, direction) {
  let neighbor = (Math.floor(frame / tilesPerAtlas) + direction) * tilesPerAtlas;
  if (neighbor < 0 && stage > 0) {
    stage -= 1;
    neighbor += mobileFrameCounts[stage];
  } else if (neighbor >= mobileFrameCounts[stage] && stage < lastStage) {
    neighbor -= mobileFrameCounts[stage];
    stage += 1;
  }
  return atlasName(stage, Math.min(mobileFrameCounts[stage] - 1, Math.max(0, neighbor)));
}

export async function createProductSequence(view) {
  const stills = new Map();
  const atlases = new Map();
  let requested = null;
  let shown = null;
  let direction = 1;

  function show(image, key, stage, position) {
    if (shown?.key === key) return;
    if (shown?.image !== image) view.replaceChildren(image);
    view.dataset.stage = String(stage);
    view.dataset.frame = position;
    shown = { image, key, stage, position };
  }

  function pruneAtlases() {
    const current = requested && atlasName(requested.stage, requested.frame);
    const nearby = requested && adjacentFrame(requested.stage, requested.frame, direction);
    for (const [name, record] of atlases) {
      if (name === current || name === nearby || record.image === shown?.image) continue;
      atlases.delete(name);
    }
  }

  function paint() {
    if (!requested) return;
    const { stage, frame } = requested;
    const finalFrame = mobileFrameCounts[stage] - 1;

    if (stage === lastStage && frame === finalFrame) {
      show(stills.get(3), stillNames[3], stage, 'pouso');
      pruneAtlases();
      return;
    }

    const name = atlasName(stage, frame);
    const record = atlases.get(name);
    if (record?.ready) {
      const tile = frame % tilesPerAtlas;
      const x = (tile % atlasColumns) * -100 / atlasColumns;
      const y = Math.floor(tile / atlasColumns) * -100 / atlasRows;
      record.image.style.transform = 'translate3d(' + x + '%, ' + y + '%, 0)';
      show(record.image, name + ':' + frame, stage, String(frame));
      return;
    }

    if (shown?.stage === stage && shown.position !== 'poster') return;
    const near = frame >= finalFrame * .78 ? stage + 1 : stage;
    const still = stills.get(near) ?? stills.get(stage) ?? stills.get(0);
    show(still, String(stage) + ':' + still.src, stage, 'poster');
  }

  function askAtlas(name, priority) {
    const cached = atlases.get(name);
    if (cached) {
      if (priority === 'high' && !cached.ready) cached.image.fetchPriority = 'high';
      return;
    }

    const image = readImage(name, priority, true);
    const record = { image, ready: false };
    atlases.set(name, record);
    image.decode().then(() => {
      if (atlases.get(name) !== record) return;
      record.ready = true;
      paint();
      pruneAtlases();
    }).catch(() => {
      // The corresponding full-size still stays visible if an atlas is unavailable.
    });
  }

  async function prepareStill(index, priority) {
    const image = readImage(stillNames[index], priority);
    await image.decode();
    stills.set(index, image);
    paint();
  }

  await Promise.all([prepareStill(0, 'high'), prepareStill(3, 'low')]);
  show(stills.get(0), '0:' + stills.get(0).src, 0, 'poster');
  prepareStill(1, 'low').catch(() => {});
  prepareStill(2, 'low').catch(() => {});

  return {
    draw(stage, progress) {
      const frame = Math.round(progress * (mobileFrameCounts[stage] - 1));
      if (requested?.stage === stage && requested.frame === frame) return;

      if (requested) {
        direction = stage === requested.stage
          ? Math.sign(frame - requested.frame)
          : Math.sign(stage - requested.stage);
      }

      requested = { stage, frame };
      paint();
      if (stage === lastStage && frame === mobileFrameCounts[stage] - 1) return;

      const name = atlasName(stage, frame);
      const nearby = adjacentFrame(stage, frame, direction);
      pruneAtlases();
      askAtlas(name, 'high');
      if (nearby !== name) askAtlas(nearby, 'low');
    },
  };
}
