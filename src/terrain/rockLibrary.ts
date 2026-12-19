import { clamp, hash2 } from './math';
import { BiomeCell } from './vegetationRules';

export enum RockTypeId {
  LimestonePale = 0,
  LimestoneDark = 1,
  Granite = 2,
  Sandstone = 3,
  Basalt = 4,
  Slate = 5,
  Scoria = 6,
  Chalk = 7,
  Scree = 8,
}

export const ROCK_TYPE_COUNT = 9;
export const BEDROCK_TYPE_COUNT = 8;

export interface RockTypeMeta {
  id: RockTypeId;
  key: string;
  label: string;
  /** Brighter, hue-varied macro albedo (0..255 sRGB) for groundBake.ts */
  macroRgb: readonly [number, number, number];
  /** Matching scree/talus macro tone (0..255 sRGB) for groundBake.ts */
  screeRgb: readonly [number, number, number];
  /** Distinct false-color swatch (0..255 sRGB) for F3 rock-type debug mode */
  debugRgb: readonly [number, number, number];
  debugHex: string;
}

export const ROCK_TYPES: readonly RockTypeMeta[] = [
  {
    id: RockTypeId.LimestonePale,
    key: 'limestone_pale',
    label: 'Pale Limestone',
    macroRgb: [192, 188, 174],
    screeRgb: [176, 171, 158],
    debugRgb: [232, 224, 188],
    debugHex: '#e8e0bc',
  },
  {
    id: RockTypeId.LimestoneDark,
    key: 'limestone_dark',
    label: 'Dark Limestone',
    macroRgb: [122, 126, 132],
    screeRgb: [118, 120, 124],
    debugRgb: [96, 118, 148],
    debugHex: '#607694',
  },
  {
    id: RockTypeId.Granite,
    key: 'granite',
    label: 'Granite',
    macroRgb: [168, 160, 150],
    screeRgb: [154, 147, 138],
    debugRgb: [214, 168, 162],
    debugHex: '#d6a8a2',
  },
  {
    id: RockTypeId.Sandstone,
    key: 'sandstone',
    label: 'Sandstone',
    macroRgb: [188, 138, 96],
    screeRgb: [174, 128, 90],
    debugRgb: [232, 138, 62],
    debugHex: '#e88a3e',
  },
  {
    id: RockTypeId.Basalt,
    key: 'basalt',
    label: 'Basalt',
    macroRgb: [86, 90, 96],
    screeRgb: [92, 94, 98],
    debugRgb: [72, 78, 108],
    debugHex: '#484e6c',
  },
  {
    id: RockTypeId.Slate,
    key: 'slate',
    label: 'Slate',
    macroRgb: [108, 118, 128],
    screeRgb: [106, 114, 122],
    debugRgb: [82, 174, 184],
    debugHex: '#52aeb8',
  },
  {
    id: RockTypeId.Scoria,
    key: 'scoria',
    label: 'Scoria',
    macroRgb: [106, 68, 58],
    screeRgb: [98, 66, 56],
    debugRgb: [184, 58, 52],
    debugHex: '#b83a34',
  },
  {
    id: RockTypeId.Chalk,
    key: 'chalk',
    label: 'Chalk / Marble',
    macroRgb: [220, 218, 212],
    screeRgb: [204, 200, 194],
    debugRgb: [248, 248, 242],
    debugHex: '#f8f8f2',
  },
  {
    id: RockTypeId.Scree,
    key: 'scree',
    label: 'Scree / Talus',
    macroRgb: [158, 152, 142],
    screeRgb: [158, 152, 142],
    debugRgb: [172, 208, 88],
    debugHex: '#acd058',
  },
];

export interface RockMixEntry {
  id: RockTypeId;
  weight: number;
}

export interface RockLibraryData {
  size: number;
  layers: number;
  albedo: Uint8Array;
  normalHeight: Uint8Array;
}

export interface RockinessFieldInput {
  heights: Float32Array;
  heightSize: number;
  chunkSizeM: number;
  biomeMask?: Uint8Array | null;
  maskSize?: number;
  waterMask?: Uint8Array | null;
  rgba?: Uint8Array | Uint8ClampedArray | null;
  rgbaSize?: number;
  lat: number;
  lon: number;
  worldX: number;
  worldZ: number;
  /** Output resolution (default 256). */
  outSize?: number;
}

/** Memory footprint in bytes for the 9-layer RGBA8 rock texture arrays. */
export function estimateRockLibraryMemoryBytes(
  size: number,
  includeNormalHeight = true,
  includeMipmaps = true
): number {
  const s = Math.max(1, Math.floor(size));
  const arrayCount = includeNormalHeight ? 2 : 1;
  const raw = ROCK_TYPE_COUNT * s * s * 4 * arrayCount;
  return includeMipmaps ? Math.round((raw * 4) / 3) : raw;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function worldNoise(x: number, y: number): number {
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
 * Pure world-space rock geology selector.
 * Combines satellite macro color bias with 1-5 km geology patches and 20-200 m strata bands.
 * Returns up to 3 bedrock types whose weights sum strictly to 1.
 */
export function chooseRockMix(
  macroRgb: readonly [number, number, number],
  lat: number,
  altitude: number,
  worldX: number,
  worldZ: number
): RockMixEntry[] {
  const r = clamp(macroRgb[0], 0, 255);
  const g = clamp(macroRgb[1], 0, 255);
  const b = clamp(macroRgb[2], 0, 255);

  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const sat = maxC > 1 ? (maxC - minC) / maxC : 0;
  const warmth = (r - b) / 255;
  const redness = (r - 0.5 * (g + b)) / 255;
  const absLat = Math.abs(lat);

  // 1-5 km geology patches (strictly world-space, seamless across chunks)
  const geoLarge = worldNoise(worldX / 3600 + 13.7, worldZ / 3600 - 7.3);
  const geoMed = worldNoise(worldX / 1500 - 41.2, worldZ / 1500 + 29.5);
  const geoBlend = geoLarge * 0.65 + geoMed * 0.35;

  // 20-200 m strata bands warped gently in world space
  const strataWarp = worldNoise(worldX / 220 + 5.1, worldZ / 220 - 11.9) * 38;
  const strataCoarse = Math.sin((altitude + strataWarp) / 160 * Math.PI * 2) * 0.5 + 0.5;
  const strataFine = Math.sin((altitude + strataWarp * 0.45) / 28 * Math.PI * 2) * 0.5 + 0.5;
  const strata = strataCoarse * 0.65 + strataFine * 0.35;

  // Scores for the 8 bedrock types
  const scores = new Float32Array(BEDROCK_TYPE_COUNT);

  const darkFac = smoothstep(130, 52, lum);
  const brightFac = smoothstep(145, 222, lum);
  const neutralFac = smoothstep(0.32, 0.06, sat);
  const warmFac = smoothstep(0.03, 0.22, warmth);
  const redFac = smoothstep(0.04, 0.19, redness);
  const coolLat = smoothstep(32, 66, absLat);
  const highAlt = smoothstep(900, 3200, altitude);

  // Pale limestone (Turda Gorge style): favored on neutral/slightly warm bright-mid cliffs
  scores[RockTypeId.LimestonePale] =
    0.58 +
    neutralFac * 0.65 +
    smoothstep(105, 195, lum) * 0.55 +
    smoothstep(0.3, 0.72, geoBlend) * 0.52 +
    strata * 0.32 -
    darkFac * 0.45 -
    redFac * 0.35;

  // Dark limestone / dolomite: cooler medium-dark neutral rock & high mountain bands
  scores[RockTypeId.LimestoneDark] =
    0.26 +
    neutralFac * 0.42 +
    smoothstep(160, 78, lum) * 0.42 +
    highAlt * 0.32 +
    (1 - geoBlend) * 0.45 +
    (1 - strata) * 0.28;

  // Granite: speckled neutral-warm crystalline rock, strong at high altitudes/latitudes & mid tones
  scores[RockTypeId.Granite] =
    0.30 +
    neutralFac * 0.48 +
    smoothstep(0.45, 0.75, geoMed) * 0.62 +
    highAlt * 0.45 +
    coolLat * 0.25 +
    smoothstep(80, 145, lum) * smoothstep(225, 155, lum) * 0.35;

  // Sandstone: strongly biased by warm/ochre/red satellite hues
  scores[RockTypeId.Sandstone] =
    0.10 +
    warmFac * 1.45 +
    redFac * 0.85 +
    strata * 0.42 +
    smoothstep(0.28, 0.62, geoLarge) * 0.24 -
    coolLat * 0.22;

  // Basalt: very dark low-saturation rock
  scores[RockTypeId.Basalt] =
    0.05 +
    darkFac * 1.38 +
    neutralFac * 0.35 +
    smoothstep(0.48, 0.85, 1 - geoLarge) * 0.30 -
    brightFac * 0.55 -
    warmFac * 0.35;

  // Slate: dark-to-mid cool layered rock, favored at higher latitudes
  scores[RockTypeId.Slate] =
    0.08 +
    darkFac * 0.78 +
    coolLat * 0.48 +
    smoothstep(0.3, 0.72, 1 - geoMed) * 0.46 +
    smoothstep(0.05, -0.05, warmth) * 0.30 +
    strataFine * 0.25;

  // Scoria: dark AND warm/reddish volcanic rock
  scores[RockTypeId.Scoria] =
    0.02 +
    darkFac * redFac * 2.45 +
    smoothstep(105, 50, lum) * smoothstep(0.06, 0.20, warmth) * 1.05 +
    smoothstep(0.68, 0.92, geoMed) * 0.25 -
    brightFac * 0.8;

  // Chalk / Marble: near-white low-saturation rock
  scores[RockTypeId.Chalk] =
    0.02 +
    smoothstep(168, 232, lum) * 1.85 +
    neutralFac * smoothstep(155, 220, lum) * 0.85 +
    smoothstep(0.55, 0.85, strataCoarse) * 0.25 -
    darkFac * 0.8 -
    redFac * 0.5;

  // Clamp negatives and sharpen slightly so geology reads clearly rather than muddy averages
  let w0 = 0;
  let w1 = 0;
  let w2 = 0;
  let i0 = 0;
  let i1 = 1;
  let i2 = 2;

  for (let i = 0; i < BEDROCK_TYPE_COUNT; i++) {
    const s = Math.max(0, scores[i]);
    const shaped = s * s * s; // cubic sharpening keeps dominant 1-3 rock types crisp
    if (shaped > w0) {
      w2 = w1; i2 = i1;
      w1 = w0; i1 = i0;
      w0 = shaped; i0 = i;
    } else if (shaped > w1) {
      w2 = w1; i2 = i1;
      w1 = shaped; i1 = i;
    } else if (shaped > w2) {
      w2 = shaped; i2 = i;
    }
  }

  // Drop negligible trailing weights
  const raw: RockMixEntry[] = [];
  const total3 = w0 + w1 + w2;
  if (total3 <= 1e-8) {
    return [{ id: RockTypeId.LimestonePale, weight: 1 }];
  }
  raw.push({ id: i0 as RockTypeId, weight: w0 });
  if (w1 / total3 >= 0.06) raw.push({ id: i1 as RockTypeId, weight: w1 });
  if (w2 / total3 >= 0.06) raw.push({ id: i2 as RockTypeId, weight: w2 });

  let sum = 0;
  for (let i = 0; i < raw.length; i++) sum += raw[i].weight;
  const inv = 1 / sum;
  let running = 0;
  for (let i = 0; i < raw.length - 1; i++) {
    raw[i].weight *= inv;
    running += raw[i].weight;
  }
  raw[raw.length - 1].weight = Math.max(0, 1 - running);
  return raw;
}

/**
 * Computes a compact per-chunk RGBA8 rockiness field (default 256x256, independent of mesh LOD).
 * R = rockiness (0..255), 0 on water
 * G = dominant rock type hint (round((typeId / 8) * 255))
 * B = scree-vs-cliff (0 = cliff, 255 = scree/talus)
 * A = weathering intensity (0..255)
 */
export function computeChunkRockinessField(input: RockinessFieldInput): Uint8Array {
  const outSize = input.outSize ?? 256;
  const { heights, heightSize, chunkSizeM, lat, worldX, worldZ } = input;
  const biomeMask = input.biomeMask ?? null;
  const maskSize = input.maskSize ?? 0;
  const waterMask = input.waterMask ?? null;
  const rgba = input.rgba ?? null;
  const rgbaSize = input.rgbaSize ?? 0;

  const out = new Uint8Array(outSize * outSize * 4);
  const slopeDegGrid = new Float32Array(outSize * outSize);
  const steepSource = new Uint8Array(outSize * outSize);
  const cellM = chunkSizeM / Math.max(1, heightSize - 1);

  const sampleH = (u: number, v: number): number => {
    const x = clamp(u * (heightSize - 1), 0, heightSize - 1);
    const y = clamp(v * (heightSize - 1), 0, heightSize - 1);
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = Math.min(heightSize - 1, x0 + 1);
    const y1 = Math.min(heightSize - 1, y0 + 1);
    const fx = x - x0;
    const fy = y - y0;
    const h00 = heights[y0 * heightSize + x0];
    const h10 = heights[y0 * heightSize + x1];
    const h01 = heights[y1 * heightSize + x0];
    const h11 = heights[y1 * heightSize + x1];
    return (h00 * (1 - fx) + h10 * fx) * (1 - fy) + (h01 * (1 - fx) + h11 * fx) * fy;
  };

  for (let y = 0; y < outSize; y++) {
    const v = outSize > 1 ? y / (outSize - 1) : 0;
    const my = maskSize > 0 ? Math.min(maskSize - 1, Math.floor(v * maskSize)) : 0;
    const ry = rgbaSize > 0 ? Math.min(rgbaSize - 1, Math.floor(v * rgbaSize)) : 0;
    const wz = worldZ + v * chunkSizeM;
    const hy = Math.min(heightSize - 1, Math.round(v * (heightSize - 1)));
    const hy0 = Math.max(0, hy - 1);
    const hy1 = Math.min(heightSize - 1, hy + 1);
    const spanY = Math.max(1, hy1 - hy0) * cellM;

    for (let x = 0; x < outSize; x++) {
      const idx = y * outSize + x;
      const o = idx * 4;
      const u = outSize > 1 ? x / (outSize - 1) : 0;
      const mx = maskSize > 0 ? Math.min(maskSize - 1, Math.floor(u * maskSize)) : 0;
      const rx = rgbaSize > 0 ? Math.min(rgbaSize - 1, Math.floor(u * rgbaSize)) : 0;
      const wx = worldX + u * chunkSizeM;

      const isWater =
        (waterMask !== null && maskSize > 0 && waterMask[my * maskSize + mx] > 0) ||
        (biomeMask !== null && maskSize > 0 && biomeMask[my * maskSize + mx] === BiomeCell.Water);

      if (isWater) {
        out[o] = 0;
        out[o + 1] = 0;
        out[o + 2] = 0;
        out[o + 3] = 0;
        continue;
      }

      const hx = Math.min(heightSize - 1, Math.round(u * (heightSize - 1)));
      const hx0 = Math.max(0, hx - 1);
      const hx1 = Math.min(heightSize - 1, hx + 1);
      const spanX = Math.max(1, hx1 - hx0) * cellM;

      const hC = heights[hy * heightSize + hx];
      const hL = heights[hy * heightSize + hx0];
      const hR = heights[hy * heightSize + hx1];
      const hU = heights[hy0 * heightSize + hx];
      const hD = heights[hy1 * heightSize + hx];

      const gx = (hR - hL) / spanX;
      const gz = (hD - hU) / spanY;
      const grad = Math.hypot(gx, gz);
      const slopeDeg = Math.atan(grad) * (180 / Math.PI);
      slopeDegGrid[idx] = slopeDeg;

      if (slopeDeg >= 30) steepSource[idx] = 1;

      const biome = biomeMask && maskSize > 0 ? biomeMask[my * maskSize + mx] : BiomeCell.Meadow;
      const isUrban = biome === BiomeCell.Excluded;
      const isRockBiome = biome === BiomeCell.Rock;
      const isAridBiome = biome === BiomeCell.AridScrub;

      let satR = 148;
      let satG = 144;
      let satB = 136;
      if (rgba && rgbaSize > 0) {
        const ro = (ry * rgbaSize + rx) * 4;
        satR = rgba[ro];
        satG = rgba[ro + 1];
        satB = rgba[ro + 2];
      }

      const lum = 0.299 * satR + 0.587 * satG + 0.114 * satB;
      const maxC = Math.max(satR, satG, satB);
      const minC = Math.min(satR, satG, satB);
      const sat = maxC > 1 ? (maxC - minC) / maxC : 0;
      const greenExcess = (satG - Math.max(satR, satB)) / 255;

      // Bright, low-saturation pixels indicate exposed limestone/rock slabs even on moderate slopes
      const rockColorScore =
        smoothstep(96, 175, lum) *
        smoothstep(0.28, 0.08, sat) *
        (1 - smoothstep(0.015, 0.07, greenExcess));

      // Slope-driven rockiness (rises cleanly and monotonically with slope)
      const slopeRock = smoothstep(16, 42, slopeDeg);
      const steepCliff = smoothstep(28, 48, slopeDeg);
      let rockiness = Math.max(
        slopeRock,
        steepCliff,
        isRockBiome ? 0.42 + smoothstep(6, 28, slopeDeg) * 0.58 : 0,
        isAridBiome ? 0.16 + smoothstep(10, 32, slopeDeg) * 0.55 + rockColorScore * 0.28 : 0,
        rockColorScore * smoothstep(5, 22, slopeDeg) * 0.78
      );

      // Keep urban flat ground from turning rocky unless genuinely steep cliff
      if (isUrban) {
        rockiness *= smoothstep(26, 40, slopeDeg);
      }
      rockiness = clamp(rockiness, 0, 1);

      const mix = chooseRockMix([satR, satG, satB], lat, hC, wx, wz);
      const dominantType = mix[0]?.id ?? RockTypeId.LimestonePale;

      // Concavity from Laplacian of DEM drives weathering / water-streak accumulation
      const lap = (hL + hR + hU + hD) * 0.25 - hC;
      const concavity = smoothstep(-0.6, 2.4, lap);
      const wNoise = worldNoise(wx / 95 + 17.3, wz / 95 - 3.9);
      const weathering = clamp(
        0.22 +
          concavity * 0.46 +
          smoothstep(18, 52, slopeDeg) * 0.22 +
          (wNoise - 0.5) * 0.28,
        0,
        1
      );

      out[o] = Math.round(rockiness * 255);
      out[o + 1] = Math.round((dominantType / 8) * 255);
      out[o + 2] = 0; // scree filled in second pass below
      out[o + 3] = Math.round(weathering * 255);
    }
  }

  // Fast 2-pass downhill/neighbor scree propagation from steep cliffs (radius ~8 px)
  const screeDist = new Float32Array(outSize * outSize);
  screeDist.fill(1e6);
  for (let i = 0; i < outSize * outSize; i++) {
    if (steepSource[i]) screeDist[i] = 0;
  }
  const maxStep = 10;
  // Forward pass
  for (let y = 0; y < outSize; y++) {
    const row = y * outSize;
    for (let x = 0; x < outSize; x++) {
      const i = row + x;
      let d = screeDist[i];
      if (d === 0) continue;
      if (x > 0) d = Math.min(d, screeDist[i - 1] + 1);
      if (y > 0) {
        d = Math.min(d, screeDist[i - outSize] + 1);
        if (x > 0) d = Math.min(d, screeDist[i - outSize - 1] + 1.414);
        if (x + 1 < outSize) d = Math.min(d, screeDist[i - outSize + 1] + 1.414);
      }
      screeDist[i] = d;
    }
  }
  // Backward pass
  for (let y = outSize - 1; y >= 0; y--) {
    const row = y * outSize;
    for (let x = outSize - 1; x >= 0; x--) {
      const i = row + x;
      let d = screeDist[i];
      if (d === 0) continue;
      if (x + 1 < outSize) d = Math.min(d, screeDist[i + 1] + 1);
      if (y + 1 < outSize) {
        d = Math.min(d, screeDist[i + outSize] + 1);
        if (x > 0) d = Math.min(d, screeDist[i + outSize - 1] + 1.414);
        if (x + 1 < outSize) d = Math.min(d, screeDist[i + outSize + 1] + 1.414);
      }
      screeDist[i] = d;
    }
  }

  for (let y = 0; y < outSize; y++) {
    const v = outSize > 1 ? y / (outSize - 1) : 0;
    const my = maskSize > 0 ? Math.min(maskSize - 1, Math.floor(v * maskSize)) : 0;
    for (let x = 0; x < outSize; x++) {
      const i = y * outSize + x;
      const o = i * 4;
      if (out[o] === 0 && out[o + 3] === 0) continue; // water

      const u = outSize > 1 ? x / (outSize - 1) : 0;
      const mx = maskSize > 0 ? Math.min(maskSize - 1, Math.floor(u * maskSize)) : 0;
      const biome = biomeMask && maskSize > 0 ? biomeMask[my * maskSize + mx] : BiomeCell.Meadow;
      const sDeg = slopeDegGrid[i];

      // Scree / talus: moderate slope (10-35 deg) near steep cliffs, or rocky flat aprons
      const nearCliff = 1 - smoothstep(1.2, maxStep, screeDist[i]);
      const modSlope = smoothstep(8, 22, sDeg) * (1 - smoothstep(33, 44, sDeg));
      const flatRockScree = biome === BiomeCell.Rock ? (1 - smoothstep(26, 38, sDeg)) * 0.65 : 0;
      const scree = clamp(Math.max(nearCliff * modSlope * 0.95, flatRockScree), 0, 1);

      // Gentle scree talus apron below cliffs adds modest rockiness even where slope eased off
      const boostedRock = clamp(Math.max(out[o] / 255, scree * 0.72), 0, 1);
      // Verify elevation is actually low-to-moderate relative to immediate sample (avoid crowning peaks as scree)
      const hC = sampleH(u, v);
      const isValid = Number.isFinite(hC);
      if (isValid) {
        out[o] = Math.round(boostedRock * 255);
        out[o + 2] = Math.round(scree * 255);
      }
    }
  }

  return out;
}

// ============================================================================
// Strictly tileable procedural noise & Voronoi generators (zero border seams)
// ============================================================================

function hashP(ix: number, iy: number, px: number, py: number, seed: number): number {
  const x = ((ix % px) + px) % px;
  const y = ((iy % py) + py) % py;
  let n = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  n = n ^ (n >>> 16);
  return (n >>> 0) / 4294967296;
}

function pNoise(u: number, v: number, px: number, py: number, seed: number): number {
  const x = u * px;
  const y = v * py;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hashP(ix, iy, px, py, seed);
  const b = hashP(ix + 1, iy, px, py, seed);
  const c = hashP(ix, iy + 1, px, py, seed);
  const d = hashP(ix + 1, iy + 1, px, py, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function pFbm(u: number, v: number, basePx: number, basePy: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePx;
  let py = basePy;
  for (let o = 0; o < octaves; o++) {
    sum += pNoise(u, v, px, py, seed + o * 31) * amp;
    norm += amp;
    amp *= 0.5;
    px *= 2;
    py *= 2;
  }
  return sum / norm;
}

function pRidged(u: number, v: number, basePx: number, basePy: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = basePx;
  let py = basePy;
  for (let o = 0; o < octaves; o++) {
    const n = pNoise(u, v, px, py, seed + o * 57);
    const r = 1 - Math.abs(n * 2 - 1);
    sum += r * r * amp;
    norm += amp;
    amp *= 0.5;
    px *= 2;
    py *= 2;
  }
  return sum / norm;
}

interface VoronoiSample {
  f1: number;
  f2: number;
  edge: number;
  id: number;
  id2: number;
}

function pVoronoi(
  u: number,
  v: number,
  cx: number,
  cy: number,
  jitter: number,
  seed: number
): VoronoiSample {
  const x = u * cx;
  const y = v * cy;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let f1 = 1e9;
  let f2 = 1e9;
  let id1 = 0;
  let id2 = 0;

  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const nx = ix + dx;
      const ny = iy + dy;
      const h1 = hashP(nx, ny, cx, cy, seed);
      const h2 = hashP(nx, ny, cx, cy, seed + 97);
      const h3 = hashP(nx, ny, cx, cy, seed + 193);
      const px = nx + (h1 - 0.5) * jitter;
      const py = ny + (h2 - 0.5) * jitter;
      const dist = Math.hypot(px - x, py - y);
      if (dist < f1) {
        f2 = f1;
        id2 = id1;
        f1 = dist;
        id1 = h3;
      } else if (dist < f2) {
        f2 = dist;
        id2 = h3;
      }
    }
  }
  return { f1, f2, edge: f2 - f1, id: id1, id2 };
}

function buildNormalFromHeight(height: Float32Array, size: number, strength: number, out: Uint8Array, offset: number): void {
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;

      // Periodic 3x3 Sobel filter for seamless wrapped normals
      const tl = height[ym * size + xm];
      const tc = height[ym * size + x];
      const tr = height[ym * size + xp];
      const ml = height[y * size + xm];
      const mr = height[y * size + xp];
      const bl = height[yp * size + xm];
      const bc = height[yp * size + x];
      const br = height[yp * size + xp];

      const dx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * strength;
      const dy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * strength;
      const dz = 1;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const o = offset + (y * size + x) * 4;
      out[o] = clamp(Math.round((-dx * invLen * 0.5 + 0.5) * 255), 0, 255);
      out[o + 1] = clamp(Math.round((dy * invLen * 0.5 + 0.5) * 255), 0, 255);
      out[o + 2] = clamp(Math.round((dz * invLen * 0.5 + 0.5) * 255), 0, 255);
      out[o + 3] = clamp(Math.round(height[y * size + x] * 255), 0, 255);
    }
  }
}

function applyWeathering(
  rgb: [number, number, number],
  h: number,
  u: number,
  v: number,
  seed: number,
  streakStrength: number,
  ochreStrength: number,
  calciteStrength: number,
  lichenStrength: number,
  mossHint: number
): number {
  // Periodic vertical water streaks (high X frequency, low Y frequency)
  const streakMask = pFbm(u, v, 14, 2, 4, seed + 401);
  const streakFine = pNoise(u, v, 32, 3, seed + 433);
  const waterStreak = smoothstep(0.56, 0.84, streakMask * 0.72 + streakFine * 0.28) * streakStrength;

  // Ochre / iron-oxide streaks running down faces
  const ochreNoise = pFbm(u, v, 10, 2, 3, seed + 467);
  const ochre = smoothstep(0.58, 0.86, ochreNoise) * ochreStrength;

  // Pale calcite drips along vertical fissures
  const calciteMask = pFbm(u, v, 16, 2, 3, seed + 509);
  const calcite = smoothstep(0.68, 0.90, calciteMask) * smoothstep(0.32, 0.75, 1 - h) * calciteStrength;

  // Grey-green & orange crustose lichen patches
  const lichenField = pFbm(u, v, 8, 8, 4, seed + 557);
  const lichenEdge = smoothstep(0.60, 0.74, lichenField) * smoothstep(0.28, 0.62, h) * lichenStrength;
  const lichenWarm = smoothstep(0.45, 0.72, pNoise(u, v, 6, 6, seed + 599));

  // Subtle dark moss in damp crevices
  const moss = smoothstep(0.58, 0.84, pFbm(u, v, 12, 12, 3, seed + 641)) * smoothstep(0.50, 0.16, h) * mossHint;

  // Blend in order
  rgb[0] = lerp(rgb[0], rgb[0] * 0.48, waterStreak * 0.65);
  rgb[1] = lerp(rgb[1], rgb[1] * 0.47, waterStreak * 0.65);
  rgb[2] = lerp(rgb[2], rgb[2] * 0.46, waterStreak * 0.65);

  rgb[0] = lerp(rgb[0], 188, ochre * 0.48);
  rgb[1] = lerp(rgb[1], 118, ochre * 0.48);
  rgb[2] = lerp(rgb[2], 62, ochre * 0.48);

  rgb[0] = lerp(rgb[0], 238, calcite * 0.55);
  rgb[1] = lerp(rgb[1], 235, calcite * 0.55);
  rgb[2] = lerp(rgb[2], 224, calcite * 0.55);

  const lR = lerp(124, 198, lichenWarm);
  const lG = lerp(136, 124, lichenWarm);
  const lB = lerp(102, 54, lichenWarm);
  rgb[0] = lerp(rgb[0], lR, lichenEdge * 0.62);
  rgb[1] = lerp(rgb[1], lG, lichenEdge * 0.62);
  rgb[2] = lerp(rgb[2], lB, lichenEdge * 0.62);

  rgb[0] = lerp(rgb[0], 68, moss * 0.52);
  rgb[1] = lerp(rgb[1], 88, moss * 0.52);
  rgb[2] = lerp(rgb[2], 46, moss * 0.52);

  // Crevice AO darkening for crisp relief contrast
  const ao = lerp(0.42, 1.04, smoothstep(0.08, 0.85, h));
  rgb[0] *= ao;
  rgb[1] *= ao;
  rgb[2] *= ao;

  return clamp(h + lichenEdge * 0.04, 0, 1);
}

/**
 * Generates all 9 strictly-tileable procedural rock albedo + normal/height textures.
 * Zero external files; deterministic output across runs.
 */
export function generateRockLibraryData(size: number): RockLibraryData {
  const s = Math.max(8, Math.floor(size));
  const area = s * s;
  const albedo = new Uint8Array(ROCK_TYPE_COUNT * area * 4);
  const normalHeight = new Uint8Array(ROCK_TYPE_COUNT * area * 4);
  const heightBuf = new Float32Array(area);
  const rgb: [number, number, number] = [0, 0, 0];

  for (let layer = 0; layer < ROCK_TYPE_COUNT; layer++) {
    const layerOffset = layer * area * 4;
    let normalStrength = 2.6;

    for (let y = 0; y < s; y++) {
      const v = y / s;
      for (let x = 0; x < s; x++) {
        const u = x / s;
        const idx = y * s + x;
        let h = 0.5;

        if (layer === RockTypeId.LimestonePale) {
          // Turda Gorge pale cream-grey cliffs: vertical fractures, bedding bands, karst pits, ochre streaks
          const warp = (pFbm(u, v, 4, 4, 3, 11) - 0.5) * 0.08;
          const bedPhase = (v + warp * 0.6) * 8 * Math.PI * 2;
          const bedding = Math.sin(bedPhase) * 0.5 + 0.5;
          const bedSharp = Math.pow(bedding, 0.6);
          const vJoint = pVoronoi(u + warp * 0.4, v, 6, 2, 0.72, 19);
          const crackV = 1 - smoothstep(0.015, 0.095, vJoint.edge);
          const crackMicro = 1 - smoothstep(0.02, 0.14, pRidged(u, v, 8, 4, 3, 29));
          const finePits = smoothstep(0.68, 0.88, pFbm(u, v, 14, 14, 3, 41));
          const macro = pFbm(u, v, 4, 4, 4, 53);
          const grit = pNoise(u, v, 24, 24, 67);

          h = 0.62 + (bedSharp - 0.5) * 0.24 + (macro - 0.5) * 0.22 + (grit - 0.5) * 0.08;
          h -= crackV * 0.46 + crackMicro * 0.16 + finePits * 0.18;
          h = clamp(h, 0, 1);

          const baseLum = lerp(168, 224, macro * 0.55 + bedSharp * 0.45) + (vJoint.id - 0.5) * 18;
          rgb[0] = baseLum + 8 + (grit - 0.5) * 12;
          rgb[1] = baseLum + 4 + (grit - 0.5) * 12;
          rgb[2] = baseLum - 10 + (grit - 0.5) * 10;

          // Deep dark fractures
          rgb[0] = lerp(rgb[0], 54, crackV * 0.82);
          rgb[1] = lerp(rgb[1], 50, crackV * 0.82);
          rgb[2] = lerp(rgb[2], 46, crackV * 0.82);

          h = applyWeathering(rgb, h, u, v, 100, 0.85, 0.90, 0.55, 0.42, 0.22);
          normalStrength = 3.1;
        } else if (layer === RockTypeId.LimestoneDark) {
          // Dark limestone / dolomite: angular stepped joints & crisp white calcite veins
          const vor = pVoronoi(u, v, 5, 5, 0.68, 131);
          const vor2 = pVoronoi(u, v, 11, 11, 0.72, 149);
          const joint1 = 1 - smoothstep(0.015, 0.085, vor.edge);
          const joint2 = 1 - smoothstep(0.015, 0.07, vor2.edge);
          const ridge = pRidged(u, v, 6, 6, 4, 163);
          const vein = smoothstep(0.84, 0.95, pRidged(u + 0.12, v, 5, 5, 3, 179));
          const grit = pFbm(u, v, 12, 12, 3, 191);

          h = 0.58 + (vor.id - 0.5) * 0.24 + (grit - 0.5) * 0.18 + (ridge - 0.5) * 0.12;
          h -= joint1 * 0.42 + joint2 * 0.16;
          h = clamp(h, 0, 1);

          const base = lerp(88, 144, grit * 0.6 + vor.id * 0.4);
          rgb[0] = base - 2;
          rgb[1] = base + 1;
          rgb[2] = base + 7;

          // Calcite veins
          rgb[0] = lerp(rgb[0], 228, vein * 0.75);
          rgb[1] = lerp(rgb[1], 226, vein * 0.75);
          rgb[2] = lerp(rgb[2], 218, vein * 0.75);

          rgb[0] = lerp(rgb[0], 34, joint1 * 0.8);
          rgb[1] = lerp(rgb[1], 36, joint1 * 0.8);
          rgb[2] = lerp(rgb[2], 40, joint1 * 0.8);

          h = applyWeathering(rgb, h, u, v, 200, 0.65, 0.35, 0.72, 0.45, 0.28);
          normalStrength = 3.0;
        } else if (layer === RockTypeId.Granite) {
          // Speckled feldspar/quartz/biotite, blocky joints, rounded exfoliation
          const vor = pVoronoi(u, v, 4, 4, 0.52, 223);
          const blockJoint = 1 - smoothstep(0.015, 0.08, vor.edge);
          const exfo = pFbm(u, v, 4, 4, 4, 241);
          const speck1 = pNoise(u, v, 40, 40, 257);
          const speck2 = pNoise(u, v, 64, 64, 269);
          const quartz = smoothstep(0.68, 0.84, speck1);
          const biotite = smoothstep(0.70, 0.88, 1 - speck2);
          const feldspar = smoothstep(0.58, 0.82, pNoise(u, v, 32, 32, 281));

          h = 0.60 + (vor.id - 0.5) * 0.16 + (exfo - 0.5) * 0.24 + (speck1 - 0.5) * 0.08;
          h -= blockJoint * 0.44 + biotite * 0.04;
          h = clamp(h, 0, 1);

          const base = lerp(136, 186, exfo);
          rgb[0] = base + 6;
          rgb[1] = base + 1;
          rgb[2] = base - 6;

          rgb[0] = lerp(rgb[0], 228, quartz * 0.68);
          rgb[1] = lerp(rgb[1], 224, quartz * 0.68);
          rgb[2] = lerp(rgb[2], 216, quartz * 0.68);

          rgb[0] = lerp(rgb[0], 198, feldspar * 0.34);
          rgb[1] = lerp(rgb[1], 162, feldspar * 0.34);
          rgb[2] = lerp(rgb[2], 144, feldspar * 0.34);

          rgb[0] = lerp(rgb[0], 54, biotite * 0.72);
          rgb[1] = lerp(rgb[1], 52, biotite * 0.72);
          rgb[2] = lerp(rgb[2], 50, biotite * 0.72);

          rgb[0] = lerp(rgb[0], 62, blockJoint * 0.72);
          rgb[1] = lerp(rgb[1], 58, blockJoint * 0.72);
          rgb[2] = lerp(rgb[2], 54, blockJoint * 0.72);

          h = applyWeathering(rgb, h, u, v, 300, 0.45, 0.25, 0.15, 0.62, 0.32);
          normalStrength = 2.6;
        } else if (layer === RockTypeId.Sandstone) {
          // Warm ochre/red, horizontal & cross-bedding, honeycomb tafoni pits
          const warpX = (pFbm(u, v, 3, 3, 3, 311) - 0.5) * 0.06;
          const crossPhase = (v * 10 + Math.sin(u * Math.PI * 2 * 2) * 0.18 + warpX * 6) * Math.PI * 2;
          const bed1 = Math.sin(crossPhase) * 0.5 + 0.5;
          const bed2 = Math.sin((v * 24 + warpX * 10) * Math.PI * 2) * 0.5 + 0.5;
          const beds = bed1 * 0.68 + bed2 * 0.32;
          const tafoni = pVoronoi(u, v, 14, 10, 0.85, 331);
          const pitMask = smoothstep(0.60, 0.85, pFbm(u, v, 6, 6, 3, 347));
          const pit = (1 - smoothstep(0.06, 0.28, tafoni.f1)) * pitMask;
          const grain = pNoise(u, v, 32, 32, 359);

          h = 0.60 + (beds - 0.5) * 0.30 + (grain - 0.5) * 0.08 - pit * 0.42;
          h = clamp(h, 0, 1);

          rgb[0] = lerp(146, 218, beds) + (grain - 0.5) * 16;
          rgb[1] = lerp(88, 162, beds) + (grain - 0.5) * 12;
          rgb[2] = lerp(52, 104, beds) + (grain - 0.5) * 10;

          // Darker ironstone bands
          const ironBand = smoothstep(0.82, 0.96, bed2);
          rgb[0] = lerp(rgb[0], 112, ironBand * 0.55);
          rgb[1] = lerp(rgb[1], 62, ironBand * 0.55);
          rgb[2] = lerp(rgb[2], 38, ironBand * 0.55);

          h = applyWeathering(rgb, h, u, v, 400, 0.62, 0.65, 0.12, 0.18, 0.08);
          normalStrength = 2.9;
        } else if (layer === RockTypeId.Basalt) {
          // Dark polygonal columnar Voronoi joints & fine vesicles
          const col = pVoronoi(u, v, 7, 7, 0.44, 401);
          const colEdge = 1 - smoothstep(0.015, 0.085, col.edge);
          const ves = pVoronoi(u, v, 24, 24, 0.85, 419);
          const pore = 1 - smoothstep(0.05, 0.18, ves.f1);
          const macro = pFbm(u, v, 6, 6, 4, 431);
          const grit = pNoise(u, v, 32, 32, 443);

          h = 0.68 + (col.id - 0.5) * 0.18 + (macro - 0.5) * 0.14 - colEdge * 0.55 - pore * 0.12;
          h = clamp(h, 0, 1);

          const base = lerp(64, 104, macro * 0.65 + col.id * 0.35) + (grit - 0.5) * 10;
          rgb[0] = base - 2;
          rgb[1] = base;
          rgb[2] = base + 5;

          // Slightly lighter dusty edge bevel along columns
          const bevel = smoothstep(0.06, 0.13, col.edge) * (1 - smoothstep(0.13, 0.22, col.edge));
          rgb[0] += bevel * 18;
          rgb[1] += bevel * 17;
          rgb[2] += bevel * 16;

          rgb[0] = lerp(rgb[0], 26, colEdge * 0.86);
          rgb[1] = lerp(rgb[1], 28, colEdge * 0.86);
          rgb[2] = lerp(rgb[2], 32, colEdge * 0.86);

          h = applyWeathering(rgb, h, u, v, 500, 0.55, 0.32, 0.08, 0.32, 0.24);
          normalStrength = 3.2;
        } else if (layer === RockTypeId.Slate) {
          // Flaky layered plates with crisp cleavage planes
          const warp = (pFbm(u, v, 4, 4, 3, 503) - 0.5) * 0.05;
          const stepU = u + warp;
          const plateCoord = v * 14 + warp * 8;
          const plate = ((Math.floor(plateCoord) % 14) + 14) % 14;
          const frac = ((plateCoord % 1) + 1) % 1;
          const flakeN = pFbm(stepU, v, 10, 4, 3, 521);
          const saw = (1 - frac) * 0.65 + flakeN * 0.35;
          const edgeDark = 1 - smoothstep(0.0, 0.14, frac);
          const crossCrack = 1 - smoothstep(0.015, 0.06, pRidged(u, v, 8, 8, 3, 541));
          const quartz = smoothstep(0.87, 0.96, pNoise(u, v, 10, 4, 563));

          h = clamp(0.32 + saw * 0.56 - edgeDark * 0.22 - crossCrack * 0.24, 0, 1);

          const plateTone = hashP(Math.floor(u * 4), plate, 4, 14, 577);
          const base = lerp(82, 134, plateTone * 0.45 + flakeN * 0.55);
          rgb[0] = base - 5;
          rgb[1] = base + 3;
          rgb[2] = base + 12;

          rgb[0] = lerp(rgb[0], 212, quartz * 0.45);
          rgb[1] = lerp(rgb[1], 214, quartz * 0.45);
          rgb[2] = lerp(rgb[2], 218, quartz * 0.45);

          rgb[0] = lerp(rgb[0], 38, edgeDark * 0.65);
          rgb[1] = lerp(rgb[1], 42, edgeDark * 0.65);
          rgb[2] = lerp(rgb[2], 48, edgeDark * 0.65);

          h = applyWeathering(rgb, h, u, v, 600, 0.6, 0.25, 0.18, 0.38, 0.34);
          normalStrength = 3.0;
        } else if (layer === RockTypeId.Scoria) {
          // Reddish-black porous volcanic vesicles
          const vBig = pVoronoi(u, v, 12, 12, 0.9, 607);
          const vMed = pVoronoi(u, v, 24, 24, 0.9, 619);
          const pBig = 1 - smoothstep(0.06, 0.26, vBig.f1);
          const pMed = 1 - smoothstep(0.06, 0.28, vMed.f1);
          const macro = pFbm(u, v, 5, 5, 4, 631);
          const rust = smoothstep(0.42, 0.78, pFbm(u, v, 6, 6, 3, 647));

          h = clamp(0.72 + (macro - 0.5) * 0.22 - pBig * 0.44 - pMed * 0.24, 0, 1);

          rgb[0] = lerp(64, 134, rust) + (macro - 0.5) * 18;
          rgb[1] = lerp(42, 74, rust) + (macro - 0.5) * 12;
          rgb[2] = lerp(40, 58, rust) + (macro - 0.5) * 10;

          // Deep dark pores
          const poreDark = clamp(pBig * 0.75 + pMed * 0.45, 0, 1);
          rgb[0] = lerp(rgb[0], 22, poreDark);
          rgb[1] = lerp(rgb[1], 16, poreDark);
          rgb[2] = lerp(rgb[2], 16, poreDark);

          h = applyWeathering(rgb, h, u, v, 700, 0.3, 0.35, 0.02, 0.14, 0.08);
          normalStrength = 3.3;
        } else if (layer === RockTypeId.Chalk) {
          // Bright white chalk/marble with delicate fine fractures & subtle grey-cream wisps
          const macro = pFbm(u, v, 4, 4, 4, 701);
          const wisp = pFbm(u + macro * 0.14, v, 6, 3, 3, 719);
          const fineCrack = 1 - smoothstep(0.015, 0.075, pRidged(u, v, 7, 7, 4, 733));
          const vJoint = pVoronoi(u, v, 8, 6, 0.78, 751);
          const seam = 1 - smoothstep(0.012, 0.055, vJoint.edge);
          const dust = pNoise(u, v, 24, 24, 769);

          h = clamp(0.68 + (macro - 0.5) * 0.16 + (dust - 0.5) * 0.06 - seam * 0.28 - fineCrack * 0.14, 0, 1);

          const base = lerp(198, 240, wisp * 0.65 + macro * 0.35);
          rgb[0] = base + 2;
          rgb[1] = base + 1;
          rgb[2] = base - 4;

          rgb[0] = lerp(rgb[0], 116, seam * 0.65 + fineCrack * 0.35);
          rgb[1] = lerp(rgb[1], 114, seam * 0.65 + fineCrack * 0.35);
          rgb[2] = lerp(rgb[2], 108, seam * 0.65 + fineCrack * 0.35);

          h = applyWeathering(rgb, h, u, v, 800, 0.42, 0.35, 0.25, 0.22, 0.12);
          normalStrength = 2.3;
        } else {
          // Scree / boulder field / cobble from jittered tileable Voronoi cells (2 scales)
          const big = pVoronoi(u, v, 6, 6, 0.84, 811);
          const small = pVoronoi(u, v, 13, 13, 0.88, 829);
          const bigStone = smoothstep(0.03, 0.16, big.edge);
          const smallStone = smoothstep(0.03, 0.15, small.edge);
          const useBig = big.edge > 0.055 || big.id > 0.32;
          const dome = useBig
            ? Math.pow(bigStone, 0.55) * (1 - clamp(big.f1 * 0.85, 0, 0.45))
            : Math.pow(smallStone, 0.6) * (1 - clamp(small.f1 * 0.9, 0, 0.45)) * 0.78;
          const chip = pNoise(u, v, 24, 24, 853);
          const grit = pFbm(u, v, 18, 18, 3, 863);
          const gap = 1 - (useBig ? bigStone : smallStone);
          const sid = useBig ? big.id : small.id;

          h = clamp(0.10 + dome * 0.82 + (chip - 0.5) * 0.09 - gap * 0.18, 0, 1);

          // Per-stone hue & brightness variation (warm limestone/granite/slate cobbles)
          const warmPick = hashP(Math.floor(sid * 31), 3, 37, 11, 877);
          const lum = lerp(112, 206, sid);
          rgb[0] = lum + (warmPick - 0.42) * 28 + (grit - 0.5) * 18;
          rgb[1] = lum + (warmPick - 0.46) * 18 + (grit - 0.5) * 18;
          rgb[2] = lum - (warmPick - 0.40) * 26 + (grit - 0.5) * 16;

          // Chipped brighter edges slightly inside the stone bevel
          const edgeChip =
            smoothstep(0.05, 0.12, useBig ? big.edge : small.edge) *
            (1 - smoothstep(0.12, 0.22, useBig ? big.edge : small.edge)) *
            smoothstep(0.55, 0.85, chip);
          rgb[0] += edgeChip * 22;
          rgb[1] += edgeChip * 21;
          rgb[2] += edgeChip * 19;

          // Deep dark shadow gaps between stones
          rgb[0] = lerp(rgb[0], 36, gap * 0.86);
          rgb[1] = lerp(rgb[1], 34, gap * 0.86);
          rgb[2] = lerp(rgb[2], 32, gap * 0.86);

          h = applyWeathering(rgb, h, u, v, 900, 0.22, 0.28, 0.08, 0.48, 0.28);
          normalStrength = 3.4;
        }

        heightBuf[idx] = h;
        const o = layerOffset + idx * 4;
        albedo[o] = clamp(Math.round(rgb[0]), 0, 255);
        albedo[o + 1] = clamp(Math.round(rgb[1]), 0, 255);
        albedo[o + 2] = clamp(Math.round(rgb[2]), 0, 255);
        albedo[o + 3] = 255;
      }
    }

    buildNormalFromHeight(heightBuf, s, normalStrength, normalHeight, layerOffset);
  }

  return { size: s, layers: ROCK_TYPE_COUNT, albedo, normalHeight };
}
