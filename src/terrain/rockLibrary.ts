import { clamp, hash2 } from './math';
import {
  ROCK_TEXTURE_DATA,
  ROCK_TEXTURE_IDS,
  ROCK_TEXTURE_SIZE,
} from './rockTextureData';
import { BiomeCell } from './vegetationRules';

export type RockTextureId = (typeof ROCK_TEXTURE_IDS)[number];

export const ROCK_PHOTO_LAYER_COUNT = ROCK_TEXTURE_IDS.length;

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

export interface RockTintConfig {
  id: RockTypeId;
  /** Primary photo layer ID from ROCK_TEXTURE_IDS */
  layerA: RockTextureId;
  /** Secondary photo layer ID used at the 9 m anti-repeat scale */
  layerB: RockTextureId;
  /** Linear RGB tint multiplier */
  tint: readonly [number, number, number];
  /** 0 = original saturation, 1 = fully desaturated grayscale */
  desaturate: number;
  /** Brightness multiplier applied after tint/desaturation */
  brightness: number;
  /** Screen-space luminance-derivative bump strength */
  bumpStrength: number;
  /** How strongly local satellite macro color tints this rock (0..1) */
  macroMix: number;
}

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

export const ROCK_TINT_CONFIGS: readonly RockTintConfig[] = [
  {
    id: RockTypeId.LimestonePale,
    layerA: 'limestoneA',
    layerB: 'limestoneB',
    tint: [1.0, 0.98, 0.94],
    desaturate: 0.0,
    brightness: 1.1,
    bumpStrength: 1.15,
    macroMix: 0.24,
  },
  {
    id: RockTypeId.LimestoneDark,
    layerA: 'greyA',
    layerB: 'greyB',
    tint: [0.95, 0.97, 1.0],
    desaturate: 0.0,
    brightness: 0.8,
    bumpStrength: 1.1,
    macroMix: 0.22,
  },
  {
    id: RockTypeId.Granite,
    layerA: 'graniteA',
    layerB: 'graniteB',
    tint: [1.0, 0.97, 0.95],
    desaturate: 0.0,
    brightness: 1.0,
    bumpStrength: 1.05,
    macroMix: 0.22,
  },
  {
    id: RockTypeId.Sandstone,
    layerA: 'graniteB',
    layerB: 'greyA',
    tint: [1.35, 0.98, 0.65],
    desaturate: 0.0,
    brightness: 1.05,
    bumpStrength: 1.2,
    macroMix: 0.26,
  },
  {
    id: RockTypeId.Basalt,
    layerA: 'slateA',
    layerB: 'slateB',
    tint: [1.0, 1.0, 1.0],
    desaturate: 0.6,
    brightness: 0.55,
    bumpStrength: 1.3,
    macroMix: 0.16,
  },
  {
    id: RockTypeId.Slate,
    layerA: 'slateA',
    layerB: 'slateB',
    tint: [0.95, 1.0, 1.08],
    desaturate: 0.0,
    brightness: 1.0,
    bumpStrength: 1.15,
    macroMix: 0.2,
  },
  {
    id: RockTypeId.Scoria,
    layerA: 'slateB',
    layerB: 'slateB',
    tint: [1.25, 0.7, 0.55],
    desaturate: 0.0,
    brightness: 0.7,
    bumpStrength: 1.35,
    macroMix: 0.22,
  },
  {
    id: RockTypeId.Chalk,
    layerA: 'limestoneA',
    layerB: 'limestoneA',
    tint: [1.0, 1.0, 1.0],
    desaturate: 0.7,
    brightness: 1.5,
    bumpStrength: 0.85,
    macroMix: 0.14,
  },
  {
    id: RockTypeId.Scree,
    layerA: 'greyA',
    layerB: 'graniteA',
    tint: [0.8, 0.78, 0.74],
    desaturate: 0.15,
    brightness: 0.78,
    bumpStrength: 1.25,
    macroMix: 0.24,
  },
];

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

export interface RockTextureArrayData {
  size: number;
  layers: number;
  data: Uint8Array;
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

export function getRockLayerIndex(id: RockTextureId): number {
  const idx = ROCK_TEXTURE_IDS.indexOf(id);
  return idx >= 0 ? idx : 0;
}

/** Memory footprint in bytes for the single 8-layer RGBA8 photo rock texture array. */
export function estimateRockLibraryMemoryBytes(
  size: number = ROCK_TEXTURE_SIZE,
  includeMipmaps = true
): number {
  const s = Math.max(1, Math.floor(size));
  const raw = ROCK_PHOTO_LAYER_COUNT * s * s * 4;
  return includeMipmaps ? Math.round((raw * 4) / 3) : raw;
}

/**
 * Pure helper to pack decoded RGBA layer buffers into a single contiguous DataArrayTexture buffer.
 * Throws if layer count or any layer byte length does not match `size * size * 4`.
 */
export function packDecodedLayersToRgba(
  layerBuffers: readonly (Uint8Array | Uint8ClampedArray)[],
  size: number,
  expectedLayers: number = ROCK_PHOTO_LAYER_COUNT
): Uint8Array {
  const s = Math.max(1, Math.floor(size));
  if (layerBuffers.length !== expectedLayers) {
    throw new Error(`Expected ${expectedLayers} rock layers, got ${layerBuffers.length}`);
  }
  const layerBytes = s * s * 4;
  const out = new Uint8Array(expectedLayers * layerBytes);
  for (let i = 0; i < expectedLayers; i++) {
    const src = layerBuffers[i];
    if (src.length !== layerBytes) {
      throw new Error(`Rock layer ${i} byte length ${src.length} !== expected ${layerBytes}`);
    }
    out.set(src, i * layerBytes);
  }
  return out;
}

async function decodeDataUriToBitmap(dataUri: string): Promise<ImageBitmap> {
  if (typeof createImageBitmap !== 'function') {
    throw new Error('createImageBitmap is not available in this environment');
  }
  const res = await fetch(dataUri);
  const blob = await res.blob();
  return createImageBitmap(blob);
}

/**
 * Decodes all 8 seamless rock photo data URIs via createImageBitmap and packs them into
 * a single contiguous RGBA8 buffer sized `targetSize x targetSize x 8`.
 * Use targetSize = 320 on Balanced/High and 160 on Potato.
 */
export async function loadRockTextureArrayData(
  targetSize: number = ROCK_TEXTURE_SIZE
): Promise<RockTextureArrayData> {
  const size = Math.max(16, Math.floor(targetSize));
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context for rock texture decoding');
  }

  const bitmaps = await Promise.all(
    ROCK_TEXTURE_IDS.map((id) => decodeDataUriToBitmap(ROCK_TEXTURE_DATA[id]))
  );

  const layers: Uint8ClampedArray[] = [];
  try {
    for (let i = 0; i < bitmaps.length; i++) {
      ctx.clearRect(0, 0, size, size);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bitmaps[i], 0, 0, size, size);
      const img = ctx.getImageData(0, 0, size, size);
      layers.push(new Uint8ClampedArray(img.data));
    }
  } finally {
    for (const bmp of bitmaps) {
      bmp.close();
    }
  }

  return {
    size,
    layers: ROCK_TEXTURE_IDS.length,
    data: packDecodedLayersToRgba(layers, size, ROCK_TEXTURE_IDS.length),
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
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
  const strataCoarse = Math.sin(((altitude + strataWarp) / 160) * Math.PI * 2) * 0.5 + 0.5;
  const strataFine = Math.sin(((altitude + strataWarp * 0.45) / 28) * Math.PI * 2) * 0.5 + 0.5;
  const strata = strataCoarse * 0.65 + strataFine * 0.35;

  const scores = new Float32Array(BEDROCK_TYPE_COUNT);

  const darkFac = smoothstep(130, 52, lum);
  const brightFac = smoothstep(145, 222, lum);
  const neutralFac = smoothstep(0.32, 0.06, sat);
  const warmFac = smoothstep(0.03, 0.22, warmth);
  const redFac = smoothstep(0.04, 0.19, redness);
  const coolLat = smoothstep(32, 66, absLat);
  const highAlt = smoothstep(900, 3200, altitude);

  scores[RockTypeId.LimestonePale] =
    0.58 +
    neutralFac * 0.65 +
    smoothstep(105, 195, lum) * 0.55 +
    smoothstep(0.3, 0.72, geoBlend) * 0.52 +
    strata * 0.32 -
    darkFac * 0.45 -
    redFac * 0.35;

  scores[RockTypeId.LimestoneDark] =
    0.26 +
    neutralFac * 0.42 +
    smoothstep(160, 78, lum) * 0.42 +
    highAlt * 0.32 +
    (1 - geoBlend) * 0.45 +
    (1 - strata) * 0.28;

  scores[RockTypeId.Granite] =
    0.3 +
    neutralFac * 0.48 +
    smoothstep(0.45, 0.75, geoMed) * 0.62 +
    highAlt * 0.45 +
    coolLat * 0.25 +
    smoothstep(80, 145, lum) * smoothstep(225, 155, lum) * 0.35;

  scores[RockTypeId.Sandstone] =
    0.1 +
    warmFac * 1.45 +
    redFac * 0.85 +
    strata * 0.42 +
    smoothstep(0.28, 0.62, geoLarge) * 0.24 -
    coolLat * 0.22;

  scores[RockTypeId.Basalt] =
    0.05 +
    darkFac * 1.38 +
    neutralFac * 0.35 +
    smoothstep(0.48, 0.85, 1 - geoLarge) * 0.3 -
    brightFac * 0.55 -
    warmFac * 0.35;

  scores[RockTypeId.Slate] =
    0.08 +
    darkFac * 0.78 +
    coolLat * 0.48 +
    smoothstep(0.3, 0.72, 1 - geoMed) * 0.46 +
    smoothstep(0.05, -0.05, warmth) * 0.3 +
    strataFine * 0.25;

  scores[RockTypeId.Scoria] =
    0.02 +
    darkFac * redFac * 2.45 +
    smoothstep(105, 50, lum) * smoothstep(0.06, 0.2, warmth) * 1.05 +
    smoothstep(0.68, 0.92, geoMed) * 0.25 -
    brightFac * 0.8;

  scores[RockTypeId.Chalk] =
    0.02 +
    smoothstep(168, 232, lum) * 1.85 +
    neutralFac * smoothstep(155, 220, lum) * 0.85 +
    smoothstep(0.55, 0.85, strataCoarse) * 0.25 -
    darkFac * 0.8 -
    redFac * 0.5;

  let w0 = 0;
  let w1 = 0;
  let w2 = 0;
  let i0 = 0;
  let i1 = 1;
  let i2 = 2;

  for (let i = 0; i < BEDROCK_TYPE_COUNT; i++) {
    const s = Math.max(0, scores[i]);
    const shaped = s * s * s;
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

      const rockColorScore =
        smoothstep(96, 175, lum) *
        smoothstep(0.28, 0.08, sat) *
        (1 - smoothstep(0.015, 0.07, greenExcess));

      const slopeRock = smoothstep(16, 42, slopeDeg);
      const steepCliff = smoothstep(28, 48, slopeDeg);
      let rockiness = Math.max(
        slopeRock,
        steepCliff,
        isRockBiome ? 0.42 + smoothstep(6, 28, slopeDeg) * 0.58 : 0,
        isAridBiome ? 0.16 + smoothstep(10, 32, slopeDeg) * 0.55 + rockColorScore * 0.28 : 0,
        rockColorScore * smoothstep(5, 22, slopeDeg) * 0.78
      );

      if (isUrban) {
        rockiness *= smoothstep(26, 40, slopeDeg);
      }
      rockiness = clamp(rockiness, 0, 1);

      const mix = chooseRockMix([satR, satG, satB], lat, hC, wx, wz);
      const dominantType = mix[0]?.id ?? RockTypeId.LimestonePale;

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
      out[o + 2] = 0;
      out[o + 3] = Math.round(weathering * 255);
    }
  }

  const screeDist = new Float32Array(outSize * outSize);
  screeDist.fill(1e6);
  for (let i = 0; i < outSize * outSize; i++) {
    if (steepSource[i]) screeDist[i] = 0;
  }
  const maxStep = 10;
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
      if (out[o] === 0 && out[o + 3] === 0) continue;

      const u = outSize > 1 ? x / (outSize - 1) : 0;
      const mx = maskSize > 0 ? Math.min(maskSize - 1, Math.floor(u * maskSize)) : 0;
      const biome = biomeMask && maskSize > 0 ? biomeMask[my * maskSize + mx] : BiomeCell.Meadow;
      const sDeg = slopeDegGrid[i];

      const nearCliff = 1 - smoothstep(1.2, maxStep, screeDist[i]);
      const modSlope = smoothstep(8, 22, sDeg) * (1 - smoothstep(33, 44, sDeg));
      const flatRockScree = biome === BiomeCell.Rock ? (1 - smoothstep(26, 38, sDeg)) * 0.65 : 0;
      const scree = clamp(Math.max(nearCliff * modSlope * 0.95, flatRockScree), 0, 1);

      const boostedRock = clamp(Math.max(out[o] / 255, scree * 0.72), 0, 1);
      const hC = sampleH(u, v);
      if (Number.isFinite(hC)) {
        out[o] = Math.round(boostedRock * 255);
        out[o + 2] = Math.round(scree * 255);
      }
    }
  }

  return out;
}
