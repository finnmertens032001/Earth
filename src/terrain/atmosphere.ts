import * as Astronomy from 'astronomy-engine';
import { clamp } from './math';

export type QualityPresetId = 'potato' | 'balanced' | 'high';
export type WeatherType = 'clear' | 'overcast' | 'rain' | 'snow';
export type TimePresetId = 'dawn' | 'noon' | 'sunset' | 'night';
export type SkyClockMode = 'custom' | 'realtime';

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
  maxStars: number;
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
    maxStars: 900,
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
    maxStars: 2200,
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
    maxStars: 2800,
  },
};

export const TIME_PRESET_HOURS: Record<TimePresetId, number> = {
  dawn: 6.5,     // 06:30
  noon: 12.75,   // 12:45
  sunset: 17.5,  // 17:30
  night: 23.0,   // 23:00
};

export interface AstronomicalInput {
  /** UTC epoch milliseconds */
  dateMs: number;
  /** Observer latitude in degrees [-85.05, 85.05] */
  lat: number;
  /** Observer longitude in degrees [-180, 180] */
  lon: number;
  /** Observer elevation above sea level in meters */
  elevationM: number;
  weather: WeatherType;
}

export interface AtmosphereState {
  dateMs: number;
  /** Local mean solar hours [0, 24) computed from UTC + lon/15 */
  timeHours: number;
  /** Greenwich Apparent Sidereal Time (hours) */
  gastHours: number;
  /** Local Apparent Sidereal Time (hours) [0, 24) */
  lstHours: number;
  /** Unit vector in Three.js horizontal frame (X=East, Y=Up, Z=South) */
  sunDir: [number, number, number];
  sunAzimuthDeg: number;
  sunElevationDeg: number;
  sunExtinction: number;
  /** Primary shadow-casting directional light vector (sun by day, moon or twilight fill by night) */
  lightDir: [number, number, number];
  /** Moon horizontal unit vector in Three.js world frame */
  moonDir: [number, number, number];
  moonAzimuthDeg: number;
  moonElevationDeg: number;
  moonExtinction: number;
  /** Moon illuminated fraction [0, 1] */
  moonIllumination: number;
  /** Ecliptic Moon phase angle in degrees [0, 360): 0=New, 90=First Qtr, 180=Full, 270=Last Qtr */
  moonPhaseAngleDeg: number;
  moonPhaseName: string;
  /** Row-major 3x3 matrix mapping J2000 EQJ unit vector -> Three.js horizontal world (East, Up, South) */
  eqjToWorldMat3: [
    number, number, number,
    number, number, number,
    number, number, number,
  ];
  /** Row-major 3x3 matrix mapping Three.js horizontal world (East, Up, South) -> IAU Galactic unit vector */
  worldToGalacticMat3: [
    number, number, number,
    number, number, number,
    number, number, number,
  ];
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
  /** Visible brightness multiplier [0, 1] for stars (darkness * weather * twilight) */
  starVisibility: number;
  /** Visible brightness multiplier [0, 1] for Milky Way (attenuated by bright Moon & twilight) */
  milkyWayVisibility: number;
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
 * Converts horizontal coordinates (azimuth deg clockwise from North, altitude deg above horizon)
 * to Three.js world unit vector (X=East, Y=Up, Z=South).
 */
export function horizontalToWorldDir(
  azimuthDeg: number,
  altitudeDeg: number,
  out: [number, number, number] = [0, 0, 0]
): [number, number, number] {
  const az = (azimuthDeg * Math.PI) / 180;
  const alt = (altitudeDeg * Math.PI) / 180;
  const cosAlt = Math.cos(alt);
  out[0] = cosAlt * Math.sin(az);
  out[1] = Math.sin(alt);
  out[2] = -cosAlt * Math.cos(az);
  return out;
}

/**
 * Kasten-Young atmospheric transmission factor [0, 1] for altitude in degrees.
 * Returns 0 strictly below horizon threshold (-0.8° for refracted solar/lunar limb or 0° for stars).
 */
export function computeAtmosphericExtinction(altitudeDeg: number, minHorizonDeg = -0.75): number {
  if (altitudeDeg <= minHorizonDeg) return 0;
  const horizonFade = smoothstep(minHorizonDeg, minHorizonDeg + 2.2, altitudeDeg);
  const clampedAlt = Math.max(0.2, altitudeDeg);
  const sinAlt = Math.sin((clampedAlt * Math.PI) / 180);
  const airmass = 1 / (sinAlt + 0.50572 * Math.pow(clampedAlt + 6.07995, -1.6364));
  const transmission = Math.exp(-0.14 * Math.max(0, airmass - 1));
  return clamp(horizonFade * transmission, 0, 1);
}

export function getMoonPhaseName(phaseAngleDeg: number): string {
  const p = ((phaseAngleDeg % 360) + 360) % 360;
  if (p < 22.5 || p >= 337.5) return 'New Moon';
  if (p < 67.5) return 'Waxing Crescent';
  if (p < 112.5) return 'First Quarter';
  if (p < 157.5) return 'Waxing Gibbous';
  if (p < 202.5) return 'Full Moon';
  if (p < 247.5) return 'Waning Gibbous';
  if (p < 292.5) return 'Last Quarter';
  return 'Waning Crescent';
}

/**
 * Advances continuous solar time in [0, 24) hours.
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

export function formatIsoDateUtc(dateMs: number): string {
  const d = new Date(dateMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Returns local mean solar time [0, 24) from UTC ms + observer longitude.
 */
export function utcMsToLocalSolarHours(dateMs: number, lonDeg: number): number {
  const d = new Date(dateMs);
  const utcHours =
    d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600 + d.getUTCMilliseconds() / 3_600_000;
  return (((utcHours + lonDeg / 15) % 24) + 24) % 24;
}

/**
 * Builds a UTC timestamp matching a YYYY-MM-DD calendar date (local solar date at observer longitude)
 * and a target local solar hour [0, 24).
 */
export function localDateAndSolarHoursToUtcMs(dateIso: string, solarHours: number, lonDeg: number): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateIso.trim());
  const now = new Date();
  const year = match ? Number(match[1]) : now.getUTCFullYear();
  const month = match ? Number(match[2]) - 1 : now.getUTCMonth();
  const day = match ? Number(match[3]) : now.getUTCDate();
  const baseDayMs = Date.UTC(year, month, day, 0, 0, 0, 0);
  const utcHours = solarHours - lonDeg / 15;
  return baseDayMs + utcHours * 3_600_000;
}

// Precomputed constant EQJ <-> GAL matrix from astronomy-engine
const _eqjToGalRot = Astronomy.Rotation_EQJ_GAL().rot;
// Reusable Date object to avoid per-frame allocations inside the render loop
const _scratchDate = new Date(0);

export function createEmptyAtmosphereState(): AtmosphereState {
  return {
    dateMs: 0,
    timeHours: 12,
    gastHours: 0,
    lstHours: 0,
    sunDir: [0, 1, 0],
    sunAzimuthDeg: 180,
    sunElevationDeg: 45,
    sunExtinction: 1,
    lightDir: [0, 1, 0],
    moonDir: [0, -1, 0],
    moonAzimuthDeg: 0,
    moonElevationDeg: -45,
    moonExtinction: 0,
    moonIllumination: 0,
    moonPhaseAngleDeg: 0,
    moonPhaseName: 'New Moon',
    eqjToWorldMat3: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    worldToGalacticMat3: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    skyZenith: [0.22, 0.47, 0.82],
    skyHorizon: [0.64, 0.78, 0.90],
    sunGlowColor: [1, 0.96, 0.88],
    sunDiscIntensity: 1,
    sunLightColor: [1, 0.96, 0.89],
    sunLightIntensity: 1.6,
    hemiSkyColor: [0.82, 0.91, 1],
    hemiGroundColor: [0.4, 0.46, 0.34],
    hemiIntensity: 1.1,
    fogColor: [0.64, 0.78, 0.9],
    fogDensity: 0.00014,
    exposure: 1.1,
    isNight: false,
    starVisibility: 0,
    milkyWayVisibility: 0,
  };
}

/**
 * Computes full astronomical & atmospheric state for a given observer location and UTC instant,
 * writing directly into `out` when provided so the render loop allocates zero heap objects.
 *
 * Accepts either full `AstronomicalInput` or legacy `(timeHours, weather)` arguments.
 */
export function computeAtmosphereState(
  inputOrHours: AstronomicalInput | number,
  weatherOrOut?: WeatherType | AtmosphereState,
  maybeOut?: AtmosphereState
): AtmosphereState {
  let input: AstronomicalInput;
  let out: AtmosphereState;

  if (typeof inputOrHours === 'number') {
    const legacyHours = ((inputOrHours % 24) + 24) % 24;
    const legacyWeather = (typeof weatherOrOut === 'string' ? weatherOrOut : 'clear') as WeatherType;
    // Reference equinox-adjacent clear-night baseline date at prime meridian so legacy hour-only callers map accurately
    const utcMs = Date.UTC(2026, 8, 22, 0, 0, 0, 0) + legacyHours * 3_600_000;
    input = { dateMs: utcMs, lat: 46.6535, lon: 0, elevationM: 600, weather: legacyWeather };
    out = maybeOut ?? createEmptyAtmosphereState();
  } else {
    input = inputOrHours;
    out = (typeof weatherOrOut === 'object' && weatherOrOut !== null ? weatherOrOut : maybeOut) ?? createEmptyAtmosphereState();
  }

  const lat = clamp(input.lat, -85.05, 85.05);
  const lon = ((input.lon + 180) % 360 + 360) % 360 - 180;
  const elevationM = clamp(input.elevationM, -500, 10000);
  const weather = input.weather;

  _scratchDate.setTime(input.dateMs);
  const observer = new Astronomy.Observer(lat, lon, elevationM);

  // 1. Sidereal time & J2000 -> World Horizontal (X=East, Y=Up, Z=South) rotation matrix
  const gastHours = Astronomy.SiderealTime(_scratchDate);
  const lstHours = (((gastHours + lon / 15) % 24) + 24) % 24;

  // astronomy-engine RotationMatrix stores rot[col][row] (see RotateVector)
  // HOR basis: hor.x = North, hor.y = West, hor.z = Zenith
  // Three.js World basis: world.x = East (-hor.y), world.y = Up (+hor.z), world.z = South (-hor.x)
  const rotEqjHor = Astronomy.Rotation_EQJ_HOR(_scratchDate, observer).rot;
  const m = out.eqjToWorldMat3;
  m[0] = -rotEqjHor[0][1]; m[1] = -rotEqjHor[1][1]; m[2] = -rotEqjHor[2][1];
  m[3] =  rotEqjHor[0][2]; m[4] =  rotEqjHor[1][2]; m[5] =  rotEqjHor[2][2];
  m[6] = -rotEqjHor[0][0]; m[7] = -rotEqjHor[1][0]; m[8] = -rotEqjHor[2][0];

  // World -> IAU Galactic matrix = EQJ_GAL * transpose(EQJ_WORLD)
  const g = out.worldToGalacticMat3;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      g[r * 3 + c] =
        _eqjToGalRot[0][r] * m[c * 3 + 0] +
        _eqjToGalRot[1][r] * m[c * 3 + 1] +
        _eqjToGalRot[2][r] * m[c * 3 + 2];
    }
  }

  // 2. Real Sun ephemeris
  const eqSun = Astronomy.Equator(Astronomy.Body.Sun, _scratchDate, observer, true, true);
  const horSun = Astronomy.Horizon(_scratchDate, observer, eqSun.ra, eqSun.dec, 'normal');
  horizontalToWorldDir(horSun.azimuth, horSun.altitude, out.sunDir);
  const sunAltDeg = horSun.altitude;
  const sunExtinction = computeAtmosphericExtinction(sunAltDeg, -0.85);

  // 3. Real Moon ephemeris & phase illumination
  const eqMoon = Astronomy.Equator(Astronomy.Body.Moon, _scratchDate, observer, true, true);
  const horMoon = Astronomy.Horizon(_scratchDate, observer, eqMoon.ra, eqMoon.dec, 'normal');
  horizontalToWorldDir(horMoon.azimuth, horMoon.altitude, out.moonDir);
  const moonAltDeg = horMoon.altitude;
  const moonExtinction = computeAtmosphericExtinction(moonAltDeg, -0.75);
  const moonIllum = Astronomy.Illumination(Astronomy.Body.Moon, _scratchDate);
  const moonPhaseAngleDeg = Astronomy.MoonPhase(_scratchDate);
  const moonIllumination = clamp(moonIllum.phase_fraction, 0, 1);

  // 4. Local solar time & atmospheric palette
  const localSolarHours = utcMsToLocalSolarHours(input.dateMs, lon);
  const isMorning = horSun.azimuth < 180;
  const sinSun = out.sunDir[1];

  const isOvercast = weather === 'overcast';
  const isStorm = weather === 'rain' || weather === 'snow' || isOvercast;

  const dayWeight = smoothstep(-0.08, 0.28, sinSun);
  const twilightWeight =
    smoothstep(-0.20, 0.0, sinSun) * (1 - smoothstep(0.08, 0.36, sinSun));
  const noonWeight = smoothstep(0.20, 0.68, sinSun);

  // Subtle moonlight sky lift when a bright moon is high above the horizon
  const moonAbove = smoothstep(-2, 20, moonAltDeg);
  const moonSkyGlow = moonIllumination * moonAbove * (isStorm ? 0.25 : 1.0);

  const nightZenith: [number, number, number] = [
    0.011 + moonSkyGlow * 0.012,
    0.020 + moonSkyGlow * 0.020,
    0.056 + moonSkyGlow * 0.044,
  ];
  const nightHorizon: [number, number, number] = [
    0.036 + moonSkyGlow * 0.022,
    0.064 + moonSkyGlow * 0.036,
    0.138 + moonSkyGlow * 0.066,
  ];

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

  const dawnGlow: [number, number, number] = [1.0, 0.72, 0.42];
  const duskGlow: [number, number, number] = [1.0, 0.48, 0.18];
  const middayGlow: [number, number, number] = [1.0, 0.96, 0.88];
  let sunGlowColor = lerp3(isMorning ? dawnGlow : duskGlow, middayGlow, noonWeight);

  const stormFactor = weather === 'rain' ? 0.78 : weather === 'snow' ? 0.72 : isOvercast ? 0.65 : 0;
  if (stormFactor > 0) {
    const stormZenith: [number, number, number] = lerp3([0.04, 0.055, 0.09], [0.42, 0.49, 0.55], dayWeight);
    const stormHorizon: [number, number, number] = lerp3([0.07, 0.09, 0.14], [0.56, 0.62, 0.67], dayWeight);
    skyZenith = lerp3(skyZenith, stormZenith, stormFactor);
    skyHorizon = lerp3(skyHorizon, stormHorizon, stormFactor);
    sunGlowColor = lerp3(sunGlowColor, stormHorizon, stormFactor * 0.8);
  }

  // 5. Directional key light: real Sun when above horizon, real Moon when up at night, soft night airglow fill otherwise
  const isNight = sunAltDeg < -3.0;
  let lightDir: [number, number, number] = [out.sunDir[0], out.sunDir[1], out.sunDir[2]];
  if (isNight) {
    if (moonAltDeg > 4 && moonIllumination > 0.08) {
      lightDir[0] = out.moonDir[0];
      lightDir[1] = Math.max(out.moonDir[1], 0.14);
      lightDir[2] = out.moonDir[2];
    } else {
      // Gentle elevated night-sky zenith/opposite relief when moon is down or new
      const mx = -out.sunDir[0] * 0.45;
      const my = 0.52;
      const mz = -0.35;
      const mLen = Math.hypot(mx, my, mz) || 1;
      lightDir = [mx / mLen, my / mLen, mz / mLen];
    }
  } else if (out.sunDir[1] < 0.10) {
    const lx = out.sunDir[0];
    const ly = 0.10;
    const lz = out.sunDir[2];
    const lLen = Math.hypot(lx, ly, lz) || 1;
    lightDir = [lx / lLen, ly / lLen, lz / lLen];
  }

  const moonColor: [number, number, number] = [0.52, 0.66, 0.94];
  const goldenSunColor: [number, number, number] = isMorning ? [1.0, 0.78, 0.52] : [1.0, 0.60, 0.34];
  const noonSunColor: [number, number, number] = [1.0, 0.96, 0.89];

  let sunLightColor = lerp3(goldenSunColor, noonSunColor, noonWeight);
  if (isNight) {
    sunLightColor = moonColor;
  } else if (twilightWeight > 0.20) {
    sunLightColor = lerp3(goldenSunColor, sunLightColor, smoothstep(0.0, 0.24, sinSun));
  }
  if (stormFactor > 0) {
    sunLightColor = lerp3(sunLightColor, [0.82, 0.88, 0.94], stormFactor * 0.65);
  }

  const dayLightIntensity = lerp(1.08, 1.72, smoothstep(0.0, 0.42, sinSun));
  const nightLightIntensity = lerp(0.24, 0.68, moonIllumination * moonAbove);
  let sunLightIntensity = isNight
    ? nightLightIntensity
    : lerp(nightLightIntensity, dayLightIntensity, smoothstep(-0.04, 0.08, sinSun));
  if (stormFactor > 0) {
    sunLightIntensity *= 1 - stormFactor * 0.48;
  }

  const hemiSkyDay: [number, number, number] = lerp3(
    isMorning ? [0.98, 0.80, 0.68] : [0.96, 0.70, 0.56],
    [0.82, 0.91, 1.0],
    noonWeight
  );
  const hemiSkyNight: [number, number, number] = [
    0.16 + moonSkyGlow * 0.12,
    0.24 + moonSkyGlow * 0.16,
    0.44 + moonSkyGlow * 0.22,
  ];
  let hemiSkyColor = lerp3(hemiSkyNight, hemiSkyDay, dayWeight);

  const hemiGroundDay: [number, number, number] = lerp3([0.44, 0.35, 0.28], [0.40, 0.46, 0.34], noonWeight);
  const hemiGroundNight: [number, number, number] = [
    0.06 + moonSkyGlow * 0.05,
    0.08 + moonSkyGlow * 0.06,
    0.10 + moonSkyGlow * 0.06,
  ];
  let hemiGroundColor = lerp3(hemiGroundNight, hemiGroundDay, dayWeight);

  if (stormFactor > 0) {
    hemiSkyColor = lerp3(hemiSkyColor, [0.68, 0.74, 0.80], stormFactor * 0.55);
    hemiGroundColor = lerp3(hemiGroundColor, [0.32, 0.36, 0.33], stormFactor * 0.45);
  }

  const hemiIntensity = (lerp(0.48 + moonSkyGlow * 0.16, 1.12, dayWeight) + twilightWeight * 0.26) * (isStorm ? 1.05 : 1.0);
  const sunDiscIntensity = isStorm ? 0.08 * sunExtinction : sunExtinction;

  const fogColor = lerp3(skyHorizon, sunGlowColor, twilightWeight * (isStorm ? 0.05 : 0.24));
  const fogDensity = isStorm
    ? weather === 'snow'
      ? 0.00038
      : 0.00034
    : lerp(0.00017, 0.00013, noonWeight);

  const exposure = lerp(0.96 + moonSkyGlow * 0.08, 1.12, dayWeight) + twilightWeight * 0.12;

  // 6. Night-sky visibility for Stars & Milky Way (respects astronomical twilight, weather & bright moon washout)
  const astronomicalDarkness = smoothstep(-2.0, -15.5, sunAltDeg);
  const clearSkyFactor = clamp(1 - stormFactor * 1.18, 0, 1);
  const starVisibility = clamp(astronomicalDarkness * clearSkyFactor * (1 - moonSkyGlow * 0.28), 0, 1);
  const milkyWayDarkness = smoothstep(-6.0, -17.5, sunAltDeg);
  const milkyWayVisibility = clamp(milkyWayDarkness * clearSkyFactor * (1 - moonSkyGlow * 0.62), 0, 1);

  out.dateMs = input.dateMs;
  out.timeHours = localSolarHours;
  out.gastHours = gastHours;
  out.lstHours = lstHours;
  out.sunAzimuthDeg = horSun.azimuth;
  out.sunElevationDeg = sunAltDeg;
  out.sunExtinction = sunExtinction;
  out.lightDir = lightDir;
  out.moonAzimuthDeg = horMoon.azimuth;
  out.moonElevationDeg = moonAltDeg;
  out.moonExtinction = moonExtinction;
  out.moonIllumination = moonIllumination;
  out.moonPhaseAngleDeg = moonPhaseAngleDeg;
  out.moonPhaseName = getMoonPhaseName(moonPhaseAngleDeg);
  out.skyZenith = skyZenith;
  out.skyHorizon = skyHorizon;
  out.sunGlowColor = sunGlowColor;
  out.sunDiscIntensity = sunDiscIntensity;
  out.sunLightColor = sunLightColor;
  out.sunLightIntensity = sunLightIntensity;
  out.hemiSkyColor = hemiSkyColor;
  out.hemiGroundColor = hemiGroundColor;
  out.hemiIntensity = hemiIntensity;
  out.fogColor = fogColor;
  out.fogDensity = fogDensity;
  out.exposure = exposure;
  out.isNight = isNight;
  out.starVisibility = starVisibility;
  out.milkyWayVisibility = milkyWayVisibility;

  return out;
}
