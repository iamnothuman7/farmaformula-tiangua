import {
  BufferGeometry,
  CanvasTexture,
  CylinderGeometry,
  DirectionalLight,
  Float32BufferAttribute,
  Group,
  HemisphereLight,
  LatheGeometry,
  MathUtils,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  OrthographicCamera,
  Scene,
  SRGBColorSpace,
  Vector2,
  WebGLRenderer,
} from './assets/tres.module.js';

const fullTurn = Math.PI * 2;
const labelRadius = 0.801;

function lathe(profile, material, segments) {
  const points = profile.map(([radius, height]) => new Vector2(radius, height));
  return new Mesh(new LatheGeometry(points, segments), material);
}

function makeGrip(material, compact) {
  const ridgeCount = compact ? 64 : 76;
  const segments = ridgeCount * (compact ? 4 : 6);
  const rings = [
    [0.972, 0.638, 0],
    [0.994, 0.649, 0.003],
    [1.027, 0.65, 0.014],
    [1.449, 0.65, 0.014],
    [1.474, 0.648, 0.008],
    [1.493, 0.642, 0],
  ];
  const positions = [];
  const indices = [];

  for (const [height, baseRadius, ridgeDepth] of rings) {
    for (let segment = 0; segment < segments; segment += 1) {
      const angle = segment * fullTurn / segments;
      const ridge = (0.5 + 0.5 * Math.cos(angle * ridgeCount)) ** 1.7;
      const radius = baseRadius + ridgeDepth * ridge;
      positions.push(radius * Math.sin(angle), height, radius * Math.cos(angle));
    }
  }

  for (let ring = 0; ring < rings.length - 1; ring += 1) {
    for (let segment = 0; segment < segments; segment += 1) {
      const current = ring * segments + segment;
      const next = ring * segments + (segment + 1) % segments;
      const above = current + segments;
      const aboveNext = next + segments;
      indices.push(current, next, above, next, aboveNext, above);
    }
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return new Mesh(geometry, material);
}

function makeLabel(logoImage, compact) {
  const width = 2048;
  const height = 720;
  const pixelScale = compact ? 0.5 : 1;
  const canvas = document.createElement('canvas');
  canvas.width = width * pixelScale;
  canvas.height = height * pixelScale;
  const context = canvas.getContext('2d');
  context.fillStyle = '#f1eee3';
  context.fillRect(0, 0, canvas.width, canvas.height);

  const paper = context.getImageData(0, 0, canvas.width, canvas.height);
  let grain = 837_219;
  for (let index = 0; index < paper.data.length; index += 4) {
    grain = (Math.imul(grain, 1_664_525) + 1_013_904_223) >>> 0;
    const shift = (grain >>> 28) - 7;
    paper.data[index] += shift;
    paper.data[index + 1] += shift;
    paper.data[index + 2] += shift;
  }
  context.putImageData(paper, 0, 0);
  context.scale(pixelScale, pixelScale);

  context.fillStyle = '#c3cbb5';
  context.beginPath();
  context.moveTo(460, 0);
  context.lineTo(811, 0);
  context.bezierCurveTo(769, 139, 620, 210, 506, 266);
  context.bezierCurveTo(458, 295, 431, 339, 413, 368);
  context.lineTo(413, 42);
  context.closePath();
  context.fill();

  context.fillStyle = '#a9b69a';
  context.beginPath();
  context.moveTo(525, 0);
  context.lineTo(715, 0);
  context.bezierCurveTo(676, 98, 561, 167, 473, 216);
  context.bezierCurveTo(498, 141, 520, 52, 525, 0);
  context.fill();

  context.fillStyle = '#bcc8b1';
  context.beginPath();
  context.moveTo(1130, 662);
  context.bezierCurveTo(1240, 554, 1360, 570, 1430, 467);
  context.bezierCurveTo(1506, 370, 1578, 305, 1650, 295);
  context.lineTo(1650, 662);
  context.closePath();
  context.fill();

  context.fillStyle = '#9eb096';
  context.beginPath();
  context.moveTo(1247, 662);
  context.bezierCurveTo(1362, 581, 1469, 583, 1530, 495);
  context.bezierCurveTo(1563, 446, 1601, 407, 1650, 379);
  context.lineTo(1650, 662);
  context.closePath();
  context.fill();

  context.fillStyle = '#30523a';
  context.fillRect(0, 661, width, 5);
  context.fillStyle = '#e9e9da';
  context.fillRect(0, 666, width, 54);

  const logoWidth = 438;
  const logoHeight = logoWidth * logoImage.naturalHeight / logoImage.naturalWidth;
  context.drawImage(logoImage, 1024 - logoWidth / 2, 205, logoWidth, logoHeight);
  context.fillStyle = '#2e5037';
  context.textAlign = 'center';
  context.font = 'bold 24px sans-serif';
  context.letterSpacing = '3px';
  context.fillText('FÓRMULA PERSONALIZADA', 1024, 508);

  // Keep the back panel centered over the texture seam.
  for (const center of [0, width]) {
    context.strokeStyle = '#84957d';
    context.lineWidth = 2;
    context.strokeRect(center - 173, 162, 346, 356);
    context.beginPath();
    context.moveTo(center - 137, 309);
    context.lineTo(center + 137, 309);
    context.stroke();
    context.fillStyle = '#34523a';
    context.font = 'bold 25px sans-serif';
    context.fillText('FARMAFÓRMULA', center, 242);
    context.font = 'bold 19px sans-serif';
    context.fillText('TIANGUÁ · CEARÁ', center, 275);
    context.letterSpacing = '1px';
    context.font = '19px sans-serif';
    context.fillText('Farmácia de manipulação', center, 360);
    context.fillText('Embalagem ilustrativa', center, 407);
    context.letterSpacing = '3px';
  }

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

export function createBottleScene(canvas, logoImage, { compact = false } = {}) {
  const renderer = new WebGLRenderer({
    canvas,
    alpha: true,
    antialias: !compact,
    powerPreference: 'high-performance',
    precision: compact ? 'mediump' : 'highp',
  });
  renderer.setClearColor(0, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, compact ? 1.2 : 2));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 0.98;

  const scene = new Scene();
  const camera = new OrthographicCamera(-1.8, 1.8, 1.8, -1.8, 0.1, 30);
  camera.position.z = 7;

  const key = new DirectionalLight('#fff3e5', 2.18);
  key.position.set(-3.4, 3.9, 4.1);
  const fill = new DirectionalLight('#e9f0ee', 0.72);
  fill.position.set(2.5, 0.6, 2.9);
  const rim = new DirectionalLight('#f5fff7', 2.05);
  rim.position.set(1.5, 2.65, -3.4);
  scene.add(new HemisphereLight('#eff5ed', '#acaea1', 1.35), key, fill, rim);

  const roll = new Group();
  const tilt = new Group();
  const bottle = new Group();
  scene.add(roll);
  roll.add(tilt);
  tilt.add(bottle);

  const segments = compact ? 72 : 128;
  const Material = compact ? MeshStandardMaterial : MeshPhysicalMaterial;
  const plastic = new Material({
    color: '#eae6df',
    roughness: compact ? 0.34 : 0.36,
    ...(!compact && { clearcoat: 0.24, clearcoatRoughness: 0.42 }),
  });
  const capPlastic = new Material({
    color: '#f3f0e7',
    roughness: compact ? 0.35 : 0.37,
    ...(!compact && { clearcoat: 0.19, clearcoatRoughness: 0.33 }),
  });

  bottle.add(lathe([
    [0, -1.489], [0.4, -1.489], [0.514, -1.505], [0.577, -1.53],
    [0.652, -1.532], [0.708, -1.517], [0.748, -1.488], [0.775, -1.452],
    [0.791, -1.407], [0.797, -1.348], [0.797, -1.225], [0.797, 0.549],
    [0.796, 0.6], [0.787, 0.664], [0.767, 0.723], [0.739, 0.768],
    [0.702, 0.811], [0.652, 0.852], [0.603, 0.882], [0.57, 0.909],
    [0.555, 0.937], [0.551, 0.964], [0.551, 1.051], [0.547, 1.077],
    [0.535, 1.094], [0.505, 1.098], [0, 1.098],
  ], plastic, segments));

  bottle.add(lathe([
    [0.548, 0.953], [0.62, 0.953], [0.644, 0.956], [0.66, 0.967],
    [0.667, 0.977], [0.667, 0.996], [0.662, 1.013], [0.647, 1.023],
    [0.636, 1.024],
  ], capPlastic, segments));
  bottle.add(makeGrip(capPlastic, compact));
  bottle.add(lathe([
    [0.639, 1.468], [0.646, 1.484], [0.645, 1.5], [0.632, 1.518],
    [0.609, 1.531], [0.581, 1.535], [0.547, 1.535], [0.533, 1.533],
    [0.527, 1.528], [0.513, 1.527], [0.504, 1.53], [0.494, 1.532],
    [0.408, 1.535], [0.245, 1.538], [0, 1.538],
  ], capPlastic, segments));

  const label = makeLabel(logoImage, compact);
  label.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), compact ? 2 : 8);
  const labelMaterial = new Material({
    map: label,
    roughness: 0.86,
    ...(!compact && { clearcoat: 0.025 }),
  });
  const labelMesh = new Mesh(
    new CylinderGeometry(labelRadius, labelRadius, 1.847, segments, 1, true, -Math.PI),
    labelMaterial,
  );
  labelMesh.position.y = -0.3545;
  bottle.add(labelMesh);

  let widthPx = 0;
  let heightPx = 0;
  let lastAngle = Infinity;
  let lastYaw = Infinity;
  let lastPitch = Infinity;
  const minimumChange = compact ? 0.12 : 0.025;

  return {
    draw({ angle = 0, yaw = 0, pitch = 0 } = {}) {
      if (Math.abs(lastAngle - angle) < minimumChange &&
          Math.abs(lastYaw - yaw) < minimumChange &&
          Math.abs(lastPitch - pitch) < minimumChange) return;
      lastAngle = angle;
      lastYaw = yaw;
      lastPitch = pitch;
      roll.rotation.z = -MathUtils.degToRad(angle);
      tilt.rotation.x = MathUtils.degToRad(pitch);
      bottle.rotation.y = MathUtils.degToRad(yaw);
      renderer.render(scene, camera);
    },

    resize(width, height) {
      if (width <= 0 || height <= 0 || (width === widthPx && height === heightPx)) return;
      widthPx = width;
      heightPx = height;
      lastAngle = Infinity;
      const aspect = width / height;
      const halfSize = 1.775;
      camera.left = -halfSize * Math.max(1, aspect);
      camera.right = -camera.left;
      camera.top = halfSize * Math.max(1, 1 / aspect);
      camera.bottom = -camera.top;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    },

    dispose() {
      for (const mesh of bottle.children) {
        mesh.geometry.dispose();
      }
      label.dispose();
      labelMaterial.dispose();
      capPlastic.dispose();
      plastic.dispose();
      renderer.dispose();
    },
  };
}
