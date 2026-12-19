import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseRockMix,
  computeChunkRockinessField,
  estimateRockLibraryMemoryBytes,
  generateRockLibraryData,
  ROCK_TYPE_COUNT,
  RockTypeId,
} from './rockLibrary';
import { BiomeCell } from './vegetationRules';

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

  // Sample interior center texel
  const c = (32 * outSize + 32) * 4;
  assert.ok(steep[c] > flat[c] + 150, `expected steep rockiness (${steep[c]}) >> flat (${flat[c]})`);
  assert.equal(water[c], 0, 'rockiness must be 0 on water');
  assert.equal(water[c + 2], 0, 'scree must be 0 on water');
});

test('generateRockLibraryData produces strictly tileable albedo and normal/height across all 9 layers', () => {
  const size = 64;
  const lib = generateRockLibraryData(size);
  assert.equal(lib.layers, ROCK_TYPE_COUNT);
  assert.equal(lib.size, size);
  assert.equal(lib.albedo.length, ROCK_TYPE_COUNT * size * size * 4);
  assert.equal(lib.normalHeight.length, ROCK_TYPE_COUNT * size * size * 4);

  const area = size * size;
  for (let layer = 0; layer < ROCK_TYPE_COUNT; layer++) {
    const base = layer * area * 4;
    let hDiffSum = 0;
    let vDiffSum = 0;
    let intHDiffSum = 0;
    let intVDiffSum = 0;
    let hNH = 0;
    let vNH = 0;
    let intHNH = 0;
    let intVNH = 0;

    for (let y = 0; y < size; y++) {
      const left = base + (y * size + 0) * 4;
      const right = base + (y * size + (size - 1)) * 4;
      hDiffSum +=
        Math.abs(lib.albedo[left] - lib.albedo[right]) +
        Math.abs(lib.albedo[left + 1] - lib.albedo[right + 1]) +
        Math.abs(lib.albedo[left + 2] - lib.albedo[right + 2]);
      hNH += Math.abs(lib.normalHeight[left + 3] - lib.normalHeight[right + 3]);
      for (let x = 0; x < size - 1; x++) {
        const a = base + (y * size + x) * 4;
        const b = a + 4;
        intHDiffSum +=
          Math.abs(lib.albedo[a] - lib.albedo[b]) +
          Math.abs(lib.albedo[a + 1] - lib.albedo[b + 1]) +
          Math.abs(lib.albedo[a + 2] - lib.albedo[b + 2]);
        intHNH += Math.abs(lib.normalHeight[a + 3] - lib.normalHeight[b + 3]);
      }
    }
    for (let x = 0; x < size; x++) {
      const top = base + x * 4;
      const bot = base + ((size - 1) * size + x) * 4;
      vDiffSum +=
        Math.abs(lib.albedo[top] - lib.albedo[bot]) +
        Math.abs(lib.albedo[top + 1] - lib.albedo[bot + 1]) +
        Math.abs(lib.albedo[top + 2] - lib.albedo[bot + 2]);
      vNH += Math.abs(lib.normalHeight[top + 3] - lib.normalHeight[bot + 3]);
      for (let y = 0; y < size - 1; y++) {
        const a = base + (y * size + x) * 4;
        const b = a + size * 4;
        intVDiffSum +=
          Math.abs(lib.albedo[a] - lib.albedo[b]) +
          Math.abs(lib.albedo[a + 1] - lib.albedo[b + 1]) +
          Math.abs(lib.albedo[a + 2] - lib.albedo[b + 2]);
        intVNH += Math.abs(lib.normalHeight[a + 3] - lib.normalHeight[b + 3]);
      }
    }

    const avgH = hDiffSum / (size * 3);
    const avgV = vDiffSum / (size * 3);
    const avgIntH = Math.max(1, intHDiffSum / (size * (size - 1) * 3));
    const avgIntV = Math.max(1, intVDiffSum / (size * (size - 1) * 3));
    const avgHNH = hNH / size;
    const avgVNH = vNH / size;
    const avgIntHNH = Math.max(1, intHNH / (size * (size - 1)));
    const avgIntVNH = Math.max(1, intVNH / (size * (size - 1)));

    // Edge wrap jumps must stay comparable to mean interior adjacent-pixel steps (zero border seam)
    assert.ok(
      avgH <= Math.max(18, avgIntH * 2.0),
      `layer ${layer} horizontal albedo edge seam too high: edge=${avgH.toFixed(1)}, interior=${avgIntH.toFixed(1)}`
    );
    assert.ok(
      avgV <= Math.max(18, avgIntV * 2.0),
      `layer ${layer} vertical albedo edge seam too high: edge=${avgV.toFixed(1)}, interior=${avgIntV.toFixed(1)}`
    );
    assert.ok(
      avgHNH <= Math.max(18, avgIntHNH * 2.0),
      `layer ${layer} horizontal height seam too high: edge=${avgHNH.toFixed(1)}, interior=${avgIntHNH.toFixed(1)}`
    );
    assert.ok(
      avgVNH <= Math.max(18, avgIntVNH * 2.0),
      `layer ${layer} vertical height seam too high: edge=${avgVNH.toFixed(1)}, interior=${avgIntVNH.toFixed(1)}`
    );
  }
});

test('estimateRockLibraryMemoryBytes respects High (<=24 MiB) and Potato (<=8 MiB) budgets', () => {
  const MiB = 1024 * 1024;
  const highBytes = estimateRockLibraryMemoryBytes(512, true, true);
  const potatoBytes = estimateRockLibraryMemoryBytes(256, true, true);
  assert.ok(highBytes <= 24 * MiB, `High rock memory ${(highBytes / MiB).toFixed(2)} MiB exceeds 24 MiB`);
  assert.ok(potatoBytes <= 8 * MiB, `Potato rock memory ${(potatoBytes / MiB).toFixed(2)} MiB exceeds 8 MiB`);
});
