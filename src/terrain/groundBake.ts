import { clamp, hash2, TILE_RES, ZOOM } from './math';
import { chooseRockMix, ROCK_TYPES } from './rockLibrary';
import { BiomeCell, classifyEcoregion, estimateMeanTempC, getTreelineAltitude } from './vegetationRules';

export const MACRO_ZOOM = 9;
export const MACRO_TEXELS_PER_CHUNK = Math.max(1, TILE_RES >> (ZOOM - MACRO_ZOOM));
export const MACRO_DEFAULT_PAD = 30;
export const MASK_DEFAULT_PAD = 24;
export const HEIGHT_DEFAULT_PAD = 4;

export interface GroundBakeInput {
  rgba: Uint8ClampedArray;
  size: number;
  mask: Uint8Array;
  maskSize?: number;
  oceanMask?: Uint8Array;
  roadMask?: Uint8Array;
  heights?: Float32Array;
  heightSize?: number;
  slope?: Float32Array;
  altitude?: Float32Array;
  slopeAltSize?: number;
  /** Shared low-zoom imagery patch covering the chunk plus `macroPad` texels on each side. */
  macroRgba?: Uint8ClampedArray;
  macroGridSize?: number;
  macroChunkTexels?: number;
  macroPad?: number;
  /** Neighbor-padded biome, ocean & road masks (`maskSize + 2 * maskPad`). */
  paddedMask?: Uint8Array;
  paddedOceanMask?: Uint8Array;
  paddedRoadMask?: Uint8Array;
  maskPad?: number;
  /** Neighbor-padded heightmap (`heightSize + 2 * heightPad`). */
  paddedHeights?: Float32Array;
  heightPad?: number;
  lat: number;
  lon: number;
  worldX: number;
  worldZ: number;
  chunkSizeM: number;
}

export interface GroundBakeResult {
  rgba: Uint8ClampedArray;
  naturalMask: Uint8Array;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function valueNoiseWorld(x: number, y: number): number {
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

function fbmWorld2(x: number, y: number): number {
  return valueNoiseWorld(x, y) * 0.62 + valueNoiseWorld(x * 2.13 + 17.3, y * 2.13 - 9.7) * 0.38;
}

function fbmWorld3(x: number, y: number): number {
  return (
    valueNoiseWorld(x, y) * 0.52 +
    valueNoiseWorld(x * 2.09 + 13.7, y * 2.09 - 11.3) * 0.31 +
    valueNoiseWorld(x * 4.31 - 29.1, y * 4.31 + 23.9) * 0.17
  );
}

/**
 * Detects bright low-saturation cloud pixels (and dense bright haze/white roofs).
 */
export function isCloudPixel(r: number, g: number, b: number): boolean {
  const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
  const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
  return (lum > 192 && sat < 0.16) || (lum > 172 && sat < 0.09);
}

/**
 * Derives slope (`1 - normalY` in [0, 1]) and altitude (meters) grids from a chunk's heightmap.
 */
export function computeSlopeAndAltitude(
  heights: Float32Array,
  heightSize: number,
  chunkSizeM: number
): { slope: Float32Array; altitude: Float32Array } {
  const n = heightSize * heightSize;
  const slope = new Float32Array(n);
  const altitude = new Float32Array(n);
  const cellM = Math.max(0.25, chunkSizeM / Math.max(1, heightSize - 1));

  for (let y = 0; y < heightSize; y++) {
    const y0 = y > 0 ? y - 1 : 0;
    const y1 = y < heightSize - 1 ? y + 1 : heightSize - 1;
    const dyM = Math.max(cellM, (y1 - y0) * cellM);
    const row = y * heightSize;
    const row0 = y0 * heightSize;
    const row1 = y1 * heightSize;

    for (let x = 0; x < heightSize; x++) {
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x < heightSize - 1 ? x + 1 : heightSize - 1;
      const dxM = Math.max(cellM, (x1 - x0) * cellM);

      const h = heights[row + x];
      altitude[row + x] = Number.isFinite(h) ? h : 0;

      const hx0 = heights[row + x0];
      const hx1 = heights[row + x1];
      const hz0 = heights[row0 + x];
      const hz1 = heights[row1 + x];
      const gx = (hx1 - hx0) / dxM;
      const gz = (hz1 - hz0) / dyM;
      const normalY = 1 / Math.hypot(gx, 1, gz);
      slope[row + x] = clamp(1 - normalY, 0, 1);
    }
  }

  return { slope, altitude };
}

function sampleBilinearGrid(grid: Float32Array, gridSize: number, u: number, v: number): number {
  const gx = clamp(u, 0, 1) * (gridSize - 1);
  const gy = clamp(v, 0, 1) * (gridSize - 1);
  const x0 = Math.min(gridSize - 1, gx | 0);
  const y0 = Math.min(gridSize - 1, gy | 0);
  const x1 = Math.min(gridSize - 1, x0 + 1);
  const y1 = Math.min(gridSize - 1, y0 + 1);
  const fx = gx - x0;
  const fy = gy - y0;
  const a = grid[y0 * gridSize + x0];
  const b = grid[y0 * gridSize + x1];
  const c = grid[y1 * gridSize + x0];
  const d = grid[y1 * gridSize + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

function sampleBilinearGridCoord(grid: Float32Array, gridSize: number, gx: number, gy: number): number {
  const cx = clamp(gx, 0, gridSize - 1);
  const cy = clamp(gy, 0, gridSize - 1);
  const x0 = Math.min(gridSize - 1, cx | 0);
  const y0 = Math.min(gridSize - 1, cy | 0);
  const x1 = Math.min(gridSize - 1, x0 + 1);
  const y1 = Math.min(gridSize - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const a = grid[y0 * gridSize + x0];
  const b = grid[y0 * gridSize + x1];
  const c = grid[y1 * gridSize + x0];
  const d = grid[y1 * gridSize + x1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

function catmullClamped(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  const v =
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
  const lo = Math.min(p1, p2) - Math.abs(p2 - p1) * 0.2;
  const hi = Math.max(p1, p2) + Math.abs(p2 - p1) * 0.2;
  return clamp(v, lo, hi);
}

/**
 * Overshoot-clamped Catmull-Rom bicubic sampling over a 3-channel Float32Array grid (`size * size * 3`),
 * avoiding bilinear diamond Mach bands across low-zoom macro texel boundaries.
 */
export function sampleBicubicRgb(
  grid: Float32Array,
  gridSize: number,
  gx: number,
  gy: number
): [number, number, number] {
  const cx = clamp(gx, 0, gridSize - 1.0001);
  const cy = clamp(gy, 0, gridSize - 1.0001);
  const ix = cx | 0;
  const iy = cy | 0;
  const fx = cx - ix;
  const fy = cy - iy;

  const xs0 = clamp(ix - 1, 0, gridSize - 1);
  const xs1 = clamp(ix, 0, gridSize - 1);
  const xs2 = clamp(ix + 1, 0, gridSize - 1);
  const xs3 = clamp(ix + 2, 0, gridSize - 1);

  const ys0 = clamp(iy - 1, 0, gridSize - 1) * gridSize;
  const ys1 = clamp(iy, 0, gridSize - 1) * gridSize;
  const ys2 = clamp(iy + 1, 0, gridSize - 1) * gridSize;
  const ys3 = clamp(iy + 2, 0, gridSize - 1) * gridSize;

  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const r0 = catmullClamped(
      grid[(ys0 + xs0) * 3 + c],
      grid[(ys0 + xs1) * 3 + c],
      grid[(ys0 + xs2) * 3 + c],
      grid[(ys0 + xs3) * 3 + c],
      fx
    );
    const r1 = catmullClamped(
      grid[(ys1 + xs0) * 3 + c],
      grid[(ys1 + xs1) * 3 + c],
      grid[(ys1 + xs2) * 3 + c],
      grid[(ys1 + xs3) * 3 + c],
      fx
    );
    const r2 = catmullClamped(
      grid[(ys2 + xs0) * 3 + c],
      grid[(ys2 + xs1) * 3 + c],
      grid[(ys2 + xs2) * 3 + c],
      grid[(ys2 + xs3) * 3 + c],
      fx
    );
    const r3 = catmullClamped(
      grid[(ys3 + xs0) * 3 + c],
      grid[(ys3 + xs1) * 3 + c],
      grid[(ys3 + xs2) * 3 + c],
      grid[(ys3 + xs3) * 3 + c],
      fx
    );
    out[c] = clamp(catmullClamped(r0, r1, r2, r3, fy), 0, 255);
  }
  return out;
}

function regionalFallbackWeights(
  lat: number,
  lon: number,
  altitude: number,
  slope: number
): { r: number; g: number; b: number; wMeadow: number; wShrub: number; wForest: number; wRock: number; wArid: number } {
  const treeline = getTreelineAltitude(lat);
  const tempC = estimateMeanTempC(lat, lon, altitude);
  if (slope > 0.25 || altitude > treeline * 1.08) {
    return { r: 108, g: 110, b: 112, wMeadow: 0.15, wShrub: 0.1, wForest: 0, wRock: 0.75, wArid: 0 };
  }
  const eco = classifyEcoregion(lat, lon, altitude, BiomeCell.AridScrub);
  if (eco === 'americas_desert') {
    return { r: 162, g: 118, b: 82, wMeadow: 0.05, wShrub: 0.2, wForest: 0, wRock: 0.05, wArid: 0.7 };
  }
  if (Math.abs(lat) >= 15 && Math.abs(lat) <= 34 && tempC > 18 && lon > -20 && lon < 68) {
    return { r: 176, g: 146, b: 102, wMeadow: 0.05, wShrub: 0.15, wForest: 0, wRock: 0.05, wArid: 0.75 };
  }
  if (eco === 'boreal_taiga') {
    return { r: 52, g: 72, b: 44, wMeadow: 0.25, wShrub: 0.1, wForest: 0.65, wRock: 0, wArid: 0 };
  }
  if (eco === 'mediterranean') {
    return { r: 96, g: 106, b: 64, wMeadow: 0.35, wShrub: 0.35, wForest: 0.25, wRock: 0, wArid: 0.05 };
  }
  if (eco === 'carpathian_temperate' || eco === 'tropical_subtropical') {
    return { r: 64, g: 92, b: 48, wMeadow: 0.35, wShrub: 0.1, wForest: 0.55, wRock: 0, wArid: 0 };
  }
  return { r: 76, g: 104, b: 56, wMeadow: 0.5, wShrub: 0.12, wForest: 0.38, wRock: 0, wArid: 0 };
}

/**
 * Separable masked box blur on a multi-channel Float32Array (`size * size * channels`).
 * Pixels with `validMask[k] === 0` (e.g. water) receive weight 0 so water never bleeds into land.
 */
function maskedBoxBlurChannels(
  src: Float32Array,
  validMask: Uint8Array,
  size: number,
  channels: number,
  radius: number
): Float32Array {
  const n = size * size;
  const tmp = new Float32Array(n * channels);
  const tmpW = new Uint8Array(n);
  const out = new Float32Array(n * channels);
  const sums = new Float64Array(channels);

  // Horizontal pass
  for (let y = 0; y < size; y++) {
    const row = y * size;
    sums.fill(0);
    let sumW = 0;
    for (let dx = -radius; dx <= radius; dx++) {
      const sx = clamp(dx, 0, size - 1);
      const idx = row + sx;
      if (validMask[idx]) {
        const base = idx * channels;
        for (let c = 0; c < channels; c++) sums[c] += src[base + c];
        sumW += 1;
      }
    }
    for (let x = 0; x < size; x++) {
      const dst = row + x;
      const dstBase = dst * channels;
      if (sumW > 0) {
        for (let c = 0; c < channels; c++) tmp[dstBase + c] = sums[c] / sumW;
        tmpW[dst] = 1;
      } else {
        for (let c = 0; c < channels; c++) tmp[dstBase + c] = src[dstBase + c];
        tmpW[dst] = 0;
      }
      const remX = x - radius;
      const addX = x + radius + 1;
      if (remX >= 0 && validMask[row + remX]) {
        const idx = (row + remX) * channels;
        for (let c = 0; c < channels; c++) sums[c] -= src[idx + c];
        sumW -= 1;
      }
      if (addX < size && validMask[row + addX]) {
        const idx = (row + addX) * channels;
        for (let c = 0; c < channels; c++) sums[c] += src[idx + c];
        sumW += 1;
      }
    }
  }

  // Vertical pass
  for (let x = 0; x < size; x++) {
    sums.fill(0);
    let sumW = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      const sy = clamp(dy, 0, size - 1);
      const idx = sy * size + x;
      if (tmpW[idx]) {
        const base = idx * channels;
        for (let c = 0; c < channels; c++) sums[c] += tmp[base + c];
        sumW += 1;
      }
    }
    for (let y = 0; y < size; y++) {
      const dst = y * size + x;
      const dstBase = dst * channels;
      if (sumW > 0) {
        for (let c = 0; c < channels; c++) out[dstBase + c] = sums[c] / sumW;
      } else {
        for (let c = 0; c < channels; c++) out[dstBase + c] = tmp[dstBase + c];
      }
      const remY = y - radius;
      const addY = y + radius + 1;
      if (remY >= 0) {
        const idx = remY * size + x;
        if (tmpW[idx]) {
          const base = idx * channels;
          for (let c = 0; c < channels; c++) sums[c] -= tmp[base + c];
          sumW -= 1;
        }
      }
      if (addY < size) {
        const idx = addY * size + x;
        if (tmpW[idx]) {
          const base = idx * channels;
          for (let c = 0; c < channels; c++) sums[c] += tmp[base + c];
          sumW += 1;
        }
      }
    }
  }

  return out;
}

/**
 * Separable unmasked box blur on a multi-channel Float32Array (`size * size * channels`).
 * Shift-invariant inside any padded region of margin >= `radius`.
 */
function boxBlurChannels(
  src: Float32Array,
  size: number,
  channels: number,
  radius: number
): Float32Array {
  const n = size * size;
  const tmp = new Float32Array(n * channels);
  const out = new Float32Array(n * channels);
  const w = 2 * radius + 1;
  const sums = new Float64Array(channels);

  for (let y = 0; y < size; y++) {
    const row = y * size;
    sums.fill(0);
    for (let dx = -radius; dx <= radius; dx++) {
      const base = (row + clamp(dx, 0, size - 1)) * channels;
      for (let c = 0; c < channels; c++) sums[c] += src[base + c];
    }
    for (let x = 0; x < size; x++) {
      const dstBase = (row + x) * channels;
      for (let c = 0; c < channels; c++) tmp[dstBase + c] = sums[c] / w;
      const remBase = (row + Math.max(0, x - radius)) * channels;
      const addBase = (row + Math.min(size - 1, x + radius + 1)) * channels;
      for (let c = 0; c < channels; c++) {
        sums[c] += src[addBase + c] - src[remBase + c];
      }
    }
  }

  for (let x = 0; x < size; x++) {
    sums.fill(0);
    for (let dy = -radius; dy <= radius; dy++) {
      const base = (clamp(dy, 0, size - 1) * size + x) * channels;
      for (let c = 0; c < channels; c++) sums[c] += tmp[base + c];
    }
    for (let y = 0; y < size; y++) {
      const dstBase = (y * size + x) * channels;
      for (let c = 0; c < channels; c++) out[dstBase + c] = sums[c] / w;
      const remBase = (Math.max(0, y - radius) * size + x) * channels;
      const addBase = (Math.min(size - 1, y + radius + 1) * size + x) * channels;
      for (let c = 0; c < channels; c++) {
        sums[c] += tmp[addBase + c] - tmp[remBase + c];
      }
    }
  }

  return out;
}

/**
 * Separable scalar box blur for urban edge/pavement density and normalized-convolution weights.
 */
function scalarBoxBlur(src: Float32Array, size: number, radius: number): Float32Array {
  const n = size * size;
  const tmp = new Float32Array(n);
  const out = new Float32Array(n);
  const w = 2 * radius + 1;

  for (let y = 0; y < size; y++) {
    const row = y * size;
    let sum = 0;
    for (let dx = -radius; dx <= radius; dx++) {
      sum += src[row + clamp(dx, 0, size - 1)];
    }
    for (let x = 0; x < size; x++) {
      tmp[row + x] = sum / w;
      sum += src[row + Math.min(size - 1, x + radius + 1)] - src[row + Math.max(0, x - radius)];
    }
  }
  for (let x = 0; x < size; x++) {
    let sum = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      sum += tmp[clamp(dy, 0, size - 1) * size + x];
    }
    for (let y = 0; y < size; y++) {
      out[y * size + x] = sum / w;
      sum += tmp[Math.min(size - 1, y + radius + 1) * size + x] - tmp[Math.max(0, y - radius) * size + x];
    }
  }
  return out;
}

/**
 * Shift-invariant coarse-to-fine normalized convolution hole filling.
 * Computes identical results across overlapping padded windows centered on adjacent chunks.
 */
export function shiftInvariantBoxInpaint(
  values: Float32Array,
  valid0: Uint8Array,
  gridSize: number,
  channels: number,
  radii: readonly number[],
  fallback?: Float32Array
): Float32Array {
  const n = gridSize * gridSize;
  const curVal = new Float32Array(n * channels);
  const curW = new Float32Array(n);

  for (let k = 0; k < n; k++) {
    if (valid0[k]) {
      curW[k] = 1;
      const base = k * channels;
      for (let c = 0; c < channels; c++) curVal[base + c] = values[base + c];
    }
  }

  for (const r of radii) {
    const blurVal = boxBlurChannels(curVal, gridSize, channels, r);
    const blurW = scalarBoxBlur(curW, gridSize, r);
    for (let k = 0; k < n; k++) {
      if (valid0[k] === 0 && blurW[k] > 1e-4) {
        const invW = 1 / blurW[k];
        const base = k * channels;
        for (let c = 0; c < channels; c++) {
          curVal[base + c] = blurVal[base + c] * invW;
        }
        curW[k] = 1;
      }
    }
  }

  if (fallback) {
    for (let k = 0; k < n; k++) {
      if (curW[k] <= 1e-4) {
        const base = k * channels;
        for (let c = 0; c < channels; c++) {
          curVal[base + c] = fallback[base + c];
        }
      }
    }
  }

  // Smoothly settle hole transitions while keeping original valid pixels pinned
  const smoothHole = boxBlurChannels(curVal, gridSize, channels, 1);
  for (let k = 0; k < n; k++) {
    if (valid0[k] === 0) {
      const base = k * channels;
      for (let c = 0; c < channels; c++) {
        curVal[base + c] = smoothHole[base + c];
      }
    }
  }

  return curVal;
}

/**
 * Morphological dilation of a binary mask on a `size x size` grid using a circular radius.
 */
function dilateBinaryMask(
  mask: Uint8Array,
  size: number,
  radius: number,
  blockedMask?: Uint8Array
): Uint8Array {
  if (radius <= 0) return new Uint8Array(mask);
  const out = new Uint8Array(size * size);
  const rSq = radius * radius;
  for (let y = 0; y < size; y++) {
    const row = y * size;
    for (let x = 0; x < size; x++) {
      if (!mask[row + x]) continue;
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(size - 1, y + radius);
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(size - 1, x + radius);
      for (let ny = y0; ny <= y1; ny++) {
        const dy = ny - y;
        const nRow = ny * size;
        for (let nx = x0; nx <= x1; nx++) {
          const dx = nx - x;
          if (dx * dx + dy * dy <= rSq) {
            const nk = nRow + nx;
            if (!blockedMask || !blockedMask[nk]) {
              out[nk] = 1;
            }
          }
        }
      }
    }
  }
  return out;
}

/**
 * Smooth multi-scale Push-Pull (pyramid) inpainting over `channels` channels on a `size x size` grid.
 * Valid pixels (`weights[k] > 0`) smoothly fill holes (`weights[k] === 0`) across all spatial scales
 * without Voronoi seams or nearest-pixel blockiness.
 */
export function pushPullInpaint(
  values: Float32Array,
  weights: Float32Array,
  size: number,
  channels: number
): Float32Array {
  const levels: Array<{ size: number; val: Float32Array; w: Float32Array }> = [
    { size, val: new Float32Array(values), w: new Float32Array(weights) },
  ];

  // Pull phase: downsample with a smooth 4x4 tent kernel until 1x1
  while (levels[levels.length - 1].size > 1) {
    const prev = levels[levels.length - 1];
    const s = prev.size;
    const sNext = Math.max(1, Math.ceil(s / 2));
    const valNext = new Float32Array(sNext * sNext * channels);
    const wNext = new Float32Array(sNext * sNext);
    const sums = new Float64Array(channels);

    if (sNext === 1) {
      sums.fill(0);
      let wSum = 0;
      const total = s * s;
      for (let k = 0; k < total; k++) {
        const pw = prev.w[k];
        if (pw > 0) {
          const base = k * channels;
          for (let c = 0; c < channels; c++) sums[c] += prev.val[base + c] * pw;
          wSum += pw;
        }
      }
      if (wSum > 1e-7) {
        for (let c = 0; c < channels; c++) valNext[c] = sums[c] / wSum;
        wNext[0] = clamp(wSum / total, 0.001, 1);
      }
    } else {
      const tentW = [0.25, 0.75, 0.75, 0.25];
      for (let ny = 0; ny < sNext; ny++) {
        const syBase = ny * 2 - 1;
        for (let nx = 0; nx < sNext; nx++) {
          const sxBase = nx * 2 - 1;
          sums.fill(0);
          let wSum = 0;
          let kSum = 0;

          for (let ky = 0; ky < 4; ky++) {
            const sy = clamp(syBase + ky, 0, s - 1);
            const wy = tentW[ky];
            const row = sy * s;
            for (let kx = 0; kx < 4; kx++) {
              const sx = clamp(sxBase + kx, 0, s - 1);
              const kw = wy * tentW[kx];
              const idx = row + sx;
              const pw = prev.w[idx];
              kSum += kw;
              if (pw > 0) {
                const eff = kw * pw;
                const base = idx * channels;
                for (let c = 0; c < channels; c++) sums[c] += prev.val[base + c] * eff;
                wSum += eff;
              }
            }
          }

          const dst = ny * sNext + nx;
          const dstBase = dst * channels;
          if (wSum > 1e-7) {
            for (let c = 0; c < channels; c++) valNext[dstBase + c] = sums[c] / wSum;
            wNext[dst] = clamp(wSum / Math.max(1e-6, kSum), 0.0001, 1);
          }
        }
      }
    }

    levels.push({ size: sNext, val: valNext, w: wNext });
  }

  // Push phase: bilinearly upsample coarse fill back down to level 0, blending by local confidence
  for (let l = levels.length - 2; l >= 0; l--) {
    const fine = levels[l];
    const coarse = levels[l + 1];
    const fs = fine.size;
    const cs = coarse.size;

    for (let y = 0; y < fs; y++) {
      const cyF = cs === 1 ? 0 : clamp(((y + 0.5) / fs) * cs - 0.5, 0, cs - 1);
      const cy0 = cyF | 0;
      const cy1 = Math.min(cs - 1, cy0 + 1);
      const fy = cyF - cy0;
      const row = y * fs;

      for (let x = 0; x < fs; x++) {
        const idx = row + x;
        const alpha = fine.w[idx];
        if (alpha >= 0.9999) continue;

        const cxF = cs === 1 ? 0 : clamp(((x + 0.5) / fs) * cs - 0.5, 0, cs - 1);
        const cx0 = cxF | 0;
        const cx1 = Math.min(cs - 1, cx0 + 1);
        const fx = cxF - cx0;

        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;

        const i00 = (cy0 * cs + cx0) * channels;
        const i10 = (cy0 * cs + cx1) * channels;
        const i01 = (cy1 * cs + cx0) * channels;
        const i11 = (cy1 * cs + cx1) * channels;
        const dstBase = idx * channels;

        for (let c = 0; c < channels; c++) {
          const up =
            coarse.val[i00 + c] * w00 +
            coarse.val[i10 + c] * w10 +
            coarse.val[i01 + c] * w01 +
            coarse.val[i11 + c] * w11;
          fine.val[dstBase + c] = fine.val[dstBase + c] * alpha + up * (1 - alpha);
        }
        fine.w[idx] = 1;
      }
    }
  }

  return levels[0].val;
}

/**
 * Builds a water preservation mask (`1` for water pixels, `0` for land) and a soft-feathered
 * shoreline blend weight (`1.0` for all water pixels, tapering to `0.0` over ~2 mask pixels outside water).
 * Operates over padded mask/height grids when neighbor padding is supplied so shorelines blend across borders.
 */
function buildWaterPreservationWeights(
  mask: Uint8Array,
  gridSize: number,
  oceanMask: Uint8Array | undefined,
  altGrid: Float32Array,
  altGridSize: number,
  hasHeightData: boolean,
  maskPad: number,
  coreMaskSize: number,
  heightPad: number,
  coreHeightSize: number
): { isWater: Uint8Array; waterWeight: Float32Array } {
  const gridN = gridSize * gridSize;
  const isWater = new Uint8Array(gridN);
  const queue = new Int32Array(gridN);
  let qHead = 0;
  let qTail = 0;

  for (let k = 0; k < gridN; k++) {
    if (mask[k] === BiomeCell.Water || (oceanMask && oceanMask[k] > 0)) {
      isWater[k] = 1;
      queue[qTail++] = k;
    }
  }

  // Flood-fill into adjacent low-elevation pixels (<= 0.5 m) connected to vector water / ocean seeds
  if (hasHeightData && qTail > 0) {
    const heightSpan = Math.max(1, coreHeightSize - 1);
    while (qHead < qTail) {
      const k = queue[qHead++];
      const x = k % gridSize;
      const y = (k / gridSize) | 0;

      const tryNeighbor = (nx: number, ny: number) => {
        const nk = ny * gridSize + nx;
        if (isWater[nk]) return;
        const u = (nx - maskPad + 0.5) / coreMaskSize;
        const v = (ny - maskPad + 0.5) / coreMaskSize;
        const alt = sampleBilinearGridCoord(
          altGrid,
          altGridSize,
          heightPad + u * heightSpan,
          heightPad + v * heightSpan
        );
        if (alt <= 0.5) {
          isWater[nk] = 1;
          queue[qTail++] = nk;
        }
      };

      if (x > 0) tryNeighbor(x - 1, y);
      if (x < gridSize - 1) tryNeighbor(x + 1, y);
      if (y > 0) tryNeighbor(x, y - 1);
      if (y < gridSize - 1) tryNeighbor(x, y + 1);
    }
  }

  // Compute outward shoreline distance (up to 2 mask pixels) for soft edge blending
  const waterWeight = new Float32Array(gridN);
  const edgeDist = new Uint8Array(gridN);
  edgeDist.fill(255);
  qHead = 0;
  qTail = 0;
  for (let k = 0; k < gridN; k++) {
    if (isWater[k]) {
      edgeDist[k] = 0;
      waterWeight[k] = 1.0;
      queue[qTail++] = k;
    }
  }

  const maxFeatherPx = 2;
  while (qHead < qTail) {
    const k = queue[qHead++];
    const d = edgeDist[k];
    if (d >= maxFeatherPx) continue;
    const nd = d + 1;
    const x = k % gridSize;
    const y = (k / gridSize) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= gridSize) continue;
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        if (nx < 0 || nx >= gridSize) continue;
        const nk = ny * gridSize + nx;
        if (nd < edgeDist[nk]) {
          edgeDist[nk] = nd;
          waterWeight[nk] = nd === 1 ? 0.65 : 0.28;
          queue[qTail++] = nk;
        }
      }
    }
  }

  return { isWater, waterWeight };
}

/**
 * Prepares shift-invariant land & water macro RGB fields (`gridSize * gridSize * 3`) exclusively from a
 * shared world-space low-zoom satellite patch (plus padding). Zero per-chunk high-zoom color is read.
 */
function buildSharedMacroFields(
  macroRgba: Uint8ClampedArray,
  gridSize: number,
  lat: number,
  lon: number
): { landMacro: Float32Array; waterMacro: Float32Array } {
  const n = gridSize * gridSize;
  const rawRgb = new Float32Array(n * 3);
  const lumGrid = new Float32Array(n);
  const satGrid = new Float32Array(n);
  const cloudMask = new Uint8Array(n);
  const waterHint = new Uint8Array(n);

  for (let k = 0; k < n; k++) {
    const k4 = k * 4;
    const r = macroRgba[k4];
    const g = macroRgba[k4 + 1];
    const b = macroRgba[k4 + 2];
    const base = k * 3;
    rawRgb[base] = r;
    rawRgb[base + 1] = g;
    rawRgb[base + 2] = b;

    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
    lumGrid[k] = lum;
    satGrid[k] = sat;

    if (isCloudPixel(r, g, b)) {
      cloudMask[k] = 1;
    } else if ((b > r + 5 && b >= g - 8) || (lum < 50 && sat > 0.10 && b >= r)) {
      waterHint[k] = 1;
    }
  }

  // Detect urban cores on the low-zoom field itself (strictly LOD-invariant)
  const rawUrbanScore = new Float32Array(n);
  for (let y = 0; y < gridSize; y++) {
    const y0 = y > 0 ? y - 1 : 0;
    const y1 = y < gridSize - 1 ? y + 1 : gridSize - 1;
    const row = y * gridSize;
    for (let x = 0; x < gridSize; x++) {
      const k = row + x;
      if (cloudMask[k] || waterHint[k]) continue;
      const x0 = x > 0 ? x - 1 : 0;
      const x1 = x < gridSize - 1 ? x + 1 : gridSize - 1;
      const edge =
        Math.abs(lumGrid[row + x1] - lumGrid[row + x0]) +
        Math.abs(lumGrid[y1 * gridSize + x] - lumGrid[y0 * gridSize + x]);
      const sat = satGrid[k];
      const lum = lumGrid[k];
      if ((sat < 0.20 && edge > 20) || (sat < 0.12 && lum > 62 && lum < 210)) {
        rawUrbanScore[k] = 1;
      }
    }
  }

  const urbanDensity = scalarBoxBlur(rawUrbanScore, gridSize, 2);
  const urbanRaw = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    if (!cloudMask[k] && !waterHint[k] && (urbanDensity[k] > 0.34 || rawUrbanScore[k] > 0.5)) {
      urbanRaw[k] = 1;
    }
  }
  const urbanMask = dilateBinaryMask(urbanRaw, gridSize, 1, waterHint);

  // Fallback regional natural tint if an entire padded region lacks valid rural pixels (e.g. megacity/ocean)
  const fbLand = regionalFallbackWeights(lat, lon, 120, 0);
  const landFallback = new Float32Array(n * 3);
  const waterFallback = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) {
    const base = k * 3;
    landFallback[base] = fbLand.r;
    landFallback[base + 1] = fbLand.g;
    landFallback[base + 2] = fbLand.b;
    waterFallback[base] = 24;
    waterFallback[base + 1] = 68;
    waterFallback[base + 2] = 114;
  }

  // Water field: only remove clouds, preserve crisp lakes/bays/ocean colors across chunks & LODs
  const waterValid = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    waterValid[k] = cloudMask[k] ? 0 : 1;
  }
  const waterMacro = shiftInvariantBoxInpaint(rawRgb, waterValid, gridSize, 3, [8, 4, 2, 1], waterFallback);

  // Land field: remove clouds, urban zones, and water hints (so ocean navy doesn't bleed onto beaches)
  const landValid = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    landValid[k] = cloudMask[k] || urbanMask[k] || waterHint[k] ? 0 : 1;
  }
  const landFilled = shiftInvariantBoxInpaint(rawRgb, landValid, gridSize, 3, [10, 6, 3, 2, 1], landFallback);
  const landBlur1 = boxBlurChannels(landFilled, gridSize, 3, 2);
  const landMacro = boxBlurChannels(landBlur1, gridSize, 3, 1);

  // Global per-texel luminance compression (zero per-chunk stats -> identical across all borders)
  for (let k = 0; k < n; k++) {
    const base = k * 3;
    const r = landMacro[base];
    const g = landMacro[base + 1];
    const b = landMacro[base + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum > 1) {
      const targetLum = clamp(42 + ((lum - 24) / 215) * 155, 42, 198);
      const scale = targetLum / lum;
      landMacro[base] = clamp(r * scale, 0, 255);
      landMacro[base + 1] = clamp(g * scale, 0, 255);
      landMacro[base + 2] = clamp(b * scale, 0, 255);
    }
  }

  return { landMacro, waterMacro };
}

/**
 * Pure ground-repainting pass that:
 * - Removes cities, streets, urban blocks, and clouds;
 * - Uses the shared world-space low-zoom macro field (when provided) for BOTH land macro hue and water colors
 *   so per-chunk high-zoom satellite pixels never enter visible color;
 * - Operates over neighbor-padded mask and elevation grids so blurs, inpainting, slopes, and shoreline
 *   transitions never stop at chunk borders;
 * - Reclassifies former urban/Excluded biome cells in `naturalMask` so vegetation regrows naturally.
 */
export function bakeNaturalGroundWithMask(input: GroundBakeInput): GroundBakeResult {
  const {
    rgba,
    size,
    mask,
    maskSize = size,
    oceanMask,
    heights,
    heightSize = 256,
    lat,
    lon,
    worldX,
    worldZ,
    chunkSizeM,
  } = input;

  const totalPx = size * size;
  const out = new Uint8ClampedArray(totalPx * 4);
  const naturalMask = new Uint8Array(maskSize * maskSize);

  const heightPad = input.paddedHeights ? (input.heightPad ?? HEIGHT_DEFAULT_PAD) : 0;
  const heightGridSize = input.paddedHeights ? heightSize + 2 * heightPad : heightSize;
  const hasHeightData = Boolean((input.slope && input.altitude) || input.paddedHeights || heights);

  let slopeGrid: Float32Array;
  let altGrid: Float32Array;
  let slopeAltSize: number;

  if (input.slope && input.altitude) {
    slopeGrid = input.slope;
    altGrid = input.altitude;
    slopeAltSize =
      input.slopeAltSize ??
      (input.slope.length === totalPx ? size : Math.round(Math.sqrt(input.slope.length)));
  } else if (input.paddedHeights) {
    const derived = computeSlopeAndAltitude(
      input.paddedHeights,
      heightGridSize,
      (chunkSizeM * heightGridSize) / heightSize
    );
    slopeGrid = derived.slope;
    altGrid = derived.altitude;
    slopeAltSize = heightGridSize;
  } else if (heights) {
    const derived = computeSlopeAndAltitude(heights, heightSize, chunkSizeM);
    slopeGrid = derived.slope;
    altGrid = derived.altitude;
    slopeAltSize = heightSize;
  } else {
    slopeGrid = new Float32Array(1);
    altGrid = new Float32Array(1);
    slopeAltSize = 1;
  }

  const usePaddedMask = Boolean(input.paddedMask);
  const mPad = usePaddedMask ? (input.maskPad ?? MASK_DEFAULT_PAD) : 0;
  const pmSize = usePaddedMask ? maskSize + 2 * mPad : maskSize;
  const activeMask = input.paddedMask ?? mask;
  const activeOcean = input.paddedOceanMask ?? (usePaddedMask ? undefined : oceanMask);
  const activeRoad = input.paddedRoadMask ?? (usePaddedMask ? undefined : input.roadMask);

  const { isWater, waterWeight } = buildWaterPreservationWeights(
    activeMask,
    pmSize,
    activeOcean,
    altGrid,
    slopeAltSize,
    hasHeightData,
    mPad,
    maskSize,
    input.slope ? 0 : heightPad,
    input.slope ? slopeAltSize : heightSize
  );

  const treeline = getTreelineAltitude(lat);

  // ---- High-res urban & cloud detection on chunk's own rgba -> mapped onto active mask grid ----
  const lumGrid = new Float32Array(totalPx);
  for (let k = 0; k < totalPx; k++) {
    const k4 = k * 4;
    lumGrid[k] = 0.299 * rgba[k4] + 0.587 * rgba[k4 + 1] + 0.114 * rgba[k4 + 2];
  }

  const pmN = pmSize * pmSize;
  const mCloudCount = new Uint16Array(maskSize * maskSize);
  const mEdgeLowSatCount = new Uint16Array(maskSize * maskSize);
  const mPavementCount = new Uint16Array(maskSize * maskSize);
  const mLandCount = new Uint16Array(maskSize * maskSize);
  const mScale = maskSize / size;

  for (let py = 0; py < size; py++) {
    const my = Math.min(maskSize - 1, (py * mScale) | 0);
    const py0 = py > 0 ? py - 1 : 0;
    const py1 = py < size - 1 ? py + 1 : size - 1;
    const pRow = py * size;
    const mRow = my * maskSize;

    for (let px = 0; px < size; px++) {
      const mx = Math.min(maskSize - 1, (px * mScale) | 0);
      const mIdx = mRow + mx;
      const pmIdx = (my + mPad) * pmSize + (mx + mPad);
      if (isWater[pmIdx]) continue;

      mLandCount[mIdx]++;
      const k = pRow + px;
      const k4 = k * 4;
      const r = rgba[k4];
      const g = rgba[k4 + 1];
      const b = rgba[k4 + 2];

      if (isCloudPixel(r, g, b)) {
        mCloudCount[mIdx]++;
        continue;
      }

      const px0 = px > 0 ? px - 1 : 0;
      const px1 = px < size - 1 ? px + 1 : size - 1;
      const edge =
        Math.abs(lumGrid[pRow + px1] - lumGrid[pRow + px0]) +
        Math.abs(lumGrid[py1 * size + px] - lumGrid[py0 * size + px]);
      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      const lum = lumGrid[k];

      if (sat < 0.25 && edge > 24) mEdgeLowSatCount[mIdx]++;
      if (sat < 0.14 && lum > 52 && lum < 215) mPavementCount[mIdx]++;
    }
  }

  const rawEdgeFrac = new Float32Array(pmN);
  const rawPaveFrac = new Float32Array(pmN);
  const mPureWater = new Uint8Array(pmN);
  const mUrbanRaw = new Uint8Array(pmN);
  const mCloudRaw = new Uint8Array(pmN);

  for (let py = 0; py < pmSize; py++) {
    for (let px = 0; px < pmSize; px++) {
      const k = py * pmSize + px;
      if (isWater[k]) {
        mPureWater[k] = 1;
        continue;
      }
      if (activeMask[k] === BiomeCell.Excluded || (activeRoad && activeRoad[k] > 0)) {
        mUrbanRaw[k] = 1;
        rawEdgeFrac[k] = 0.5;
      }
    }
  }

  for (let my = 0; my < maskSize; my++) {
    for (let mx = 0; mx < maskSize; mx++) {
      const mIdx = my * maskSize + mx;
      const pmIdx = (my + mPad) * pmSize + (mx + mPad);
      if (mPureWater[pmIdx]) continue;
      if (mCloudCount[mIdx] > 0) mCloudRaw[pmIdx] = 1;
      const land = mLandCount[mIdx];
      if (land > 0) {
        const isManMade = activeMask[pmIdx] === BiomeCell.Excluded || (activeRoad && activeRoad[pmIdx] > 0);
        const excludedAdd = isManMade ? land * 0.5 : 0;
        rawEdgeFrac[pmIdx] = (mEdgeLowSatCount[mIdx] + excludedAdd) / land;
        rawPaveFrac[pmIdx] = mPavementCount[mIdx] / land;
      }
    }
  }

  const densityRadius = Math.max(2, Math.round(maskSize * 0.025));
  const smoothEdgeDensity = scalarBoxBlur(rawEdgeFrac, pmSize, densityRadius);
  const smoothPaveDensity = scalarBoxBlur(rawPaveFrac, pmSize, densityRadius);

  const sampleAltSlopeAtNorm = (u: number, v: number): { alt: number; slp: number } => {
    if (input.slope && input.altitude) {
      return {
        alt: sampleBilinearGrid(altGrid, slopeAltSize, u, v),
        slp: sampleBilinearGrid(slopeGrid, slopeAltSize, u, v),
      };
    }
    const span = Math.max(1, heightSize - 1);
    const hx = heightPad + u * span;
    const hy = heightPad + v * span;
    return {
      alt: sampleBilinearGridCoord(altGrid, slopeAltSize, hx, hy),
      slp: sampleBilinearGridCoord(slopeGrid, slopeAltSize, hx, hy),
    };
  };

  for (let my = 0; my < maskSize; my++) {
    const v = (my + 0.5) / maskSize;
    for (let mx = 0; mx < maskSize; mx++) {
      const u = (mx + 0.5) / maskSize;
      const mIdx = my * maskSize + mx;
      const pmIdx = (my + mPad) * pmSize + (mx + mPad);
      if (mPureWater[pmIdx] || mUrbanRaw[pmIdx]) continue;

      const { alt, slp } = sampleAltSlopeAtNorm(u, v);
      if (slp < 0.18 && alt < treeline * 0.92) {
        if (
          smoothEdgeDensity[pmIdx] > 0.14 ||
          smoothPaveDensity[pmIdx] > 0.42 ||
          (mEdgeLowSatCount[mIdx] > 0 && mPavementCount[mIdx] > 0)
        ) {
          mUrbanRaw[pmIdx] = 1;
        }
      }
    }
  }

  const cloudDilateR = Math.max(1, Math.round(maskSize * 0.015));
  const urbanDilateR = Math.max(2, Math.round(maskSize * 0.022));
  const cloudDilated = dilateBinaryMask(mCloudRaw, pmSize, cloudDilateR, mPureWater);
  let urbanDilated = dilateBinaryMask(mUrbanRaw, pmSize, urbanDilateR, mPureWater);

  const countCenterValid = (urb: Uint8Array): { valid: number; land: number } => {
    let valid = 0;
    let land = 0;
    for (let my = 0; my < maskSize; my++) {
      for (let mx = 0; mx < maskSize; mx++) {
        const k = (my + mPad) * pmSize + (mx + mPad);
        if (mPureWater[k]) continue;
        land++;
        const b = activeMask[k];
        if (!urb[k] && !cloudDilated[k] && b >= 1 && b <= 5) valid++;
      }
    }
    return { valid, land };
  };

  let { valid: validCenterBio, land: landCenterCount } = countCenterValid(urbanDilated);
  if (landCenterCount > 0 && validCenterBio < Math.max(4, landCenterCount * 0.04)) {
    const smallerUrban = dilateBinaryMask(mUrbanRaw, pmSize, 1, mPureWater);
    const smallerStats = countCenterValid(smallerUrban);
    if (smallerStats.valid > validCenterBio) {
      urbanDilated = smallerUrban;
      validCenterBio = smallerStats.valid;
    }
    if (validCenterBio === 0) {
      const zeroStats = countCenterValid(mUrbanRaw);
      if (zeroStats.valid > 0) {
        urbanDilated = mUrbanRaw;
        validCenterBio = zeroStats.valid;
      }
    }
  }

  // ---- Build smooth continuous 5-channel biome field across paddedMask (shift-invariant across borders) ----
  const bioInit = new Float32Array(pmN * 5);
  const bioValid = new Uint8Array(pmN);
  const bioFallback = new Float32Array(pmN * 5);
  const isMaskInvalid = new Uint8Array(pmN);

  for (let py = 0; py < pmSize; py++) {
    const v = (py - mPad + 0.5) / maskSize;
    for (let px = 0; px < pmSize; px++) {
      const u = (px - mPad + 0.5) / maskSize;
      const k = py * pmSize + px;
      const { alt, slp } = sampleAltSlopeAtNorm(u, v);
      const fb = regionalFallbackWeights(lat, lon, alt, slp);
      const base = k * 5;
      bioFallback[base] = fb.wMeadow;
      bioFallback[base + 1] = fb.wShrub;
      bioFallback[base + 2] = fb.wForest;
      bioFallback[base + 3] = fb.wRock;
      bioFallback[base + 4] = fb.wArid;

      if (mPureWater[k]) continue;
      const b = activeMask[k];
      const rejected = urbanDilated[k] === 1 || cloudDilated[k] === 1 || b < 1 || b > 5;
      if (rejected) {
        isMaskInvalid[k] = 1;
        continue;
      }
      bioInit[base + (b - 1)] = 1;
      bioValid[k] = 1;
    }
  }

  let bioFilled: Float32Array;
  if (validCenterBio === 0) {
    bioFilled = bioFallback;
  } else if (usePaddedMask && mPad >= 16) {
    bioFilled = shiftInvariantBoxInpaint(bioInit, bioValid, pmSize, 5, [8, 4, 2, 1], bioFallback);
  } else {
    const bioWeightsF = new Float32Array(pmN);
    for (let k = 0; k < pmN; k++) bioWeightsF[k] = bioValid[k];
    bioFilled = pushPullInpaint(bioInit, bioWeightsF, pmSize, 5);
  }

  const bioPass1 = boxBlurChannels(bioFilled, pmSize, 5, 2);
  const smoothBio = boxBlurChannels(bioPass1, pmSize, 5, 2);

  // ---- Macro color fields: shared world-space low-zoom patch (when supplied) OR standalone rgba fallback ----
  const hasSharedMacro = Boolean(input.macroRgba && input.macroGridSize);
  let sharedLandMacro: Float32Array | null = null;
  let sharedWaterMacro: Float32Array | null = null;
  let mGridSize = 0;
  let mGridPad = 0;
  let mChunkTexels = 0;

  let localWorkSize = 0;
  let localMacroRgb: Float32Array | null = null;

  if (hasSharedMacro) {
    mGridSize = input.macroGridSize!;
    mChunkTexels = input.macroChunkTexels ?? MACRO_TEXELS_PER_CHUNK;
    mGridPad = input.macroPad ?? ((mGridSize - mChunkTexels) >> 1);
    const fields = buildSharedMacroFields(input.macroRgba!, mGridSize, lat, lon);
    sharedLandMacro = fields.landMacro;
    sharedWaterMacro = fields.waterMacro;
  } else {
    // Fallback for standalone unit callers that omit macroRgba
    localWorkSize = Math.min(size, 256);
    const workN = localWorkSize * localWorkSize;
    const wR = new Float32Array(workN);
    const wG = new Float32Array(workN);
    const wB = new Float32Array(workN);
    const wCnt = new Uint16Array(workN);
    const wLandMask = new Uint8Array(workN);
    const wPureWater = new Uint8Array(workN);
    const workScale = localWorkSize / size;
    const maskScale = maskSize / size;

    for (let py = 0; py < size; py++) {
      const my = Math.min(maskSize - 1, (py * maskScale) | 0);
      const wy = Math.min(localWorkSize - 1, (py * workScale) | 0);
      const pRow = py * size;
      const wRow = wy * localWorkSize;
      for (let px = 0; px < size; px++) {
        const mx = Math.min(maskSize - 1, (px * maskScale) | 0);
        const wxCell = Math.min(localWorkSize - 1, (px * workScale) | 0);
        const pmIdx = (my + mPad) * pmSize + (mx + mPad);
        const wIdx = wRow + wxCell;
        if (isWater[pmIdx]) {
          wPureWater[wIdx] = 1;
          continue;
        }
        wLandMask[wIdx] = 1;
        if (isMaskInvalid[pmIdx]) continue;
        const k4 = (pRow + px) * 4;
        wR[wIdx] += rgba[k4];
        wG[wIdx] += rgba[k4 + 1];
        wB[wIdx] += rgba[k4 + 2];
        wCnt[wIdx]++;
      }
    }

    const rgbInit = new Float32Array(workN * 3);
    const rgbW = new Float32Array(workN);
    let anyRgb = 0;
    for (let k = 0; k < workN; k++) {
      if (wPureWater[k] && !wLandMask[k]) continue;
      if (wCnt[k] > 0) {
        rgbInit[k * 3] = wR[k] / wCnt[k];
        rgbInit[k * 3 + 1] = wG[k] / wCnt[k];
        rgbInit[k * 3 + 2] = wB[k] / wCnt[k];
        rgbW[k] = 1;
        anyRgb++;
      }
    }
    let cleanRgb: Float32Array;
    if (anyRgb === 0) {
      cleanRgb = new Float32Array(workN * 3);
      const fb = regionalFallbackWeights(lat, lon, 120, 0);
      for (let k = 0; k < workN; k++) {
        cleanRgb[k * 3] = fb.r;
        cleanRgb[k * 3 + 1] = fb.g;
        cleanRgb[k * 3 + 2] = fb.b;
      }
    } else {
      cleanRgb = pushPullInpaint(rgbInit, rgbW, localWorkSize, 3);
    }

    const macroR = Math.max(2, Math.round(localWorkSize * 0.055));
    const p1 = maskedBoxBlurChannels(cleanRgb, wLandMask, localWorkSize, 3, macroR);
    localMacroRgb = maskedBoxBlurChannels(p1, wLandMask, localWorkSize, 3, macroR);
    for (let k = 0; k < workN; k++) {
      const r = localMacroRgb[k * 3];
      const g = localMacroRgb[k * 3 + 1];
      const b = localMacroRgb[k * 3 + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum > 1) {
        const targetLum = clamp(42 + ((lum - 24) / 215) * 155, 42, 198);
        const scale = targetLum / lum;
        localMacroRgb[k * 3] = clamp(r * scale, 0, 255);
        localMacroRgb[k * 3 + 1] = clamp(g * scale, 0, 255);
        localMacroRgb[k * 3 + 2] = clamp(b * scale, 0, 255);
      }
    }
  }

  // ---- Reclassify Excluded / former-urban / cloud cells in naturalMask ----
  const invMaskSize = 1 / maskSize;
  for (let my = 0; my < maskSize; my++) {
    const v = (my + 0.5) * invMaskSize;
    const wz = worldZ + v * chunkSizeM;
    const py = my + mPad;
    const mRow = my * maskSize;
    const pRow = py * pmSize;

    for (let mx = 0; mx < maskSize; mx++) {
      const mIdx = mRow + mx;
      const pmIdx = pRow + (mx + mPad);
      if (isWater[pmIdx]) {
        naturalMask[mIdx] = BiomeCell.Water;
        continue;
      }

      const origBiome = mask[mIdx];
      if (origBiome !== BiomeCell.Excluded && !isMaskInvalid[pmIdx]) {
        naturalMask[mIdx] = origBiome;
        continue;
      }

      const u = (mx + 0.5) * invMaskSize;
      const bBase = pmIdx * 5;
      let bMeadow = smoothBio[bBase];
      const bShrub = smoothBio[bBase + 1];
      let bForest = smoothBio[bBase + 2];
      let bRock = smoothBio[bBase + 3];
      const bArid = smoothBio[bBase + 4];

      const { alt, slp } = sampleAltSlopeAtNorm(u, v);
      if (slp < 0.16 && alt < treeline * 0.88 && bMeadow + bShrub + bForest + bArid > 0.05) {
        bRock *= 0.25;
      }

      const wx = worldX + u * chunkSizeM;
      const groveN = fbmWorld2(wx * 0.008, wz * 0.008);
      if (bForest > 0.08 && bMeadow > 0.08) {
        bForest += (groveN - 0.5) * 0.14;
        bMeadow += (0.5 - groveN) * 0.14;
      }

      let bestCell: BiomeCell = BiomeCell.Meadow;
      let bestVal = bMeadow;
      if (bShrub > bestVal) { bestVal = bShrub; bestCell = BiomeCell.Shrub; }
      if (bForest > bestVal) { bestVal = bForest; bestCell = BiomeCell.Forest; }
      if (bRock > bestVal) { bestVal = bRock; bestCell = BiomeCell.Rock; }
      if (bArid > bestVal) { bestVal = bArid; bestCell = BiomeCell.AridScrub; }
      naturalMask[mIdx] = bestVal > 0 ? bestCell : BiomeCell.Meadow;
    }
  }

  // ---- Synthesize world-space natural materials & shared macro colors ----
  const invSize = 1 / size;
  const localWorkMax = Math.max(1, localWorkSize - 1);

  for (let py = 0; py < size; py++) {
    const v = (py + 0.5) * invSize;
    const wz = worldZ + v * chunkSizeM;
    const pxLat = clamp(lat - ((v - 0.5) * chunkSizeM) / 111132, -85, 85);
    const absLat = Math.abs(pxLat);
    const pxTreeline = getTreelineAltitude(pxLat);
    const baseSnowline = pxTreeline * (1.14 - 0.18 * smoothstep(61, 66, absLat));

    const my = Math.min(maskSize - 1, (py * mScale) | 0);
    const pmY = mPad + v * maskSize - 0.5;
    const py0 = clamp(pmY | 0, 0, pmSize - 1);
    const py1 = clamp(py0 + 1, 0, pmSize - 1);
    const pfy = clamp(pmY - py0, 0, 1);

    const wyF = clamp(v * localWorkMax, 0, localWorkMax);
    const wy0 = wyF | 0;
    const wy1 = Math.min(localWorkMax, wy0 + 1);
    const wfy = wyF - wy0;

    const pRow = py * size;
    const mPadRow = (my + mPad) * pmSize;

    for (let px = 0; px < size; px++) {
      const mx = Math.min(maskSize - 1, (px * mScale) | 0);
      const pmCenterIdx = mPadRow + (mx + mPad);
      const k4 = (pRow + px) * 4;
      const u = (px + 0.5) * invSize;

      // Water pixels: when shared low-zoom macro field is supplied, NEVER use per-chunk rgba;
      // sample continuous cloud-cleaned world-space water macro color so all LODs & chunks match.
      if (isWater[pmCenterIdx]) {
        if (hasSharedMacro && sharedWaterMacro) {
          const mgx = mGridPad + u * mChunkTexels - 0.5;
          const mgy = mGridPad + v * mChunkTexels - 0.5;
          const [wr, wg, wb] = sampleBicubicRgb(sharedWaterMacro, mGridSize, mgx, mgy);
          out[k4] = Math.round(wr);
          out[k4 + 1] = Math.round(wg);
          out[k4 + 2] = Math.round(wb);
          out[k4 + 3] = 255;
        } else {
          out[k4] = rgba[k4];
          out[k4 + 1] = rgba[k4 + 1];
          out[k4 + 2] = rgba[k4 + 2];
          out[k4 + 3] = rgba[k4 + 3];
        }
        continue;
      }

      const wx = worldX + u * chunkSizeM;
      const { alt, slp } = sampleAltSlopeAtNorm(u, v);

      let macroR: number;
      let macroG: number;
      let macroB: number;
      if (hasSharedMacro && sharedLandMacro) {
        const mgx = mGridPad + u * mChunkTexels - 0.5;
        const mgy = mGridPad + v * mChunkTexels - 0.5;
        [macroR, macroG, macroB] = sampleBicubicRgb(sharedLandMacro, mGridSize, mgx, mgy);
      } else {
        const wxF = clamp(u * localWorkMax, 0, localWorkMax);
        const wx0 = wxF | 0;
        const wx1 = Math.min(localWorkMax, wx0 + 1);
        const wfx = wxF - wx0;
        const w00 = (1 - wfx) * (1 - wfy);
        const w10 = wfx * (1 - wfy);
        const w01 = (1 - wfx) * wfy;
        const w11 = wfx * wfy;
        const i00 = (wy0 * localWorkSize + wx0) * 3;
        const i10 = (wy0 * localWorkSize + wx1) * 3;
        const i01 = (wy1 * localWorkSize + wx0) * 3;
        const i11 = (wy1 * localWorkSize + wx1) * 3;
        const lm = localMacroRgb!;
        macroR = lm[i00] * w00 + lm[i10] * w10 + lm[i01] * w01 + lm[i11] * w11;
        macroG = lm[i00 + 1] * w00 + lm[i10 + 1] * w10 + lm[i01 + 1] * w01 + lm[i11 + 1] * w11;
        macroB = lm[i00 + 2] * w00 + lm[i10 + 2] * w10 + lm[i01 + 2] * w01 + lm[i11 + 2] * w11;
      }

      const pmX = mPad + u * maskSize - 0.5;
      const px0 = clamp(pmX | 0, 0, pmSize - 1);
      const px1 = clamp(px0 + 1, 0, pmSize - 1);
      const pfx = clamp(pmX - px0, 0, 1);

      const pw00 = (1 - pfx) * (1 - pfy);
      const pw10 = pfx * (1 - pfy);
      const pw01 = (1 - pfx) * pfy;
      const pw11 = pfx * pfy;
      const b00 = (py0 * pmSize + px0) * 5;
      const b10 = (py0 * pmSize + px1) * 5;
      const b01 = (py1 * pmSize + px0) * 5;
      const b11 = (py1 * pmSize + px1) * 5;

      const rawBMeadow = smoothBio[b00] * pw00 + smoothBio[b10] * pw10 + smoothBio[b01] * pw01 + smoothBio[b11] * pw11;
      const rawBShrub = smoothBio[b00 + 1] * pw00 + smoothBio[b10 + 1] * pw10 + smoothBio[b01 + 1] * pw01 + smoothBio[b11 + 1] * pw11;
      const rawBForest = smoothBio[b00 + 2] * pw00 + smoothBio[b10 + 2] * pw10 + smoothBio[b01 + 2] * pw01 + smoothBio[b11 + 2] * pw11;
      const rawBRock = smoothBio[b00 + 3] * pw00 + smoothBio[b10 + 3] * pw10 + smoothBio[b01 + 3] * pw01 + smoothBio[b11 + 3] * pw11;
      const rawBArid = smoothBio[b00 + 4] * pw00 + smoothBio[b10 + 4] * pw10 + smoothBio[b01 + 4] * pw01 + smoothBio[b11 + 4] * pw11;

      const bSum = rawBMeadow + rawBShrub + rawBForest + rawBRock + rawBArid;
      const invBSum = bSum > 1e-5 ? 1 / bSum : 1;
      const bMeadow = bSum > 1e-5 ? rawBMeadow * invBSum : 1;
      const bShrub = rawBShrub * invBSum;
      const bForest = rawBForest * invBSum;
      const bRock = rawBRock * invBSum;
      const bArid = rawBArid * invBSum;

      const nMacro = fbmWorld3(wx * 0.0065, wz * 0.0065);
      const nWarpX = wx + (nMacro - 0.5) * 42;
      const nWarpZ = wz + (fbmWorld2(wx * 0.0055 + 51.2, wz * 0.0055 - 37.8) - 0.5) * 42;
      const nMeso = fbmWorld3(nWarpX * 0.038 + 31.7, nWarpZ * 0.038 - 19.4);
      const nDetail = fbmWorld2(wx * 0.21 - 7.3, wz * 0.21 + 43.1);
      const nMicro = valueNoiseWorld(wx * 0.65 + 11.1, wz * 0.65 - 5.9);

      const altRatio = alt / Math.max(200, pxTreeline);
      const steepRock = smoothstep(0.14, 0.34, slp);
      const screeSlope = smoothstep(0.08, 0.19, slp) * (1 - smoothstep(0.24, 0.40, slp));
      const alpineFactor = smoothstep(0.88, 1.15, altRatio);

      const localSnowline = baseSnowline + (nMacro - 0.5) * 320 + (nMeso - 0.5) * 90;
      const snowAltW = smoothstep(localSnowline - 210, localSnowline + 240, alt);
      const snowSlopeKeep = 1 - smoothstep(0.22, 0.38, slp);
      const wSnow = clamp(snowAltW * snowSlopeKeep, 0, 1);

      const forestKeep = (1 - alpineFactor * 0.85) * (1 - steepRock * 0.90);
      const shrubKeep = 1 - steepRock * 0.85;
      const meadowKeep = 1 - steepRock * 0.88;
      const alpineTurf = clamp(1 - alpineFactor * 0.70, 0.15, 1);
      const dryness = clamp(smoothstep(42, 20, absLat) * 0.45 + (1 - nMacro) * 0.55, 0, 1);

      const coastAltMask = smoothstep(-1.5, 0.2, alt) * (1 - smoothstep(1.2, 5.5, alt));
      const coastSlopeMask = 1 - smoothstep(0.05, 0.12, slp);
      const coastalSand = coastAltMask * coastSlopeMask * (1 - bForest * 0.85) * 0.75;

      const duneSlope = 1 - smoothstep(0.05, 0.11, slp);
      const duneLat = smoothstep(46, 26, absLat);
      const duneMask = bArid * duneSlope * duneLat * smoothstep(0.46, 0.76, nMacro) * 0.62;

      const wRock =
        steepRock * 0.92 +
        bRock * (0.45 + 0.35 * smoothstep(0.25, 0.78, nMeso));

      const wScree =
        screeSlope * (0.60 + 0.25 * bArid) +
        alpineFactor * (1 - steepRock) * 0.38 * smoothstep(0.35, 0.72, nMeso) +
        bRock * (1 - steepRock) * 0.45;

      const wSand = coastalSand + duneMask;

      const wDrySoil =
        bArid * Math.max(0.15, 1 - steepRock * 0.85) * (1 - 0.65 * (duneMask / Math.max(1e-4, bArid))) +
        bShrub * shrubKeep * 0.42 * dryness +
        bMeadow * meadowKeep * ((1 - alpineTurf) * 0.25 + smoothstep(40, 22, absLat) * (1 - nMacro) * 0.18);

      const wForest =
        bForest * forestKeep * (0.78 + 0.22 * nMeso) +
        bShrub * shrubKeep * 0.36 * (1 - dryness);

      const wGrass =
        bMeadow * meadowKeep * alpineTurf * (0.75 + 0.25 * nMeso) +
        bShrub * shrubKeep * 0.44 * (1 - dryness * 0.65) +
        bForest * forestKeep * (1 - smoothstep(0.30, 0.65, nMacro)) * 0.18;

      const wSum = wGrass + wForest + wDrySoil + wSand + wRock + wScree;
      const invWSum = wSum > 1e-5 ? 1 / wSum : 1;
      const nGrass = wGrass * invWSum;
      const nForest = wForest * invWSum;
      const nDrySoil = wDrySoil * invWSum;
      const nSand = wSand * invWSum;
      const nRock = wRock * invWSum;
      const nScree = wScree * invWSum;

      const grassMix = smoothstep(0.25, 0.78, nMeso * 0.65 + nDetail * 0.35);
      const grassR = 66 + grassMix * 44 + (nDetail - 0.5) * 22;
      const grassG = 98 + grassMix * 28 + (nDetail - 0.5) * 24;
      const grassB = 42 + grassMix * 16 + (nDetail - 0.5) * 12;

      const mossMix = smoothstep(0.45, 0.82, nMeso);
      const litterTone = nDetail * 0.7 + nMicro * 0.3;
      const forestR = 44 + (1 - mossMix) * 24 + (litterTone - 0.5) * 18;
      const forestG = 54 + mossMix * 24 + (litterTone - 0.5) * 18;
      const forestB = 31 + (1 - mossMix) * 6 + (litterTone - 0.5) * 10;

      const soilVar = nMeso * 0.55 + nDetail * 0.45;
      const dryR = 138 + (soilVar - 0.5) * 34;
      const dryG = 104 + (soilVar - 0.5) * 26;
      const dryB = 68 + (soilVar - 0.5) * 20;

      const ripple = Math.sin((wx * 0.65 + wz * 0.45) * 0.16 + nMeso * 4.2) * 0.5 + 0.5;
      const sandShade = (ripple - 0.5) * 14 + (nDetail - 0.5) * 16;
      const sandR = 196 + sandShade;
      const sandG = 173 + sandShade * 0.92;
      const sandB = 132 + sandShade * 0.82;

      const rockMix = chooseRockMix([macroR, macroG, macroB], lat, alt, wx, wz);
      let baseRockR = 0;
      let baseRockG = 0;
      let baseRockB = 0;
      let baseScreeR = 0;
      let baseScreeG = 0;
      let baseScreeB = 0;
      for (let m = 0; m < rockMix.length; m++) {
        const entry = rockMix[m];
        const meta = ROCK_TYPES[entry.id];
        baseRockR += meta.macroRgb[0] * entry.weight;
        baseRockG += meta.macroRgb[1] * entry.weight;
        baseRockB += meta.macroRgb[2] * entry.weight;
        baseScreeR += meta.screeRgb[0] * entry.weight;
        baseScreeG += meta.screeRgb[1] * entry.weight;
        baseScreeB += meta.screeRgb[2] * entry.weight;
      }

      const strata = Math.sin(alt * 0.24 + nMacro * 5.2 + nMeso * 1.9 + wx * 0.0025);
      const crevice = Math.abs(nDetail - 0.5) * 2;
      const rockShade = strata * 18 + (crevice - 0.45) * 28 + (nMicro - 0.5) * 16;
      const rockR = clamp(baseRockR + rockShade, 36, 242);
      const rockG = clamp(baseRockG + rockShade * 0.96, 36, 240);
      const rockB = clamp(baseRockB + rockShade * 0.90, 34, 236);

      const pebble = (nDetail - 0.5) * 34 + (nMicro - 0.5) * 28;
      const screeR = clamp(baseScreeR + pebble, 42, 232);
      const screeG = clamp(baseScreeG + pebble * 0.98, 42, 230);
      const screeB = clamp(baseScreeB + pebble * 0.95, 40, 224);

      const matR =
        grassR * nGrass + forestR * nForest + dryR * nDrySoil + sandR * nSand + rockR * nRock + screeR * nScree;
      const matG =
        grassG * nGrass + forestG * nForest + dryG * nDrySoil + sandG * nSand + rockG * nRock + screeG * nScree;
      const matB =
        grassB * nGrass + forestB * nForest + dryB * nDrySoil + sandB * nSand + rockB * nRock + screeB * nScree;

      const matLum = Math.max(12, 0.299 * matR + 0.587 * matG + 0.114 * matB);
      const macroLum = Math.max(16, 0.299 * macroR + 0.587 * macroG + 0.114 * macroB);
      const rockShare = nRock + nScree * 0.7;
      const hueFollow = 0.64 * (1 - rockShare * 0.45);
      const directMacro = 0.22 * (1 - rockShare * 0.5);

      const tintedR = macroR * (matLum / macroLum);
      const tintedG = macroG * (matLum / macroLum);
      const tintedB = macroB * (matLum / macroLum);

      let landR = matR * (1 - hueFollow) + tintedR * hueFollow;
      let landG = matG * (1 - hueFollow) + tintedG * hueFollow;
      let landB = matB * (1 - hueFollow) + tintedB * hueFollow;

      landR = landR * (1 - directMacro) + macroR * directMacro;
      landG = landG * (1 - directMacro) + macroG * directMacro;
      landB = landB * (1 - directMacro) + macroB * directMacro;

      const microGain = 1 + (nDetail - 0.5) * 0.14 + (nMicro - 0.5) * 0.10;
      landR *= microGain;
      landG *= microGain;
      landB *= microGain;

      let finalR = landR;
      let finalG = landG;
      let finalB = landB;
      if (wSnow > 0.001) {
        const sastrugi = (nMeso - 0.5) * 16 + (nDetail - 0.5) * 12;
        const snowR = 224 + sastrugi;
        const snowG = 231 + sastrugi * 0.9;
        const snowB = 239 + sastrugi * 0.75;
        finalR = landR * (1 - wSnow) + snowR * wSnow;
        finalG = landG * (1 - wSnow) + snowG * wSnow;
        finalB = landB * (1 - wSnow) + snowB * wSnow;
      }

      const edgeW = sampleBilinearGridCoord(waterWeight, pmSize, pmX, pmY);
      if (edgeW > 0.001) {
        if (hasSharedMacro && sharedWaterMacro) {
          const mgx = mGridPad + u * mChunkTexels - 0.5;
          const mgy = mGridPad + v * mChunkTexels - 0.5;
          const [wr, wg, wb] = sampleBicubicRgb(sharedWaterMacro, mGridSize, mgx, mgy);
          finalR = finalR * (1 - edgeW) + wr * edgeW;
          finalG = finalG * (1 - edgeW) + wg * edgeW;
          finalB = finalB * (1 - edgeW) + wb * edgeW;
        } else {
          finalR = finalR * (1 - edgeW) + rgba[k4] * edgeW;
          finalG = finalG * (1 - edgeW) + rgba[k4 + 1] * edgeW;
          finalB = finalB * (1 - edgeW) + rgba[k4 + 2] * edgeW;
        }
      }

      out[k4] = clamp(Math.round(finalR), 0, 255);
      out[k4 + 1] = clamp(Math.round(finalG), 0, 255);
      out[k4 + 2] = clamp(Math.round(finalB), 0, 255);
      out[k4 + 3] = 255;
    }
  }

  return { rgba: out, naturalMask };
}

/**
 * Pure ground-repainting pass returning repainted RGBA pixels of the same size.
 */
export function bakeNaturalGround(input: GroundBakeInput): Uint8ClampedArray {
  return bakeNaturalGroundWithMask(input).rgba;
}

// ---- Off-thread Web Worker pool (parallel chunk ground baking) ----

interface BakeWorkerSlot {
  worker: Worker;
  inflight: number;
}

const bakeWorkerPool: BakeWorkerSlot[] = [];
let bakePoolInitialized = false;
let workerDisabled = false;
let nextBakeReqId = 1;
const pendingBakes = new Map<
  number,
  {
    slot: BakeWorkerSlot;
    resolve: (res: GroundBakeResult) => void;
    reject: (err: Error) => void;
  }
>();

function getDesiredPoolSize(): number {
  if (typeof navigator === 'undefined') return 2;
  const cores = navigator.hardwareConcurrency || 4;
  return Math.max(2, Math.min(4, Math.floor(cores / 2)));
}

function getGroundBakeWorkerSlot(): BakeWorkerSlot | null {
  if (workerDisabled || typeof Worker === 'undefined') return null;
  if (!bakePoolInitialized) {
    bakePoolInitialized = true;
    const count = getDesiredPoolSize();
    try {
      for (let i = 0; i < count; i++) {
        const worker = new Worker(new URL('./groundBakeWorker.ts', import.meta.url), { type: 'module' });
        const slot: BakeWorkerSlot = { worker, inflight: 0 };
        worker.onmessage = (
          e: MessageEvent<{ id: number; rgbaBuffer?: ArrayBuffer; naturalMaskBuffer?: ArrayBuffer; error?: string }>
        ) => {
          const pending = pendingBakes.get(e.data.id);
          if (!pending) return;
          pendingBakes.delete(e.data.id);
          pending.slot.inflight = Math.max(0, pending.slot.inflight - 1);
          if (e.data.rgbaBuffer && e.data.naturalMaskBuffer) {
            pending.resolve({
              rgba: new Uint8ClampedArray(e.data.rgbaBuffer),
              naturalMask: new Uint8Array(e.data.naturalMaskBuffer),
            });
          } else {
            pending.reject(new Error(e.data.error || 'groundBake worker failed'));
          }
        };
        worker.onerror = () => {
          const idx = bakeWorkerPool.indexOf(slot);
          if (idx >= 0) bakeWorkerPool.splice(idx, 1);
          for (const [reqId, p] of pendingBakes.entries()) {
            if (p.slot === slot) {
              pendingBakes.delete(reqId);
              p.reject(new Error('groundBake worker error'));
            }
          }
          if (bakeWorkerPool.length === 0) {
            workerDisabled = true;
          }
        };
        bakeWorkerPool.push(slot);
      }
    } catch {
      if (bakeWorkerPool.length === 0) {
        workerDisabled = true;
        return null;
      }
    }
  }

  if (bakeWorkerPool.length === 0) return null;
  let best = bakeWorkerPool[0];
  for (let i = 1; i < bakeWorkerPool.length; i++) {
    if (bakeWorkerPool[i].inflight < best.inflight) {
      best = bakeWorkerPool[i];
    }
  }
  return best;
}

/**
 * Runs `bakeNaturalGroundWithMask` off the main thread across a pool of Web Workers when available,
 * falling back to synchronous execution otherwise.
 */
export async function bakeNaturalGroundWithMaskAsync(input: GroundBakeInput): Promise<GroundBakeResult> {
  const slot = getGroundBakeWorkerSlot();
  if (!slot) {
    return bakeNaturalGroundWithMask(input);
  }

  const id = nextBakeReqId++;
  const rgbaCopy = new Uint8ClampedArray(input.rgba);
  const maskCopy = new Uint8Array(input.mask);
  const oceanMaskCopy = input.oceanMask ? new Uint8Array(input.oceanMask) : undefined;
  const roadMaskCopy = input.roadMask ? new Uint8Array(input.roadMask) : undefined;
  const heightsCopy = input.heights ? new Float32Array(input.heights) : undefined;
  const slopeCopy = input.slope ? new Float32Array(input.slope) : undefined;
  const altitudeCopy = input.altitude ? new Float32Array(input.altitude) : undefined;
  const macroRgbaCopy = input.macroRgba ? new Uint8ClampedArray(input.macroRgba) : undefined;
  const paddedMaskCopy = input.paddedMask ? new Uint8Array(input.paddedMask) : undefined;
  const paddedOceanMaskCopy = input.paddedOceanMask ? new Uint8Array(input.paddedOceanMask) : undefined;
  const paddedRoadMaskCopy = input.paddedRoadMask ? new Uint8Array(input.paddedRoadMask) : undefined;
  const paddedHeightsCopy = input.paddedHeights ? new Float32Array(input.paddedHeights) : undefined;

  const transferables: Transferable[] = [rgbaCopy.buffer, maskCopy.buffer];
  if (oceanMaskCopy) transferables.push(oceanMaskCopy.buffer);
  if (roadMaskCopy) transferables.push(roadMaskCopy.buffer);
  if (heightsCopy) transferables.push(heightsCopy.buffer);
  if (slopeCopy) transferables.push(slopeCopy.buffer);
  if (altitudeCopy) transferables.push(altitudeCopy.buffer);
  if (macroRgbaCopy) transferables.push(macroRgbaCopy.buffer);
  if (paddedMaskCopy) transferables.push(paddedMaskCopy.buffer);
  if (paddedOceanMaskCopy) transferables.push(paddedOceanMaskCopy.buffer);
  if (paddedRoadMaskCopy) transferables.push(paddedRoadMaskCopy.buffer);
  if (paddedHeightsCopy) transferables.push(paddedHeightsCopy.buffer);

  try {
    return await new Promise<GroundBakeResult>((resolve, reject) => {
      slot.inflight++;
      pendingBakes.set(id, { slot, resolve, reject });
      slot.worker.postMessage(
        {
          id,
          rgbaBuffer: rgbaCopy.buffer,
          size: input.size,
          maskBuffer: maskCopy.buffer,
          maskSize: input.maskSize,
          oceanMaskBuffer: oceanMaskCopy?.buffer,
          roadMaskBuffer: roadMaskCopy?.buffer,
          heightsBuffer: heightsCopy?.buffer,
          heightSize: input.heightSize,
          slopeBuffer: slopeCopy?.buffer,
          altitudeBuffer: altitudeCopy?.buffer,
          slopeAltSize: input.slopeAltSize,
          macroRgbaBuffer: macroRgbaCopy?.buffer,
          macroGridSize: input.macroGridSize,
          macroChunkTexels: input.macroChunkTexels,
          macroPad: input.macroPad,
          paddedMaskBuffer: paddedMaskCopy?.buffer,
          paddedOceanMaskBuffer: paddedOceanMaskCopy?.buffer,
          paddedRoadMaskBuffer: paddedRoadMaskCopy?.buffer,
          maskPad: input.maskPad,
          paddedHeightsBuffer: paddedHeightsCopy?.buffer,
          heightPad: input.heightPad,
          lat: input.lat,
          lon: input.lon,
          worldX: input.worldX,
          worldZ: input.worldZ,
          chunkSizeM: input.chunkSizeM,
        },
        transferables
      );
    });
  } catch {
    pendingBakes.delete(id);
    slot.inflight = Math.max(0, slot.inflight - 1);
    return bakeNaturalGroundWithMask(input);
  }
}

/**
 * Returns the number of ground texture bakes currently in flight across the worker pool.
 */
export function getActiveGroundBakeCount(): number {
  return pendingBakes.size;
}

/**
 * Off-thread runner returning only the repainted RGBA pixels.
 */
export async function bakeNaturalGroundAsync(input: GroundBakeInput): Promise<Uint8ClampedArray> {
  const res = await bakeNaturalGroundWithMaskAsync(input);
  return res.rgba;
}
