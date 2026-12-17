import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStarCatalogBuffers,
  bvToLinearRgb,
  CONSTELLATIONS,
  equatorialToUnitVec,
  NAMED_BRIGHT_STARS,
} from './starCatalog';

test('NAMED_BRIGHT_STARS and CONSTELLATIONS build coherent J2000 unit buffers', () => {
  const buf = buildStarCatalogBuffers(1000, 1200);
  assert.equal(buf.totalStars, NAMED_BRIGHT_STARS.length + 1200);
  assert.equal(buf.constellationLabels.length, CONSTELLATIONS.length);

  // Every vertex lies cleanly on sphere of radius 1000
  for (let i = 0; i < buf.totalStars; i++) {
    const x = buf.positions[i * 3];
    const y = buf.positions[i * 3 + 1];
    const z = buf.positions[i * 3 + 2];
    const r = Math.hypot(x, y, z);
    assert.ok(Math.abs(r - 1000) < 1e-2, `Star ${i} radius mismatch: ${r}`);
  }

  // Sirius is brightest star in catalog
  const sirius = NAMED_BRIGHT_STARS.find((s) => s.id === 'Sirius');
  assert.ok(sirius && sirius.mag < -1.4);

  // Polaris points very close to +Z J2000 north celestial pole
  const polaris = NAMED_BRIGHT_STARS.find((s) => s.id === 'Polaris')!;
  const pVec = equatorialToUnitVec(polaris.raHours, polaris.decDeg);
  assert.ok(pVec[2] > 0.999);
});

test('bvToLinearRgb yields bluer tint for hot O/B stars and warmer red tint for M giants', () => {
  const hotBlue = bvToLinearRgb(-0.22); // Rigel / Mintaka
  const coolRed = bvToLinearRgb(1.85);  // Betelgeuse / Antares
  assert.ok(hotBlue[2] > hotBlue[0], 'Hot O/B star should have more blue than red');
  assert.ok(coolRed[0] > coolRed[2], 'Cool M supergiant should have more red than blue');
});
