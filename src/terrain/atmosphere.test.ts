import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceTimeOfDay,
  computeAtmosphereState,
  formatSolarTime,
  QUALITY_PRESETS,
  TIME_PRESET_HOURS,
} from './atmosphere';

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

test('computeAtmosphereState models sunrise, noon, sunset, and moonlit night accurately', () => {
  const dawn = computeAtmosphereState(TIME_PRESET_HOURS.dawn, 'clear');
  const noon = computeAtmosphereState(TIME_PRESET_HOURS.noon, 'clear');
  const sunset = computeAtmosphereState(TIME_PRESET_HOURS.sunset, 'clear');
  const night = computeAtmosphereState(TIME_PRESET_HOURS.night, 'clear');

  assert.ok(noon.sunElevationDeg > 55, 'Midday sun should be high');
  assert.ok(noon.skyZenith[2] > noon.skyZenith[0], 'Midday zenith should be blue');
  assert.ok(noon.sunDiscIntensity > 0.9);

  assert.ok(sunset.sunElevationDeg > 0 && sunset.sunElevationDeg < 10, 'Sunset sun should be just above horizon');
  assert.equal(sunset.isNight, false, 'Sunset preset should still be sunlit, not night');
  assert.ok(sunset.sunDiscIntensity > 0.5, 'Sunset sun disc should glow at the horizon');
  assert.ok(sunset.skyHorizon[0] > sunset.skyHorizon[2], 'Sunset horizon should be warm red/amber');
  assert.ok(dawn.skyHorizon[0] > dawn.skyHorizon[2], 'Dawn horizon should be warm');

  assert.equal(night.isNight, true);
  assert.equal(night.sunDiscIntensity, 0);
  assert.ok(night.sunLightIntensity > 0.25 && night.sunLightIntensity < 0.6, 'Night retains cool moonlight');
  assert.ok(night.lightDir[1] > 0.25, 'Moonlight casts elevated relief');
});

test('QUALITY_PRESETS scale shader cost and shadow resolution from potato to high', () => {
  assert.equal(QUALITY_PRESETS.potato.shaderQuality, 0);
  assert.equal(QUALITY_PRESETS.potato.shadowsEnabled, false);
  assert.ok(QUALITY_PRESETS.potato.renderScale < 1);

  assert.equal(QUALITY_PRESETS.balanced.shaderQuality, 1);
  assert.equal(QUALITY_PRESETS.balanced.shadowsEnabled, true);
  assert.equal(QUALITY_PRESETS.balanced.shadowMapSize, 1024);

  assert.equal(QUALITY_PRESETS.high.shaderQuality, 2);
  assert.equal(QUALITY_PRESETS.high.shadowsEnabled, true);
  assert.equal(QUALITY_PRESETS.high.shadowMapSize, 2048);
  assert.equal(QUALITY_PRESETS.high.softShadows, true);
});
