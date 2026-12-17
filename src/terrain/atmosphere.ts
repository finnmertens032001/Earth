import { clamp } from './math';

export type QualityPresetId = 'potato' | 'balanced' | 'high';
export type WeatherType = 'clear' | 'overcast' | 'rain' | 'snow';
export type TimePresetId = 'dawn' | 'noon' | 'sunset' | 'night';

export interface QualityPresetConfig {
  id: QualityPresetId;
  label: string;
  description: string;
  shaderQuality: 0 | 1 | 2;
  shadowsEnabled: boolean;
  shadowMapSize: 512 | 1024 | 2048;
  shadowFrustumRadius: number;
  softShadows: boolean;
  renderScale: number;
  anisotropy: number;
  castShrubShadows: boolean;
}

export const QUALITY_PRESETS: Record<QualityPresetId, QualityPresetConfig> = {
  potato: {
    id: 'potato',
    label: 'Potato PC',
    description: 'Minimal shaders, no dynamic shadows, reduced render scale',
    shaderQuality: 0,
    shadowsEnabled: false,
    shadowMapSize: 512,
    shadowFrustumRadius: 100,
    softShadows: false,
    renderScale: 0.75,
    anisotropy: 1,
    castShrubShadows: false,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    description: 'Gentle atmosphere & slope shaders with crisp 1024px shadows',
    shaderQuality: 1,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    shadowFrustumRadius: 145,
    softShadows: false,
    renderScale: 1.0,
    anisotropy: 2,
    castShrubShadows: false,
  },
  high: {
    id: 'high',
    label: 'High',
    description: 'Micro-bump rock, leaf translucency & soft 2048px shadows',
    shaderQuality: 2,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    shadowFrustumRadius: 220,
    softShadows: true,
    renderScale: 1.0,
    anisotropy: 4,
    castShrubShadows: true,
  },
};

export const TIME_PRESET_HOURS: Record<TimePresetId, number> = {
  dawn: 6.5,     // 06:30
  noon: 12.75,   // 12:45
  sunset: 17.5,  // 17:30
  night: 23.0,   // 23:00
};

export interface AtmosphereState {
  timeHours: number;
  sunDir: [number, number, number];
  lightDir: [number, number, number];
  sunElevationDeg: number;
  skyZenith: [number, number, number];
  skyHorizon: [number, number, number];
  sunGlowColor: [number, number, number];
  sunDiscIntensity: number;
  sunLightColor: [number, number, number];
  sunLightIntensity: number;
  hemiSkyColor: [number, number, number];
  hemiGroundColor: [number, number, number];
  hemiIntensity: number;
  fogColor: [number, number, number];
  fogDensity: number;
  exposure: number;
  isNight: boolean;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerp3(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number
): [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Advances continuous solar time in [0, 24) hours.
 * minutesPerSecond: 0 = paused, 1 = 1 game-minute per real second, etc.
 */
export function advanceTimeOfDay(timeHours: number, dtSeconds: number, minutesPerSecond: number): number {
  if (minutesPerSecond <= 0 || dtSeconds <= 0) {
    return ((timeHours % 24) + 24) % 24;
  }
  const next = timeHours + (dtSeconds * minutesPerSecond) / 60;
  return ((next % 24) + 24) % 24;
}

export function formatSolarTime(timeHours: number): string {
  const wrapped = ((timeHours % 24) + 24) % 24;
  let hh = Math.floor(wrapped);
  let mm = Math.round((wrapped - hh) * 60);
  if (mm >= 60) {
    mm = 0;
    hh = (hh + 1) % 24;
  }
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

/**
 * Computes physically inspired solar arc, Rayleigh/Mie sunrise-sunset colors,
 * moonlit night lighting, and horizon-matched fog with zero stars and zero clouds.
 */
export function computeAtmosphereState(timeHours: number, weather: WeatherType): AtmosphereState {
  const h = ((timeHours % 24) + 24) % 24;
  // 06:00 -> 0 rad (East), 12:00 -> pi/2 (overhead), 18:00 -> pi (West), 00:00 -> -pi/2
  const theta = ((h - 6) / 24) * Math.PI * 2;
  const sinEl = Math.sin(theta);
  const cosAz = Math.cos(theta);

  // Tilt solar path slightly southward so midday shadows stay natural and sculptural
  const rawX = cosAz;
  const rawY = sinEl;
  const rawZ = 0.36;
  const len = Math.hypot(rawX, rawY, rawZ) || 1;
  const sunDir: [number, number, number] = [rawX / len, rawY / len, rawZ / len];
  const sunElevationDeg = (Math.asin(clamp(sunDir[1], -1, 1)) * 180) / Math.PI;

  const isOvercast = weather === 'overcast';
  const isStorm = weather === 'rain' || weather === 'snow' || isOvercast;

  // Normalized weights across night -> twilight -> sunrise/sunset -> midday
  const dayWeight = smoothstep(-0.08, 0.28, sunDir[1]);
  const twilightWeight =
    smoothstep(-0.20, 0.0, sunDir[1]) * (1 - smoothstep(0.08, 0.36, sunDir[1]));
  const noonWeight = smoothstep(0.20, 0.68, sunDir[1]);

  // Distinct cool rose-gold dawn vs burnt amber-coral dusk
  const isMorning = h < 12;

  const nightZenith: [number, number, number] = [0.018, 0.032, 0.082];
  const nightHorizon: [number, number, number] = [0.052, 0.088, 0.175];

  const twilightZenith: [number, number, number] = isMorning
    ? [0.22, 0.38, 0.68]
    : [0.16, 0.20, 0.46];
  const twilightHorizon: [number, number, number] = isMorning
    ? [1.0, 0.64, 0.42]
    : [1.0, 0.44, 0.20];

  const dayZenith: [number, number, number] = [0.22, 0.47, 0.82];
  const dayHorizon: [number, number, number] = [0.64, 0.78, 0.90];

  let skyZenith = lerp3(nightZenith, dayZenith, dayWeight);
  let skyHorizon = lerp3(nightHorizon, dayHorizon, dayWeight);

  skyZenith = lerp3(skyZenith, twilightZenith, twilightWeight * 0.85);
  skyHorizon = lerp3(skyHorizon, twilightHorizon, twilightWeight * 0.96);

  // Solar aureole & horizon glow color
  const dawnGlow: [number, number, number] = [1.0, 0.72, 0.42];
  const duskGlow: [number, number, number] = [1.0, 0.48, 0.18];
  const middayGlow: [number, number, number] = [1.0, 0.96, 0.88];
  let sunGlowColor = lerp3(isMorning ? dawnGlow : duskGlow, middayGlow, noonWeight);

  // Storm / overcast desaturation & dimming
  const stormFactor = weather === 'rain' ? 0.78 : weather === 'snow' ? 0.72 : isOvercast ? 0.65 : 0;
  if (stormFactor > 0) {
    const stormZenith: [number, number, number] = lerp3([0.05, 0.07, 0.11], [0.42, 0.49, 0.55], dayWeight);
    const stormHorizon: [number, number, number] = lerp3([0.08, 0.10, 0.15], [0.56, 0.62, 0.67], dayWeight);
    skyZenith = lerp3(skyZenith, stormZenith, stormFactor);
    skyHorizon = lerp3(skyHorizon, stormHorizon, stormFactor);
    sunGlowColor = lerp3(sunGlowColor, stormHorizon, stormFactor * 0.8);
  }

  // Directional light: sun by day, subtle cool moonlight when sun drops below horizon
  const isNight = sunDir[1] < -0.04;
  let lightDir: [number, number, number] = sunDir;
  if (isNight) {
    // Elevated moon arc so night mountains keep gentle relief and subtle shadows
    const mx = -sunDir[0] * 0.65;
    const my = Math.max(0.36, Math.abs(sunDir[1]) * 0.85 + 0.25);
    const mz = -0.35;
    const mLen = Math.hypot(mx, my, mz) || 1;
    lightDir = [mx / mLen, my / mLen, mz / mLen];
  } else if (sunDir[1] < 0.10) {
    // Keep shadow caster gently above 5.7 deg near horizon so light reads cleanly on hills without infinite shadows
    const lx = sunDir[0];
    const ly = 0.10;
    const lz = sunDir[2];
    const lLen = Math.hypot(lx, ly, lz) || 1;
    lightDir = [lx / lLen, ly / lLen, lz / lLen];
  }

  const moonColor: [number, number, number] = [0.50, 0.64, 0.92];
  const goldenSunColor: [number, number, number] = isMorning ? [1.0, 0.78, 0.52] : [1.0, 0.60, 0.34];
  const noonSunColor: [number, number, number] = [1.0, 0.96, 0.89];

  let sunLightColor = lerp3(goldenSunColor, noonSunColor, noonWeight);
  if (isNight) {
    sunLightColor = moonColor;
  } else if (twilightWeight > 0.20) {
    sunLightColor = lerp3(goldenSunColor, sunLightColor, smoothstep(0.0, 0.24, sunDir[1]));
  }
  if (stormFactor > 0) {
    sunLightColor = lerp3(sunLightColor, [0.82, 0.88, 0.94], stormFactor * 0.65);
  }

  const dayLightIntensity = lerp(1.08, 1.72, smoothstep(0.0, 0.42, sunDir[1]));
  const nightLightIntensity = 0.52;
  let sunLightIntensity = isNight
    ? nightLightIntensity
    : lerp(nightLightIntensity, dayLightIntensity, smoothstep(-0.04, 0.08, sunDir[1]));
  if (stormFactor > 0) {
    sunLightIntensity *= 1 - stormFactor * 0.48;
  }

  const hemiSkyDay: [number, number, number] = lerp3(
    isMorning ? [0.98, 0.80, 0.68] : [0.96, 0.70, 0.56],
    [0.82, 0.91, 1.0],
    noonWeight
  );
  const hemiSkyNight: [number, number, number] = [0.22, 0.32, 0.56];
  let hemiSkyColor = lerp3(hemiSkyNight, hemiSkyDay, dayWeight);

  const hemiGroundDay: [number, number, number] = lerp3([0.44, 0.35, 0.28], [0.40, 0.46, 0.34], noonWeight);
  const hemiGroundNight: [number, number, number] = [0.09, 0.12, 0.14];
  let hemiGroundColor = lerp3(hemiGroundNight, hemiGroundDay, dayWeight);

  if (stormFactor > 0) {
    hemiSkyColor = lerp3(hemiSkyColor, [0.68, 0.74, 0.80], stormFactor * 0.55);
    hemiGroundColor = lerp3(hemiGroundColor, [0.32, 0.36, 0.33], stormFactor * 0.45);
  }

  const hemiIntensity = (lerp(0.58, 1.12, dayWeight) + twilightWeight * 0.26) * (isStorm ? 1.05 : 1.0);
  const sunDiscIntensity = isStorm ? 0.08 : smoothstep(-0.02, 0.08, sunDir[1]);

  const fogColor = lerp3(skyHorizon, sunGlowColor, twilightWeight * (isStorm ? 0.05 : 0.24));
  const fogDensity = isStorm
    ? weather === 'snow'
      ? 0.00038
      : 0.00034
    : lerp(0.00018, 0.00013, noonWeight);

  const exposure = lerp(0.98, 1.12, dayWeight) + twilightWeight * 0.12;

  return {
    timeHours: h,
    sunDir,
    lightDir,
    sunElevationDeg,
    skyZenith,
    skyHorizon,
    sunGlowColor,
    sunDiscIntensity,
    sunLightColor,
    sunLightIntensity,
    hemiSkyColor,
    hemiGroundColor,
    hemiIntensity,
    fogColor,
    fogDensity,
    exposure,
    isNight,
  };
}
