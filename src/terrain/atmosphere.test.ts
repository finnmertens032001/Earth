import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceTimeOfDay,
  computeAtmosphericExtinction,
  computeAtmosphereState,
  createEmptyAtmosphereState,
  formatSolarTime,
  localDateAndSolarHoursToUtcMs,
  QUALITY_PRESETS,
  TIME_PRESET_HOURS,
} from './atmosphere';
import { equatorialToUnitVec, NAMED_BRIGHT_STARS } from './starCatalog';

test('advanceTimeOfDay wraps cleanly in [0, 24) and formatSolarTime formats HH:MM', () => {
  assert.equal(advanceTimeOfDay(12, 10, 0), 12);
  const next = advanceTimeOfDay(23.5, 1, 60); // 1s at 60m/s = +1 hour
  assert.ok(Math.abs(next - 0.5) < 1e-6);
  const nextSlow = advanceTimeOfDay(23.5, 60, 1); // 60s at 1m/s = +1 hour
  assert.ok(Math.abs(nextSlow - 0.5) < 1e-6);
  assert.equal(formatSolarTime(TIME_PRESET_HOURS.dawn), '06:30');
  assert.equal(formatSolarTime(TIME_PRESET_HOURS.sunset), '17:30');
  assert.equal(formatSolarTime(23.999), '00:00');
});

test('computeAtmosphereState models sunrise, noon, sunset, Moon ephemeris, and moonlit night accurately', () => {
  const dawn = computeAtmosphereState(TIME_PRESET_HOURS.dawn, 'clear');
  const noon = computeAtmosphereState(TIME_PRESET_HOURS.noon, 'clear');
  const sunset = computeAtmosphereState(TIME_PRESET_HOURS.sunset, 'clear');
  const night = computeAtmosphereState(TIME_PRESET_HOURS.night, 'clear');

  assert.ok(noon.sunElevationDeg > 35, 'Midday sun should be well above horizon');
  assert.ok(noon.skyZenith[2] > noon.skyZenith[0], 'Midday zenith should be blue');
  assert.ok(noon.sunDiscIntensity > 0.7);
  assert.equal(noon.starVisibility, 0, 'Stars fade out completely in daytime');
  assert.equal(noon.milkyWayVisibility, 0, 'Milky Way fades out completely in daytime');

  assert.ok(sunset.sunElevationDeg > -1 && sunset.sunElevationDeg < 16, 'Sunset sun should be low near horizon');
  assert.ok(sunset.skyHorizon[0] > sunset.skyHorizon[2], 'Sunset horizon should be warm red/amber');
  assert.ok(dawn.skyHorizon[0] > dawn.skyHorizon[2], 'Dawn horizon should be warm');

  assert.equal(night.isNight, true);
  assert.equal(night.sunDiscIntensity, 0);
  assert.ok(night.starVisibility > 0.6, 'Stars should be visible on clear night');
  assert.ok(night.sunLightIntensity >= 0.2 && night.sunLightIntensity <= 0.75);
});

test('eqjToWorldMat3 aligns Polaris with observer latitude North and local solar time matches observer longitude', () => {
  const polaris = NAMED_BRIGHT_STARS.find((s) => s.id === 'Polaris')!;
  const pEq = equatorialToUnitVec(polaris.raHours, polaris.decDeg);

  // Observer in Geiranger, Norway (62.10°N) at local midnight
  const utcMs = localDateAndSolarHoursToUtcMs('2026-12-17', 23.5, 7.2059);
  const out = createEmptyAtmosphereState();
  computeAtmosphereState(
    { dateMs: utcMs, lat: 62.1008, lon: 7.2059, elevationM: 200, weather: 'clear' },
    out
  );

  // Sun should be deeply below horizon at local 23:30 regardless of longitude
  assert.ok(out.sunElevationDeg < -35, `Expected deep night Sun below -35°, got ${out.sunElevationDeg}`);

  // Transform Polaris EQJ -> World (X=East, Y=Up, Z=South)
  const m = out.eqjToWorldMat3;
  const wx = m[0] * pEq[0] + m[1] * pEq[1] + m[2] * pEq[2];
  const wy = m[3] * pEq[0] + m[4] * pEq[1] + m[5] * pEq[2];
  const wz = m[6] * pEq[0] + m[7] * pEq[1] + m[8] * pEq[2];
  const altDeg = (Math.asin(wy) * 180) / Math.PI;
  assert.ok(Math.abs(altDeg - 62.1) < 1.5, `Polaris altitude (${altDeg.toFixed(2)}°) should match ~62.1°N`);
  assert.ok(wz < -0.35 && Math.abs(wx) < 0.1, `Polaris should lie due North (-Z): wx=${wx}, wz=${wz}`);

  // Verify worldToGalacticMat3 maps Galactic Center (RA=17.76h, Dec=-29.01°) to Galactic (+1, 0, 0)
  const gcEq = equatorialToUnitVec(17.761, -29.008);
  const gcWx = m[0] * gcEq[0] + m[1] * gcEq[1] + m[2] * gcEq[2];
  const gcWy = m[3] * gcEq[0] + m[4] * gcEq[1] + m[5] * gcEq[2];
  const gcWz = m[6] * gcEq[0] + m[7] * gcEq[1] + m[8] * gcEq[2];
  const g = out.worldToGalacticMat3;
  const gx = g[0] * gcWx + g[1] * gcWy + g[2] * gcWz;
  const gy = g[3] * gcWx + g[4] * gcWy + g[5] * gcWz;
  const gz = g[6] * gcWx + g[7] * gcWy + g[8] * gcWz;
  assert.ok(gx > 0.999 && Math.abs(gy) < 0.03 && Math.abs(gz) < 0.03, `Expected Galactic Center (+1,0,0), got (${gx},${gy},${gz})`);

  // Moon phase sanity: Dec 23 2026 is near Full Moon, Dec 9 2026 is near New Moon
  const newMoonUtc = Date.UTC(2026, 11, 9, 23, 0, 0);
  const fullMoonUtc = Date.UTC(2026, 11, 24, 2, 0, 0);
  const nm = computeAtmosphereState({ dateMs: newMoonUtc, lat: 46.65, lon: 25.03, elevationM: 600, weather: 'clear' });
  const fm = computeAtmosphereState({ dateMs: fullMoonUtc, lat: 46.65, lon: 25.03, elevationM: 600, weather: 'clear' });
  assert.ok(nm.moonIllumination < 0.1, `Expected New Moon (<0.1), got ${nm.moonIllumination}`);
  assert.ok(fm.moonIllumination > 0.9, `Expected Full Moon (>0.9), got ${fm.moonIllumination}`);
  assert.ok(nm.milkyWayVisibility >= fm.milkyWayVisibility, 'New moon sky shows brighter Milky Way than full moon');
});

test('computeAtmosphericExtinction hides objects below horizon and dims low altitudes', () => {
  assert.equal(computeAtmosphericExtinction(-5, 0), 0);
  assert.equal(computeAtmosphericExtinction(-0.85, -0.85), 0);
  const low = computeAtmosphericExtinction(2);
  const high = computeAtmosphericExtinction(60);
  assert.ok(low > 0 && low < high, 'Low altitude must experience greater atmospheric extinction than zenith');
  assert.ok(high > 0.92);
});

test('QUALITY_PRESETS scale shader cost, shadow resolution, and star count from potato to high', () => {
  assert.equal(QUALITY_PRESETS.potato.shaderQuality, 0);
  assert.equal(QUALITY_PRESETS.potato.shadowsEnabled, false);
  assert.ok(QUALITY_PRESETS.potato.renderScale < 1);
  assert.ok(QUALITY_PRESETS.potato.maxStars < QUALITY_PRESETS.balanced.maxStars);

  assert.equal(QUALITY_PRESETS.balanced.shaderQuality, 1);
  assert.equal(QUALITY_PRESETS.balanced.shadowsEnabled, true);
  assert.equal(QUALITY_PRESETS.balanced.shadowMapSize, 1024);

  assert.equal(QUALITY_PRESETS.high.shaderQuality, 2);
  assert.equal(QUALITY_PRESETS.high.shadowsEnabled, true);
  assert.equal(QUALITY_PRESETS.high.shadowMapSize, 2048);
  assert.equal(QUALITY_PRESETS.high.softShadows, true);
  assert.ok(QUALITY_PRESETS.high.maxStars > QUALITY_PRESETS.balanced.maxStars);
});
