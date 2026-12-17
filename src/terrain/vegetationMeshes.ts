import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash2 } from './math';

const _srgb = new THREE.Color();

/**
 * Converts an sRGB [0..1] triple into linear-sRGB for Three.js r152+ vertex colors.
 */
function srgbToLinear(r: number, g: number, b: number): [number, number, number] {
  _srgb.setRGB(r, g, b, THREE.SRGBColorSpace);
  return [_srgb.r, _srgb.g, _srgb.b];
}

/**
 * Paints linear vertex colors onto a geometry while preserving UVs (important for textured bark & foliage cards).
 */
function paintGeometry(
  geo: THREE.BufferGeometry,
  colorFn: (x: number, y: number, z: number, nx: number, ny: number, nz: number) => [number, number, number]
): THREE.BufferGeometry {
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
  const pos = nonIndexed.attributes.position;
  const norm = nonIndexed.attributes.normal;
  if (!nonIndexed.attributes.uv) {
    const uvs = new Float32Array(pos.count * 2);
    nonIndexed.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const [sr, sg, sb] = colorFn(
      pos.getX(i),
      pos.getY(i),
      pos.getZ(i),
      norm ? norm.getX(i) : 0,
      norm ? norm.getY(i) : 1,
      norm ? norm.getZ(i) : 0
    );
    const [lr, lg, lb] = srgbToLinear(sr, sg, sb);
    colors[i * 3] = lr;
    colors[i * 3 + 1] = lg;
    colors[i * 3 + 2] = lb;
  }
  nonIndexed.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return nonIndexed;
}

function perturbVertices(geo: THREE.BufferGeometry, seed: number, ampX: number, ampY: number, ampZ: number): void {
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const qx = Math.round(x * 100);
    const qy = Math.round(y * 100);
    const qz = Math.round(z * 100);
    const hx = hash2(qx + seed, qy * 13 + qz * 37) - 0.5;
    const hy = hash2(qy + seed + 101, qx * 29 + qz * 17) - 0.5;
    const hz = hash2(qz + seed + 211, qx * 19 + qy * 43) - 0.5;
    pos.setXYZ(i, x + hx * ampX, y + hy * ampY, z + hz * ampZ);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

/**
 * Combines bark parts (material group 0) and foliage parts (material group 1) into a single BufferGeometry
 * so InstancedMesh renders realistic textured bark AND alpha-tested foliage cards in one draw call.
 */
function mergeBarkAndFoliage(
  barkParts: THREE.BufferGeometry[],
  foliageParts: THREE.BufferGeometry[]
): THREE.BufferGeometry {
  const barkGeo = mergeGeometries(barkParts, false);
  const foliageGeo = mergeGeometries(foliageParts, false);
  barkParts.forEach((p) => p.dispose());
  foliageParts.forEach((p) => p.dispose());

  const barkCount = barkGeo.attributes.position.count;
  const foliageCount = foliageGeo.attributes.position.count;
  const combined = mergeGeometries([barkGeo, foliageGeo], false);
  barkGeo.dispose();
  foliageGeo.dispose();

  combined.clearGroups();
  combined.addGroup(0, barkCount, 0);
  combined.addGroup(barkCount, foliageCount, 1);
  return combined;
}

// ---- Procedural Realistic Botanical Textures ----

export function createBarkTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#c8bfb5';
  ctx.fillRect(0, 0, 128, 256);

  // Vertical bark fissures & plates
  for (let i = 0; i < 420; i++) {
    const x = hash2(i, 11) * 128;
    const y = hash2(i, 29) * 256;
    const w = 1.2 + hash2(i, 47) * 3.5;
    const h = 14 + hash2(i, 71) * 52;
    const dark = hash2(i, 97) > 0.4;
    ctx.fillStyle = dark ? 'rgba(55, 42, 30, 0.35)' : 'rgba(225, 214, 198, 0.28)';
    ctx.fillRect(x, y, w, h);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function createPineNeedleTexture(): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, S, S);

  // Central woody twig spine radiating outward from bottom-center (128, 245) to top (128, 18)
  ctx.strokeStyle = '#3d2c1e';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(128, 248);
  ctx.lineTo(128, 24);
  ctx.stroke();

  // Secondary lateral twigs + dense feathery needle sprays
  const branches = 11;
  for (let b = 0; b < branches; b++) {
    const t = b / (branches - 1);
    const by = 228 - t * 195;
    const span = (1 - t * 0.72) * 102;
    for (const dir of [-1, 1]) {
      const ex = 128 + dir * span;
      const ey = by - 22 - (1 - t) * 10;
      ctx.strokeStyle = '#3e2d1f';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(128, by);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      // Needles along lateral twig (dense, bright enough to avoid dark mipmap bleed)
      const needles = 38;
      for (let n = 0; n < needles; n++) {
        const nt = n / (needles - 1);
        const nx = 128 + (ex - 128) * nt;
        const ny = by + (ey - by) * nt;
        const nLen = 14 + hash2(b * 41 + n, dir + 9) * 14;
        const ang = Math.atan2(ey - by, ex - 128) + (hash2(n, b + 5) > 0.5 ? 0.58 : -0.58);
        const shade = 0.78 + hash2(n * 7, b * 13) * 0.40;
        const r = Math.min(255, Math.round(64 * shade));
        const g = Math.min(255, Math.round(122 * shade));
        const bl = Math.min(255, Math.round(52 * shade));
        ctx.strokeStyle = `rgb(${r},${g},${bl})`;
        ctx.lineWidth = 3.6;
        ctx.beginPath();
        ctx.moveTo(nx, ny);
        ctx.lineTo(nx + Math.cos(ang) * nLen, ny + Math.sin(ang) * nLen);
        ctx.stroke();
      }
    }
  }

  // Crown needles at apex
  for (let i = 0; i < 48; i++) {
    const a = -Math.PI / 2 + (hash2(i, 301) - 0.5) * 1.5;
    const len = 16 + hash2(i, 317) * 16;
    const g = 104 + Math.round(hash2(i, 331) * 42);
    ctx.strokeStyle = `rgb(58,${g},48)`;
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(128, 32);
    ctx.lineTo(128 + Math.cos(a) * len, 32 + Math.sin(a) * len);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createLeafClusterTexture(): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, S, S);

  // Subtle dark twigs inside cluster
  ctx.strokeStyle = 'rgba(62, 46, 32, 0.85)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(128, 225);
  ctx.lineTo(128, 70);
  ctx.moveTo(128, 165);
  ctx.lineTo(68, 95);
  ctx.moveTo(128, 150);
  ctx.lineTo(192, 92);
  ctx.stroke();

  // Draw ~130 overlapping organic leaves concentrated in an irregular rounded crown
  for (let i = 0; i < 135; i++) {
    const ang = hash2(i, 19) * Math.PI * 2;
    const rad = Math.sqrt(hash2(i, 53)) * 100;
    const x = 128 + Math.cos(ang) * rad;
    const y = 128 + Math.sin(ang) * rad * 0.92;
    const leafRot = ang + (hash2(i, 79) - 0.5) * 1.4;
    const lw = 11 + hash2(i, 103) * 11;
    const lh = 6 + hash2(i, 127) * 6;
    const depthShade = 0.62 + (rad / 100) * 0.28 + hash2(i, 151) * 0.25;
    const r = Math.min(255, Math.round(78 * depthShade));
    const g = Math.min(255, Math.round(126 * depthShade));
    const b = Math.min(255, Math.round(52 * depthShade));

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(leafRot);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.beginPath();
    ctx.ellipse(0, 0, lw, lh, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createGrassBladeTexture(): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, S, S);

  // Draw 22 overlapping slender curved grass & fern blades rising from bottom edge (y=254)
  for (let i = 0; i < 22; i++) {
    const bx = 24 + (i / 21) * 208 + (hash2(i, 13) - 0.5) * 10;
    const topY = 22 + hash2(i, 31) * 95;
    const curve = (hash2(i, 61) - 0.5) * 64;
    const bw = 6 + hash2(i, 89) * 5;
    const grad = ctx.createLinearGradient(bx, 254, bx + curve, topY);
    const tint = 0.78 + hash2(i, 113) * 0.35;
    grad.addColorStop(0, `rgb(${Math.round(38 * tint)},${Math.round(62 * tint)},${Math.round(22 * tint)})`);
    grad.addColorStop(0.55, `rgb(${Math.round(74 * tint)},${Math.round(112 * tint)},${Math.round(38 * tint)})`);
    grad.addColorStop(1, `rgb(${Math.round(120 * tint)},${Math.round(145 * tint)},${Math.round(52 * tint)})`);

    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(bx - bw, 256);
    ctx.quadraticCurveTo(bx + curve * 0.4 - bw * 0.4, (256 + topY) * 0.5, bx + curve, topY);
    ctx.quadraticCurveTo(bx + curve * 0.4 + bw * 0.4, (256 + topY) * 0.5, bx + bw, 256);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createCactusTexture(): THREE.CanvasTexture {
  const S = 128;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#537d41';
  ctx.fillRect(0, 0, S, S);

  // Vertical cactus ribs & sun-bleached spine ridges
  for (let x = 0; x < S; x += 16) {
    const grad = ctx.createLinearGradient(x, 0, x + 16, 0);
    grad.addColorStop(0, '#36582a');
    grad.addColorStop(0.45, '#68964f');
    grad.addColorStop(0.55, '#79a85d');
    grad.addColorStop(1, '#36582a');
    ctx.fillStyle = grad;
    ctx.fillRect(x, 0, 16, S);

    // Areoles / spine tufts along ridge crest
    for (let y = 6; y < S; y += 14) {
      ctx.fillStyle = 'rgba(235, 224, 192, 0.72)';
      ctx.fillRect(x + 7, y, 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function createPalmFrondTexture(): THREE.CanvasTexture {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, S, S);

  // Central arching rachis from bottom (128, 250) to tip (128, 16)
  ctx.strokeStyle = '#85a646';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(128, 252);
  ctx.lineTo(128, 16);
  ctx.stroke();

  // Lush overlapping pinnate palm leaflets fanning left & right (thick strokes prevent dark mipmap aliasing)
  const pairs = 36;
  for (let i = 0; i < pairs; i++) {
    const t = i / (pairs - 1);
    const y = 238 - t * 214;
    const len = Math.sin(Math.pow(t, 0.62) * Math.PI * 0.92) * 108 + 18;
    for (const dir of [-1, 1]) {
      const ex = 128 + dir * len;
      const ey = y - 14 + t * 8;
      const shade = 0.84 + hash2(i, dir + 7) * 0.28;
      const r = Math.min(255, Math.round(104 * shade));
      const g = Math.min(255, Math.round(166 * shade));
      const b = Math.min(255, Math.round(58 * shade));
      ctx.strokeStyle = `rgb(${r},${g},${b})`;
      ctx.lineWidth = 8.2;
      ctx.beginPath();
      ctx.moveTo(128, y);
      ctx.quadraticCurveTo(128 + dir * len * 0.55, y - 20, ex, ey + 12);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---- Geometry Builders ----

/**
 * Helper: creates an angled rectangular foliage card whose bottom edge starts at `base` and extends outward/upward.
 */
function makeFoliageCard(width: number, height: number, droop = 0.2, vFold = 0.22): THREE.BufferGeometry {
  const plane = new THREE.PlaneGeometry(width, height, 1, 2);
  // Shift pivot to bottom center (y=0)
  plane.translate(0, height * 0.5, 0);
  // Natural gravity droop (+Z rotates toward -Y when rotated +X) and subtle 3D V-fold across width
  const pos = plane.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const x = pos.getX(i);
    const t = y / height;
    pos.setZ(i, t * t * height * droop - Math.abs(x) * vFold);
  }
  plane.computeVertexNormals();
  return plane;
}

/**
 * Realistic Alpine Conifer / Spruce (optimized ~130 triangles total):
 * - Tapered gnarled bark trunk (Group 0)
 * - 3D V-folded & cross-pitched radiating pine-bough fronds in 5 spiral tiers + inner core cards (Group 1)
 */
export function buildConiferGeometry(): THREE.BufferGeometry {
  const barkParts: THREE.BufferGeometry[] = [];
  const foliageParts: THREE.BufferGeometry[] = [];

  const bark = new THREE.CylinderGeometry(0.11, 0.34, 11.4, 5, 2);
  bark.translate(0, 5.3, 0);
  perturbVertices(bark, 11, 0.06, 0.03, 0.06);
  barkParts.push(
    paintGeometry(bark, (_x, y) => {
      const f = Math.min(Math.max(y / 11, 0), 1);
      return [0.48 + f * 0.08, 0.36 + f * 0.06, 0.26 + f * 0.05];
    })
  );

  // Shaded inner spire foliage cards along trunk (gives solid core volume from all angles)
  for (let i = 0; i < 3; i++) {
    const innerCard = new THREE.PlaneGeometry(2.7, 8.4, 1, 1);
    innerCard.translate(0, 4.2, 0);
    innerCard.rotateY((i / 3) * Math.PI);
    innerCard.translate(0, 2.7, 0);
    foliageParts.push(paintGeometry(innerCard, () => [0.72, 0.84, 0.64]));
  }

  // 5 spiral whorls of balanced conical spruce/pine boughs
  const tiers = [
    { y: 2.9, count: 6, len: 3.15, width: 2.75, tilt: 1.56 },
    { y: 4.6, count: 5, len: 2.75, width: 2.45, tilt: 1.44 },
    { y: 6.2, count: 5, len: 2.25, width: 2.1, tilt: 1.32 },
    { y: 7.7, count: 4, len: 1.75, width: 1.7, tilt: 1.18 },
    { y: 9.1, count: 3, len: 1.25, width: 1.25, tilt: 0.92 },
  ];

  tiers.forEach((tier, tIdx) => {
    for (let i = 0; i < tier.count; i++) {
      const yaw = (i / tier.count) * Math.PI * 2 + tIdx * 0.63 + (hash2(tIdx, i) - 0.5) * 0.35;
      const roll = ((i + tIdx) % 2 === 0 ? 1 : -1) * (0.28 + hash2(i, tIdx + 17) * 0.16);

      const card = makeFoliageCard(tier.width, tier.len, 0.22, 0.24);
      card.rotateZ(roll);
      card.rotateX(tier.tilt);
      card.rotateY(yaw);
      card.translate(0, tier.y, 0);
      foliageParts.push(
        paintGeometry(card, (_x, y) => {
          const h = Math.min(1, Math.max(0, (y - 2.0) / 9.5));
          const s = 0.84 + h * 0.16;
          return [0.88 * s, 0.96 * s, 0.84 * s];
        })
      );

      // Cross-angled companion frond on lower 2 tiers for lush 3D needle depth at eye level
      if (tIdx <= 1) {
        const cross = makeFoliageCard(tier.width * 0.78, tier.len * 0.9, 0.16, 0.14);
        cross.rotateZ(roll + (roll > 0 ? -0.95 : 0.95));
        cross.rotateX(tier.tilt - 0.16);
        cross.rotateY(yaw + 0.1);
        cross.translate(0, tier.y + 0.08, 0);
        foliageParts.push(
          paintGeometry(cross, (_x, y) => {
            const h = Math.min(1, Math.max(0, (y - 2.0) / 9.5));
            const s = 0.78 + h * 0.16;
            return [0.82 * s, 0.92 * s, 0.78 * s];
          })
        );
      }
    }
  });

  return mergeBarkAndFoliage(barkParts, foliageParts);
}

/**
 * Realistic Broadleaf Deciduous Tree (Oak / Beech, ~78 triangles):
 * - Flared trunk + 4 seamlessly attached primary limbs (Group 0)
 * - 13 intersecting leaf-cluster foliage cards (Group 1)
 */
export function buildBroadleafGeometry(): THREE.BufferGeometry {
  const barkParts: THREE.BufferGeometry[] = [];
  const foliageParts: THREE.BufferGeometry[] = [];

  const trunk = new THREE.CylinderGeometry(0.24, 0.44, 4.9, 5, 2);
  trunk.translate(0, 2.05, 0);
  perturbVertices(trunk, 301, 0.08, 0.04, 0.08);
  barkParts.push(
    paintGeometry(trunk, (_x, y) => {
      const f = Math.min(Math.max(y / 4.5, 0), 1);
      return [0.50 + f * 0.08, 0.39 + f * 0.06, 0.29 + f * 0.05];
    })
  );

  const forkY = 3.9;
  const limbs = [
    { yaw: 0.3, tilt: 0.65, len: 3.1, r0: 0.19, r1: 0.08 },
    { yaw: 1.9, tilt: 0.72, len: 2.9, r0: 0.18, r1: 0.08 },
    { yaw: 3.5, tilt: 0.62, len: 3.0, r0: 0.18, r1: 0.08 },
    { yaw: 5.1, tilt: 0.52, len: 2.6, r0: 0.16, r1: 0.07 },
  ];

  const crownAnchors: Array<{ x: number; y: number; z: number; r: number }> = [
    { x: 0, y: 7.4, z: 0, r: 2.7 },
  ];

  for (const lb of limbs) {
    const limb = new THREE.CylinderGeometry(lb.r1, lb.r0, lb.len, 4, 1);
    limb.translate(0, lb.len * 0.5, 0);
    limb.rotateX(lb.tilt);
    limb.rotateY(lb.yaw);
    limb.translate(0, forkY, 0);
    barkParts.push(paintGeometry(limb, () => [0.52, 0.40, 0.30]));

    const horiz = Math.sin(lb.tilt) * lb.len * 0.88;
    const vert = forkY + Math.cos(lb.tilt) * lb.len * 0.88;
    crownAnchors.push({
      x: Math.sin(lb.yaw) * horiz,
      y: vert,
      z: Math.cos(lb.yaw) * horiz,
      r: 2.25,
    });
  }

  for (let c = 0; c < 3; c++) {
    const inner = new THREE.PlaneGeometry(3.6, 3.1, 1, 1);
    inner.rotateX((c % 2 === 0 ? 1 : -1) * 0.35);
    inner.rotateY((c / 3) * Math.PI);
    inner.translate(0, 6.7, 0);
    foliageParts.push(paintGeometry(inner, () => [0.64, 0.76, 0.56]));
  }

  crownAnchors.forEach((anc, aIdx) => {
    const cards = aIdx === 0 ? 3 : 2;
    for (let c = 0; c < cards; c++) {
      const yaw = (c / cards) * Math.PI + aIdx * 0.7;
      const tilt = (hash2(aIdx * 13 + c, 17) - 0.5) * 0.65;
      const card = new THREE.PlaneGeometry(anc.r * 2.0, anc.r * 1.85, 1, 1);
      card.rotateX(tilt);
      card.rotateY(yaw);
      card.translate(
        anc.x + (hash2(c, aIdx + 1) - 0.5) * 0.45,
        anc.y + (hash2(c, aIdx + 9) - 0.5) * 0.45,
        anc.z + (hash2(c, aIdx + 19) - 0.5) * 0.45
      );
      foliageParts.push(
        paintGeometry(card, (_x, y) => {
          const top = Math.min(1, Math.max(0, (y - 4.2) / 5.2));
          const shade = 0.84 + top * 0.16;
          return [0.92 * shade, 0.98 * shade, 0.84 * shade];
        })
      );
    }
  });

  return mergeBarkAndFoliage(barkParts, foliageParts);
}

/**
 * Realistic Silver Birch (~60 triangles):
 * - Slender white-banded curving trunk + 3 delicate upper branches (Group 0)
 * - 8 airy sunlit leaf-cluster cards (Group 1)
 */
export function buildBirchGeometry(): THREE.BufferGeometry {
  const barkParts: THREE.BufferGeometry[] = [];
  const foliageParts: THREE.BufferGeometry[] = [];

  const trunk = new THREE.CylinderGeometry(0.09, 0.21, 7.6, 5, 2);
  trunk.translate(0, 3.4, 0);
  const pos = trunk.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    pos.setX(i, pos.getX(i) + Math.sin(y * 0.42) * 0.16);
  }
  trunk.computeVertexNormals();
  barkParts.push(
    paintGeometry(trunk, (_x, y) => {
      const band = Math.sin(y * 9.5) > 0.72 ? 0.34 : 0.88;
      return [0.84 * band, 0.82 * band, 0.76 * band];
    })
  );

  const branchSpecs = [
    { y: 4.5, yaw: 0.7, tilt: 0.55, len: 2.0 },
    { y: 5.2, yaw: 2.8, tilt: 0.52, len: 1.9 },
    { y: 5.8, yaw: 4.9, tilt: 0.48, len: 1.7 },
  ];
  const anchors: Array<{ x: number; y: number; z: number; r: number }> = [
    { x: 0.1, y: 7.4, z: 0, r: 1.75 },
  ];

  for (const b of branchSpecs) {
    const limb = new THREE.CylinderGeometry(0.04, 0.08, b.len, 4, 1);
    limb.translate(0, b.len * 0.5, 0);
    limb.rotateX(b.tilt);
    limb.rotateY(b.yaw);
    limb.translate(Math.sin(b.y * 0.42) * 0.16, b.y, 0);
    barkParts.push(paintGeometry(limb, () => [0.76, 0.74, 0.68]));
    const h = Math.sin(b.tilt) * b.len * 0.9;
    const v = b.y + Math.cos(b.tilt) * b.len * 0.9;
    anchors.push({ x: Math.sin(b.yaw) * h, y: v, z: Math.cos(b.yaw) * h, r: 1.45 });
  }

  anchors.forEach((anc, aIdx) => {
    for (let c = 0; c < 2; c++) {
      const card = new THREE.PlaneGeometry(anc.r * 1.95, anc.r * 1.85, 1, 1);
      card.rotateX((hash2(aIdx, c + 3) - 0.5) * 0.6);
      card.rotateY((c / 2) * Math.PI + aIdx * 0.8);
      card.translate(anc.x, anc.y, anc.z);
      foliageParts.push(
        paintGeometry(card, (_x, y) => {
          const h = Math.min(1, Math.max(0, (y - 4.5) / 4.5));
          const s = 0.76 + h * 0.24;
          return [0.88 * s, 0.96 * s, 0.64 * s];
        })
      );
    }
  });

  return mergeBarkAndFoliage(barkParts, foliageParts);
}

/**
 * Realistic Understory Shrub / Heath Bush (~26 triangles):
 * - Short woody base stems (Group 0)
 * - 5 intersecting leaf-cluster cards (Group 1)
 */
export function buildShrubGeometry(): THREE.BufferGeometry {
  const barkParts: THREE.BufferGeometry[] = [];
  const foliageParts: THREE.BufferGeometry[] = [];

  for (let i = 0; i < 2; i++) {
    const stem = new THREE.CylinderGeometry(0.03, 0.06, 0.9, 4, 1);
    stem.translate(0, 0.4, 0);
    stem.rotateX(0.32);
    stem.rotateY(i * Math.PI + 0.4);
    barkParts.push(paintGeometry(stem, () => [0.28, 0.21, 0.14]));
  }

    for (let c = 0; c < 5; c++) {
    const card = new THREE.PlaneGeometry(1.85, 1.4, 1, 1);
    card.rotateX((hash2(c, 41) - 0.5) * 0.55);
    card.rotateY((c / 5) * Math.PI);
    card.translate((hash2(c, 67) - 0.5) * 0.35, 0.62, (hash2(c, 83) - 0.5) * 0.35);
    foliageParts.push(
      paintGeometry(card, (_x, y) => {
        const l = 0.84 + Math.min(0.16, y * 0.14);
        return [0.90 * l, 0.98 * l, 0.82 * l];
      })
    );
  }

  return mergeBarkAndFoliage(barkParts, foliageParts);
}

/**
 * Realistic Wild Grass & Fern Tuft (6 triangles):
 * 3 crossed slightly-splayed textured grass-blade cards blending dark root to sunlit blade tips.
 */
export function buildGrassTuftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const card = new THREE.PlaneGeometry(1.32, 0.94, 1, 1);
    card.translate(0, 0.38, 0);
    card.rotateX(0.18);
    card.rotateY((i / 3) * Math.PI + (hash2(i, 19) - 0.5) * 0.2);
    parts.push(
      paintGeometry(card, (_x, y) => {
        const t = Math.min(Math.max(y / 0.85, 0), 1);
        return [0.86 + t * 0.14, 0.90 + t * 0.10, 0.82 + t * 0.14];
      })
    );
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * Weathered Granite / Slate Boulder Cluster (~100 triangles).
 */
export function buildBoulderGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const stones = [
    { x: 0, y: 0.3, z: 0, r: 0.92, detail: 1, sx: 1.22, sy: 0.72, sz: 0.95, seed: 809 },
    { x: 0.62, y: 0.12, z: 0.38, r: 0.48, detail: 0, sx: 1.1, sy: 0.65, sz: 1.0, seed: 823 },
  ];

  for (const s of stones) {
    const geo = new THREE.DodecahedronGeometry(s.r, s.detail);
    geo.scale(s.sx, s.sy, s.sz);
    perturbVertices(geo, s.seed, 0.25, 0.18, 0.25);
    geo.translate(s.x, s.y, s.z);
    parts.push(
      paintGeometry(geo, (_x, y, _z, _nx, ny) => {
        const moss = ny > 0.72 && y > 0.18 ? 0.05 : 0;
        const base = 0.42 + Math.max(0, ny) * 0.18 + Math.min(0.1, y * 0.08);
        return [base - moss * 0.4, base + moss, base - 0.02];
      })
    );
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * Desert Saguaro / Organ-Pipe Cactus (~56 triangles):
 * Ribbed green cactus column with 2 upward-curving arms.
 */
export function buildCactusGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  // Main column
  const stem = new THREE.CylinderGeometry(0.24, 0.28, 3.9, 6, 2);
  stem.translate(0, 1.9, 0);
  parts.push(
    paintGeometry(stem, (_x, y) => {
      const t = Math.min(1, Math.max(0, y / 4));
      return [0.76 + t * 0.14, 0.88 + t * 0.1, 0.72 + t * 0.12];
    })
  );

  // Rounded crown cap
  const cap = new THREE.SphereGeometry(0.24, 6, 4);
  cap.translate(0, 3.85, 0);
  parts.push(paintGeometry(cap, () => [0.9, 0.98, 0.82]));

  // Two classic upward cactus arms
  const arms = [
    { y: 1.85, yaw: 0.35, out: 0.58, up: 1.35, r: 0.17 },
    { y: 2.35, yaw: 3.45, out: 0.52, up: 1.05, r: 0.16 },
  ];
  for (const a of arms) {
    const horiz = new THREE.CylinderGeometry(a.r, a.r * 1.05, a.out, 5, 1);
    horiz.rotateZ(-Math.PI / 2);
    horiz.translate(a.out * 0.5, 0, 0);
    horiz.rotateY(a.yaw);
    horiz.translate(0, a.y, 0);
    parts.push(paintGeometry(horiz, () => [0.78, 0.9, 0.74]));

    const vert = new THREE.CylinderGeometry(a.r * 0.92, a.r, a.up, 5, 1);
    vert.translate(Math.cos(a.yaw) * a.out, a.y + a.up * 0.5, -Math.sin(a.yaw) * a.out);
    parts.push(paintGeometry(vert, () => [0.88, 0.98, 0.82]));
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * Coastal / Subtropical Palm (~52 triangles):
 * Slightly leaning ringed trunk (Group 0) + 8 arching pinnate frond cards (Group 1).
 */
export function buildPalmGeometry(): THREE.BufferGeometry {
  const barkParts: THREE.BufferGeometry[] = [];
  const foliageParts: THREE.BufferGeometry[] = [];

  const trunk = new THREE.CylinderGeometry(0.14, 0.27, 8.6, 5, 4);
  trunk.translate(0, 4.1, 0);
  const pos = trunk.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.max(0, y / 8.6);
    pos.setX(i, pos.getX(i) + t * t * 0.85);
  }
  trunk.computeVertexNormals();
  barkParts.push(
    paintGeometry(trunk, (_x, y) => {
      const f = Math.min(1, Math.max(0, y / 8.6));
      return [0.62 + f * 0.1, 0.52 + f * 0.08, 0.42 + f * 0.07];
    })
  );

  const crownX = 0.85;
  const crownY = 8.2;
  const frondCount = 10;
  for (let i = 0; i < frondCount; i++) {
    const yaw = (i / frondCount) * Math.PI * 2 + (hash2(i, 17) - 0.5) * 0.22;
    const tilt = i % 2 === 0 ? 1.32 : 0.94;
    const frond = makeFoliageCard(2.45, 3.8, 0.36, 0.24);
    frond.rotateX(tilt);
    frond.rotateY(yaw);
    frond.translate(crownX, crownY, 0);
    foliageParts.push(
      paintGeometry(frond, (_x, y) => {
        const lift = Math.min(1, Math.max(0, (y - 6.5) / 3.0));
        return [0.92 + lift * 0.08, 0.98 + lift * 0.02, 0.82 + lift * 0.12];
      })
    );
  }

  return mergeBarkAndFoliage(barkParts, foliageParts);
}

/**
 * Mediterranean Cypress / Desert Pinyon-Juniper Column (~46 triangles):
 * Short dark trunk (Group 0) + compact columnar/ovoid evergreen spire cards (Group 1).
 */
export function buildCypressGeometry(): THREE.BufferGeometry {
  const barkParts: THREE.BufferGeometry[] = [];
  const foliageParts: THREE.BufferGeometry[] = [];

  const trunk = new THREE.CylinderGeometry(0.11, 0.24, 3.6, 5, 1);
  trunk.translate(0, 1.6, 0);
  barkParts.push(paintGeometry(trunk, () => [0.46, 0.35, 0.25]));

  // 4 intersecting tall narrow foliage cards forming a tight Mediterranean cypress / juniper plume
  for (let i = 0; i < 4; i++) {
    const card = new THREE.PlaneGeometry(2.35, 7.2, 1, 2);
    card.translate(0, 3.6, 0);
    const p = card.attributes.position;
    for (let v = 0; v < p.count; v++) {
      const y = p.getY(v);
      const t = y / 7.2;
      const taper = t < 0.25 ? 0.75 + t : Math.max(0.22, 1.0 - Math.pow((t - 0.25) / 0.75, 1.25) * 0.78);
      p.setX(v, p.getX(v) * taper);
    }
    card.computeVertexNormals();
    card.rotateY((i / 4) * Math.PI);
    card.translate(0, 1.35, 0);
    foliageParts.push(
      paintGeometry(card, (_x, y) => {
        const h = Math.min(1, Math.max(0, (y - 1.3) / 7.0));
        return [0.74 + h * 0.14, 0.86 + h * 0.12, 0.68 + h * 0.1];
      })
    );
  }

  return mergeBarkAndFoliage(barkParts, foliageParts);
}

export interface FoliageUniforms {
  uTime: { value: number };
  uWind: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSunGlow: { value: THREE.Color };
  uShaderQuality: { value: number };
  uCloudShadowMap: { value: THREE.Texture | null };
  uShadowCenterXZ: { value: THREE.Vector2 };
  uShadowSpanM: { value: number };
  uCloudBaseY: { value: number };
  uCloudTopY: { value: number };
  uCloudCover: { value: number };
  uCloudShadowStrength: { value: number };
}

/**
 * Creates a fast MeshLambertMaterial with alpha-tested foliage/bark texture,
 * root-anchored wind sway, subtle ground-root AO, backlit solar translucency,
 * projected cloud shadows, and smooth outer-radius scale fade.
 */
export function createFoliageMaterial(options: {
  map?: THREE.Texture;
  alphaTest?: number;
  doubleSided?: boolean;
  windAmplitude: number;
  fadeStart: number;
  fadeEnd: number;
  translucency?: number;
  uniforms: FoliageUniforms;
}): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    map: options.map ?? null,
    alphaTest: options.alphaTest ?? 0,
    vertexColors: true,
    side: options.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    shadowSide: options.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });

  mat.customProgramCacheKey = () => 'foliage-shader-v3';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = options.uniforms.uTime;
    shader.uniforms.uWind = options.uniforms.uWind;
    shader.uniforms.uSunDir = options.uniforms.uSunDir;
    shader.uniforms.uSunGlow = options.uniforms.uSunGlow;
    shader.uniforms.uShaderQuality = options.uniforms.uShaderQuality;
    shader.uniforms.uCloudShadowMap = options.uniforms.uCloudShadowMap;
    shader.uniforms.uShadowCenterXZ = options.uniforms.uShadowCenterXZ;
    shader.uniforms.uShadowSpanM = options.uniforms.uShadowSpanM;
    shader.uniforms.uCloudBaseY = options.uniforms.uCloudBaseY;
    shader.uniforms.uCloudTopY = options.uniforms.uCloudTopY;
    shader.uniforms.uCloudCover = options.uniforms.uCloudCover;
    shader.uniforms.uCloudShadowStrength = options.uniforms.uCloudShadowStrength;
    shader.uniforms.uFadeStart = { value: options.fadeStart };
    shader.uniforms.uFadeEnd = { value: options.fadeEnd };
    shader.uniforms.uWindAmp = { value: options.windAmplitude };
    shader.uniforms.uTranslucency = { value: options.translucency ?? 0.0 };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWind;
        uniform float uFadeStart;
        uniform float uFadeEnd;
        uniform float uWindAmp;
        varying float vRootY;
        varying vec3 vFolWP;
        varying vec3 vFolViewDir;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRootY = position.y;
        vec3 instPos = vec3(0.0);
        #ifdef USE_INSTANCING
          instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        if (uWindAmp > 0.001) {
          float hWeight = smoothstep(0.15, 3.5, position.y);
          float phase = instPos.x * 0.13 + instPos.z * 0.17 + uTime * 1.8;
          float gust = sin(phase) * 0.65 + cos(phase * 1.7 + instPos.z * 0.07) * 0.35;
          transformed.x += gust * hWeight * uWind * uWindAmp;
          transformed.z += sin(phase * 0.83 + 1.1) * 0.6 * hWeight * uWind * uWindAmp;
        }
        float camDist = length(instPos.xz - cameraPosition.xz);
        float distFade = 1.0 - smoothstep(uFadeStart, uFadeEnd, camDist);
        transformed *= mix(0.01, 1.0, distFade);
        vec4 fWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          fWp = instanceMatrix * fWp;
        #endif
        fWp = modelMatrix * fWp;
        vFolWP = fWp.xyz;
        vFolViewDir = fWp.xyz - cameraPosition;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform vec3 uSunGlow;
        uniform float uShaderQuality;
        uniform float uTranslucency;
        uniform sampler2D uCloudShadowMap;
        uniform vec2 uShadowCenterXZ;
        uniform float uShadowSpanM;
        uniform float uCloudBaseY;
        uniform float uCloudTopY;
        uniform float uCloudCover;
        uniform float uCloudShadowStrength;
        varying float vRootY;
        varying vec3 vFolWP;
        varying vec3 vFolViewDir;

        float sampleFoliageCloudShadow(vec3 wp) {
          if (uCloudShadowStrength <= 0.005 || uCloudCover <= 0.005 || uSunDir.y <= 0.02) return 1.0;
          float sy = max(0.16, uSunDir.y);
          float elevBelow = max(0.0, uCloudBaseY - wp.y);
          vec2 baseXZ = wp.xz + uSunDir.xz * (elevBelow / sy);
          vec2 sUv = (baseXZ - uShadowCenterXZ) / max(100.0, uShadowSpanM) + 0.5;
          vec2 edgeDist = abs(sUv - 0.5) * 2.0;
          float mapValid = 1.0 - smoothstep(0.84, 1.0, max(edgeDist.x, edgeDist.y));
          float tMap = texture2D(uCloudShadowMap, clamp(sUv, vec2(0.002), vec2(0.998))).r;
          float fallbackT = 1.0 - uCloudCover * 0.45;
          float cloudT = mix(fallbackT, tMap, mapValid);
          float aboveFade = smoothstep(uCloudTopY, uCloudBaseY, wp.y);
          float atten = (1.0 - cloudT) * uCloudShadowStrength * aboveFade;
          return clamp(1.0 - atten, 0.08, 1.0);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uShaderQuality > 0.5) {
          diffuseColor.rgb *= mix(0.76, 1.0, smoothstep(0.0, 0.75, vRootY));
        }`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        float fCloudShadow = sampleFoliageCloudShadow(vFolWP);
        reflectedLight.directDiffuse *= fCloudShadow;
        reflectedLight.indirectDiffuse *= mix(vec3(0.54, 0.60, 0.72), vec3(1.0), fCloudShadow);`
      )
      .replace(
        '#include <opaque_fragment>',
        `if (uShaderQuality > 0.5 && uTranslucency > 0.01 && uSunDir.y > -0.05) {
          vec3 vDir = normalize(vFolViewDir);
          float backLit = pow(clamp(dot(vDir, uSunDir), 0.0, 1.0), 3.0);
          float sunVis = smoothstep(-0.04, 0.14, uSunDir.y);
          float sssScale = uTranslucency * (uShaderQuality > 1.5 ? 1.15 : 0.75) * fCloudShadow;
          outgoingLight += diffuseColor.rgb * uSunGlow * backLit * sunVis * sssScale;
        }
        #include <opaque_fragment>`
      );
  };

  return mat;
}
