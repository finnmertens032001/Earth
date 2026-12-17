import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BiomeCell,
  chooseVegetationAt,
  computeBiomeMaskFromImageData,
  excludePolygonOnMask,
  excludePolygonWithHolesOnMask,
  excludeSegmentOnMask,
  getTreelineAltitude,
  isTreeSpecies,
} from './vegetationRules';

test('getTreelineAltitude decreases toward the poles', () => {
  const eq = getTreelineAltitude(0);
  const mid = getTreelineAltitude(46);
  const high = getTreelineAltitude(68);
  assert.ok(eq > mid && mid > high);
  assert.ok(mid > 1800 && mid < 2600);
});

test('computeBiomeMaskFromImageData excludes blue and murky brown/gray estuary water while keeping forest, meadow, and desert mesas', () => {
  const size = 12;
  const rgba = new Uint8ClampedArray(size * size * 4);
  const setPx = (x: number, y: number, r: number, g: number, b: number) => {
    const k = (y * size + x) * 4;
    rgba[k] = r;
    rgba[k + 1] = g;
    rgba[k + 2] = b;
    rgba[k + 3] = 255;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (x < 2) setPx(x, y, 25, 55, 110); // Blue ocean water
      else if (x < 4) setPx(x, y, 84, 78, 73); // Murky brown/gray estuary water (Tweed River style)
      else if (x < 6) setPx(x, y, 235, 238, 240); // Snow / glare
      else if (x < 8) setPx(x, y, 36, 72 + ((x + y) % 2) * 18, 30); // Textured dark forest
      else if (x < 10) setPx(x, y, 95, 128, 70); // Sunlit meadow
      else setPx(x, y, 168, 132, 92); // Warm desert mesa
    }
  }

  const mask = computeBiomeMaskFromImageData(rgba, size);
  assert.equal(mask[1 * size + 0], BiomeCell.Excluded); // Blue water
  assert.equal(mask[2 * size + 3], BiomeCell.Excluded); // Murky flat estuary water
  assert.equal(mask[1 * size + 5], BiomeCell.Excluded); // Snow
  assert.equal(mask[2 * size + 7], BiomeCell.Forest); // Textured forest
  assert.equal(mask[2 * size + 9], BiomeCell.Meadow); // Meadow
  assert.equal(mask[2 * size + 11], BiomeCell.AridScrub); // Desert mesa
});

test('computeBiomeMaskFromImageData catches smooth green/teal water like Balaton (60,120,110) and Medve-to (45,62,48) as Excluded', () => {
  const size = 12;
  const rgba = new Uint8ClampedArray(size * size * 4);
  const setPx = (x: number, y: number, r: number, g: number, b: number) => {
    const k = (y * size + x) * 4;
    rgba[k] = r;
    rgba[k + 1] = g;
    rgba[k + 2] = b;
    rgba[k + 3] = 255;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (x < 4) setPx(x, y, 60, 120, 110); // Smooth turquoise/teal lake water (Lake Balaton)
      else if (x < 8) setPx(x, y, 45, 62, 48); // Smooth dark green algal lake water (Lake Sovata / Medve-to)
      else setPx(x, y, 122 + ((x + y) % 2) * 8, 160 + ((x * 3 + y) % 2) * 10, 76); // Sunlit meadow/pasture
    }
  }

  const mask = computeBiomeMaskFromImageData(rgba, size);
  assert.equal(mask[2 * size + 2], BiomeCell.Excluded, 'Smooth teal lake water RGB(60,120,110) must be Excluded');
  assert.equal(mask[2 * size + 6], BiomeCell.Excluded, 'Smooth dark green water RGB(45,62,48) must be Excluded');
  assert.equal(mask[2 * size + 10], BiomeCell.Meadow, 'Sunlit green meadow must remain Meadow');
});

test('excludeSegmentOnMask, excludePolygonOnMask, and excludePolygonWithHolesOnMask clear roads and lakes while preserving islands', () => {
  const size = 32;
  const mask = new Uint8Array(size * size).fill(BiomeCell.Forest);
  excludeSegmentOnMask(mask, 0.1, 0.2, 0.9, 0.2, 0.05, size);
  assert.equal(mask[6 * size + 16], BiomeCell.Excluded);

  // Fill a water polygon spanning [0.4..0.8] x [0.5..0.9]
  excludePolygonOnMask(
    mask,
    [
      [0.4, 0.5],
      [0.8, 0.5],
      [0.8, 0.9],
      [0.4, 0.9],
    ],
    size
  );
  assert.equal(mask[22 * size + 19], BiomeCell.Excluded); // Inside lake/estuary
  assert.equal(mask[12 * size + 16], BiomeCell.Forest); // Outside water

  // Polygon with an island hole in the center
  const lakeMask = new Uint8Array(size * size).fill(BiomeCell.Forest);
  excludePolygonWithHolesOnMask(
    lakeMask,
    [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.9, 0.9],
      [0.1, 0.9],
    ],
    [
      [
        [0.35, 0.35],
        [0.65, 0.35],
        [0.65, 0.65],
        [0.35, 0.65],
      ],
    ],
    size
  );
  assert.equal(lakeMask[6 * size + 16], BiomeCell.Excluded); // Lake ring around island
  assert.equal(lakeMask[16 * size + 16], BiomeCell.Forest);  // Dry forested island inside lake
  assert.equal(lakeMask[1 * size + 1], BiomeCell.Forest);    // Mainland outside lake
});

test('chooseVegetationAt respects water guard, shoreline setback, slope, treeline, and regional biomes', () => {
  assert.equal(chooseVegetationAt(10, 10, 100, 100, BiomeCell.Excluded, 500, 1.0, 46, true), null);

  // Hard water safety net & 2m tree bank setback
  assert.equal(chooseVegetationAt(10, 10, 100, 100, BiomeCell.Forest, 500, 0.95, 46, true, 25, 500, 0), null);
  for (let i = 0; i < 60; i++) {
    const bankDecision = chooseVegetationAt(i, i * 3, i * 12, i * 14, BiomeCell.Forest, 550, 0.95, 46.65, true, 25.03, 550, 1.1);
    assert.ok(!bankDecision || !isTreeSpecies(bankDecision.species), 'No trees allowed within 2m of water edge');
  }

  // Sea-level flat water guard prevents vegetation even if biome mask missed glare
  assert.equal(chooseVegetationAt(10, 10, 100, 100, BiomeCell.Meadow, 0.2, 0.999, -28.22, true, 153.52, 0.2), null);

  // Sheer cliff never spawns tall trees
  for (let i = 0; i < 40; i++) {
    const d = chooseVegetationAt(i, i * 3, i * 15, i * 20, BiomeCell.Forest, 600, 0.4, 46, true);
    assert.ok(!d || d.species === 'rock');
  }

  // Above treeline never spawns tall trees
  for (let i = 0; i < 40; i++) {
    const d = chooseVegetationAt(i, i * 7, i * 15, i * 20, BiomeCell.Forest, 3200, 0.95, 46, true);
    assert.ok(!d || d.species === 'shrub' || d.species === 'rock');
  }

  // New Mexico desert mesa spawns cacti & arid scrub (never palms)
  const nmSeen = new Set<string>();
  for (let i = 0; i < 160; i++) {
    const d = chooseVegetationAt(i, i * 5, i * 12, i * 14, BiomeCell.AridScrub, 1450, 0.95, 34.5, true, -106.5);
    if (d?.species) nmSeen.add(d.species);
  }
  assert.ok(nmSeen.has('cactus'), 'New Mexico desert mesa should spawn cacti');
  assert.ok(!nmSeen.has('palm'));

  // Sahara desert never spawns native cacti
  const saharaSeen = new Set<string>();
  for (let i = 0; i < 160; i++) {
    const d = chooseVegetationAt(i, i * 5, i * 12, i * 14, BiomeCell.AridScrub, 400, 0.95, 24.0, true, 12.0);
    if (d?.species) saharaSeen.add(d.species);
  }
  assert.ok(!saharaSeen.has('cactus'), 'Old-World deserts should not spawn native American cacti');

  // Sweden / Norway boreal forest is conifer + birch dominated (no palms/cacti)
  const nordicCounts: Record<string, number> = {};
  for (let i = 0; i < 200; i++) {
    const d = chooseVegetationAt(i, i * 9, i * 13, i * 17, BiomeCell.Forest, 280, 0.94, 62.1, true, 12.5);
    if (d?.species) nordicCounts[d.species] = (nordicCounts[d.species] || 0) + 1;
  }
  assert.ok((nordicCounts.conifer || 0) > 60, 'Scandinavia should be heavily conifer dominated');
  assert.ok((nordicCounts.birch || 0) > 0, 'Scandinavia should include birch');
  assert.equal(nordicCounts.palm || 0, 0);
  assert.equal(nordicCounts.cactus || 0, 0);

  // Romania Carpathians: broadleaf lower down, conifer-dominated higher up
  const roLow = new Set<string>();
  for (let i = 0; i < 120; i++) {
    const d = chooseVegetationAt(i, i * 11, i * 14, i * 19, BiomeCell.Forest, 550, 0.94, 46.65, true, 25.03);
    if (d?.species) roLow.add(d.species);
  }
  assert.ok(roLow.has('broadleaf') && roLow.has('conifer'));

  // Warm subtropical coast (Byron Bay / Gold Coast) spawns palms + broadleaf
  const coastSeen = new Set<string>();
  for (let i = 0; i < 160; i++) {
    const d = chooseVegetationAt(i, i * 7, i * 11, i * 15, BiomeCell.Forest, 25, 0.95, -28.22, true, 153.52);
    if (d?.species) coastSeen.add(d.species);
  }
  assert.ok(coastSeen.has('palm') && coastSeen.has('broadleaf'));
});
