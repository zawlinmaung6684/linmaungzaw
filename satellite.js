import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const DEFAULT_CAM_POS = new THREE.Vector3(7.4, 3.2, 9.2);

const state = {
  explosion: 0,
  targetExplosion: 0,
  activeId: null,
  hoverId: null,
  xray: false,
  showPins: false,
  orbitMode: false,
  camGoalPos: null,
  camGoalTarget: new THREE.Vector3(0, 0, 0)
};

const ORBIT_CAM_POS = new THREE.Vector3(12.2, 5.0, 13.0);
const EARTH_RADIUS = 5.0;
const ORBIT_RADIUS = 6.25;
const ORBIT_SAT_SCALE = 0.155;
const ORBIT_ANGULAR_SPEED = (Math.PI * 2) / 80; // ~80s per full orbit (rad/s)
const EARTH_ROT_SPEED = 0.0105; // calm Earth rotation (rad/s)
const CLOUD_ROT_SPEED = 0.0155; // slightly faster drifting clouds (rad/s)

let orbitBlend = 0;
let orbitAngle = 0.85;
let orbitGroup;
let earthMesh;
let earthNightMesh;
let earthNightMat;
let cloudMesh;
let atmoMat;
let atmoInnerMat;
let orbitPlaneGroup;
let orbitRingMat;
let swathTrackMat;
let swathTrackGroup;
let sarSwathMesh;
let sarSwathMat;
let onOrbitTelemetryRef = null;

let scene;
let camera;
let renderer;
let controls;
let satRoot;
let stars;
let sunLight;
let earthLight;
let earthBounceLight;
let ambientFill;
let rimLight;
let guideMat;
let activeBox;
let activeBoxMat;
let activeBoxOpacity = 0;
let allMats = [];
let subsystemMats = {};
let subVisual = {};
let groups = {};
let sectionsRef = [];
let onPinsUpdateRef = null;
let onExplosionChangeRef = null;
let onActivePinUpdateRef = null;

const curViewOffset = { x: 0, y: 0 };
const targetViewOffset = { x: 0, y: 0 };

// Compute tight world-space bounds from visible hardware meshes only (excludes beams/swaths/guides)
const _meshBounds = new THREE.Box3();
function computeSubsystemBounds(group, targetBox = new THREE.Box3()) {
  targetBox.makeEmpty();
  group.traverse((child) => {
    if (!child.isMesh || !child.visible || child.userData.excludeFromBounds) return;
    if (!child.geometry) return;
    if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
    _meshBounds.copy(child.geometry.boundingBox).applyMatrix4(child.matrixWorld);
    targetBox.union(_meshBounds);
  });
  return targetBox;
}

function getOpenCanvasMetrics() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  if (w > 820) {
    const dossierW = Math.min(520, w * 0.5);
    return {
      w,
      h,
      openW: Math.max(240, w - dossierW),
      openH: Math.max(240, h - 200),
      offsetX: dossierW * 0.5,
      offsetY: 16
    };
  }
  return {
    w,
    h,
    openW: Math.max(200, w - 24),
    openH: Math.max(180, h * 0.40 - 60),
    offsetX: 0,
    offsetY: h * 0.28
  };
}

// Seeded PRNG for deterministic procedural PBR textures
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Helper to create a strut cylinder between two 3D points
function createStrut(p1, p2, radius, material, radialSegments = 8) {
  const dir = new THREE.Vector3().subVectors(p2, p1);
  const len = dir.length();
  const geo = new THREE.CylinderGeometry(radius, radius, len, radialSegments);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.copy(p1).addScaledVector(dir, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  return mesh;
}

// Procedural equirectangular environment map (1024x512) for realistic orbital reflections
function createOrbitalEnvMap(targetRenderer) {
  const w = 1024;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');

  // Deep space zenith -> neutral-warm horizon -> cleaner cool-blue Earthshine below
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0.0, '#050811');
  grad.addColorStop(0.32, '#0d111a');
  grad.addColorStop(0.47, '#2a2621');
  grad.addColorStop(0.54, '#36322d');
  grad.addColorStop(0.60, '#4f82c7');
  grad.addColorStop(0.76, '#2b61ad');
  grad.addColorStop(1.0, '#102952');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle atmospheric limb glow band positioned in the lower hemisphere
  const limbGrad = ctx.createLinearGradient(0, h * 0.54, 0, h * 0.68);
  limbGrad.addColorStop(0.0, 'rgba(130, 185, 255, 0)');
  limbGrad.addColorStop(0.48, 'rgba(165, 212, 255, 0.34)');
  limbGrad.addColorStop(1.0, 'rgba(90, 150, 235, 0)');
  ctx.fillStyle = limbGrad;
  ctx.fillRect(0, h * 0.54, w, h * 0.14);

  // Stronger warm sun key hotspot + corona
  const sunX = 760;
  const sunY = 148;
  const sunCorona = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, 210);
  sunCorona.addColorStop(0.0, 'rgba(255, 250, 232, 1)');
  sunCorona.addColorStop(0.18, 'rgba(255, 224, 150, 0.82)');
  sunCorona.addColorStop(0.45, 'rgba(255, 198, 108, 0.28)');
  sunCorona.addColorStop(1.0, 'rgba(255, 186, 98, 0)');
  ctx.fillStyle = sunCorona;
  ctx.fillRect(0, 0, w, h);

  // Warm secondary specular lobe so gold foil stays warm across viewing angles
  const warmLobe = ctx.createRadialGradient(420, 185, 12, 420, 185, 165);
  warmLobe.addColorStop(0.0, 'rgba(255, 236, 196, 0.42)');
  warmLobe.addColorStop(0.5, 'rgba(255, 214, 148, 0.16)');
  warmLobe.addColorStop(1.0, 'rgba(255, 200, 120, 0)');
  ctx.fillStyle = warmLobe;
  ctx.fillRect(0, 0, w, h);

  // Secondary cool fill/rim highlight panel for metallic bevels
  const fillGrad = ctx.createRadialGradient(195, 240, 10, 195, 240, 130);
  fillGrad.addColorStop(0.0, 'rgba(190, 220, 255, 0.5)');
  fillGrad.addColorStop(0.5, 'rgba(130, 175, 235, 0.16)');
  fillGrad.addColorStop(1.0, 'rgba(100, 150, 220, 0)');
  ctx.fillStyle = fillGrad;
  ctx.fillRect(0, 0, w, h);

  // Crisp studio strip reflection for edge readability
  ctx.fillStyle = 'rgba(255, 242, 215, 0.30)';
  ctx.fillRect(460, 82, 120, 18);

  const equirect = new THREE.CanvasTexture(c);
  equirect.mapping = THREE.EquirectangularReflectionMapping;
  equirect.colorSpace = THREE.SRGBColorSpace;

  const pmrem = new THREE.PMREMGenerator(targetRenderer);
  pmrem.compileEquirectangularShader();
  const envRT = pmrem.fromEquirectangular(equirect);
  equirect.dispose();
  pmrem.dispose();
  return envRT.texture;
}

// Crinkled Kapton MLI foil (map + bumpMap + roughnessMap)
function createKaptonMaps(baseHex = '#d49a2a', crinkle = 1.0, seed = 42) {
  const size = 512;
  const rand = mulberry32(seed);

  const albedo = document.createElement('canvas');
  const bump = document.createElement('canvas');
  const rough = document.createElement('canvas');
  albedo.width = albedo.height = size;
  bump.width = bump.height = size;
  rough.width = rough.height = size;

  const aCtx = albedo.getContext('2d');
  const bCtx = bump.getContext('2d');
  const rCtx = rough.getContext('2d');

  const isDarkKapton = baseHex === '#242933';

  aCtx.fillStyle = baseHex;
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = isDarkKapton ? '#666666' : '#e6e6e6';
  rCtx.fillRect(0, 0, size, size);

  // Faceted polygonal crinkles
  const facetCount = 720;
  for (let i = 0; i < facetCount; i++) {
    const cx = rand() * size;
    const cy = rand() * size;
    const rad = 10 + rand() * 36;
    const sides = 3 + Math.floor(rand() * 3);
    const angle0 = rand() * Math.PI * 2;
    const tilt = (rand() - 0.5) * 2;

    const drawPoly = (ctx) => {
      ctx.beginPath();
      for (let s = 0; s < sides; s++) {
        const ang = angle0 + (s / sides) * Math.PI * 2 + (rand() - 0.5) * 0.45;
        const rr = rad * (0.65 + rand() * 0.55);
        const px = cx + Math.cos(ang) * rr;
        const py = cy + Math.sin(ang) * rr;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    };

    const gA = aCtx.createLinearGradient(cx - rad, cy - rad, cx + rad, cy + rad);
    const alpha = 0.16 * crinkle;
    if (isDarkKapton) {
      gA.addColorStop(0, `rgba(180, 188, 200, ${alpha * 0.7})`);
      gA.addColorStop(0.5, `rgba(14, 16, 22, ${alpha * 1.15})`);
      gA.addColorStop(1, `rgba(120, 128, 142, ${alpha * 0.55})`);
    } else {
      gA.addColorStop(0, `rgba(255, 240, 182, ${alpha * 1.1})`);
      gA.addColorStop(0.5, `rgba(118, 64, 10, ${alpha * 0.9})`);
      gA.addColorStop(1, `rgba(255, 212, 110, ${alpha * 0.95})`);
    }
    aCtx.fillStyle = gA;
    drawPoly(aCtx);
    aCtx.fill();

    const gB = bCtx.createLinearGradient(cx - rad, cy - rad, cx + rad, cy + rad);
    const hi = Math.round(180 + tilt * 68);
    const lo = Math.round(76 - tilt * 58);
    gB.addColorStop(0, `rgba(${hi},${hi},${hi},0.34)`);
    gB.addColorStop(1, `rgba(${lo},${lo},${lo},0.34)`);
    bCtx.fillStyle = gB;
    drawPoly(bCtx);
    bCtx.fill();

    const rVal = isDarkKapton
      ? Math.round(52 + rand() * 75)
      : Math.round(154 + rand() * 101); // wider roughness variation for crinkled Kapton highlights
    rCtx.fillStyle = `rgba(${rVal},${rVal},${rVal},0.48)`;
    drawPoly(rCtx);
    rCtx.fill();
  }

  // MLI blanket seam grid & Kapton tape strips
  const step = 128;
  for (let p = 0; p <= size; p += step) {
    aCtx.fillStyle = isDarkKapton ? 'rgba(12, 14, 18, 0.48)' : 'rgba(118, 64, 10, 0.46)';
    aCtx.fillRect(p - 2, 0, 4, size);
    aCtx.fillRect(0, p - 2, size, 4);

    aCtx.fillStyle = isDarkKapton ? 'rgba(90, 96, 108, 0.35)' : 'rgba(248, 198, 78, 0.40)';
    aCtx.fillRect(p - 5, 0, 10, size);
    aCtx.fillRect(0, p - 5, size, 10);

    bCtx.fillStyle = '#181818';
    bCtx.fillRect(p - 2, 0, 4, size);
    bCtx.fillRect(0, p - 2, size, 4);

    rCtx.fillStyle = '#ffffff';
    rCtx.fillRect(p - 3, 0, 6, size);
    rCtx.fillRect(0, p - 3, size, 6);
  }

  const makeTex = (canvas, isColor) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };

  return {
    map: makeTex(albedo, true),
    bumpMap: makeTex(bump, false),
    roughnessMap: makeTex(rough, false)
  };
}

// GaAs triple-junction solar cell wafers (map + bumpMap + roughnessMap)
function createSolarMaps() {
  const w = 512;
  const h = 256;
  const albedo = document.createElement('canvas');
  const bump = document.createElement('canvas');
  const rough = document.createElement('canvas');
  albedo.width = bump.width = rough.width = w;
  albedo.height = bump.height = rough.height = h;

  const aCtx = albedo.getContext('2d');
  const bCtx = bump.getContext('2d');
  const rCtx = rough.getContext('2d');

  // Dark matte substrate backing
  aCtx.fillStyle = '#090f1d';
  aCtx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#282828';
  bCtx.fillRect(0, 0, w, h);
  rCtx.fillStyle = '#c8c8c8';
  rCtx.fillRect(0, 0, w, h);

  const cols = 12;
  const rows = 6;
  const cw = w / cols;
  const ch = h / rows;
  const pad = 2.5;
  const chm = 4;

  const cellPath = (ctx, x, y, ww, hh) => {
    ctx.beginPath();
    ctx.moveTo(x + chm, y);
    ctx.lineTo(x + ww - chm, y);
    ctx.lineTo(x + ww, y + chm);
    ctx.lineTo(x + ww, y + hh - chm);
    ctx.lineTo(x + ww - chm, y + hh);
    ctx.lineTo(x + chm, y + hh);
    ctx.lineTo(x, y + hh - chm);
    ctx.lineTo(x, y + chm);
    ctx.closePath();
  };

  for (let gx = 0; gx < cols; gx++) {
    for (let gy = 0; gy < rows; gy++) {
      const x = gx * cw + pad;
      const y = gy * ch + pad;
      const ww = cw - pad * 2;
      const hh = ch - pad * 2;

      // Dark charcoal-blue photovoltaic wafer with subtle variation
      const grad = aCtx.createLinearGradient(x, y, x + ww, y + hh);
      if ((gx + gy) % 2 === 0) {
        grad.addColorStop(0, '#0f1d38');
        grad.addColorStop(1, '#0b162b');
      } else {
        grad.addColorStop(0, '#0d1a32');
        grad.addColorStop(1, '#091224');
      }
      aCtx.fillStyle = grad;
      cellPath(aCtx, x, y, ww, hh);
      aCtx.fill();

      // Chamfered wafer border highlight
      aCtx.strokeStyle = 'rgba(130, 170, 235, 0.35)';
      aCtx.lineWidth = 0.7;
      cellPath(aCtx, x, y, ww, hh);
      aCtx.stroke();

      // Raised wafer in bump map
      bCtx.fillStyle = '#cfcfcf';
      cellPath(bCtx, x, y, ww, hh);
      bCtx.fill();

      // Low roughness (glossy) wafer in roughness map
      rCtx.fillStyle = '#242424';
      cellPath(rCtx, x, y, ww, hh);
      rCtx.fill();

      // Fine horizontal collector gridlines
      aCtx.strokeStyle = 'rgba(195, 215, 245, 0.19)';
      aCtx.lineWidth = 0.5;
      for (let fy = y + 4; fy < y + hh - 3; fy += 3.5) {
        aCtx.beginPath();
        aCtx.moveTo(x + 2, fy);
        aCtx.lineTo(x + ww - 2, fy);
        aCtx.stroke();
      }

      // Vertical silver busbars
      aCtx.strokeStyle = 'rgba(220, 232, 250, 0.62)';
      aCtx.lineWidth = 0.9;
      [0.28, 0.72].forEach((frac) => {
        const bx = x + ww * frac;
        aCtx.beginPath();
        aCtx.moveTo(bx, y + 1);
        aCtx.lineTo(bx, y + hh - 1);
        aCtx.stroke();
      });

      // Silver interconnect tabs at cell corners
      aCtx.fillStyle = '#d4dde8';
      aCtx.fillRect(x - 1, y + hh * 0.5 - 1.5, 3, 3);
      aCtx.fillRect(x + ww - 2, y + hh * 0.5 - 1.5, 3, 3);
    }
  }

  const makeTex = (canvas, isColor) => {
    const t = new THREE.CanvasTexture(canvas);
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };

  return {
    map: makeTex(albedo, true),
    bumpMap: makeTex(bump, false),
    roughnessMap: makeTex(rough, false)
  };
}

// C-band SAR slotted waveguide ceramic-metallic tiles (map + bumpMap + roughnessMap)
function createSarMaps() {
  const w = 1024;
  const h = 256;
  const albedo = document.createElement('canvas');
  const bump = document.createElement('canvas');
  const rough = document.createElement('canvas');
  albedo.width = bump.width = rough.width = w;
  albedo.height = bump.height = rough.height = h;

  const aCtx = albedo.getContext('2d');
  const bCtx = bump.getContext('2d');
  const rCtx = rough.getContext('2d');

  // Segmented gold/copper-toned radar waveguide base (distinct from dark solar wings)
  aCtx.fillStyle = '#cf9240';
  aCtx.fillRect(0, 0, w, h);
  bCtx.fillStyle = '#a8a8a8';
  bCtx.fillRect(0, 0, w, h);
  rCtx.fillStyle = '#5e5e5e';
  rCtx.fillRect(0, 0, w, h);

  const tiles = 14;
  const tw = w / tiles;

  for (let i = 0; i < tiles; i++) {
    const x = i * tw;

    // Subtle tile-to-tile gold/copper tonal variation
    const tone = i % 2 === 0 ? 'rgba(255,222,165,0.10)' : 'rgba(110,60,18,0.12)';
    aCtx.fillStyle = tone;
    aCtx.fillRect(x, 0, tw, h);

    // Warm bronze tile seam border
    aCtx.strokeStyle = '#7a4b1e';
    aCtx.lineWidth = 2;
    aCtx.strokeRect(x + 1, 2, tw - 2, h - 4);
    bCtx.strokeStyle = '#2e2e2e';
    bCtx.lineWidth = 2.5;
    bCtx.strokeRect(x + 1, 2, tw - 2, h - 4);
    rCtx.strokeStyle = '#b8b8b8';
    rCtx.lineWidth = 2.5;
    rCtx.strokeRect(x + 1, 2, tw - 2, h - 4);

    // Inner sub-panel horizontal divider
    aCtx.fillStyle = '#8a5926';
    aCtx.fillRect(x + 3, h * 0.5 - 1, tw - 6, 2);
    bCtx.fillStyle = '#3c3c3c';
    bCtx.fillRect(x + 3, h * 0.5 - 1, tw - 6, 2);

    // Corner rivets
    [
      [x + 6, 8],
      [x + tw - 6, 8],
      [x + 6, h - 8],
      [x + tw - 6, h - 8]
    ].forEach(([rx, ry]) => {
      aCtx.fillStyle = '#5e3c1b';
      aCtx.beginPath();
      aCtx.arc(rx, ry, 1.8, 0, Math.PI * 2);
      aCtx.fill();
      bCtx.fillStyle = '#f0f0f0';
      bCtx.beginPath();
      bCtx.arc(rx, ry, 2, 0, Math.PI * 2);
      bCtx.fill();
    });

    // Dense rows of slotted waveguides
    for (let row = 0; row < 14; row++) {
      const sy = 16 + row * 16.5;
      if (Math.abs(sy - h * 0.5) < 6) continue;
      for (let col = 0; col < 3; col++) {
        const sx = x + 12 + col * 20;
        // Dark recessed slot
        aCtx.fillStyle = '#2d2218';
        aCtx.fillRect(sx, sy, 10, 3.2);
        // Subtle metallic copper lip below
        aCtx.fillStyle = 'rgba(255,226,170,0.34)';
        aCtx.fillRect(sx, sy + 3.2, 10, 1);

        bCtx.fillStyle = '#181818';
        bCtx.fillRect(sx, sy, 10, 3.6);
        rCtx.fillStyle = '#dcdcdc';
        rCtx.fillRect(sx, sy, 10, 3.6);
      }
    }
  }

  const makeTex = (canvas, isColor) => {
    const t = new THREE.CanvasTexture(canvas);
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };

  return {
    map: makeTex(albedo, true),
    bumpMap: makeTex(bump, false),
    roughnessMap: makeTex(rough, false)
  };
}

// Brushed aluminum / titanium PBR maps
function createBrushedMetalMaps(baseHex = '#c9d1dc', seed = 99) {
  const size = 512;
  const rand = mulberry32(seed);
  const albedo = document.createElement('canvas');
  const bump = document.createElement('canvas');
  const rough = document.createElement('canvas');
  albedo.width = albedo.height = bump.width = bump.height = rough.width = rough.height = size;

  const aCtx = albedo.getContext('2d');
  const bCtx = bump.getContext('2d');
  const rCtx = rough.getContext('2d');

  aCtx.fillStyle = baseHex;
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#484848';
  rCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 1600; i++) {
    const y = rand() * size;
    const x = rand() * size;
    const len = 40 + rand() * 180;
    const light = rand() > 0.5;
    aCtx.fillStyle = light ? 'rgba(255,255,255,0.06)' : 'rgba(30,38,48,0.06)';
    aCtx.fillRect(x, y, len, 1);

    const bv = light ? 150 : 105;
    bCtx.fillStyle = `rgba(${bv},${bv},${bv},0.2)`;
    bCtx.fillRect(x, y, len, 1);

    const rv = Math.round(52 + rand() * 54);
    rCtx.fillStyle = `rgba(${rv},${rv},${rv},0.22)`;
    rCtx.fillRect(x, y, len, 1);
  }

  const makeTex = (canvas, isColor) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };

  return {
    map: makeTex(albedo, true),
    bumpMap: makeTex(bump, false),
    roughnessMap: makeTex(rough, false)
  };
}

// Woven 2x2 twill CFRP composite maps
function createCfrpMaps() {
  const size = 256;
  const albedo = document.createElement('canvas');
  const bump = document.createElement('canvas');
  const rough = document.createElement('canvas');
  albedo.width = albedo.height = bump.width = bump.height = rough.width = rough.height = size;

  const aCtx = albedo.getContext('2d');
  const bCtx = bump.getContext('2d');
  const rCtx = rough.getContext('2d');

  aCtx.fillStyle = '#1e2229';
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#707070';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#8a8a8a';
  rCtx.fillRect(0, 0, size, size);

  const cell = 8;
  for (let y = 0; y < size; y += cell) {
    for (let x = 0; x < size; x += cell) {
      const alt = ((x / cell) + (y / cell)) % 2 === 0;
      aCtx.fillStyle = alt ? '#2e333c' : '#22262e';
      aCtx.fillRect(x, y, cell - 1, cell - 1);
      bCtx.fillStyle = alt ? '#a8a8a8' : '#585858';
      bCtx.fillRect(x, y, cell - 1, cell - 1);
      rCtx.fillStyle = alt ? '#666666' : '#9c9c9c';
      rCtx.fillRect(x, y, cell - 1, cell - 1);
    }
  }

  const makeTex = (canvas, isColor) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(3, 3);
    if (isColor) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  };

  return {
    map: makeTex(albedo, true),
    bumpMap: makeTex(bump, false),
    roughnessMap: makeTex(rough, false)
  };
}

// OSR (Optical Solar Reflector) mirror-tile radiator bay texture
function createOsrTexture() {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0e141f';
  ctx.fillRect(0, 0, size, size);
  const cols = 8;
  const rows = 6;
  const cw = size / cols;
  const ch = size / rows;
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#273852' : '#213047';
      ctx.fillRect(x * cw + 2, y * ch + 2, cw - 4, ch - 4);
      ctx.strokeStyle = 'rgba(175, 208, 245, 0.32)';
      ctx.lineWidth = 0.8;
      ctx.strokeRect(x * cw + 2.5, y * ch + 2.5, cw - 5, ch - 5);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function setExplosion(value) {
  state.targetExplosion = Math.max(0, Math.min(1, value));
  return state.targetExplosion;
}

export function getExplosion() {
  return state.targetExplosion;
}

export function focusSubsystem(id) {
  if (!id) {
    state.activeId = null;
    state.camGoalTarget.set(0, 0, 0);
    state.camGoalPos = DEFAULT_CAM_POS.clone();
    targetViewOffset.x = 0;
    targetViewOffset.y = 0;
    return null;
  }

  const sec = sectionsRef.find((s) => s.id === id);
  const group = groups[id];
  if (!sec || !group || !camera || !satRoot) return null;

  state.targetExplosion = 1;
  state.activeId = id;

  // Measure the subsystem at its target exploded world position so framing is exact (hardware meshes only)
  const prevPos = group.position.clone();
  group.position.copy(group.userData.basePos).addScaledVector(sec.explodeVec, 1);
  satRoot.updateMatrixWorld(true);
  const box = computeSubsystemBounds(group, new THREE.Box3());
  const center = new THREE.Vector3();
  box.getCenter(center);

  // Restore current animated position immediately
  group.position.copy(prevPos);
  satRoot.updateMatrixWorld(true);

  // Preferred normalized viewing direction rotated with the spacecraft
  const rawDir = (sec.camDir || sec.camOffset).clone().normalize();
  const camDir = rawDir.applyQuaternion(satRoot.quaternion).normalize();
  const worldUp = new THREE.Vector3(0, 1, 0);
  if (Math.abs(camDir.dot(worldUp)) > 0.96) worldUp.set(0, 0, 1);
  const camRight = new THREE.Vector3().crossVectors(worldUp, camDir).normalize();
  const camUp = new THREE.Vector3().crossVectors(camDir, camRight).normalize();

  // Project all 8 bounding-box corners onto the camera basis for tight, accurate extents
  let halfW = 0;
  let halfH = 0;
  let halfD = 0;
  const corner = new THREE.Vector3();
  const xs = [box.min.x, box.max.x];
  const ys = [box.min.y, box.max.y];
  const zs = [box.min.z, box.max.z];
  for (let ix = 0; ix < 2; ix++) {
    for (let iy = 0; iy < 2; iy++) {
      for (let iz = 0; iz < 2; iz++) {
        corner.set(xs[ix], ys[iy], zs[iz]).sub(center);
        halfW = Math.max(halfW, Math.abs(corner.dot(camRight)));
        halfH = Math.max(halfH, Math.abs(corner.dot(camUp)));
        halfD = Math.max(halfD, Math.abs(corner.dot(camDir)));
      }
    }
  }

  const metrics = getOpenCanvasMetrics();
  const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
  const fullAspect = metrics.w / metrics.h;
  const openHeightFrac = metrics.openH / metrics.h;
  const openWidthFrac = metrics.openW / metrics.w;

  // Target ~48% of the open canvas height and ~72% of the open canvas width
  const distForHeight = halfH / Math.max(0.05, tanHalfFov * openHeightFrac * 0.48);
  const distForWidth = halfW / Math.max(0.05, tanHalfFov * fullAspect * openWidthFrac * 0.72);
  const dist = THREE.MathUtils.clamp(Math.max(distForHeight, distForWidth) + halfD, 2.6, 27.5);

  state.camGoalTarget.copy(center);
  state.camGoalPos = center.clone().addScaledVector(camDir, dist);
  targetViewOffset.x = metrics.offsetX;
  targetViewOffset.y = metrics.offsetY;
  return sec;
}

function applySceneLighting() {
  const isOrbitDark = state.orbitMode;
  if (sunLight) sunLight.intensity = isOrbitDark ? 4.6 : 4.2;
  if (earthLight) earthLight.intensity = isOrbitDark ? 0.35 : 0.95;
  if (earthBounceLight) earthBounceLight.intensity = isOrbitDark ? 0.25 : 1.35;
  if (ambientFill) ambientFill.intensity = isOrbitDark ? 0.08 : 0.30;
  if (rimLight) rimLight.intensity = isOrbitDark ? 0.55 : 1.35;
}

export function setOrbitMode(enabled) {
  state.orbitMode = Boolean(enabled);
  if (state.orbitMode) {
    state.activeId = null;
    state.hoverId = null;
    state.targetExplosion = 0;
    targetViewOffset.x = 0;
    targetViewOffset.y = 0;
    state.camGoalTarget.set(0, 0, 0);
    state.camGoalPos = ORBIT_CAM_POS.clone();
    if (controls) {
      controls.minDistance = 7.2;
      controls.maxDistance = 32;
    }
  } else {
    state.camGoalTarget.set(0, 0, 0);
    state.camGoalPos = DEFAULT_CAM_POS.clone();
    if (controls) {
      controls.minDistance = 2.4;
      controls.maxDistance = 24;
    }
  }
  applySceneLighting();
  return state.orbitMode;
}

// Convert specular map (white ocean, black land) into a PBR roughness map (glossy ocean, matte land)
function buildRoughnessFromSpecular(image) {
  const w = image.width || 1024;
  const h = image.height || 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(image, 0, 0, w, h);
  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const spec = d[i] / 255; // 1 = ocean (glossy), 0 = land (matte)
    const rough = Math.round((0.92 - spec * 0.44) * 255); // ocean ~0.48 (soft sheen), land ~0.92 (matte)
    d[i] = rough;
    d[i + 1] = rough;
    d[i + 2] = rough;
    d[i + 3] = 255;
  }
  ctx.putImageData(imgData, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  return tex;
}

function createSarSwathGeometry() {
  // Side-looking swath fan from 5 C-band SAR panels down-and-sideways to Earth's curved surface
  const wTop = 3.4;
  const wBot = 4.35;
  const yTop = -1.08;
  const zTop = 0.68;
  const yBot = -7.65;
  const zNear = 2.15;
  const zFar = 4.95;

  const positions = new Float32Array([
    // Front/far face
    -wTop, yTop, zTop,   wTop, yTop, zTop,   wBot, yBot, zFar,
    -wTop, yTop, zTop,   wBot, yBot, zFar,  -wBot, yBot, zFar,
    // Back/near face
    -wTop, yTop, zTop,   wBot, yBot, zNear,  wTop, yTop, zTop,
    -wTop, yTop, zTop,  -wBot, yBot, zNear,  wBot, yBot, zNear
  ]);
  const uvs = new Float32Array([
    0, 0,  1, 0,  1, 1,
    0, 0,  1, 1,  0, 1,
    0, 0,  1, 1,  1, 0,
    0, 0,  0, 1,  1, 1
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

function createGroundTrackSwathGeometry() {
  // Curved glowing ribbon trailing behind the satellite along Earth's surface (above cloud layer to prevent z-fighting)
  const segs = 48;
  const arcLen = 0.92; // ~53 deg behind satellite
  const r = EARTH_RADIUS + 0.095;
  const zMin = 0.34;
  const zMax = 0.78;
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs; // 0 = tail, 1 = under current scan
    const ang = -arcLen * (1 - t);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const rNear = Math.sqrt(Math.max(1, r * r - zMin * zMin));
    const rFar = Math.sqrt(Math.max(1, r * r - zMax * zMax));

    positions.push(ca * rNear, sa * rNear, zMin);
    positions.push(ca * rFar, sa * rFar, zMax);
    uvs.push(t, 0);
    uvs.push(t, 1);

    if (i < segs) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function setXray(enabled) {
  state.xray = Boolean(enabled);
  allMats.forEach((m) => {
    m.wireframe = state.xray;
  });
  return state.xray;
}

export function setShowPins(enabled) {
  state.showPins = Boolean(enabled);
  return state.showPins;
}

export function initSatellite({ container, sections, onHover, onSelect, onPinsUpdate, onExplosionChange, onActivePinUpdate, onOrbitTelemetry }) {
  sectionsRef = sections;
  onPinsUpdateRef = onPinsUpdate || null;
  onExplosionChangeRef = onExplosionChange || null;
  onActivePinUpdateRef = onActivePinUpdate || null;
  onOrbitTelemetryRef = onOrbitTelemetry || null;
  groups = {};
  subsystemMats = {};
  subVisual = {};
  allMats = [];

  scene = new THREE.Scene();
  scene.background = new THREE.Color('#05080e');

  camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 120);
  camera.position.copy(DEFAULT_CAM_POS);

  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  scene.environment = createOrbitalEnvMap(renderer);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.enablePan = false;
  controls.enableRotate = true;
  controls.enableZoom = true;
  controls.zoomSpeed = 0.8;
  controls.minDistance = 2.4;
  controls.maxDistance = 28;
  controls.addEventListener('start', () => {
    state.camGoalPos = null;
  });

  // Starfield
  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(1400 * 3);
  for (let i = 0; i < 1400; i++) {
    const r = 38 + Math.random() * 28;
    const th = Math.random() * Math.PI * 2;
    const ph = Math.acos(2 * Math.random() - 1);
    starPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
    starPos[i * 3 + 1] = r * Math.cos(ph);
    starPos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  stars = new THREE.Points(
    starGeo,
    new THREE.PointsMaterial({ color: 0xcfdbf0, size: 0.14, transparent: true, opacity: 0.8 })
  );
  scene.add(stars);

  // Balanced orbital lighting
  ambientFill = new THREE.AmbientLight(0xdce8ff, 0.30);
  scene.add(ambientFill);

  sunLight = new THREE.DirectionalLight(0xfff6e5, 4.2);
  sunLight.position.set(10, 7, 8);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.left = -9;
  sunLight.shadow.camera.right = 9;
  sunLight.shadow.camera.top = 9;
  sunLight.shadow.camera.bottom = -9;
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 30;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.02;
  scene.add(sunLight);

  earthLight = new THREE.HemisphereLight(0x2c4878, 0x3b7fd9, 0.95);
  scene.add(earthLight);

  // Cool-blue Earthshine fill angled from below-front onto the 5 C-band SAR waveguide panels
  earthBounceLight = new THREE.DirectionalLight(0x8ec2ff, 1.35);
  earthBounceLight.position.set(1.5, -8.5, 6.5);
  scene.add(earthBounceLight);

  rimLight = new THREE.DirectionalLight(0x78b2ff, 1.35);
  rimLight.position.set(-9, -4, -6);
  scene.add(rimLight);

  // Procedural PBR Materials
  const goldMaps = createKaptonMaps('#e2a832', 1.25, 42);
  const blackMaps = createKaptonMaps('#242933', 0.95, 77);
  const solarMaps = createSolarMaps();
  const sarMaps = createSarMaps();
  const alumMaps = createBrushedMetalMaps('#cfd6e0', 101);
  const titMaps = createBrushedMetalMaps('#9ba4b2', 202);
  const cfrpMaps = createCfrpMaps();
  const osrTex = createOsrTexture();

  const matGold = new THREE.MeshStandardMaterial({
    map: goldMaps.map,
    bumpMap: goldMaps.bumpMap,
    bumpScale: 0.085,
    roughnessMap: goldMaps.roughnessMap,
    metalness: 0.92,
    roughness: 0.36
  });
  const matBlack = new THREE.MeshStandardMaterial({
    map: blackMaps.map,
    bumpMap: blackMaps.bumpMap,
    bumpScale: 0.032,
    roughnessMap: blackMaps.roughnessMap,
    metalness: 0.62,
    roughness: 0.9
  });
  const matSolar = new THREE.MeshPhysicalMaterial({
    map: solarMaps.map,
    bumpMap: solarMaps.bumpMap,
    bumpScale: 0.015,
    roughnessMap: solarMaps.roughnessMap,
    metalness: 0.42,
    roughness: 0.85,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12
  });
  const matSar = new THREE.MeshStandardMaterial({
    map: sarMaps.map,
    bumpMap: sarMaps.bumpMap,
    bumpScale: 0.032,
    roughnessMap: sarMaps.roughnessMap,
    metalness: 0.68,
    roughness: 0.42
  });
  const matWhiteStrut = new THREE.MeshStandardMaterial({
    color: 0xe6ebf2,
    metalness: 0.25,
    roughness: 0.48
  });
  const matYoke = new THREE.MeshStandardMaterial({
    color: 0x333a45,
    metalness: 0.72,
    roughness: 0.38
  });
  const matMetal = new THREE.MeshStandardMaterial({
    map: alumMaps.map,
    bumpMap: alumMaps.bumpMap,
    bumpScale: 0.012,
    roughnessMap: alumMaps.roughnessMap,
    metalness: 0.9,
    roughness: 0.85
  });
  const matTitanium = new THREE.MeshStandardMaterial({
    map: titMaps.map,
    bumpMap: titMaps.bumpMap,
    bumpScale: 0.014,
    roughnessMap: titMaps.roughnessMap,
    metalness: 0.88,
    roughness: 0.9
  });
  const matCfrp = new THREE.MeshStandardMaterial({
    map: cfrpMaps.map,
    bumpMap: cfrpMaps.bumpMap,
    bumpScale: 0.018,
    roughnessMap: cfrpMaps.roughnessMap,
    metalness: 0.35,
    roughness: 0.95
  });
  const matOsr = new THREE.MeshPhysicalMaterial({
    map: osrTex,
    metalness: 0.78,
    roughness: 0.14,
    clearcoat: 0.9,
    clearcoatRoughness: 0.08
  });
  const matLens = new THREE.MeshPhysicalMaterial({
    color: 0x1e4c8f,
    metalness: 0.85,
    roughness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    reflectivity: 1.0
  });
  const matNozzle = new THREE.MeshStandardMaterial({
    color: 0x454b54,
    metalness: 0.86,
    roughness: 0.38
  });

  allMats = [
    matGold,
    matBlack,
    matSolar,
    matSar,
    matWhiteStrut,
    matYoke,
    matMetal,
    matTitanium,
    matCfrp,
    matOsr,
    matLens,
    matNozzle
  ];

  // Satellite Root & Subsystem Groups
  satRoot = new THREE.Group();
  scene.add(satRoot);

  const clickableMeshes = [];

  function registerSubsystem(id, group) {
    groups[id] = group;
    group.userData.basePos = group.position.clone();
    const clonedSet = new Set();
    const matMap = new Map();

    const cloneMat = (m) => {
      if (matMap.has(m)) return matMap.get(m);
      const cm = m.clone();
      cm.userData.orig = {
        opacity: cm.opacity,
        transparent: cm.transparent,
        depthWrite: cm.depthWrite,
        emissive: cm.emissive ? cm.emissive.clone() : null,
        emissiveIntensity: cm.emissiveIntensity ?? 0
      };
      matMap.set(m, cm);
      clonedSet.add(cm);
      allMats.push(cm);
      return cm;
    };

    group.traverse((child) => {
      if (child.isMesh) {
        if (Array.isArray(child.material)) {
          child.material = child.material.map(cloneMat);
        } else if (child.material) {
          child.material = cloneMat(child.material);
        }
        child.castShadow = true;
        child.receiveShadow = true;
        child.userData.subsystemId = id;
        clickableMeshes.push(child);
      }
    });

    subsystemMats[id] = Array.from(clonedSet);
    subVisual[id] = { opacity: 1, emissive: 0 };
    satRoot.add(group);
  }

  // 01: C-Band SAR Antenna (long flat segmented gold/copper radar array: 5 panels side by side, gold MLI back/top)
  const gSar = new THREE.Group();
  const sarTilt = 0.34;
  const sarCenterY = -1.08;
  const sarCenterZ = 0.66;
  for (let i = -2; i <= 2; i++) {
    const px = i * 1.39;
    const panelGroup = new THREE.Group();
    panelGroup.position.set(px, sarCenterY, sarCenterZ);
    panelGroup.rotation.x = sarTilt;

    // Main panel body: gold MLI non-radiating top/back (+Y), gold/copper slotted radar face (-Y nadir)
    const panel = new THREE.Mesh(
      new THREE.BoxGeometry(1.34, 0.068, 0.72),
      [matTitanium, matTitanium, matGold, matSar, matSar, matGold]
    );
    panelGroup.add(panel);

    // Subtle front/rear brushed aluminum edge rails
    [-0.36, 0.36].forEach((rz) => {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.082, 0.025), matMetal);
      rail.position.set(0, 0, rz);
      panelGroup.add(rail);
    });

    // Rear stiffening ribs wrapped in gold/metal to match the bus MLI
    [-0.32, 0.32].forEach((rx) => {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.66), matMetal);
      rib.position.set(rx, 0.048, 0);
      panelGroup.add(rib);
    });

    gSar.add(panelGroup);

    // Mechanical spring hinges between adjacent panels
    if (i < 2) {
      const hx = px + 0.695;
      [-0.22, 0.22].forEach((hz) => {
        const hingeGroup = new THREE.Group();
        hingeGroup.position.set(hx, sarCenterY, sarCenterZ);
        hingeGroup.rotation.x = sarTilt;

        const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.045, 0.08), matWhiteStrut);
        bracket.position.set(0, 0.015, hz);
        hingeGroup.add(bracket);

        const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.12, 10), matMetal);
        barrel.rotation.x = Math.PI / 2;
        barrel.position.set(0, 0.02, hz);
        hingeGroup.add(barrel);

        [-0.042, 0.042].forEach((dz) => {
          const knuckle = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.022, 10), matTitanium);
          knuckle.rotation.x = Math.PI / 2;
          knuckle.position.set(0, 0.02, hz + dz);
          hingeGroup.add(knuckle);
        });

        gSar.add(hingeGroup);
      });
    }
  }
  // Central SAR deployment yoke attaching panel 0 upward to the taller leaner bus base
  gSar.add(createStrut(new THREE.Vector3(-0.26, -1.04, 0.62), new THREE.Vector3(-0.34, -0.75, 0.42), 0.022, matWhiteStrut));
  gSar.add(createStrut(new THREE.Vector3(0.26, -1.04, 0.62), new THREE.Vector3(0.34, -0.75, 0.42), 0.022, matWhiteStrut));
  registerSubsystem('sar', gSar);

  // 02: Dual Solar Array Wings (5 dark charcoal-blue panels per wing + flared trapezoidal metallic yoke plates)
  const gSolar = new THREE.Group();
  const yokeShape = new THREE.Shape();
  yokeShape.moveTo(0, -0.14);
  yokeShape.lineTo(0.22, -0.16);
  yokeShape.lineTo(0.62, -0.52);
  yokeShape.lineTo(0.76, -0.52);
  yokeShape.lineTo(0.76, 0.52);
  yokeShape.lineTo(0.62, 0.52);
  yokeShape.lineTo(0.22, 0.16);
  yokeShape.lineTo(0, 0.14);
  yokeShape.closePath();
  const yokeGeo = new THREE.ExtrudeGeometry(yokeShape, {
    depth: 0.026,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 1
  });
  yokeGeo.center();
  // Rotate flat into XZ plane (normal facing +Y like solar panels)
  yokeGeo.rotateX(Math.PI / 2);

  [-1, 1].forEach((side) => {
    // Solar Array Drive Assembly (SADA) root cylinder seated flush on leaner ±0.51 bus walls
    const sada = new THREE.Mesh(new THREE.CylinderGeometry(0.092, 0.105, 0.22, 16), matTitanium);
    sada.rotation.z = Math.PI / 2;
    sada.position.set(side * 0.58, 0.30, -0.18);
    gSolar.add(sada);

    // Flared trapezoidal metallic grey yoke bracket widening cleanly into panel 0
    const yokeWrap = new THREE.Group();
    yokeWrap.position.set(side * 1.00, 0.30, -0.18);
    yokeWrap.rotation.x = -0.35;
    const yokePlate = new THREE.Mesh(yokeGeo, matYoke);
    if (side === -1) yokePlate.rotation.y = Math.PI;
    yokeWrap.add(yokePlate);
    gSolar.add(yokeWrap);

    // Subtle white corner hinge brackets joining yoke plate to panel 0
    [-0.44, 0.44].forEach((hz) => {
      const hBracket = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.048, 0.064), matWhiteStrut);
      hBracket.position.set(side * 1.385, 0.30 + hz * 0.34, -0.18 + hz * 0.94);
      hBracket.rotation.x = -0.35;
      gSolar.add(hBracket);
    });

    for (let i = 0; i < 5; i++) {
      const px = side * (2.02 + i * 1.31);
      const py = 0.30 + i * 0.018;
      const pGroup = new THREE.Group();
      pGroup.position.set(px, py, -0.18);
      pGroup.rotation.x = -0.35;

      const p = new THREE.Mesh(
        new THREE.BoxGeometry(1.24, 0.036, 1.08),
        [matMetal, matMetal, matSolar, matCfrp, matMetal, matMetal]
      );
      pGroup.add(p);

      // Aluminum perimeter trim bars on outer edges
      const trim = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.044, 0.022), matMetal);
      trim.position.set(0, 0, -0.54);
      pGroup.add(trim);
      const trim2 = trim.clone();
      trim2.position.set(0, 0, 0.54);
      pGroup.add(trim2);

      gSolar.add(pGroup);

      // Crisp small white corner hinge brackets across each 0.07 frame gap
      if (i < 4) {
        const hx = side * (2.675 + i * 1.31);
        const hy = 0.309 + i * 0.018;
        [-0.44, 0.44].forEach((hz) => {
          const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.052, 0.068), matWhiteStrut);
          bracket.position.set(hx, hy + hz * 0.34, -0.18 + hz * 0.94);
          bracket.rotation.x = -0.35;
          gSolar.add(bracket);
        });
      }
    }
  });
  registerSubsystem('solar', gSolar);

  // 03: PRIMA Service Module (taller, leaner bus + crisp open white lattice truss tying to SAR support bar)
  const gBus = new THREE.Group();
  const core = new THREE.Mesh(new THREE.BoxGeometry(1.02, 1.66, 1.00), matGold);
  core.position.set(0, 0.08, 0);
  gBus.add(core);

  // Aluminum corner longeron rails
  [
    [-0.51, -0.50],
    [0.51, -0.50],
    [-0.51, 0.50],
    [0.51, 0.50]
  ].forEach(([cx, cz]) => {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.69, 0.05), matMetal);
    rail.position.set(cx, 0.08, cz);
    gBus.add(rail);
  });

  // Black Kapton thermal blanket patch on top-rear
  const topPatch = new THREE.Mesh(new THREE.BoxGeometry(0.50, 0.03, 0.42), matBlack);
  topPatch.position.set(0.20, 0.92, -0.20);
  gBus.add(topPatch);

  // Recessed OSR (Optical Solar Reflector) radiator bay on +Z face behind open truss
  const radFrame = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.96, 0.042), matBlack);
  radFrame.position.set(0, 0.14, 0.505);
  gBus.add(radFrame);
  const osrPlate = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.84, 0.02), matOsr);
  osrPlate.position.set(0, 0.14, 0.526);
  gBus.add(osrPlate);

  // Compact star-tracker baffle on upper-left bus corner
  const stHousing = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.066, 0.14, 12), matTitanium);
  stHousing.rotation.z = 0.45;
  stHousing.rotation.x = 0.3;
  stHousing.position.set(-0.40, 0.80, 0.44);
  gBus.add(stHousing);

  // Crisp open white/silver lattice truss framing outer/lower +Z face and tying down into SAR support bar
  const tZ = 0.565;
  const tX = 0.46;
  const tyLevels = [-0.72, -0.10, 0.52];
  // Vertical truss side rails
  [-tX, tX].forEach((x) => {
    gBus.add(createStrut(new THREE.Vector3(x, tyLevels[0], tZ), new THREE.Vector3(x, tyLevels[2], tZ), 0.021, matWhiteStrut));
  });
  // Horizontal crossbars
  tyLevels.forEach((y) => {
    gBus.add(createStrut(new THREE.Vector3(-tX, y, tZ), new THREE.Vector3(tX, y, tZ), 0.019, matWhiteStrut));
  });
  // 2 bays of X-diagonals
  for (let b = 0; b < 2; b++) {
    const y0 = tyLevels[b];
    const y1 = tyLevels[b + 1];
    gBus.add(createStrut(new THREE.Vector3(-tX, y0, tZ), new THREE.Vector3(tX, y1, tZ), 0.016, matWhiteStrut));
    gBus.add(createStrut(new THREE.Vector3(tX, y0, tZ), new THREE.Vector3(-tX, y1, tZ), 0.016, matWhiteStrut));
  }
  // Horizontal white SAR support bar & diagonal tie-down struts from lower bus corners
  const sarBarY = -1.04;
  const sarBarZ = 0.64;
  gBus.add(createStrut(new THREE.Vector3(-0.92, sarBarY, sarBarZ), new THREE.Vector3(0.92, sarBarY, sarBarZ), 0.022, matWhiteStrut));
  [-1, 1].forEach((side) => {
    const bLowFront = new THREE.Vector3(side * tX, -0.72, tZ);
    const bLowBack = new THREE.Vector3(side * 0.47, -0.72, -0.42);
    const sarInner = new THREE.Vector3(side * 0.46, sarBarY, sarBarZ);
    const sarOuter = new THREE.Vector3(side * 0.90, sarBarY, sarBarZ);
    gBus.add(createStrut(bLowFront, sarInner, 0.020, matWhiteStrut));
    gBus.add(createStrut(bLowBack, sarInner, 0.018, matWhiteStrut));
    gBus.add(createStrut(bLowFront, sarOuter, 0.019, matWhiteStrut));
  });
  registerSubsystem('bus', gBus);

  // 04: Payload Module & Open CFRP Truss (seated on leaner y = +0.91 bus top)
  const gPayload = new THREE.Group();
  const basePlate = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.055, 0.84), matCfrp);
  basePlate.position.set(0, 0.935, 0.04);
  gPayload.add(basePlate);

  const upperDeck = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.05, 0.78), matCfrp);
  upperDeck.position.set(0, 1.17, 0.04);
  gPayload.add(upperDeck);

  // Vertical corner struts + diagonal cross-braces + node collars
  const corners = [
    [-0.40, -0.32],
    [0.40, -0.32],
    [-0.40, 0.38],
    [0.40, 0.38]
  ];
  corners.forEach(([x, z]) => {
    const pLow = new THREE.Vector3(x, 0.945, z);
    const pHigh = new THREE.Vector3(x, 1.17, z);
    gPayload.add(createStrut(pLow, pHigh, 0.022, matCfrp));
    [pLow, pHigh].forEach((p) => {
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.035, 10), matMetal);
      collar.position.copy(p);
      gPayload.add(collar);
    });
  });
  // Diagonal braces on front and rear truss faces
  gPayload.add(createStrut(new THREE.Vector3(-0.40, 0.945, 0.38), new THREE.Vector3(0.40, 1.17, 0.38), 0.015, matCfrp));
  gPayload.add(createStrut(new THREE.Vector3(0.40, 0.945, -0.32), new THREE.Vector3(-0.40, 1.17, -0.32), 0.015, matCfrp));

  // Payload electronics housing wrapped in gold + black Kapton
  const electronics = new THREE.Mesh(new THREE.BoxGeometry(0.70, 0.38, 0.54), matGold);
  electronics.position.set(0, 1.38, 0.05);
  gPayload.add(electronics);
  const topCap = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.05, 0.56), matBlack);
  topCap.position.set(0, 1.58, 0.05);
  gPayload.add(topCap);

  // Waveguide feed conduit
  const conduit = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.44, 10), matMetal);
  conduit.position.set(0.25, 1.26, 0.36);
  gPayload.add(conduit);
  registerSubsystem('payload', gPayload);

  // 05: Optical Laser & X-Band Comms
  const gComms = new THREE.Group();
  // Parabolic X-band dish profile via LatheGeometry
  const dishPts = [];
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    const r = t * 0.34;
    const y = t * t * 0.13;
    dishPts.push(new THREE.Vector2(r, y));
  }
  const dishGeo = new THREE.LatheGeometry(dishPts, 28);
  const dishMat = matMetal.clone();
  dishMat.side = THREE.DoubleSide;
  allMats.push(dishMat);

  const dishGroup = new THREE.Group();
  dishGroup.position.set(-1.02, -0.24, 0.48);
  dishGroup.rotation.x = Math.PI * 0.68;
  const dish = new THREE.Mesh(dishGeo, dishMat);
  dishGroup.add(dish);

  // Dish feed horn + tripod legs
  const feedHorn = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.036, 0.11, 10), matTitanium);
  feedHorn.position.set(0, 0.24, 0);
  dishGroup.add(feedHorn);
  for (let k = 0; k < 3; k++) {
    const ang = (k / 3) * Math.PI * 2;
    const rimPt = new THREE.Vector3(Math.cos(ang) * 0.27, 0.085, Math.sin(ang) * 0.27);
    dishGroup.add(createStrut(rimPt, new THREE.Vector3(0, 0.22, 0), 0.008, matMetal, 6));
  }
  gComms.add(dishGroup);

  // Dish wall mounting flange & gimbal support boom connecting firmly to the -0.51 bus wall
  const dishFlange = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.065, 0.04, 14), matTitanium);
  dishFlange.rotation.z = Math.PI / 2;
  dishFlange.position.set(-0.52, -0.24, 0.40);
  gComms.add(dishFlange);
  gComms.add(createStrut(new THREE.Vector3(-0.52, -0.24, 0.40), new THREE.Vector3(-1.02, -0.24, 0.48), 0.022, matTitanium));

  // Zenith optical laser comms terminal seated on the taller payload shoulder
  const laserBox = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.30, 0.32), matTitanium);
  laserBox.position.set(-0.52, 1.32, -0.20);
  gComms.add(laserBox);

  const gimbalRing = new THREE.Mesh(new THREE.TorusGeometry(0.135, 0.018, 10, 24), matMetal);
  gimbalRing.rotation.x = Math.PI / 2;
  gimbalRing.position.set(-0.52, 1.47, -0.20);
  gComms.add(gimbalRing);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.115, 0.115, 0.14, 20), matBlack);
  barrel.position.set(-0.52, 1.53, -0.20);
  gComms.add(barrel);

  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.094, 0.094, 0.04, 20), matLens);
  lens.position.set(-0.52, 1.59, -0.20);
  gComms.add(lens);

  // Sunshade baffle rim
  const baffle = new THREE.Mesh(new THREE.CylinderGeometry(0.122, 0.118, 0.06, 20, 1, true), matTitanium);
  baffle.position.set(-0.52, 1.62, -0.20);
  gComms.add(baffle);
  registerSubsystem('comms', gComms);

  // 06: Propulsion Module (flush on +0.51 bus wall)
  const gProp = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.43, 0.28, 28), matMetal);
  ring.rotation.z = Math.PI / 2;
  ring.position.set(0.69, 0.04, 0.0);
  gProp.add(ring);

  const flange = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.025, 10, 28), matTitanium);
  flange.rotation.y = Math.PI / 2;
  flange.position.set(0.82, 0.04, 0.0);
  gProp.add(flange);

  const tank = new THREE.Mesh(new THREE.SphereGeometry(0.30, 24, 24), matTitanium);
  tank.position.set(1.04, 0.04, 0.0);
  gProp.add(tank);

  const weldSeam = new THREE.Mesh(new THREE.TorusGeometry(0.302, 0.011, 8, 28), matMetal);
  weldSeam.rotation.y = Math.PI / 2;
  weldSeam.position.set(1.04, 0.04, 0.0);
  gProp.add(weldSeam);

  const pressTank = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 16), matMetal);
  pressTank.position.set(0.90, 0.26, -0.20);
  gProp.add(pressTank);

  [
    [0.22, 0.22],
    [0.22, -0.22],
    [-0.22, 0.22],
    [-0.22, -0.22]
  ].forEach(([dy, dz]) => {
    gProp.add(createStrut(new THREE.Vector3(0.65, 0.04 + dy * 1.4, dz * 1.4), new THREE.Vector3(0.98, 0.04 + dy * 0.85, dz * 0.85), 0.014, matMetal, 6));
    const nozzle = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.105, 12), matNozzle);
    nozzle.rotation.z = -Math.PI / 2;
    nozzle.position.set(1.27, 0.04 + dy * 0.9, dz * 0.9);
    gProp.add(nozzle);
  });
  registerSubsystem('propulsion', gProp);

  // Dashed Explosion Axis Guides
  guideMat = new THREE.LineDashedMaterial({
    color: 0x8b95a7,
    dashSize: 0.12,
    gapSize: 0.12,
    transparent: true,
    opacity: 0.35
  });
  const guideLines = [];
  sectionsRef.forEach((sec) => {
    if (sec.explodeVec.lengthSq() === 0) return;
    const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), sec.explodeVec.clone()]);
    const line = new THREE.Line(g, guideMat);
    line.userData.excludeFromBounds = true;
    line.computeLineDistances();
    satRoot.add(line);
    guideLines.push({ line, sec });
  });

  // Subtle 3D bounding-edge selection frame for the active subsystem
  const boxEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
  activeBoxMat = new THREE.LineBasicMaterial({
    color: 0xd4a853,
    transparent: true,
    opacity: 0,
    depthTest: false
  });
  activeBox = new THREE.LineSegments(boxEdges, activeBoxMat);
  activeBox.visible = false;
  activeBox.renderOrder = 10;
  scene.add(activeBox);

  // Reusable Orbit View Assets (real equirectangular Earth textures, clouds, night city lights, GLSL Fresnel atmosphere)
  orbitGroup = new THREE.Group();
  orbitGroup.visible = false;
  scene.add(orbitGroup);

  const texLoader = new THREE.TextureLoader();
  const sunDirWorld = sunLight.position.clone().normalize();

  const earthMat = new THREE.MeshStandardMaterial({
    color: 0x0b2244, // Graceful fallback ocean color if albedo fails to load
    roughness: 0.78,
    metalness: 0.04,
    normalScale: new THREE.Vector2(0.85, 0.85),
    transparent: true,
    opacity: 0
  });
  earthMesh = new THREE.Mesh(new THREE.SphereGeometry(EARTH_RADIUS, 64, 48), earthMat);
  orbitGroup.add(earthMesh);

  texLoader.load(
    './assets/earth/earth_albedo.jpg',
    (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      earthMat.map = tex;
      earthMat.color.set(0xffffff);
      earthMat.needsUpdate = true;
    },
    undefined,
    (err) => console.warn('Failed to load Earth albedo texture:', err)
  );

  texLoader.load(
    './assets/earth/earth_normal.jpg',
    (tex) => {
      tex.anisotropy = 4;
      earthMat.normalMap = tex;
      earthMat.needsUpdate = true;
    },
    undefined,
    (err) => console.warn('Failed to load Earth normal texture:', err)
  );

  texLoader.load(
    './assets/earth/earth_specular.jpg',
    (tex) => {
      earthMat.roughnessMap = buildRoughnessFromSpecular(tex.image);
      earthMat.roughness = 1.0;
      earthMat.needsUpdate = true;
      tex.dispose();
    },
    undefined,
    (err) => console.warn('Failed to load Earth specular texture:', err)
  );

  // Night-side city lights masked by sun direction onto the shadowed hemisphere
  earthNightMat = new THREE.ShaderMaterial({
    uniforms: {
      uNightMap: { value: null },
      uSunDir: { value: sunDirWorld.clone() },
      uOpacity: { value: 0 },
      uIntensity: { value: 0.95 }
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      void main() {
        vUv = uv;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D uNightMap;
      uniform vec3 uSunDir;
      uniform float uOpacity;
      uniform float uIntensity;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      void main() {
        float ndl = dot(normalize(vWorldNormal), normalize(uSunDir));
        float nightMask = smoothstep(0.14, -0.22, ndl);
        vec3 city = texture2D(uNightMap, vUv).rgb * vec3(1.15, 0.95, 0.68);
        float alpha = nightMask * uOpacity * uIntensity;
        gl_FragColor = vec4(city * alpha, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  earthNightMesh = new THREE.Mesh(new THREE.SphereGeometry(EARTH_RADIUS + 0.008, 64, 48), earthNightMat);
  earthNightMesh.renderOrder = 2;
  orbitGroup.add(earthNightMesh);

  texLoader.load(
    './assets/earth/earth_night.jpg',
    (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      earthNightMat.uniforms.uNightMap.value = tex;
    },
    undefined,
    (err) => console.warn('Failed to load Earth night-lights texture:', err)
  );

  // Translucent equirectangular cloud layer (radius * 1.012)
  const cloudMat = new THREE.MeshStandardMaterial({
    transparent: true,
    opacity: 0,
    depthWrite: false,
    roughness: 0.95,
    metalness: 0.0
  });
  cloudMesh = new THREE.Mesh(new THREE.SphereGeometry(EARTH_RADIUS * 1.012, 48, 36), cloudMat);
  cloudMesh.renderOrder = 3;
  orbitGroup.add(cloudMesh);

  texLoader.load(
    './assets/earth/earth_clouds.png',
    (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      cloudMat.map = tex;
      cloudMat.needsUpdate = true;
    },
    undefined,
    (err) => console.warn('Failed to load Earth cloud texture:', err)
  );

  // Inner sunlit rim scatter on the planet limb
  atmoInnerMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color('#74bfff') },
      uSunDir: { value: sunDirWorld.clone() },
      uIntensity: { value: 0.42 },
      uOpacity: { value: 0 }
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform vec3 uSunDir;
      uniform float uIntensity;
      uniform float uOpacity;
      varying vec3 vNormal;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        float rim = pow(1.0 - max(0.0, dot(vNormal, vViewDir)), 4.2);
        float sunSide = smoothstep(-0.25, 0.55, dot(vWorldNormal, normalize(uSunDir)));
        float alpha = rim * (0.06 + 0.94 * sunSide) * uIntensity * uOpacity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    side: THREE.FrontSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const atmoInnerMesh = new THREE.Mesh(new THREE.SphereGeometry(EARTH_RADIUS + 0.016, 48, 36), atmoInnerMat);
  atmoInnerMesh.renderOrder = 4;
  orbitGroup.add(atmoInnerMesh);

  // Outer GLSL Fresnel atmosphere halo (BackSide): fades smoothly to 0 alpha at outer silhouette edge
  atmoMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color('#5aaeff') },
      uSunDir: { value: sunDirWorld.clone() },
      uIntensity: { value: 0.78 },
      uOpacity: { value: 0 }
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(-mvPos.xyz);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform vec3 uSunDir;
      uniform float uIntensity;
      uniform float uOpacity;
      varying vec3 vNormal;
      varying vec3 vWorldNormal;
      varying vec3 vViewDir;
      void main() {
        float rim = pow(max(0.0, dot(-vNormal, vViewDir)), 4.8);
        float sunSide = smoothstep(-0.25, 0.55, dot(vWorldNormal, normalize(uSunDir)));
        float alpha = rim * (0.08 + 0.92 * sunSide) * uIntensity * uOpacity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const atmoMesh = new THREE.Mesh(new THREE.SphereGeometry(EARTH_RADIUS * 1.04, 64, 48), atmoMat);
  atmoMesh.renderOrder = 5;
  orbitGroup.add(atmoMesh);

  orbitPlaneGroup = new THREE.Group();
  orbitPlaneGroup.rotation.z = 0.22;
  orbitPlaneGroup.rotation.x = 0.14;
  orbitGroup.add(orbitPlaneGroup);

  // Faint dashed orbital ring showing Sentinel-1's flight path
  const ringPts = [];
  const ringSegs = 128;
  for (let i = 0; i <= ringSegs; i++) {
    const a = (i / ringSegs) * Math.PI * 2;
    ringPts.push(new THREE.Vector3(Math.cos(a) * ORBIT_RADIUS, Math.sin(a) * ORBIT_RADIUS, 0));
  }
  const ringGeo = new THREE.BufferGeometry().setFromPoints(ringPts);
  orbitRingMat = new THREE.LineDashedMaterial({
    color: 0x8aa6cf,
    dashSize: 0.28,
    gapSize: 0.22,
    transparent: true,
    opacity: 0
  });
  const orbitRing = new THREE.Line(ringGeo, orbitRingMat);
  orbitRing.userData.excludeFromBounds = true;
  orbitRing.computeLineDistances();
  orbitPlaneGroup.add(orbitRing);

  // Curved ground-track swath ribbon trailing behind the satellite on Earth's surface
  swathTrackMat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color('#67dbff') },
      uOpacity: { value: 0 }
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      void main() {
        float edge = sin(vUv.y * 3.14159265);
        float trail = smoothstep(0.0, 0.9, vUv.x);
        float alpha = trail * (0.28 + 0.72 * edge) * 0.52 * uOpacity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  swathTrackGroup = new THREE.Group();
  swathTrackGroup.userData.excludeFromBounds = true;
  const swathTrackMesh = new THREE.Mesh(createGroundTrackSwathGeometry(), swathTrackMat);
  swathTrackMesh.userData.excludeFromBounds = true;
  swathTrackMesh.renderOrder = 7;
  swathTrackGroup.add(swathTrackMesh);
  orbitPlaneGroup.add(swathTrackGroup);

  // Side-looking C-Band SAR swath fan attached directly to gSar
  sarSwathMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color('#59d2ff') },
      uBaseOpacity: { value: 0.32 },
      uBlend: { value: 0 }
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uColor;
      uniform float uBaseOpacity;
      uniform float uBlend;
      varying vec2 vUv;
      void main() {
        float fadeY = smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.75, 1.0, vUv.y));
        float pulse = 0.55 + 0.45 * sin((vUv.y * 18.0) - uTime * 5.2);
        float edge = sin(vUv.x * 3.14159265);
        float alpha = (0.35 + 0.65 * pulse) * (0.3 + 0.7 * edge) * fadeY * uBaseOpacity * uBlend;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  sarSwathMesh = new THREE.Mesh(createSarSwathGeometry(), sarSwathMat);
  sarSwathMesh.userData.excludeFromBounds = true;
  sarSwathMesh.visible = false;
  sarSwathMesh.renderOrder = 8;
  groups.sar.add(sarSwathMesh);

  // Raycasting
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let downX = 0;
  let downY = 0;

  container.addEventListener('pointerdown', (e) => {
    downX = e.clientX;
    downY = e.clientY;
  });

  container.addEventListener('pointermove', (e) => {
    if (state.orbitMode) {
      if (state.hoverId !== null) {
        state.hoverId = null;
        onHover?.(null, e.clientX, e.clientY);
      }
      return;
    }
    pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(clickableMeshes, false);
    if (hits.length > 0) {
      const id = hits[0].object.userData.subsystemId;
      state.hoverId = id;
      onHover?.(id, e.clientX, e.clientY);
    } else {
      state.hoverId = null;
      onHover?.(null, e.clientX, e.clientY);
    }
  });

  container.addEventListener('pointerup', (e) => {
    if (state.orbitMode) return;
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
    if (state.hoverId) onSelect?.(state.hoverId);
  });

  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = window.innerHeight;
    camera.aspect = w / h;
    if (state.activeId) {
      const m = getOpenCanvasMetrics();
      targetViewOffset.x = m.offsetX;
      targetViewOffset.y = m.offsetY;
      curViewOffset.x = m.offsetX;
      curViewOffset.y = m.offsetY;
      camera.setViewOffset(w, h, curViewOffset.x, curViewOffset.y, w, h);
    } else {
      camera.clearViewOffset();
    }
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  });

  // Animation loop
  const projVec = new THREE.Vector3();
  const activeBox3 = new THREE.Box3();
  const activeCenter = new THREE.Vector3();
  const activeSize = new THREE.Vector3();
  const accentColor = new THREE.Color(0xd4a853);
  const orbitLocalPos = new THREE.Vector3();
  const orbitWorldPos = new THREE.Vector3();
  const orbitBasis = new THREE.Matrix4();
  const orbitLocalQuat = new THREE.Quaternion();
  const orbitWorldQuat = new THREE.Quaternion();
  const planeWorldQuat = new THREE.Quaternion();
  const satX = new THREE.Vector3();
  const satY = new THREE.Vector3();
  const satZ = new THREE.Vector3(0, 0, 1);
  const originPos = new THREE.Vector3(0, 0, 0);
  const earthLocalVec = new THREE.Vector3();
  let lastReportedExplosion = -1;
  let lastTelemTime = 0;
  const clock = new THREE.Clock();

  function animate(now = 0) {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.1);
    state.explosion += (state.targetExplosion - state.explosion) * 0.08;

    const targetOrbit = state.orbitMode ? 1 : 0;
    orbitBlend += (targetOrbit - orbitBlend) * 0.06;
    if (Math.abs(targetOrbit - orbitBlend) < 0.002) orbitBlend = targetOrbit;

    if (onExplosionChangeRef && Math.abs(state.explosion - lastReportedExplosion) > 0.0005) {
      lastReportedExplosion = state.explosion;
      onExplosionChangeRef(state.explosion);
    }

    if (orbitBlend > 0.005) {
      orbitGroup.visible = true;
      orbitAngle += ORBIT_ANGULAR_SPEED * dt;
      earthMesh.rotation.y += EARTH_ROT_SPEED * dt;
      earthNightMesh.rotation.y = earthMesh.rotation.y;
      cloudMesh.rotation.y += CLOUD_ROT_SPEED * dt;

      // Fade Earth, night lights, clouds, atmosphere, ring, and trailing ground-track ribbon
      earthMesh.material.opacity = orbitBlend;
      earthMesh.material.depthWrite = orbitBlend > 0.92;
      earthNightMat.uniforms.uOpacity.value = orbitBlend;
      cloudMesh.material.opacity = 0.72 * orbitBlend;
      atmoInnerMat.uniforms.uOpacity.value = orbitBlend;
      atmoMat.uniforms.uOpacity.value = orbitBlend;
      orbitRingMat.opacity = 0.34 * orbitBlend;
      swathTrackMat.uniforms.uOpacity.value = orbitBlend;
      swathTrackGroup.rotation.z = orbitAngle;

      // Animated side-looking SAR swath fan
      sarSwathMesh.visible = true;
      sarSwathMat.uniforms.uTime.value = now * 0.001;
      sarSwathMat.uniforms.uBlend.value = orbitBlend;

      // Compute satellite position & attitude along the inclined LEO track
      const ca = Math.cos(orbitAngle);
      const sa = Math.sin(orbitAngle);
      orbitLocalPos.set(ca * ORBIT_RADIUS, sa * ORBIT_RADIUS, 0);
      orbitPlaneGroup.updateMatrixWorld(true);
      orbitWorldPos.copy(orbitLocalPos).applyMatrix4(orbitPlaneGroup.matrixWorld);

      // Right-handed orbital frame: +X velocity tangent, +Y zenith (so -Y SAR nadir faces Earth), +Z side-look
      satX.set(sa, -ca, 0);
      satY.set(ca, sa, 0);
      orbitBasis.makeBasis(satX, satY, satZ);
      orbitLocalQuat.setFromRotationMatrix(orbitBasis);
      orbitPlaneGroup.getWorldQuaternion(planeWorldQuat);
      orbitWorldQuat.copy(planeWorldQuat).multiply(orbitLocalQuat);

      const s = THREE.MathUtils.lerp(1.0, ORBIT_SAT_SCALE, orbitBlend);
      satRoot.scale.setScalar(s);
      satRoot.position.lerpVectors(originPos, orbitWorldPos, orbitBlend);
      satRoot.quaternion.slerp(orbitWorldQuat, 0.14 + 0.86 * orbitBlend);

      // Live LAT / LON telemetry (~10 Hz)
      if (onOrbitTelemetryRef && state.orbitMode && now - lastTelemTime > 100) {
        lastTelemTime = now;
        earthLocalVec.copy(orbitWorldPos).applyAxisAngle(new THREE.Vector3(0, 1, 0), -earthMesh.rotation.y).normalize();
        const lat = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(earthLocalVec.y, -1, 1)));
        const lon = THREE.MathUtils.radToDeg(Math.atan2(earthLocalVec.x, earthLocalVec.z));
        onOrbitTelemetryRef({ lat, lon });
      }
    } else {
      orbitGroup.visible = false;
      sarSwathMesh.visible = false;
      satRoot.scale.setScalar(1.0);
      satRoot.position.set(0, 0, 0);
      satRoot.rotation.x *= 0.9;
      satRoot.rotation.z *= 0.9;
      if (state.explosion < 0.05 && !state.activeId) {
        satRoot.rotation.y += 0.0022;
      }
    }

    sectionsRef.forEach((sec) => {
      const g = groups[sec.id];
      g.position.copy(g.userData.basePos).addScaledVector(sec.explodeVec, state.explosion);

      // Smoothly dim unselected subsystems & apply subtle amber highlight to active one
      const vis = subVisual[sec.id];
      const mats = subsystemMats[sec.id];
      if (vis && mats) {
        const isActive = state.activeId === sec.id;
        const targetOp = state.activeId ? (isActive ? 1.0 : 0.24) : 1.0;
        const targetEm = isActive ? 0.18 : 0.0;
        vis.opacity += (targetOp - vis.opacity) * 0.12;
        vis.emissive += (targetEm - vis.emissive) * 0.12;

        if (!state.activeId && vis.opacity > 0.995 && vis.emissive < 0.002) {
          vis.opacity = 1.0;
          vis.emissive = 0.0;
          mats.forEach((m) => {
            const orig = m.userData.orig;
            if (!orig) return;
            m.opacity = orig.opacity;
            m.transparent = orig.transparent;
            m.depthWrite = orig.depthWrite;
            if (m.emissive && orig.emissive) {
              m.emissive.copy(orig.emissive);
              m.emissiveIntensity = orig.emissiveIntensity;
            }
          });
        } else {
          mats.forEach((m) => {
            const orig = m.userData.orig;
            if (!orig) return;
            m.opacity = vis.opacity;
            const dimmed = vis.opacity < 0.995;
            m.transparent = dimmed ? true : orig.transparent;
            m.depthWrite = dimmed ? false : orig.depthWrite;
            if (m.emissive && orig.emissive) {
              if (vis.emissive > 0.002) {
                m.emissive.copy(accentColor);
                m.emissiveIntensity = vis.emissive;
              } else {
                m.emissive.copy(orig.emissive);
                m.emissiveIntensity = orig.emissiveIntensity;
              }
            }
          });
        }
      }
    });

    // Subtle wireframe bounding box & persistent pin around active subsystem
    const targetBoxOp = state.activeId ? 0.42 : 0;
    activeBoxOpacity += (targetBoxOp - activeBoxOpacity) * 0.12;
    if (state.activeId && groups[state.activeId]) {
      computeSubsystemBounds(groups[state.activeId], activeBox3);
      activeBox3.getCenter(activeCenter);
      activeBox3.getSize(activeSize);
      activeBox.position.copy(activeCenter);
      activeBox.scale.set(
        Math.max(0.12, activeSize.x + 0.08),
        Math.max(0.12, activeSize.y + 0.08),
        Math.max(0.12, activeSize.z + 0.08)
      );
      activeBox.visible = activeBoxOpacity > 0.01;
      activeBoxMat.opacity = activeBoxOpacity;

      if (onActivePinUpdateRef) {
        projVec.set(activeCenter.x, activeBox3.max.y + 0.08, activeCenter.z);
        projVec.project(camera);
        onActivePinUpdateRef({
          id: state.activeId,
          x: (projVec.x * 0.5 + 0.5) * window.innerWidth,
          y: (-projVec.y * 0.5 + 0.5) * window.innerHeight,
          visible: projVec.z < 1
        });
      }
    } else {
      activeBox.visible = activeBoxOpacity > 0.01;
      activeBoxMat.opacity = activeBoxOpacity;
      if (onActivePinUpdateRef) onActivePinUpdateRef(null);
    }

    guideLines.forEach(({ line }) => {
      line.visible = state.explosion > 0.04;
      guideMat.opacity = Math.min(0.35, state.explosion * 0.45);
    });

    if (state.camGoalPos) {
      camera.position.lerp(state.camGoalPos, 0.07);
      controls.target.lerp(state.camGoalTarget, 0.07);
      if (camera.position.distanceTo(state.camGoalPos) < 0.05 && controls.target.distanceTo(state.camGoalTarget) < 0.05) {
        state.camGoalPos = null;
      }
    }

    // Smoothly shift viewport center so focused subsystem frames inside the open canvas area
    curViewOffset.x += (targetViewOffset.x - curViewOffset.x) * 0.08;
    curViewOffset.y += (targetViewOffset.y - curViewOffset.y) * 0.08;
    if (Math.abs(curViewOffset.x) > 0.25 || Math.abs(curViewOffset.y) > 0.25) {
      camera.setViewOffset(
        window.innerWidth,
        window.innerHeight,
        curViewOffset.x,
        curViewOffset.y,
        window.innerWidth,
        window.innerHeight
      );
    } else if (camera.view && camera.view.enabled) {
      curViewOffset.x = 0;
      curViewOffset.y = 0;
      camera.clearViewOffset();
    }

    if (state.showPins && onPinsUpdateRef) {
      const positions = {};
      sectionsRef.forEach((sec) => {
        groups[sec.id].getWorldPosition(projVec);
        projVec.project(camera);
        positions[sec.id] = {
          x: (projVec.x * 0.5 + 0.5) * window.innerWidth,
          y: (-projVec.y * 0.5 + 0.5) * window.innerHeight
        };
      });
      onPinsUpdateRef(positions);
    }

    controls.update();
    renderer.render(scene, camera);
  }
  animate();
}
