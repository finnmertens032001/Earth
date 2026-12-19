import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseRockMix,
  computeChunkRockinessField,
  estimateRockLibraryMemoryBytes,
  getRockLayerIndex,
  packDecodedLayersToRgba,
  ROCK_PHOTO_LAYER_COUNT,
  ROCK_TINT_CONFIGS,
  ROCK_TYPE_COUNT,
  RockTypeId,
} from './rockLibrary';
import { BiomeCell } from './vegetationRules';

const EXPECTED_IDS = [
  'limestoneA',
  'limestoneB',
  'greyA',
  'greyB',
  'slateA',
  'slateB',
  'graniteA',
  'graniteB',
] as const;

test('getRockLayerIndex maps every rock photo ID to a unique 0..7 index', () => {
  assert.equal(ROCK_PHOTO_LAYER_COUNT, 8);
  const seen = new Set<number>();
  for (let i = 0; i < EXPECTED_IDS.length; i++) {
    const idx = getRockLayerIndex(EXPECTED_IDS[i]);
    assert.ok(idx >= 0 && idx < ROCK_PHOTO_LAYER_COUNT, `out of range index ${idx} for ${EXPECTED_IDS[i]}`);
    assert.ok(!seen.has(idx), `duplicate layer index ${idx} for ${EXPECTED_IDS[i]}`);
    seen.add(idx);
  }
  assert.equal(seen.size, ROCK_PHOTO_LAYER_COUNT);
});

test('packDecodedLayersToRgba packs 8 RGBA layers in exact contiguous order and validates lengths', () => {
  const size = 4;
  const layerBytes = size * size * 4;
  const layers: Uint8Array[] = [];
  for (let l = 0; l < ROCK_PHOTO_LAYER_COUNT; l++) {
    const buf = new Uint8Array(layerBytes);
    for (let p = 0; p < size * size; p++) {
      const o = p * 4;
      buf[o] = l * 20 + 1;
      buf[o + 1] = p;
      buf[o + 2] = 255 - l * 10;
      buf[o + 3] = 255;
    }
    layers.push(buf);
  }

  const packed = packDecodedLayersToRgba(layers, size, ROCK_PHOTO_LAYER_COUNT);
  assert.equal(packed.length, ROCK_PHOTO_LAYER_COUNT * layerBytes);

  for (let l = 0; l < ROCK_PHOTO_LAYER_COUNT; l++) {
    const base = l * layerBytes;
    assert.deepEqual(packed.subarray(base, base + layerBytes), layers[l]);
  }

  assert.throws(
    () => packDecodedLayersToRgba(layers.slice(0, 7), size, ROCK_PHOTO_LAYER_COUNT),
    /Expected 8 rock layers/
  );
  const badLayers = layers.slice();
  badLayers[3] = new Uint8Array(layerBytes - 4);
  assert.throws(
    () => packDecodedLayersToRgba(badLayers, size, ROCK_PHOTO_LAYER_COUNT),
    /byte length/
  );
});

test('ROCK_TINT_CONFIGS matches the 8 bedrock types plus scree tint specification', () => {
  assert.equal(ROCK_TINT_CONFIGS.length, ROCK_TYPE_COUNT);

  const byId = new Map(ROCK_TINT_CONFIGS.map((c) => [c.id, c]));

  const expected = [
    { id: RockTypeId.LimestonePale, layerA: 'limestoneA', layerB: 'limestoneB', tint: [1.0, 0.98, 0.94], desat: 0.0, brightness: 1.1 },
    { id: RockTypeId.LimestoneDark, layerA: 'greyA', layerB: 'greyB', tint: [0.95, 0.97, 1.0], desat: 0.0, brightness: 0.8 },
    { id: RockTypeId.Granite, layerA: 'graniteA', layerB: 'graniteB', tint: [1.0, 0.97, 0.95], desat: 0.0, brightness: 1.0 },
    { id: RockTypeId.Sandstone, layerA: 'graniteB', layerB: 'greyA', tint: [1.35, 0.98, 0.65], desat: 0.0, brightness: 1.05 },
    { id: RockTypeId.Basalt, layerA: 'slateA', layerB: 'slateB', tint: [1.0, 1.0, 1.0], desat: 0.6, brightness: 0.55 },
    { id: RockTypeId.Slate, layerA: 'slateA', layerB: 'slateB', tint: [0.95, 1.0, 1.08], desat: 0.0, brightness: 1.0 },
    { id: RockTypeId.Scoria, layerA: 'slateB', layerB: 'slateB', tint: [1.25, 0.7, 0.55], desat: 0.0, brightness: 0.7 },
    { id: RockTypeId.Chalk, layerA: 'limestoneA', layerB: 'limestoneA', tint: [1.0, 1.0, 1.0], desat: 0.7, brightness: 1.5 },
    { id: RockTypeId.Scree, layerA: 'greyA', layerB: 'graniteA', tint: [0.8, 0.78, 0.74], desat: 0.15, brightness: 0.78 },
  ] as const;

  for (const exp of expected) {
    const cfg = byId.get(exp.id);
    assert.ok(cfg, `missing tint config for RockTypeId ${exp.id}`);
    assert.equal(cfg.layerA, exp.layerA);
    assert.equal(cfg.layerB, exp.layerB);
    assert.deepEqual(cfg.tint, exp.tint);
    assert.equal(cfg.desaturate, exp.desat);
    assert.equal(cfg.brightness, exp.brightness);
    assert.ok(cfg.bumpStrength > 0);
    assert.ok(cfg.macroMix >= 0 && cfg.macroMix <= 1);
  }
});

test('chooseRockMix is deterministic, returns 1-3 types, and weights sum to 1', () => {
  const samples: Array<[[number, number, number], number, number, number, number]> = [
    [[185, 182, 174], 46.5, 650, 1200, -840],
    [[198, 122, 74], 36.2, 1100, -4500, 2300],
    [[58, 60, 64], 64.1, 400, 9100, 3100],
    [[230, 228, 224], 51.1, 120, -1200, -5600],
    [[88, 52, 42], 19.4, 1950, 740, 1920],
  ];

  for (const [rgb, lat, alt, wx, wz] of samples) {
    const a = chooseRockMix(rgb, lat, alt, wx, wz);
    const b = chooseRockMix(rgb, lat, alt, wx, wz);
    assert.deepEqual(a, b, 'chooseRockMix must be strictly deterministic');
    assert.ok(a.length >= 1 && a.length <= 3, `expected 1..3 types, got ${a.length}`);
    const sum = a.reduce((acc, e) => acc + e.weight, 0);
    assert.ok(Math.abs(sum - 1) < 1e-6, `weights must sum to 1, got ${sum}`);
    for (const e of a) {
      assert.ok(e.weight >= 0 && e.weight <= 1);
      assert.ok(e.id >= 0 && e.id < RockTypeId.Scree);
    }
  }
});

test('chooseRockMix biases by satellite macro color', () => {
  // Warm/red/ochre -> Sandstone dominates
  const warm = chooseRockMix([204, 120, 72], 37.0, 900, 400, 400);
  assert.equal(warm[0].id, RockTypeId.Sandstone);

  // Dark neutral -> Basalt or Slate dominates
  const dark = chooseRockMix([52, 54, 58], 64.0, 500, 400, 400);
  assert.ok(
    dark[0].id === RockTypeId.Basalt || dark[0].id === RockTypeId.Slate,
    `expected basalt/slate for dark rock, got ${dark[0].id}`
  );

  // Bright near-white -> Chalk or Pale Limestone dominates
  const white = chooseRockMix([232, 230, 226], 50.8, 120, 400, 400);
  assert.ok(
    white[0].id === RockTypeId.Chalk || white[0].id === RockTypeId.LimestonePale,
    `expected chalk/limestone_pale for bright white rock, got ${white[0].id}`
  );
});

test('computeChunkRockinessField rises with slope and stays 0 on water', () => {
  const heightSize = 64;
  const outSize = 64;
  const chunkSizeM = 640; // 10 m per cell

  const makeRamp = (slopeRisePerM: number) => {
    const H = new Float32Array(heightSize * heightSize);
    for (let y = 0; y < heightSize; y++) {
      for (let x = 0; x < heightSize; x++) {
        H[y * heightSize + x] = (x / (heightSize - 1)) * chunkSizeM * slopeRisePerM;
      }
    }
    return H;
  };

  const biome = new Uint8Array(outSize * outSize);
  biome.fill(BiomeCell.Meadow);

  const flat = computeChunkRockinessField({
    heights: makeRamp(0.05),
    heightSize,
    chunkSizeM,
    biomeMask: biome,
    maskSize: outSize,
    lat: 46.5,
    lon: 23.6,
    worldX: 0,
    worldZ: 0,
    outSize,
  });

  const steep = computeChunkRockinessField({
    heights: makeRamp(1.15), // ~49 degrees
    heightSize,
    chunkSizeM,
    biomeMask: biome,
    maskSize: outSize,
    lat: 46.5,
    lon: 23.6,
    worldX: 0,
    worldZ: 0,
    outSize,
  });

  const waterMask = new Uint8Array(outSize * outSize);
  for (let i = 0; i < waterMask.length; i++) waterMask[i] = 1;
  const water = computeChunkRockinessField({
    heights: makeRamp(1.15),
    heightSize,
    chunkSizeM,
    biomeMask: biome,
    maskSize: outSize,
    waterMask,
    lat: 46.5,
    lon: 23.6,
    worldX: 0,
    worldZ: 0,
    outSize,
  });

  const c = (32 * outSize + 32) * 4;
  assert.ok(steep[c] > flat[c] + 150, `expected steep rockiness (${steep[c]}) >> flat (${flat[c]})`);
  assert.equal(water[c], 0, 'rockiness must be 0 on water');
  assert.equal(water[c + 2], 0, 'scree must be 0 on water');
});

test('estimateRockLibraryMemoryBytes computes exact RGBA8 x 8 layer footprints for 320 and 160', () => {
  assert.equal(estimateRockLibraryMemoryBytes(320, false), 8 * 320 * 320 * 4);
  assert.equal(estimateRockLibraryMemoryBytes(320, true), Math.round((8 * 320 * 320 * 4 * 4) / 3));
  assert.equal(estimateRockLibraryMemoryBytes(160, false), 8 * 160 * 160 * 4);
  assert.equal(estimateRockLibraryMemoryBytes(160, true), Math.round((8 * 160 * 160 * 4 * 4) / 3));
});
