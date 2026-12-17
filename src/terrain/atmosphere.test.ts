import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceTimeOfDay,
  CLOUD_QUALITY_PRESETS,
  CLOUD_REGIME_PRESETS,
  computeAtmosphericExtinction,
  computeAtmosphericExtinctionRgb,
  computeAtmosphereState,
  computeCloudLayerBounds,
  computeCloudLightingState,
  computeCloudWindVector,
  computeHorizonDipDeg,
  computeLunarSkyOrientation,
  createEmptyAtmosphereState,
  equatorialToWorldMat3,
  formatSolarTime,
  horizontalToWorldDir,
  localDateAndSolarHoursToUtcMs,
  QUALITY_PRESETS,
  TIME_PRESET_HOURS,
  worldDirToHorizontal,
} from './atmosphere';
import {
  buildCloudBlueNoise2D,
  buildCloudDetailVolume3D,
  buildCloudShapeVolume3D,
  buildCloudWeatherMap2D,
} from './cloudNoise';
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

  // Moon phase sanity: Dec 24 2026 is near Full Moon, Dec 9 2026 is near New Moon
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

test('horizontalToWorldDir, worldDirToHorizontal, computeHorizonDipDeg, and RGB extinction behave consistently', () => {
  for (const [az, alt] of [
    [0, 0],
    [90, 25],
    [180, -12],
    [275.5, 64.2],
  ] as const) {
    const dir = horizontalToWorldDir(az, alt);
    const back = worldDirToHorizontal(dir);
    assert.ok(Math.abs(back.altitudeDeg - alt) < 1e-6, `Altitude mismatch for ${az}/${alt}`);
    const azDiff = Math.abs((((back.azimuthDeg - az) % 360) + 540) % 360 - 180);
    assert.ok(azDiff < 1e-6, `Azimuth mismatch for ${az}/${alt}`);
  }

  // Elevation horizon dip
  assert.equal(computeHorizonDipDeg(0), 0);
  const peakDip = computeHorizonDipDeg(4000);
  assert.ok(peakDip < -1.5 && peakDip > -2.5, `Expected ~-2.0° horizon dip at 4000 m, got ${peakDip}`);

  // Wavelength-dependent Rayleigh/aerosol reddening near 0° altitude
  const horizonRgb = computeAtmosphericExtinctionRgb(1.0, -0.75, 0);
  const zenithRgb = computeAtmosphericExtinctionRgb(75.0, -0.75, 0);
  assert.ok(horizonRgb[0] > horizonRgb[1] && horizonRgb[1] > horizonRgb[2], 'Low-altitude RGB extinction must redden (R > G > B)');
  assert.ok(zenithRgb[2] > 0.95 && zenithRgb[0] > 0.95, 'High-altitude extinction should remain near 1.0 across RGB');
});

test('explicit axialTilt, latitude, and longitude govern seasonal noon altitude and polar extremes', () => {
  // Zero axial tilt -> zero seasonal declination swing; solar noon at 45°N stays ~45° alt all year
  const juneNoon = localDateAndSolarHoursToUtcMs('2026-06-21', 12.0, 0);
  const decNoon = localDateAndSolarHoursToUtcMs('2026-12-21', 12.0, 0);
  const juneZeroTilt = computeAtmosphereState({
    dateMs: juneNoon,
    latitude: 45,
    longitude: 0,
    elevation: 0,
    axialTilt: 0,
    weather: 'clear',
  });
  const decZeroTilt = computeAtmosphereState({
    dateMs: decNoon,
    latitude: 45,
    longitude: 0,
    elevation: 0,
    axialTilt: 0,
    weather: 'clear',
  });
  assert.ok(
    Math.abs(juneZeroTilt.sunElevationDeg - decZeroTilt.sunElevationDeg) < 2.5,
    `Zero axial tilt should remove seasonal noon altitude swing: june=${juneZeroTilt.sunElevationDeg}, dec=${decZeroTilt.sunElevationDeg}`
  );

  // High axial tilt (45°) at Arctic latitude (70°N) yields midnight Sun in June & deep polar night at noon in Dec
  const juneMidnightExtreme = computeAtmosphereState({
    dateMs: localDateAndSolarHoursToUtcMs('2026-06-21', 0.0, 15),
    latitude: 70,
    longitude: 15,
    elevation: 0,
    axialTilt: 45,
    weather: 'clear',
  });
  const decNoonExtreme = computeAtmosphereState({
    dateMs: localDateAndSolarHoursToUtcMs('2026-12-21', 12.0, 15),
    latitude: 70,
    longitude: 15,
    elevation: 0,
    axialTilt: 45,
    weather: 'clear',
  });
  assert.ok(juneMidnightExtreme.sunElevationDeg > 15, `Expected 45°-tilt Arctic midnight sun > 15°, got ${juneMidnightExtreme.sunElevationDeg}`);
  assert.ok(decNoonExtreme.sunElevationDeg < -20, `Expected 45°-tilt Arctic noon polar night < -20°, got ${decNoonExtreme.sunElevationDeg}`);

  // equatorialToWorldMat3 produces orthonormal basis
  const m = equatorialToWorldMat3(-33.9, 6.5);
  const dot01 = m[0] * m[3] + m[1] * m[4] + m[2] * m[5];
  assert.ok(Math.abs(dot01) < 1e-12);
});

test('lunar orientation, phase shading, New Moon dark shadows, and terrain horizon occlusion behave physically', () => {
  // New moon night should keep moonLightIntensity near 0 and hemiIntensity dark so unlit shadows stay pitch-black
  const newMoonNight = computeAtmosphereState({
    dateMs: Date.UTC(2026, 11, 9, 23, 0, 0),
    latitude: 46.65,
    longitude: 25.03,
    elevation: 500,
    weather: 'clear',
  });
  assert.ok(newMoonNight.moonLightIntensity < 0.02, `New moon moonlight must be ~0, got ${newMoonNight.moonLightIntensity}`);
  assert.ok(newMoonNight.hemiIntensity < 0.12, `New moon night ambient must remain dark, got ${newMoonNight.hemiIntensity}`);
  assert.ok(newMoonNight.hemiGroundColor[0] < 0.015, 'New moon ground bounce must stay near pitch-black');

  // Full moon high in sky should provide subtle terrain/water moonlight & realistic ~0.5° angular diameter
  const fullMoonNight = computeAtmosphereState({
    dateMs: Date.UTC(2026, 11, 24, 0, 0, 0),
    latitude: 46.65,
    longitude: 0,
    elevation: 500,
    weather: 'clear',
  });
  assert.ok(fullMoonNight.moonElevationDeg > 40, `Expected high Full Moon, got ${fullMoonNight.moonElevationDeg}`);
  assert.ok(fullMoonNight.moonLightIntensity > 0.15, `Full moon should subtly light terrain, got ${fullMoonNight.moonLightIntensity}`);
  assert.ok(newMoonNight.hemiIntensity < fullMoonNight.hemiIntensity * 0.45, 'Full moon should noticeably lift night ambient over New Moon');
  assert.ok(fullMoonNight.moonAngularDiamDeg > 0.48 && fullMoonNight.moonAngularDiamDeg < 0.57);

  // Check orthonormal Moon sky-plane tangent basis (moonDir, moonRight, moonUp)
  const dotDR =
    fullMoonNight.moonDir[0] * fullMoonNight.moonRight[0] +
    fullMoonNight.moonDir[1] * fullMoonNight.moonRight[1] +
    fullMoonNight.moonDir[2] * fullMoonNight.moonRight[2];
  const dotDU =
    fullMoonNight.moonDir[0] * fullMoonNight.moonUp[0] +
    fullMoonNight.moonDir[1] * fullMoonNight.moonUp[1] +
    fullMoonNight.moonDir[2] * fullMoonNight.moonUp[2];
  assert.ok(Math.abs(dotDR) < 1e-5 && Math.abs(dotDU) < 1e-5, 'Moon sky basis must be orthogonal');

  // Hemisphere flip: Northern vs Southern hemisphere observers at the same instant have opposite lunar tilt
  const northObs = computeAtmosphereState({
    dateMs: Date.UTC(2026, 11, 24, 0, 0, 0),
    latitude: 50,
    longitude: 0,
    elevation: 0,
    weather: 'clear',
  });
  const southObs = computeAtmosphereState({
    dateMs: Date.UTC(2026, 11, 24, 0, 0, 0),
    latitude: -50,
    longitude: 0,
    elevation: 0,
    weather: 'clear',
  });
  const upDot =
    northObs.moonUp[0] * southObs.moonUp[0] +
    northObs.moonUp[1] * southObs.moonUp[1] +
    northObs.moonUp[2] * southObs.moonUp[2];
  assert.ok(Math.abs(northObs.moonParallacticAngleDeg - southObs.moonParallacticAngleDeg) > 40 || upDot < 0.5);

  // computeLunarSkyOrientation directly checks zenith alignment
  const orient = computeLunarSkyOrientation([0, 0.5, -Math.sqrt(0.75)], [0, Math.sqrt(0.75), 0.5], [1, 0, 0]);
  assert.ok(Number.isFinite(orient.parallacticAngleDeg) && Number.isFinite(orient.brightLimbTiltDeg));

  // Local mountain horizon occlusion: find a morning hour when Sun is ~8-15° above sea-level horizon
  const morningUtc = localDateAndSolarHoursToUtcMs('2026-09-22', 7.2, 25.03);
  const openSun = computeAtmosphereState({
    dateMs: morningUtc,
    latitude: 46.65,
    longitude: 25.03,
    elevation: 600,
    sunTerrainHorizonDeg: 0,
    weather: 'clear',
  });
  const blockedSun = computeAtmosphereState({
    dateMs: morningUtc,
    latitude: 46.65,
    longitude: 25.03,
    elevation: 600,
    sunTerrainHorizonDeg: openSun.sunElevationDeg + 8,
    weather: 'clear',
  });
  assert.equal(openSun.sunDirectVisibility, 1);
  assert.equal(blockedSun.sunDirectVisibility, 0);
  assert.ok(blockedSun.sunLightIntensity < openSun.sunLightIntensity * 0.5, 'Ridge occlusion must attenuate direct sunlight');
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

test('planets ephemeris and deep night-sky linear radiance remain astronomically accurate and dark', () => {
  const utcMs = localDateAndSolarHoursToUtcMs('2026-12-17', 23.0, 25.0293);
  const state = computeAtmosphereState({
    dateMs: utcMs,
    latitude: 46.6535,
    longitude: 25.0293,
    elevation: 1666,
    weather: 'clear',
  });

  // Night zenith linear blue must stay deeply dark (< 0.006 linear -> crisp obsidian-indigo in sRGB)
  assert.ok(state.skyZenith[2] < 0.006, `Night zenith too bright in linear RGB: ${state.skyZenith[2]}`);
  assert.ok(state.skyZenith[2] > state.skyZenith[0], 'Night sky retains deep indigo hue');
  assert.ok(state.starVisibility > 0.75, `Stars must be clearly visible at 23:00, got ${state.starVisibility}`);
  assert.ok(state.milkyWayVisibility > 0.5, `Milky Way must be visible at 23:00, got ${state.milkyWayVisibility}`);

  // All 5 naked-eye planets computed cleanly with unit worldDir and realistic magnitudes
  assert.equal(state.planets.length, 5);
  const ids = state.planets.map((p) => p.id);
  assert.deepEqual(ids, ['Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn']);
  for (const p of state.planets) {
    const len = Math.hypot(p.worldDir[0], p.worldDir[1], p.worldDir[2]);
    assert.ok(Math.abs(len - 1) < 1e-5, `Planet ${p.id} direction not unit`);
    assert.ok(Number.isFinite(p.mag) && p.mag >= -5 && p.mag <= 3.5, `Planet ${p.id} mag out of range: ${p.mag}`);
  }
  const visibleAboveHorizon = state.planets.filter((p) => p.visible && p.altitudeDeg > 0);
  assert.ok(visibleAboveHorizon.length >= 1, 'At least Jupiter/Mars/Saturn should be visible in Dec 2026 23:00 sky');
});

test('computeCloudLayerBounds calibrates cloud sea, mountain ridge decks, lowland clearance, and cirrus altitude', () => {
  // High alpine mountain massif (peaks 3200m, valleys 900m)
  const alpineSea = computeCloudLayerBounds({
    terrainMinM: 900,
    terrainMeanM: 1750,
    terrainMaxM: 3200,
    regime: 'alpine_sea',
    altitudeOffsetM: 0,
  });
  assert.ok(alpineSea.cloudBaseY > 900 && alpineSea.cloudBaseY < 1800, 'Alpine cloud sea sits above valley floor');
  assert.ok(alpineSea.cloudTopY < 3200, 'Tallest alpine summits must emerge above the cloud sea');
  assert.ok(alpineSea.cirrusBaseY > alpineSea.cloudTopY + 1000, 'Cirrus sits well above cumulus deck');

  const alpineCumulus = computeCloudLayerBounds({
    terrainMinM: 900,
    terrainMeanM: 1750,
    terrainMaxM: 3200,
    regime: 'cumulus',
    altitudeOffsetM: 0,
  });
  assert.ok(alpineCumulus.cloudBaseY < 3200 && alpineCumulus.cloudTopY > 3200, 'Convective clouds weave around high peaks');

  // Lowland terrain (0..120m): deck sits safely overhead with offset support
  const lowland = computeCloudLayerBounds({
    terrainMinM: 0,
    terrainMeanM: 45,
    terrainMaxM: 120,
    regime: 'cumulus',
    altitudeOffsetM: 300,
  });
  assert.ok(lowland.cloudBaseY > 700 && lowland.cloudTopY > lowland.cloudBaseY + 900);
});

test('computeCloudWindVector and computeCloudLightingState respond physically to wind, Sun, and Moon phases', () => {
  const windEast = computeCloudWindVector(12, 90);
  assert.ok(windEast.vx > 11.9 && Math.abs(windEast.vz) < 1e-6);
  assert.ok(windEast.shearX > 100, 'Altitude wind shear leans turrets downwind');
  assert.ok(Math.hypot(windEast.cirrusVx, windEast.cirrusVz) > Math.hypot(windEast.vx, windEast.vz), 'Cirrus drifts faster in upper jet');

  const noon = computeAtmosphereState(TIME_PRESET_HOURS.noon, 'clear');
  const sunset = computeAtmosphereState(TIME_PRESET_HOURS.sunset, 'clear');
  const newMoonNight = computeAtmosphereState({
    dateMs: Date.UTC(2026, 11, 9, 23, 0, 0),
    latitude: 46.65,
    longitude: 25.03,
    elevation: 500,
    weather: 'clear',
  });
  const fullMoonNight = computeAtmosphereState({
    dateMs: Date.UTC(2026, 11, 24, 0, 0, 0),
    latitude: 46.65,
    longitude: 0,
    elevation: 500,
    weather: 'clear',
  });

  const noonLight = computeCloudLightingState(noon, true);
  const sunsetLight = computeCloudLightingState(sunset, true);
  const nmLight = computeCloudLightingState(newMoonNight, true);
  const fmLight = computeCloudLightingState(fullMoonNight, true);

  assert.ok(noonLight.primaryLightIntensity > 1.5);
  assert.ok(noonLight.groundShadowStrength > 0.7, 'Sunny skies allow rich cloud shadows underneath clouds');
  assert.ok(sunsetLight.primaryLightColor[0] > sunsetLight.primaryLightColor[2], 'Sunset clouds scatter warm amber/red');
  assert.ok(sunsetLight.godRayStrength > 0.1, 'Low Sun enables crepuscular god rays');

  assert.equal(nmLight.godRayStrength, 0, 'No solar god rays at night');
  assert.equal(nmLight.groundShadowStrength, 0);
  assert.ok(nmLight.primaryLightIntensity < 0.03, 'New Moon clouds stay subtle dark silhouettes');
  assert.ok(fmLight.primaryLightIntensity > nmLight.primaryLightIntensity * 5, 'Full Moon illuminates clouds cleanly');

  assert.ok(CLOUD_QUALITY_PRESETS.low.resolutionScale < CLOUD_QUALITY_PRESETS.balanced.resolutionScale);
  assert.ok(CLOUD_QUALITY_PRESETS.balanced.resolutionScale < CLOUD_QUALITY_PRESETS.high.resolutionScale);
  assert.ok(CLOUD_QUALITY_PRESETS.low.shadowMapRes < CLOUD_QUALITY_PRESETS.balanced.shadowMapRes);
  assert.ok(CLOUD_QUALITY_PRESETS.balanced.shadowMapRes <= CLOUD_QUALITY_PRESETS.high.shadowMapRes);
  assert.ok(CLOUD_REGIME_PRESETS.alpine_sea.cloudTypeRatio < CLOUD_REGIME_PRESETS.cumulus.cloudTypeRatio);
});

test('pre-baked 3D/2D cloud noise volumes generate valid, varied RGBA8 data quickly', () => {
  const shape = buildCloudShapeVolume3D(16);
  assert.equal(shape.data.length, 16 * 16 * 16 * 4);
  const detail = buildCloudDetailVolume3D(16);
  assert.equal(detail.data.length, 16 * 16 * 16 * 4);
  const weather = buildCloudWeatherMap2D(64);
  assert.equal(weather.data.length, 64 * 64 * 4);
  const blueNoise = buildCloudBlueNoise2D(32);
  assert.equal(blueNoise.data.length, 32 * 32 * 4);
  let bnMin = 255;
  let bnMax = 0;
  for (let i = 0; i < blueNoise.data.length; i += 4) {
    const v = blueNoise.data[i];
    if (v < bnMin) bnMin = v;
    if (v > bnMax) bnMax = v;
  }
  assert.equal(bnMin, 0);
  assert.equal(bnMax, 255);

  let minR = 255;
  let maxR = 0;
  for (let i = 0; i < shape.data.length; i += 4) {
    const v = shape.data[i];
    if (v < minR) minR = v;
    if (v > maxR) maxR = v;
  }
  assert.ok(maxR - minR > 40, `Expected varied 3D cloud shape values, got [${minR}, ${maxR}]`);
});

