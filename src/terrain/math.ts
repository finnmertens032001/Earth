export const TILE_RES = 256;
export const ZOOM = 13;
export const NUM_TILES = 2 ** ZOOM;
export const EYE_HEIGHT = 1.7;
export const DEFAULT_FOV_DEG = 68;
export const MIN_FOV_DEG = 6;
export const MAX_FOV_DEG = 105;

export const clamp = (v: number, a: number, b: number): number =>
  Math.min(Math.max(v, a), b);

/**
 * Angular perspective magnification relative to DEFAULT_FOV_DEG (e.g. 68° -> 1.0x, 6° -> ~12.87x).
 */
export function computeZoomFactor(fovDeg: number, defaultFovDeg: number = DEFAULT_FOV_DEG): number {
  const clamped = clamp(fovDeg, MIN_FOV_DEG, MAX_FOV_DEG);
  const tanHalfDefault = Math.tan((defaultFovDeg * Math.PI) / 360);
  const tanHalfCur = Math.tan((clamped * Math.PI) / 360);
  return tanHalfDefault / Math.max(1e-4, tanHalfCur);
}

/**
 * Evaluates whether a world XZ circle (center targetX/targetZ, radius padMeters) intersects
 * the camera's horizontal view cone, and returns normalized alignment in [0, 2] (0 = dead center).
 */
export function horizontalViewConeMetrics(
  camX: number,
  camZ: number,
  yaw: number,
  fovDeg: number,
  aspect: number,
  targetX: number,
  targetZ: number,
  padMeters: number
): { inCone: boolean; dist: number; alignPenalty: number } {
  const vx = targetX - camX;
  const vz = targetZ - camZ;
  const dist = Math.hypot(vx, vz);
  if (dist <= Math.max(1, padMeters)) {
    return { inCone: true, dist, alignPenalty: 0 };
  }
  const fwdX = -Math.sin(yaw);
  const fwdZ = -Math.cos(yaw);
  const cosAngle = clamp((vx * fwdX + vz * fwdZ) / dist, -1, 1);
  const tanHalfV = Math.tan((clamp(fovDeg, MIN_FOV_DEG, MAX_FOV_DEG) * Math.PI) / 360);
  const halfHorizAngle = Math.atan(tanHalfV * Math.max(0.5, aspect)) + 0.08;
  const angularPad = Math.asin(Math.min(1, padMeters / dist));
  const inCone = cosAngle >= Math.cos(Math.min(Math.PI, halfHorizAngle + angularPad));
  return {
    inCone,
    dist,
    alignPenalty: 1 - cosAngle,
  };
}

export function isPointInHorizontalViewCone(
  camX: number,
  camZ: number,
  yaw: number,
  fovDeg: number,
  aspect: number,
  targetX: number,
  targetZ: number,
  padMeters: number
): boolean {
  return horizontalViewConeMetrics(camX, camZ, yaw, fovDeg, aspect, targetX, targetZ, padMeters).inCone;
}

export interface OriginState {
  tx0: number;
  ty0: number;
  cs: number;
}

export function latLonToTileFloat(lat: number, lon: number): { fx: number; fy: number; mpp: number; cs: number } {
  const rad = (lat * Math.PI) / 180;
  const fx = ((lon + 180) / 360) * NUM_TILES;
  const fy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * NUM_TILES;
  const mpp = (156543.03392 * Math.cos(rad)) / NUM_TILES;
  const cs = TILE_RES * mpp;
  return { fx, fy, mpp, cs };
}

export function toXZ(lat: number, lon: number, origin: OriginState): [number, number] {
  const rad = (lat * Math.PI) / 180;
  const x = (((lon + 180) / 360) * NUM_TILES - origin.tx0) * origin.cs;
  const z = (((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * NUM_TILES - origin.ty0) * origin.cs;
  return [x, z];
}

export function toLL(x: number, z: number, origin: OriginState): [number, number] {
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (z / origin.cs + origin.ty0)) / NUM_TILES))) * 180) / Math.PI;
  const lon = ((x / origin.cs + origin.tx0) / NUM_TILES) * 360 - 180;
  return [lat, lon];
}

export function tileLat(y: number): number {
  return (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / NUM_TILES))) * 180) / Math.PI;
}

export function tileLon(x: number): number {
  return (x / NUM_TILES) * 360 - 180;
}

export function parseCoords(s: string): [number, number] | null {
  const trimmed = s.trim();
  if (!trimmed) return null;

  // Google Maps URL @lat,lon
  const urlMatch = trimmed.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (urlMatch) {
    const lat = +urlMatch[1];
    const lon = +urlMatch[2];
    if (isValidLatLon(lat, lon)) return [lat, lon];
  }

  // DMS format: e.g. 46°39'12.6"N 25°01'45.5"E
  const dms = [
    ...trimmed.matchAll(/(\d+(?:\.\d+)?)\s*°\s*(?:(\d+(?:\.\d+)?)\s*['′]\s*)?(?:(\d+(?:\.\d+)?)\s*["″]\s*)?([NSEWnsew])/g),
  ];
  if (dms.length >= 2) {
    const toDeg = (a: RegExpMatchArray) =>
      (+a[1] + (+(a[2] || 0)) / 60 + (+(a[3] || 0)) / 3600) * (/[SWsw]/.test(a[4]) ? -1 : 1);
    const a = toDeg(dms[0]);
    const b = toDeg(dms[1]);
    const pair: [number, number] = /[EWew]/.test(dms[0][4]) ? [b, a] : [a, b];
    if (isValidLatLon(pair[0], pair[1])) return pair;
  }

  // Decimal numbers
  const nums = trimmed.match(/-?\d+(?:\.\d+)?/g);
  if (nums && nums.length >= 2) {
    const lat = +nums[0];
    const lon = +nums[1];
    if (isValidLatLon(lat, lon)) return [lat, lon];
  }
  return null;
}

export function isValidLatLon(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 85.05 && Math.abs(lon) <= 180;
}

/**
 * Exact triangle interpolation on a 256x256 height grid (matching mesh triangulation).
 */
export function triH(H: Float32Array, u: number, v: number): number {
  u = clamp(u, 0, TILE_RES - 1.001);
  v = clamp(v, 0, TILE_RES - 1.001);
  const i = u | 0;
  const j = v | 0;
  const fx = u - i;
  const fz = v - j;
  const a = H[j * TILE_RES + i];
  const b = H[j * TILE_RES + i + 1];
  const c = H[(j + 1) * TILE_RES + i];
  const e = H[(j + 1) * TILE_RES + i + 1];
  return fx + fz <= 1 ? a + fx * (b - a) + fz * (c - a) : e + (1 - fx) * (c - e) + (1 - fz) * (b - e);
}

function cubicCatmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  const v =
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  const lo = Math.min(p1, p2) - Math.abs(p2 - p1) * 0.25;
  const hi = Math.max(p1, p2) + Math.abs(p2 - p1) * 0.25;
  return clamp(v, lo, hi);
}

/**
 * Overshoot-clamped Catmull-Rom bicubic interpolation on a 256x256 elevation grid
 * so coastal slopes crossing sea level curve smoothly without pixel stair-steps.
 */
export function bicubicH(H: Float32Array, u: number, v: number): number {
  u = clamp(u, 0, TILE_RES - 1.001);
  v = clamp(v, 0, TILE_RES - 1.001);
  const i = u | 0;
  const j = v | 0;
  const fx = u - i;
  const fz = v - j;

  const sample = (sx: number, sy: number) =>
    H[clamp(sy, 0, TILE_RES - 1) * TILE_RES + clamp(sx, 0, TILE_RES - 1)];

  const r0 = cubicCatmull(sample(i - 1, j - 1), sample(i, j - 1), sample(i + 1, j - 1), sample(i + 2, j - 1), fx);
  const r1 = cubicCatmull(sample(i - 1, j), sample(i, j), sample(i + 1, j), sample(i + 2, j), fx);
  const r2 = cubicCatmull(sample(i - 1, j + 1), sample(i, j + 1), sample(i + 1, j + 1), sample(i + 2, j + 1), fx);
  const r3 = cubicCatmull(sample(i - 1, j + 2), sample(i, j + 2), sample(i + 1, j + 2), sample(i + 2, j + 2), fx);
  return cubicCatmull(r0, r1, r2, r3, fz);
}

/**
 * Exact triangle interpolation on a KxK LOD mesh height grid.
 */
export function triK(G: Float32Array, K: number, u: number, v: number): number {
  u = clamp(u * (K - 1), 0, K - 1.0001);
  v = clamp(v * (K - 1), 0, K - 1.0001);
  const i = u | 0;
  const j = v | 0;
  const fx = u - i;
  const fz = v - j;
  const a = G[j * K + i];
  const b = G[j * K + i + 1];
  const c = G[(j + 1) * K + i];
  const e = G[(j + 1) * K + i + 1];
  return fx + fz <= 1 ? a + fx * (b - a) + fz * (c - a) : e + (1 - fx) * (c - e) + (1 - fz) * (b - e);
}

export function boxBlur2D(H: Float32Array, r: number, size: number = TILE_RES): Float32Array {
  const tmp = new Float32Array(size * size);
  const out = new Float32Array(size * size);
  const w = 2 * r + 1;
  for (let y = 0; y < size; y++) {
    const o = y * size;
    let sm = 0;
    for (let i = -r; i <= r; i++) sm += H[o + clamp(i, 0, size - 1)];
    for (let x = 0; x < size; x++) {
      tmp[o + x] = sm / w;
      sm += H[o + Math.min(x + r + 1, size - 1)] - H[o + Math.max(x - r, 0)];
    }
  }
  for (let x = 0; x < size; x++) {
    let sm = 0;
    for (let i = -r; i <= r; i++) sm += tmp[clamp(i, 0, size - 1) * size + x];
    for (let y = 0; y < size; y++) {
      out[y * size + x] = sm / w;
      sm += tmp[Math.min(y + r + 1, size - 1) * size + x] - tmp[Math.max(y - r, 0) * size + x];
    }
  }
  return out;
}

export function applyReliefBoost(
  H: Float32Array,
  boost: number,
  size: number = TILE_RES
): { B: Float32Array; H2: Float32Array } {
  const B = boxBlur2D(H, 16, size);
  const H2 = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      let w = clamp(Math.min(x, y, size - 1 - x, size - 1 - y) / 10, 0, 1);
      w = w * w * (3 - 2 * w);
      H2[i] = H[i] + boost * w * (H[i] - B[i]);
    }
  }
  return { B, H2 };
}

/**
 * Repairs Terrarium coastal DEM seam void spikes (e.g., -500m..-5650m single/few-pixel
 * strips along ocean/land boundaries) while preserving valid inland depressions like Death Valley (-86m)
 * and Dead Sea (-430m), as well as steep cliffs on land.
 */
export function sanitizeElevationGrid(H: Float32Array, size: number = TILE_RES): Float32Array {
  const n = size * size;
  const bad = new Uint8Array(n);
  let hasBad = false;

  // Pass 1: flag abyssal voids (< -450m, below lowest dry land on Earth)
  for (let i = 0; i < n; i++) {
    if (!Number.isFinite(H[i]) || H[i] < -450) {
      bad[i] = 1;
      hasBad = true;
    }
  }

  // Pass 2: flag sharp negative coastal seam outliers (H < -5 and > 45m below shallow/land neighbor)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      if (bad[i] || H[i] >= -5) continue;
      let maxNb = -Infinity;
      let shallowCount = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= size) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= size) continue;
          const ni = ny * size + nx;
          if (bad[ni]) continue;
          const v = H[ni];
          if (v > maxNb) maxNb = v;
          if (v >= -15) shallowCount++;
        }
      }
      if (shallowCount >= 1 && maxNb - H[i] > 45) {
        bad[i] = 1;
        hasBad = true;
      }
    }
  }

  if (!hasBad) return H;

  // Pass 3: iteratively bridge void/seam pixels from valid 8-neighbors (handles multi-pixel seam bands)
  const next = new Float32Array(H);
  for (let pass = 0; pass < 8; pass++) {
    let changed = false;
    const newlyFilled: Array<[number, number]> = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        if (!bad[i]) continue;
        let sum = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= size) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= size) continue;
            const ni = ny * size + nx;
            if (!bad[ni]) {
              sum += next[ni];
              cnt++;
            }
          }
        }
        if (cnt > 0) {
          newlyFilled.push([i, sum / cnt]);
          changed = true;
        }
      }
    }
    for (let k = 0; k < newlyFilled.length; k++) {
      const [idx, val] = newlyFilled[k];
      next[idx] = val;
      bad[idx] = 0;
    }
    if (!changed) break;
  }

  // Clamp any remaining deep-ocean tiles far offshore safely to [-450, 9000]
  for (let i = 0; i < n; i++) {
    if (bad[i] || next[i] < -450) {
      next[i] = -450;
    }
  }
  return next;
}

/**
 * Deterministic 2D integer hash returning [0, 1).
 */
export function hash2(a: number, b: number): number {
  let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Smooth 2D value noise in [0, 1] for natural forest grove clustering.
 */
export function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

/**
 * 2-octave FBM noise in [0, 1].
 */
export function fbm2(x: number, y: number): number {
  return valueNoise2D(x, y) * 0.65 + valueNoise2D(x * 2.13 + 17.3, y * 2.13 - 9.7) * 0.35;
}

/**
 * Generates watertight triangle indices for a KxK terrain chunk with optional coarse
 * edge strides (e.g., 2, 3, or 6) where it borders a lower-LOD neighbor, eliminating all T-junctions.
 */
export function buildWatertightTerrainIndices(
  K: number,
  sN: number,
  sE: number,
  sS: number,
  sW: number
): number[] {
  const out: number[] = [];
  const V = (i: number, j: number) => j * K + i;

  const i0 = sW > 1 ? 1 : 0;
  const i1 = sE > 1 ? K - 2 : K - 1;
  const j0 = sN > 1 ? 1 : 0;
  const j1 = sS > 1 ? K - 2 : K - 1;

  for (let j = j0; j < j1; j++) {
    for (let i = i0; i < i1; i++) {
      const a = V(i, j);
      const b = a + 1;
      const c = a + K;
      const e = c + 1;
      out.push(a, c, b, b, c, e);
    }
  }

  if (sN > 1) {
    for (let t = 0; t < K - 1; t += sN) {
      const a0 = V(t, 0);
      const a1 = V(t + sN, 0);
      const sStart = t === 0 && sW > 1 ? 1 : 0;
      const sEnd = t + sN === K - 1 && sE > 1 ? sN - 1 : sN;
      const mid = Math.max(sStart, Math.min(sEnd, Math.floor(sN / 2)));
      for (let s = sStart; s < mid; s++) out.push(a0, V(t + s, 1), V(t + s + 1, 1));
      out.push(a0, V(t + mid, 1), a1);
      for (let s = mid; s < sEnd; s++) out.push(a1, V(t + s, 1), V(t + s + 1, 1));
    }
  }

  if (sS > 1) {
    for (let t = 0; t < K - 1; t += sS) {
      const a0 = V(t, K - 1);
      const a1 = V(t + sS, K - 1);
      const sStart = t === 0 && sW > 1 ? 1 : 0;
      const sEnd = t + sS === K - 1 && sE > 1 ? sS - 1 : sS;
      const mid = Math.max(sStart, Math.min(sEnd, Math.floor(sS / 2)));
      for (let s = sStart; s < mid; s++) out.push(a0, V(t + s + 1, K - 2), V(t + s, K - 2));
      out.push(a0, a1, V(t + mid, K - 2));
      for (let s = mid; s < sEnd; s++) out.push(a1, V(t + s + 1, K - 2), V(t + s, K - 2));
    }
  }

  if (sW > 1) {
    for (let t = 0; t < K - 1; t += sW) {
      const a0 = V(0, t);
      const a1 = V(0, t + sW);
      const sStart = t === 0 && sN > 1 ? 1 : 0;
      const sEnd = t + sW === K - 1 && sS > 1 ? sW - 1 : sW;
      const mid = Math.max(sStart, Math.min(sEnd, Math.floor(sW / 2)));
      for (let s = sStart; s < mid; s++) out.push(a0, V(1, t + s + 1), V(1, t + s));
      out.push(a0, a1, V(1, t + mid));
      for (let s = mid; s < sEnd; s++) out.push(a1, V(1, t + s + 1), V(1, t + s));
    }
  }

  if (sE > 1) {
    for (let t = 0; t < K - 1; t += sE) {
      const a0 = V(K - 1, t);
      const a1 = V(K - 1, t + sE);
      const sStart = t === 0 && sN > 1 ? 1 : 0;
      const sEnd = t + sE === K - 1 && sS > 1 ? sE - 1 : sE;
      const mid = Math.max(sStart, Math.min(sEnd, Math.floor(sE / 2)));
      for (let s = sStart; s < mid; s++) out.push(a0, V(K - 2, t + s), V(K - 2, t + s + 1));
      out.push(a0, V(K - 2, t + mid), a1);
      for (let s = mid; s < sEnd; s++) out.push(a1, V(K - 2, t + s), V(K - 2, t + s + 1));
    }
  }

  return out;
}
