/**
 * Pre-baked, tileable 3D & 2D procedural noise volumes for real-time volumetric clouds
 * and high-altitude ice-crystal cirrus filaments. Generated once at startup.
 */

function fract(x: number): number {
  return x - Math.floor(x);
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function quintic(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function modInt(n: number, period: number): number {
  const m = n % period;
  return m < 0 ? m + period : m;
}

function hash3Int(x: number, y: number, z: number, seed: number): number {
  let h = (
    Math.imul(x, 374761393) +
    Math.imul(y, 668265263) +
    Math.imul(z, 1442695041) +
    Math.imul(seed, 1597334677)
  ) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function hash2Int(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 1597334677) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// 12 unit-like 3D gradient directions (Ken Perlin simplex/gradient set)
const GRAD3: ReadonlyArray<readonly [number, number, number]> = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
];

function tileablePerlin3D(
  x: number,
  y: number,
  z: number,
  period: number,
  seed: number
): number {
  const px = x * period;
  const py = y * period;
  const pz = z * period;

  const ix0 = Math.floor(px);
  const iy0 = Math.floor(py);
  const iz0 = Math.floor(pz);

  const fx = px - ix0;
  const fy = py - iy0;
  const fz = pz - iz0;

  const u = quintic(fx);
  const v = quintic(fy);
  const w = quintic(fz);

  const x0 = modInt(ix0, period);
  const x1 = modInt(ix0 + 1, period);
  const y0 = modInt(iy0, period);
  const y1 = modInt(iy0 + 1, period);
  const z0 = modInt(iz0, period);
  const z1 = modInt(iz0 + 1, period);

  const dotGrad = (gx: number, gy: number, gz: number, dx: number, dy: number, dz: number): number => {
    const idx = Math.floor(hash3Int(gx, gy, gz, seed) * 12) % 12;
    const g = GRAD3[idx];
    return g[0] * dx + g[1] * dy + g[2] * dz;
  };

  const n000 = dotGrad(x0, y0, z0, fx, fy, fz);
  const n100 = dotGrad(x1, y0, z0, fx - 1, fy, fz);
  const n010 = dotGrad(x0, y1, z0, fx, fy - 1, fz);
  const n110 = dotGrad(x1, y1, z0, fx - 1, fy - 1, fz);
  const n001 = dotGrad(x0, y0, z1, fx, fy, fz - 1);
  const n101 = dotGrad(x1, y0, z1, fx - 1, fy, fz - 1);
  const n011 = dotGrad(x0, y1, z1, fx, fy - 1, fz - 1);
  const n111 = dotGrad(x1, y1, z1, fx - 1, fy - 1, fz - 1);

  const nx00 = lerp(n000, n100, u);
  const nx10 = lerp(n010, n110, u);
  const nx01 = lerp(n001, n101, u);
  const nx11 = lerp(n011, n111, u);

  const nxy0 = lerp(nx00, nx10, v);
  const nxy1 = lerp(nx01, nx11, v);
  return clamp01(lerp(nxy0, nxy1, w) * 0.65 + 0.5);
}

function tileablePerlinFbm3D(
  x: number,
  y: number,
  z: number,
  basePeriod: number,
  octaves: number,
  seed: number
): number {
  let sum = 0;
  let amp = 0.55;
  let norm = 0;
  let p = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += tileablePerlin3D(x, y, z, p, seed + o * 31) * amp;
    norm += amp;
    p *= 2;
    amp *= 0.5;
  }
  return sum / norm;
}

/**
 * Generates a periodic 3D feature-point grid and evaluates inverted Worley cellular distance (1 = lobe center, 0 = cell boundary).
 */
function buildWorleyGrid3D(cells: number, seed: number): Float32Array {
  const pts = new Float32Array(cells * cells * cells * 3);
  let idx = 0;
  for (let z = 0; z < cells; z++) {
    for (let y = 0; y < cells; y++) {
      for (let x = 0; x < cells; x++) {
        pts[idx++] = x + 0.12 + 0.76 * hash3Int(x, y, z, seed + 11);
        pts[idx++] = y + 0.12 + 0.76 * hash3Int(x, y, z, seed + 29);
        pts[idx++] = z + 0.12 + 0.76 * hash3Int(x, y, z, seed + 47);
      }
    }
  }
  return pts;
}

function evalWorley3D(
  pts: Float32Array,
  cells: number,
  u: number,
  v: number,
  w: number
): number {
  const px = u * cells;
  const py = v * cells;
  const pz = w * cells;
  const cx = Math.floor(px);
  const cy = Math.floor(py);
  const cz = Math.floor(pz);

  let minDist2 = 9.0;
  const cells2 = cells * cells;

  for (let dz = -1; dz <= 1; dz++) {
    const nz = cz + dz;
    const wz = modInt(nz, cells);
    const wrapZ = nz - wz;
    const zOff = wz * cells2;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = cy + dy;
      const wy = modInt(ny, cells);
      const wrapY = ny - wy;
      const yzOff = zOff + wy * cells;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = cx + dx;
        const wx = modInt(nx, cells);
        const wrapX = nx - wx;
        const pIdx = (yzOff + wx) * 3;
        const fx = pts[pIdx] + wrapX - px;
        const fy = pts[pIdx + 1] + wrapY - py;
        const fz = pts[pIdx + 2] + wrapZ - pz;
        const d2 = fx * fx + fy * fy + fz * fz;
        if (d2 < minDist2) minDist2 = d2;
      }
    }
  }
  return clamp01(1.0 - Math.sqrt(minDist2) * 0.92);
}

function remap(val: number, oldMin: number, oldMax: number, newMin: number, newMax: number): number {
  return newMin + ((val - oldMin) / Math.max(1e-5, oldMax - oldMin)) * (newMax - newMin);
}

function tileableValueNoise2D(u: number, v: number, period: number, seed: number): number {
  const px = u * period;
  const py = v * period;
  const ix0 = Math.floor(px);
  const iy0 = Math.floor(py);
  const fx = quintic(px - ix0);
  const fy = quintic(py - iy0);
  const x0 = modInt(ix0, period);
  const x1 = modInt(ix0 + 1, period);
  const y0 = modInt(iy0, period);
  const y1 = modInt(iy0 + 1, period);

  const a = hash2Int(x0, y0, seed);
  const b = hash2Int(x1, y0, seed);
  const c = hash2Int(x0, y1, seed);
  const d = hash2Int(x1, y1, seed);
  return lerp(lerp(a, b, fx), lerp(c, d, fx), fy);
}

function tileableFbm2D(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += tileableValueNoise2D(u, v, p, seed + i * 53) * amp;
    norm += amp;
    p *= 2;
    amp *= 0.5;
  }
  return sum / norm;
}

export interface CloudVolumeData {
  size: number;
  data: Uint8Array;
}

export interface CloudWeatherData {
  size: number;
  data: Uint8Array;
}

/**
 * Generates a tileable 3D RGBA8 macro cloud-shape volume (default 64^3):
 *   R: Perlin-Worley cumulus macro density
 *   G: Worley FBM octave 1 (freq 6)
 *   B: Worley FBM octave 2 (freq 10)
 *   A: Worley FBM octave 3 (freq 16)
 */
export function buildCloudShapeVolume3D(size = 64): CloudVolumeData {
  const data = new Uint8Array(size * size * size * 4);
  const w4 = buildWorleyGrid3D(4, 101);
  const w6 = buildWorleyGrid3D(6, 211);
  const w10 = buildWorleyGrid3D(10, 307);
  const w16 = buildWorleyGrid3D(16, 409);

  const inv = 1 / size;
  let ptr = 0;
  for (let z = 0; z < size; z++) {
    const wz = (z + 0.5) * inv;
    for (let y = 0; y < size; y++) {
      const wy = (y + 0.5) * inv;
      for (let x = 0; x < size; x++) {
        const wx = (x + 0.5) * inv;
        const perlin = tileablePerlinFbm3D(wx, wy, wz, 4, 3, 73);
        const c4 = evalWorley3D(w4, 4, wx, wy, wz);
        const c6 = evalWorley3D(w6, 6, wx, wy, wz);
        const c10 = evalWorley3D(w10, 10, wx, wy, wz);
        const c16 = evalWorley3D(w16, 16, wx, wy, wz);

        const worleyFbm = c6 * 0.56 + c10 * 0.30 + c16 * 0.14;
        const perlinWorley = clamp01(remap(perlin, (1.0 - c4) * 0.55, 1.0, 0.0, 1.0));
        const macro = clamp01(perlinWorley * 0.68 + worleyFbm * 0.32);

        data[ptr++] = Math.round(macro * 255);
        data[ptr++] = Math.round(c6 * 255);
        data[ptr++] = Math.round(c10 * 255);
        data[ptr++] = Math.round(c16 * 255);
      }
    }
  }
  return { size, data };
}

/**
 * Generates a tileable 3D RGBA8 high-frequency erosion detail volume (default 32^3):
 *   R: Worley cell scale 4
 *   G: Worley cell scale 8
 *   B: Worley cell scale 12
 *   A: Curl-like Perlin turbulence
 */
export function buildCloudDetailVolume3D(size = 32): CloudVolumeData {
  const data = new Uint8Array(size * size * size * 4);
  const w4 = buildWorleyGrid3D(4, 521);
  const w7 = buildWorleyGrid3D(7, 631);
  const w10 = buildWorleyGrid3D(10, 743);

  const inv = 1 / size;
  let ptr = 0;
  for (let z = 0; z < size; z++) {
    const wz = (z + 0.5) * inv;
    for (let y = 0; y < size; y++) {
      const wy = (y + 0.5) * inv;
      for (let x = 0; x < size; x++) {
        const wx = (x + 0.5) * inv;
        const d4 = evalWorley3D(w4, 4, wx, wy, wz);
        const d7 = evalWorley3D(w7, 7, wx, wy, wz);
        const d10 = evalWorley3D(w10, 10, wx, wy, wz);
        const turb = tileablePerlinFbm3D(wx, wy, wz, 4, 2, 853);

        data[ptr++] = Math.round(d4 * 255);
        data[ptr++] = Math.round(d7 * 255);
        data[ptr++] = Math.round(d10 * 255);
        data[ptr++] = Math.round(turb * 255);
      }
    }
  }
  return { size, data };
}

/**
 * Generates a tileable 2D RGBA8 regional weather & cirrus map (default 256x256):
 *   R: Regional cloud cluster coverage
 *   G: Convective tower / anvil vertical height potential
 *   B: Streaked anisotropic ice-crystal cirrus filaments
 *   A: Macro domain-warp curl offset
 */
export function buildCloudWeatherMap2D(size = 256): CloudWeatherData {
  const data = new Uint8Array(size * size * 4);
  const inv = 1 / size;
  let ptr = 0;

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) * inv;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) * inv;

      const warpX = (tileableFbm2D(u + 0.13, v + 0.37, 4, 3, 911) - 0.5) * 0.18;
      const warpY = (tileableFbm2D(u + 0.61, v + 0.19, 4, 3, 977) - 0.5) * 0.18;
      const wu = fract(u + warpX);
      const wv = fract(v + warpY);

      const covRaw = tileableFbm2D(wu, wv, 3, 4, 1031);
      const coverage = clamp01((covRaw - 0.22) / 0.58);

      const towerRaw = tileableFbm2D(fract(wu + 0.29), fract(wv + 0.71), 4, 4, 1151);
      const towerHeight = clamp01(Math.pow(clamp01((towerRaw - 0.28) / 0.52), 1.15) * 0.85 + coverage * 0.25);

      // Anisotropic stretched ice-crystal cirrus filaments along U with feathery cross-ribs
      const streak = tileableFbm2D(fract(u * 2.0 + warpX * 1.4), fract(v * 6.0 + warpY * 0.4), 4, 4, 1277);
      const fine = tileableFbm2D(fract(u * 4.0 + streak * 0.25), fract(v * 14.0), 4, 3, 1361);
      const cirrusMask = tileableFbm2D(wu, wv, 2, 3, 1453);
      const cirrus = clamp01(
        clamp01((streak * 0.65 + fine * 0.35 - 0.44) / 0.38) *
        clamp01((cirrusMask - 0.32) / 0.42)
      );

      const curl = clamp01(tileableFbm2D(u, v, 5, 3, 1549));

      data[ptr++] = Math.round(coverage * 255);
      data[ptr++] = Math.round(towerHeight * 255);
      data[ptr++] = Math.round(cirrus * 255);
      data[ptr++] = Math.round(curl * 255);
    }
  }
  return { size, data };
}

export interface BlueNoiseData {
  size: number;
  data: Uint8Array;
}

/**
 * Generates a tileable 2D RGBA8 Void-and-Cluster blue-noise texture (default 64x64)
 * for lattice-free volumetric raymarch jittering, god-ray jittering, and dithering.
 * R: primary blue noise [0..255], G: toroidally shifted decorrelated blue noise.
 */
export function buildCloudBlueNoise2D(size = 64): BlueNoiseData {
  const n = size;
  const total = n * n;
  const radius = 3;
  const sigma2 = 2 * 1.45 * 1.45;
  const kSize = 2 * radius + 1;
  const kernel = new Float32Array(kSize * kSize);
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      kernel[(dy + radius) * kSize + (dx + radius)] = Math.exp(-(dx * dx + dy * dy) / sigma2);
    }
  }

  let rng = 0x51a7b3d9;
  const nextRand = (): number => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return rng / 4294967296;
  };

  const binary = new Uint8Array(total);
  const energy = new Float32Array(total);

  const splat = (idx: number, sign: number): void => {
    const cx = idx % n;
    const cy = (idx / n) | 0;
    let k = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      const y = (cy + dy + n) % n;
      const row = y * n;
      for (let dx = -radius; dx <= radius; dx++) {
        const x = (cx + dx + n) % n;
        energy[row + x] += sign * kernel[k++];
      }
    }
  };

  const seedCount = Math.max(16, Math.round(total * 0.1));
  let placed = 0;
  while (placed < seedCount) {
    const idx = (nextRand() * total) | 0;
    if (!binary[idx]) {
      binary[idx] = 1;
      splat(idx, 1);
      placed++;
    }
  }

  // Relax initial seed pattern into uniform blue-noise prototype
  const relaxIters = Math.min(400, seedCount * 2);
  for (let iter = 0; iter < relaxIters; iter++) {
    let maxE = -1;
    let maxI = 0;
    for (let i = 0; i < total; i++) {
      if (binary[i] && energy[i] > maxE) {
        maxE = energy[i];
        maxI = i;
      }
    }
    binary[maxI] = 0;
    splat(maxI, -1);

    let minE = 1e9;
    let minI = 0;
    for (let i = 0; i < total; i++) {
      if (!binary[i] && energy[i] < minE) {
        minE = energy[i];
        minI = i;
      }
    }
    binary[minI] = 1;
    splat(minI, 1);
    if (minI === maxI) break;
  }

  const rank = new Uint16Array(total);
  const initBin = new Uint8Array(binary);
  const initEnergy = new Float32Array(energy);

  for (let r = seedCount - 1; r >= 0; r--) {
    let maxE = -1;
    let maxI = 0;
    for (let i = 0; i < total; i++) {
      if (binary[i] && energy[i] > maxE) {
        maxE = energy[i];
        maxI = i;
      }
    }
    binary[maxI] = 0;
    splat(maxI, -1);
    rank[maxI] = r;
  }

  binary.set(initBin);
  energy.set(initEnergy);
  for (let r = seedCount; r < total; r++) {
    let minE = 1e9;
    let minI = 0;
    for (let i = 0; i < total; i++) {
      if (!binary[i] && energy[i] < minE) {
        minE = energy[i];
        minI = i;
      }
    }
    binary[minI] = 1;
    splat(minI, 1);
    rank[minI] = r;
  }

  const data = new Uint8Array(total * 4);
  const shiftX = Math.max(1, (n * 0.57) | 0);
  const shiftY = Math.max(1, (n * 0.31) | 0);
  const scale = 255 / Math.max(1, total - 1);
  let ptr = 0;
  for (let y = 0; y < n; y++) {
    const sy = (y + shiftY) % n;
    for (let x = 0; x < n; x++) {
      const sx = (x + shiftX) % n;
      const v0 = Math.round(rank[y * n + x] * scale);
      const v1 = Math.round(rank[sy * n + sx] * scale);
      data[ptr++] = v0;
      data[ptr++] = v1;
      data[ptr++] = v0;
      data[ptr++] = 255;
    }
  }
  return { size: n, data };
}
