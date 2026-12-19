import * as Astronomy from 'astronomy-engine';
import { clamp } from './math';

export type QualityPresetId = 'potato' | 'balanced' | 'high';
export type QualityMode = 'auto' | QualityPresetId;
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
    shadowFrustumRadius: 160,
    softShadows: false,
    renderScale: 0.75,
    anisotropy: 1,
    castShrubShadows: false,
    maxStars: 2600,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    description: 'Gentle atmosphere & slope shaders with crisp 1024px shadows',
    shaderQuality: 1,
    shadowsEnabled: true,
    shadowMapSize: 1024,
    shadowFrustumRadius: 340,
    softShadows: false,
    renderScale: 1.0,
    anisotropy: 2,
    castShrubShadows: false,
    maxStars: 6000,
  },
  high: {
    id: 'high',
    label: 'High',
    description: 'Micro-bump rock, leaf translucency & soft 2048px shadows',
    shaderQuality: 2,
    shadowsEnabled: true,
    shadowMapSize: 2048,
    shadowFrustumRadius: 480,
    softShadows: true,
    renderScale: 1.0,
    anisotropy: 4,
    castShrubShadows: true,
    maxStars: 7600,
  },
};

export const TIME_PRESET_HOURS: Record<TimePresetId, number> = {
  dawn: 6.5,     // 06:30
  noon: 12.75,   // 12:45
  sunset: 17.5,  // 17:30
  night: 23.0,   // 23:00
};

export interface PlanetaryAtmosphereConfig {
  /** Planetary axial tilt (obliquity) in degrees. Earth default = 23.4392911° */
  axialTiltDeg: number;
  /** Mean planetary radius in meters for elevation horizon dip. Earth = 6,371,000 m */
  planetRadiusM: number;
  /** Atmospheric density scale height in meters. Earth = 8,500 m */
  scaleHeightM: number;
  /** Sea-level zenith atmospheric optical depth. Earth = 0.14 */
  opticalDepthSeaLevel: number;
  /** Mean lunar apparent angular diameter in degrees (~0.5181°) */
  moonMeanAngularDiamDeg: number;
}

export const EARTH_PLANETARY_CONFIG: PlanetaryAtmosphereConfig = {
  axialTiltDeg: 23.4392911,
  planetRadiusM: 6_371_000,
  scaleHeightM: 8_500,
  opticalDepthSeaLevel: 0.14,
  moonMeanAngularDiamDeg: 0.5181,
};

export interface ObserverLocation {
  latitude: number;
  longitude: number;
  elevation: number;
}

export interface AstronomicalInput {
  /** UTC epoch milliseconds */
  dateMs: number;
  /** Explicit observer latitude in degrees [-85.05, 85.05] */
  latitude?: number;
  /** Alias for latitude (backwards compatibility) */
  lat?: number;
  /** Explicit observer longitude in degrees [-180, 180] */
  longitude?: number;
  /** Alias for longitude (backwards compatibility) */
  lon?: number;
  /** Explicit observer elevation above datum in meters */
  elevation?: number;
  /** Alias for elevation (backwards compatibility) */
  elevationM?: number;
  /** Explicit planetary axial tilt (obliquity) in degrees. Defaults to Earth 23.4392911° */
  axialTilt?: number;
  /** Optional planetary geometry & atmospheric overrides */
  planet?: Partial<PlanetaryAtmosphereConfig>;
  /** Optional local terrain skyline angle (deg) in the Sun azimuth direction */
  sunTerrainHorizonDeg?: number;
  /** Optional local terrain skyline angle (deg) in the Moon azimuth direction */
  moonTerrainHorizonDeg?: number;
  weather: WeatherType;
}

export interface AtmosphereState {
  dateMs: number;
  latitudeDeg: number;
  longitudeDeg: number;
  elevationM: number;
  axialTiltDeg: number;
  /** Geometric horizon dip angle (deg <= 0) due to observer elevation above planet radius */
  horizonDipDeg: number;
  /** Local mean solar hours [0, 24) computed from UTC + longitude/15 */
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
  sunExtinctionRgb: [number, number, number];
  /** 1 when Sun is unobstructed by local terrain ridge, 0 when blocked */
  sunDirectVisibility: number;
  /** Primary shadow-casting directional light vector (sun by day, moon by moonlit night) */
  lightDir: [number, number, number];
  /** Moon horizontal unit vector in Three.js world frame */
  moonDir: [number, number, number];
  /** Moon Selenographic East (screen right) unit vector in world frame */
  moonRight: [number, number, number];
  /** Moon Selenographic North (lunar north pole) unit vector in world frame */
  moonUp: [number, number, number];
  moonAzimuthDeg: number;
  moonElevationDeg: number;
  moonExtinction: number;
  moonExtinctionRgb: [number, number, number];
  /** 1 when Moon is unobstructed by local terrain ridge, 0 when blocked */
  moonDirectVisibility: number;
  /** Apparent angular diameter of the Moon in degrees (~0.49°..0.56°) */
  moonAngularDiamDeg: number;
  /** Parallactic angle of Lunar North relative to observer's local zenith (deg) */
  moonParallacticAngleDeg: number;
  /** Position angle of the Moon's sunlit bright limb relative to local zenith (deg) */
  moonBrightLimbTiltDeg: number;
  /** Moon illuminated fraction [0, 1] */
  moonIllumination: number;
  /** Ecliptic Moon phase angle in degrees [0, 360): 0=New, 90=First Qtr, 180=Full, 270=Last Qtr */
  moonPhaseAngleDeg: number;
  moonPhaseName: string;
  /** Dedicated moonlight directional color & intensity for terrain/water */
  moonLightColor: [number, number, number];
  moonLightIntensity: number;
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
  /** Ephemeris for the 5 classical naked-eye planets in world horizontal coordinates */
  planets: PlanetEphemeris[];
}

export type PlanetId = 'Mercury' | 'Venus' | 'Mars' | 'Jupiter' | 'Saturn';

export interface PlanetEphemeris {
  id: PlanetId;
  /** Unit vector in Three.js world frame (X=East, Y=Up, Z=South) */
  worldDir: [number, number, number];
  azimuthDeg: number;
  altitudeDeg: number;
  /** Apparent visual V magnitude */
  mag: number;
  /** Atmospheric RGB extinction at planet altitude */
  extinctionRgb: [number, number, number];
  /** Intrinsic linear RGB surface hue */
  color: [number, number, number];
  visible: boolean;
}

const PLANET_SPECS: ReadonlyArray<{
  id: PlanetId;
  body: Astronomy.Body;
  color: [number, number, number];
}> = [
  { id: 'Mercury', body: Astronomy.Body.Mercury, color: [0.92, 0.88, 0.82] },
  { id: 'Venus', body: Astronomy.Body.Venus, color: [1.0, 0.97, 0.90] },
  { id: 'Mars', body: Astronomy.Body.Mars, color: [1.0, 0.56, 0.34] },
  { id: 'Jupiter', body: Astronomy.Body.Jupiter, color: [1.0, 0.93, 0.80] },
  { id: 'Saturn', body: Astronomy.Body.Saturn, color: [1.0, 0.87, 0.64] },
];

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
 * Geometric horizon dip angle in degrees (<= 0) for an observer at `elevationM`
 * above a sphere of radius `planetRadiusM`.
 */
export function computeHorizonDipDeg(
  elevationM: number,
  planetRadiusM = EARTH_PLANETARY_CONFIG.planetRadiusM
): number {
  const h = Math.max(0, elevationM);
  if (h <= 0 || planetRadiusM <= 0) return 0;
  const ratio = planetRadiusM / (planetRadiusM + h);
  return -(Math.acos(clamp(ratio, -1, 1)) * 180) / Math.PI;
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
 * Converts a Three.js world direction (X=East, Y=Up, Z=South) to horizontal coordinates
 * (azimuth deg clockwise from North [0, 360), altitude deg [-90, 90]).
 */
export function worldDirToHorizontal(dir: readonly [number, number, number]): {
  azimuthDeg: number;
  altitudeDeg: number;
} {
  const len = Math.hypot(dir[0], dir[1], dir[2]) || 1;
  const x = dir[0] / len;
  const y = clamp(dir[1] / len, -1, 1);
  const z = dir[2] / len;
  const altitudeDeg = (Math.asin(y) * 180) / Math.PI;
  const azimuthDeg = (((Math.atan2(x, -z) * 180) / Math.PI) + 360) % 360;
  return { azimuthDeg, altitudeDeg };
}

/**
 * Kasten-Young atmospheric airmass relative to sea-level zenith, attenuated by observer elevation.
 */
export function computeAtmosphericAirmass(
  altitudeDeg: number,
  elevationM = 0,
  scaleHeightM = EARTH_PLANETARY_CONFIG.scaleHeightM
): number {
  const clampedAlt = Math.max(0.15, altitudeDeg);
  const sinAlt = Math.sin((clampedAlt * Math.PI) / 180);
  const airmass = 1 / (sinAlt + 0.50572 * Math.pow(clampedAlt + 6.07995, -1.6364));
  const pressureScale = Math.exp(-Math.max(0, elevationM) / Math.max(500, scaleHeightM));
  return airmass * pressureScale;
}

/**
 * Kasten-Young scalar atmospheric transmission factor [0, 1] for altitude in degrees.
 * Returns 0 strictly below horizon threshold (-0.75° for refracted solar/lunar limb or 0° for stars).
 */
export function computeAtmosphericExtinction(
  altitudeDeg: number,
  minHorizonDeg = -0.75,
  elevationM = 0,
  scaleHeightM = EARTH_PLANETARY_CONFIG.scaleHeightM,
  opticalDepthSeaLevel = EARTH_PLANETARY_CONFIG.opticalDepthSeaLevel
): number {
  if (altitudeDeg <= minHorizonDeg) return 0;
  const horizonFade = smoothstep(minHorizonDeg, minHorizonDeg + 2.2, altitudeDeg);
  const airmass = computeAtmosphericAirmass(altitudeDeg - Math.min(0, minHorizonDeg) * 0.4, elevationM, scaleHeightM);
  const pressureScale = Math.exp(-Math.max(0, elevationM) / Math.max(500, scaleHeightM));
  const transmission = Math.exp(-opticalDepthSeaLevel * Math.max(0, airmass - pressureScale));
  return clamp(horizonFade * transmission, 0, 1);
}

/**
 * Wavelength-dependent Rayleigh + aerosol RGB atmospheric transmission [0, 1]^3.
 * Produces natural amber/orange reddening near 0° altitude while preserving crisp white near zenith.
 */
export function computeAtmosphericExtinctionRgb(
  altitudeDeg: number,
  minHorizonDeg = -0.75,
  elevationM = 0,
  scaleHeightM = EARTH_PLANETARY_CONFIG.scaleHeightM,
  opticalDepthSeaLevel = EARTH_PLANETARY_CONFIG.opticalDepthSeaLevel,
  out: [number, number, number] = [0, 0, 0]
): [number, number, number] {
  if (altitudeDeg <= minHorizonDeg) {
    out[0] = 0;
    out[1] = 0;
    out[2] = 0;
    return out;
  }
  const horizonFade = smoothstep(minHorizonDeg, minHorizonDeg + 2.2, altitudeDeg);
  const airmass = computeAtmosphericAirmass(altitudeDeg - Math.min(0, minHorizonDeg) * 0.4, elevationM, scaleHeightM);
  const pressureScale = Math.exp(-Math.max(0, elevationM) / Math.max(500, scaleHeightM));
  const excessAirmass = Math.max(0, airmass - pressureScale);
  const scale = opticalDepthSeaLevel / EARTH_PLANETARY_CONFIG.opticalDepthSeaLevel;

  // Effective optical depths (Red 650nm, Green 540nm, Blue 450nm)
  const tauR = 0.082 * scale;
  const tauG = 0.148 * scale;
  const tauB = 0.275 * scale;

  out[0] = clamp(horizonFade * Math.exp(-tauR * excessAirmass), 0, 1);
  out[1] = clamp(horizonFade * Math.exp(-tauG * excessAirmass), 0, 1);
  out[2] = clamp(horizonFade * Math.exp(-tauB * excessAirmass), 0, 1);
  return out;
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

/**
 * Builds a row-major 3x3 matrix mapping planetary equatorial unit vectors
 * (X=vernal equinox, Y=+90° East, Z=planetary north pole) to Three.js world horizontal
 * basis (X=East, Y=Up, Z=South) for any observer latitude and local sidereal time.
 */
export function equatorialToWorldMat3(
  latitudeDeg: number,
  lstHours: number,
  out: [number, number, number, number, number, number, number, number, number] = [1, 0, 0, 0, 1, 0, 0, 0, 1]
): [number, number, number, number, number, number, number, number, number] {
  const latRad = (latitudeDeg * Math.PI) / 180;
  const lstRad = (lstHours * Math.PI) / 12;
  const sp = Math.sin(latRad);
  const cp = Math.cos(latRad);
  const sl = Math.sin(lstRad);
  const cl = Math.cos(lstRad);

  // World X = East
  out[0] = -sl;
  out[1] = cl;
  out[2] = 0;
  // World Y = Up
  out[3] = cp * cl;
  out[4] = cp * sl;
  out[5] = sp;
  // World Z = South
  out[6] = sp * cl;
  out[7] = sp * sl;
  out[8] = -cp;
  return out;
}

/**
 * Computes orthonormal sky-plane basis (moonRight = Selenographic East, moonUp = Lunar North)
 * and parallactic / bright-limb tilt angles relative to the observer's local zenith.
 */
export function computeLunarSkyOrientation(
  moonDir: readonly [number, number, number],
  moonNorthWorld: readonly [number, number, number],
  sunDir: readonly [number, number, number],
  outRight: [number, number, number] = [1, 0, 0],
  outUp: [number, number, number] = [0, 1, 0]
): { parallacticAngleDeg: number; brightLimbTiltDeg: number } {
  const mx = moonDir[0];
  const my = moonDir[1];
  const mz = moonDir[2];

  // Local zenith projected perpendicular to moonDir
  let zx = -mx * my;
  let zy = 1 - my * my;
  let zz = -mz * my;
  let zLen = Math.hypot(zx, zy, zz);
  if (zLen < 1e-5) {
    zx = 0;
    zy = 0;
    zz = -1;
    zLen = 1;
  }
  zx /= zLen;
  zy /= zLen;
  zz /= zLen;

  // Local horizon right = cross(moonDir, zenithProj)
  let hrx = my * zz - mz * zy;
  let hry = mz * zx - mx * zz;
  let hrz = mx * zy - my * zx;
  const hrLen = Math.hypot(hrx, hry, hrz) || 1;
  hrx /= hrLen;
  hry /= hrLen;
  hrz /= hrLen;

  // Lunar North Pole projected onto sky plane perpendicular to moonDir
  const nDotM = moonNorthWorld[0] * mx + moonNorthWorld[1] * my + moonNorthWorld[2] * mz;
  let ux = moonNorthWorld[0] - mx * nDotM;
  let uy = moonNorthWorld[1] - my * nDotM;
  let uz = moonNorthWorld[2] - mz * nDotM;
  const uLen = Math.hypot(ux, uy, uz);
  if (uLen > 1e-5) {
    ux /= uLen;
    uy /= uLen;
    uz /= uLen;
  } else {
    ux = zx;
    uy = zy;
    uz = zz;
  }

  // Selenographic East (screen right when Lunar North is up) = cross(moonDir, moonUp)
  let rx = my * uz - mz * uy;
  let ry = mz * ux - mx * uz;
  let rz = mx * uy - my * ux;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  rx /= rLen;
  ry /= rLen;
  rz /= rLen;

  outRight[0] = rx;
  outRight[1] = ry;
  outRight[2] = rz;
  outUp[0] = ux;
  outUp[1] = uy;
  outUp[2] = uz;

  // Parallactic tilt angle of Lunar North relative to local zenith (positive clockwise toward right)
  const sinQ = ux * hrx + uy * hry + uz * hrz;
  const cosQ = ux * zx + uy * zy + uz * zz;
  const parallacticAngleDeg = (Math.atan2(sinQ, cosQ) * 180) / Math.PI;

  // Bright limb tilt angle of sunlit direction relative to local zenith
  const sunRight = sunDir[0] * hrx + sunDir[1] * hry + sunDir[2] * hrz;
  const sunUp = sunDir[0] * zx + sunDir[1] * zy + sunDir[2] * zz;
  const brightLimbTiltDeg = (Math.atan2(sunRight, sunUp) * 180) / Math.PI;

  return { parallacticAngleDeg, brightLimbTiltDeg };
}

// Precomputed constant EQJ <-> GAL & EQJ <-> ECL matrices from astronomy-engine
const _eqjToGalRot = Astronomy.Rotation_EQJ_GAL().rot;
const _eqjToEclRot = Astronomy.Rotation_EQJ_ECL().rot;
// Reusable Date object to avoid per-frame allocations inside the render loop
const _scratchDate = new Date(0);
const _scratchMoonNorthWorld: [number, number, number] = [0, 1, 0];

function mulMat3(
  a: readonly [number, number, number, number, number, number, number, number, number],
  b: readonly [number, number, number, number, number, number, number, number, number],
  out: [number, number, number, number, number, number, number, number, number]
): void {
  for (let r = 0; r < 3; r++) {
    const r3 = r * 3;
    const a0 = a[r3];
    const a1 = a[r3 + 1];
    const a2 = a[r3 + 2];
    for (let c = 0; c < 3; c++) {
      out[r3 + c] = a0 * b[c] + a1 * b[3 + c] + a2 * b[6 + c];
    }
  }
}

const _tmpEqToWorld: [number, number, number, number, number, number, number, number, number] = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const _tmpEclToEq: [number, number, number, number, number, number, number, number, number] = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const _tmpEqjToEcl: [number, number, number, number, number, number, number, number, number] = [
  _eqjToEclRot[0][0], _eqjToEclRot[1][0], _eqjToEclRot[2][0],
  _eqjToEclRot[0][1], _eqjToEclRot[1][1], _eqjToEclRot[2][1],
  _eqjToEclRot[0][2], _eqjToEclRot[1][2], _eqjToEclRot[2][2],
];
const _tmpWorldToEqjStep: [number, number, number, number, number, number, number, number, number] = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function createEmptyAtmosphereState(): AtmosphereState {
  return {
    dateMs: 0,
    latitudeDeg: 46.6535,
    longitudeDeg: 25.0293,
    elevationM: 0,
    axialTiltDeg: EARTH_PLANETARY_CONFIG.axialTiltDeg,
    horizonDipDeg: 0,
    timeHours: 12,
    gastHours: 0,
    lstHours: 0,
    sunDir: [0, 1, 0],
    sunAzimuthDeg: 180,
    sunElevationDeg: 45,
    sunExtinction: 1,
    sunExtinctionRgb: [1, 1, 1],
    sunDirectVisibility: 1,
    lightDir: [0, 1, 0],
    moonDir: [0, -1, 0],
    moonRight: [-1, 0, 0],
    moonUp: [0, 1, 0],
    moonAzimuthDeg: 0,
    moonElevationDeg: -45,
    moonExtinction: 0,
    moonExtinctionRgb: [0, 0, 0],
    moonDirectVisibility: 0,
    moonAngularDiamDeg: EARTH_PLANETARY_CONFIG.moonMeanAngularDiamDeg,
    moonParallacticAngleDeg: 0,
    moonBrightLimbTiltDeg: 0,
    moonIllumination: 0,
    moonPhaseAngleDeg: 0,
    moonPhaseName: 'New Moon',
    moonLightColor: [0.56, 0.68, 0.94],
    moonLightIntensity: 0,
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
    planets: PLANET_SPECS.map((spec) => ({
      id: spec.id,
      worldDir: [0, -1, 0],
      azimuthDeg: 0,
      altitudeDeg: -90,
      mag: 0,
      extinctionRgb: [0, 0, 0],
      color: [spec.color[0], spec.color[1], spec.color[2]],
      visible: false,
    })),
  };
}

/**
 * Computes full astronomical & atmospheric state for a given observer location, planetary tilt,
 * and UTC instant, writing directly into `out` when provided so the render loop allocates zero heap objects.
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
    input = { dateMs: utcMs, latitude: 46.6535, longitude: 0, elevation: 600, weather: legacyWeather };
    out = maybeOut ?? createEmptyAtmosphereState();
  } else {
    input = inputOrHours;
    out = (typeof weatherOrOut === 'object' && weatherOrOut !== null ? weatherOrOut : maybeOut) ?? createEmptyAtmosphereState();
  }

  const rawLat = input.latitude ?? input.lat ?? 46.6535;
  const rawLon = input.longitude ?? input.lon ?? 25.0293;
  const rawElev = input.elevation ?? input.elevationM ?? 0;

  const lat = clamp(rawLat, -89.9, 89.9);
  const lon = ((rawLon + 180) % 360 + 360) % 360 - 180;
  const elevationM = clamp(rawElev, -500, 50000);
  const weather = input.weather;

  const planetRadiusM = input.planet?.planetRadiusM ?? EARTH_PLANETARY_CONFIG.planetRadiusM;
  const scaleHeightM = input.planet?.scaleHeightM ?? EARTH_PLANETARY_CONFIG.scaleHeightM;
  const opticalDepthSeaLevel = input.planet?.opticalDepthSeaLevel ?? EARTH_PLANETARY_CONFIG.opticalDepthSeaLevel;
  const axialTiltDeg = clamp(
    input.axialTilt ?? input.planet?.axialTiltDeg ?? EARTH_PLANETARY_CONFIG.axialTiltDeg,
    -180,
    180
  );
  const isDefaultEarthTilt = Math.abs(axialTiltDeg - EARTH_PLANETARY_CONFIG.axialTiltDeg) < 1e-4;

  const horizonDipDeg = computeHorizonDipDeg(elevationM, planetRadiusM);

  _scratchDate.setTime(input.dateMs);
  const observer = new Astronomy.Observer(clamp(lat, -89.99, 89.99), lon, elevationM);

  // 1. Sidereal time & J2000 -> World Horizontal (X=East, Y=Up, Z=South) rotation matrix
  const gastHours = Astronomy.SiderealTime(_scratchDate);
  const lstHours = (((gastHours + lon / 15) % 24) + 24) % 24;

  const m = out.eqjToWorldMat3;
  if (isDefaultEarthTilt) {
    // astronomy-engine RotationMatrix stores rot[col][row]
    // HOR basis: hor.x = North, hor.y = West, hor.z = Zenith
    // Three.js World basis: world.x = East (-hor.y), world.y = Up (+hor.z), world.z = South (-hor.x)
    const rotEqjHor = Astronomy.Rotation_EQJ_HOR(_scratchDate, observer).rot;
    m[0] = -rotEqjHor[0][1]; m[1] = -rotEqjHor[1][1]; m[2] = -rotEqjHor[2][1];
    m[3] =  rotEqjHor[0][2]; m[4] =  rotEqjHor[1][2]; m[5] =  rotEqjHor[2][2];
    m[6] = -rotEqjHor[0][0]; m[7] = -rotEqjHor[1][0]; m[8] = -rotEqjHor[2][0];
  } else {
    // Explicit planetary obliquity: EQJ -> ECL -> PlanetEQ(axialTilt) -> WorldHorizontal(lat, lst)
    const epsRad = (axialTiltDeg * Math.PI) / 180;
    const ce = Math.cos(epsRad);
    const se = Math.sin(epsRad);
    _tmpEclToEq[0] = 1; _tmpEclToEq[1] = 0;  _tmpEclToEq[2] = 0;
    _tmpEclToEq[3] = 0; _tmpEclToEq[4] = ce; _tmpEclToEq[5] = -se;
    _tmpEclToEq[6] = 0; _tmpEclToEq[7] = se; _tmpEclToEq[8] = ce;

    equatorialToWorldMat3(lat, lstHours, _tmpEqToWorld);
    mulMat3(_tmpEqToWorld, _tmpEclToEq, _tmpWorldToEqjStep);
    mulMat3(_tmpWorldToEqjStep, _tmpEqjToEcl, m);
  }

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

  // 2. Sun ephemeris (exact refracted Earth Horizon or explicit axialTilt rotated GeoVector)
  let sunAzDeg: number;
  let sunAltDeg: number;
  if (isDefaultEarthTilt) {
    const eqSun = Astronomy.Equator(Astronomy.Body.Sun, _scratchDate, observer, true, true);
    const horSun = Astronomy.Horizon(_scratchDate, observer, eqSun.ra, eqSun.dec, 'normal');
    sunAzDeg = horSun.azimuth;
    sunAltDeg = horSun.altitude;
    horizontalToWorldDir(sunAzDeg, sunAltDeg, out.sunDir);
  } else {
    const sunEqj = Astronomy.GeoVector(Astronomy.Body.Sun, _scratchDate, true);
    const slen = Math.hypot(sunEqj.x, sunEqj.y, sunEqj.z) || 1;
    const sx = sunEqj.x / slen;
    const sy = sunEqj.y / slen;
    const sz = sunEqj.z / slen;
    out.sunDir[0] = m[0] * sx + m[1] * sy + m[2] * sz;
    out.sunDir[1] = m[3] * sx + m[4] * sy + m[5] * sz;
    out.sunDir[2] = m[6] * sx + m[7] * sy + m[8] * sz;
    const hor = worldDirToHorizontal(out.sunDir);
    sunAzDeg = hor.azimuthDeg;
    sunAltDeg = hor.altitudeDeg;
  }

  const sunHorizonCutoffDeg = horizonDipDeg - 0.85;
  const sunExtinction = computeAtmosphericExtinction(
    sunAltDeg,
    sunHorizonCutoffDeg,
    elevationM,
    scaleHeightM,
    opticalDepthSeaLevel
  );
  computeAtmosphericExtinctionRgb(
    sunAltDeg,
    sunHorizonCutoffDeg,
    elevationM,
    scaleHeightM,
    opticalDepthSeaLevel,
    out.sunExtinctionRgb
  );

  // Local terrain ridge occlusion for Sun
  const sunDirectVisibility =
    input.sunTerrainHorizonDeg !== undefined
      ? smoothstep(input.sunTerrainHorizonDeg - 0.6, input.sunTerrainHorizonDeg + 0.9, sunAltDeg)
      : 1;

  // 3. Moon ephemeris, apparent angular size, phase illumination & parallactic orientation
  let moonAzDeg: number;
  let moonAltDeg: number;
  if (isDefaultEarthTilt) {
    const eqMoon = Astronomy.Equator(Astronomy.Body.Moon, _scratchDate, observer, true, true);
    const horMoon = Astronomy.Horizon(_scratchDate, observer, eqMoon.ra, eqMoon.dec, 'normal');
    moonAzDeg = horMoon.azimuth;
    moonAltDeg = horMoon.altitude;
    horizontalToWorldDir(moonAzDeg, moonAltDeg, out.moonDir);
  } else {
    const moonEqj = Astronomy.GeoVector(Astronomy.Body.Moon, _scratchDate, true);
    const mlen = Math.hypot(moonEqj.x, moonEqj.y, moonEqj.z) || 1;
    const mx = moonEqj.x / mlen;
    const my = moonEqj.y / mlen;
    const mz = moonEqj.z / mlen;
    out.moonDir[0] = m[0] * mx + m[1] * my + m[2] * mz;
    out.moonDir[1] = m[3] * mx + m[4] * my + m[5] * mz;
    out.moonDir[2] = m[6] * mx + m[7] * my + m[8] * mz;
    const hor = worldDirToHorizontal(out.moonDir);
    moonAzDeg = hor.azimuthDeg;
    moonAltDeg = hor.altitudeDeg;
  }

  const moonHorizonCutoffDeg = horizonDipDeg - 0.75;
  const moonExtinction = computeAtmosphericExtinction(
    moonAltDeg,
    moonHorizonCutoffDeg,
    elevationM,
    scaleHeightM,
    opticalDepthSeaLevel
  );
  computeAtmosphericExtinctionRgb(
    moonAltDeg,
    moonHorizonCutoffDeg,
    elevationM,
    scaleHeightM,
    opticalDepthSeaLevel,
    out.moonExtinctionRgb
  );

  const moonDirectVisibility =
    input.moonTerrainHorizonDeg !== undefined
      ? smoothstep(input.moonTerrainHorizonDeg - 0.5, input.moonTerrainHorizonDeg + 0.8, moonAltDeg)
      : 1;

  const moonIllum = Astronomy.Illumination(Astronomy.Body.Moon, _scratchDate);
  const moonPhaseAngleDeg = Astronomy.MoonPhase(_scratchDate);
  const moonIllumination = clamp(moonIllum.phase_fraction, 0, 1);

  const lib = Astronomy.Libration(_scratchDate);
  const moonAngularDiamDeg = clamp(
    lib.diam_deg || input.planet?.moonMeanAngularDiamDeg || EARTH_PLANETARY_CONFIG.moonMeanAngularDiamDeg,
    0.42,
    0.62
  );

  // Transform Lunar North Pole from EQJ -> observer World frame for exact parallactic orientation
  const moonAxis = Astronomy.RotationAxis(Astronomy.Body.Moon, _scratchDate);
  const mn = moonAxis.north;
  _scratchMoonNorthWorld[0] = m[0] * mn.x + m[1] * mn.y + m[2] * mn.z;
  _scratchMoonNorthWorld[1] = m[3] * mn.x + m[4] * mn.y + m[5] * mn.z;
  _scratchMoonNorthWorld[2] = m[6] * mn.x + m[7] * mn.y + m[8] * mn.z;

  const { parallacticAngleDeg, brightLimbTiltDeg } = computeLunarSkyOrientation(
    out.moonDir,
    _scratchMoonNorthWorld,
    out.sunDir,
    out.moonRight,
    out.moonUp
  );

  // 4. Local solar time & atmospheric scattering palette (accounts for geometric horizon dip & elevation)
  const localSolarHours = utcMsToLocalSolarHours(input.dateMs, lon);
  const isMorning = sunAzDeg < 180;
  const sinSunRel = out.sunDir[1] - Math.sin((horizonDipDeg * Math.PI) / 180);

  const isOvercast = weather === 'overcast';
  const isStorm = weather === 'rain' || weather === 'snow' || isOvercast;
  const stormFactor = weather === 'rain' ? 0.78 : weather === 'snow' ? 0.72 : isOvercast ? 0.65 : 0;
  const clearSkyFactor = clamp(1 - stormFactor * 1.18, 0, 1);

  const dayWeight = smoothstep(-0.08, 0.28, sinSunRel);
  const twilightWeight =
    smoothstep(-0.26, 0.0, sinSunRel) * (1 - smoothstep(0.06, 0.34, sinSunRel));
  const noonWeight = smoothstep(0.20, 0.68, sinSunRel);

  // Lunar sky glow & atmospheric scattering near/above horizon
  const moonPhasePower = Math.pow(moonIllumination, 1.35);
  const moonHorizonScatter = smoothstep(moonHorizonCutoffDeg - 3.5, 16, moonAltDeg);
  const moonSkyGlow = moonPhasePower * moonHorizonScatter * (isStorm ? 0.22 : 1.0);

  // High altitude observer sees a slightly deeper zenith sky (less Rayleigh airmass overhead)
  const elevAirFactor = Math.exp(-Math.max(0, elevationM) / Math.max(500, scaleHeightM));

  // Calibrated in LINEAR RGB for ACES + sRGB output so night zenith stays rich dark obsidian-indigo
  // (~#040919 on moonless/quarter nights) while horizon exhibits subtle atmospheric airglow (~#0d1934)
  const nightZenith: [number, number, number] = [
    0.00024 + moonSkyGlow * 0.0014,
    0.00062 + moonSkyGlow * 0.0026,
    0.0026 + moonSkyGlow * 0.0068,
  ];
  const nightHorizon: [number, number, number] = [
    0.0017 + moonSkyGlow * 0.0042,
    0.0042 + moonSkyGlow * 0.0082,
    0.0155 + moonSkyGlow * 0.022,
  ];

  // Deep civil -> nautical twilight progression as Sun sits below or near horizon
  const civilGlow = smoothstep(-0.22, -0.02, sinSunRel);
  const twilightZenith: [number, number, number] = lerp3(
    [0.035, 0.055, 0.14],
    isMorning ? [0.22, 0.38, 0.68] : [0.16, 0.20, 0.46],
    civilGlow
  );
  const twilightHorizon: [number, number, number] = lerp3(
    isMorning ? [0.36, 0.24, 0.34] : [0.34, 0.18, 0.26],
    isMorning ? [1.0, 0.64, 0.42] : [1.0, 0.44, 0.20],
    civilGlow
  );

  const dayZenith: [number, number, number] = [
    lerp(0.14, 0.22, elevAirFactor),
    lerp(0.36, 0.47, elevAirFactor),
    lerp(0.76, 0.82, elevAirFactor),
  ];
  const dayHorizon: [number, number, number] = [
    lerp(0.54, 0.64, elevAirFactor),
    lerp(0.70, 0.78, elevAirFactor),
    lerp(0.86, 0.90, elevAirFactor),
  ];

  let skyZenith = lerp3(nightZenith, dayZenith, dayWeight);
  let skyHorizon = lerp3(nightHorizon, dayHorizon, dayWeight);

  skyZenith = lerp3(skyZenith, twilightZenith, twilightWeight * 0.85);
  skyHorizon = lerp3(skyHorizon, twilightHorizon, twilightWeight * 0.96);

  const dawnGlow: [number, number, number] = [1.0, 0.72, 0.42];
  const duskGlow: [number, number, number] = [1.0, 0.48, 0.18];
  const middayGlow: [number, number, number] = [1.0, 0.96, 0.88];
  let sunGlowColor = lerp3(isMorning ? dawnGlow : duskGlow, middayGlow, noonWeight);

  if (stormFactor > 0) {
    const stormZenith: [number, number, number] = lerp3([0.025, 0.035, 0.055], [0.42, 0.49, 0.55], dayWeight);
    const stormHorizon: [number, number, number] = lerp3([0.045, 0.06, 0.095], [0.56, 0.62, 0.67], dayWeight);
    skyZenith = lerp3(skyZenith, stormZenith, stormFactor);
    skyHorizon = lerp3(skyHorizon, stormHorizon, stormFactor);
    sunGlowColor = lerp3(sunGlowColor, stormHorizon, stormFactor * 0.8);
  }

  // 5. Directional key light & Moonlight illumination
  // Moonlight scales realistically with phase (non-linear opposition surge), altitude extinction,
  // terrain ridge occlusion, and weather — dropping to 0 on a New Moon or moonless night so shadows stay dark!
  const moonAboveFactor = smoothstep(moonHorizonCutoffDeg, 16, moonAltDeg);
  const moonLightFactor =
    moonPhasePower *
    moonAboveFactor *
    (0.35 + 0.65 * moonExtinction) *
    moonDirectVisibility *
    (1 - stormFactor * 0.75);

  // Subtle reddening of moonlight near 0° horizon via moonExtinctionRgb
  const rExt = out.moonExtinctionRgb[0];
  const gExt = out.moonExtinctionRgb[1];
  const bExt = out.moonExtinctionRgb[2];
  const extMax = Math.max(rExt, gExt, bExt, 1e-4);
  const moonWarmth = 1 - smoothstep(0, 18, moonAltDeg);
  const moonLightColor: [number, number, number] = [
    lerp(0.58, 0.94 * (rExt / extMax), moonWarmth * 0.75),
    lerp(0.70, 0.74 * (gExt / extMax), moonWarmth * 0.75),
    lerp(0.96, 0.56 * (bExt / extMax), moonWarmth * 0.75),
  ];
  const moonLightIntensity = clamp(moonLightFactor * 0.48, 0, 0.52);

  const isNight = sunAltDeg < horizonDipDeg - 3.0;
  let lightDir: [number, number, number] = [out.sunDir[0], out.sunDir[1], out.sunDir[2]];
  if (isNight) {
    if (moonAltDeg > horizonDipDeg && moonLightIntensity > 0.015) {
      lightDir[0] = out.moonDir[0];
      lightDir[1] = Math.max(out.moonDir[1], 0.14);
      lightDir[2] = out.moonDir[2];
      const lLen = Math.hypot(lightDir[0], lightDir[1], lightDir[2]) || 1;
      lightDir[0] /= lLen;
      lightDir[1] /= lLen;
      lightDir[2] /= lLen;
    } else {
      // Moonless / New Moon: align harmlessly upward with zero intensity
      lightDir = [0, 1, 0];
    }
  } else if (out.sunDir[1] < 0.10) {
    const lx = out.sunDir[0];
    const ly = 0.10;
    const lz = out.sunDir[2];
    const lLen = Math.hypot(lx, ly, lz) || 1;
    lightDir = [lx / lLen, ly / lLen, lz / lLen];
  }

  const goldenSunColor: [number, number, number] = isMorning ? [1.0, 0.78, 0.52] : [1.0, 0.60, 0.34];
  const noonSunColor: [number, number, number] = [1.0, 0.96, 0.89];

  let sunLightColor = lerp3(goldenSunColor, noonSunColor, noonWeight);
  if (isNight) {
    sunLightColor = moonLightColor;
  } else if (twilightWeight > 0.20) {
    sunLightColor = lerp3(goldenSunColor, sunLightColor, smoothstep(0.0, 0.24, sinSunRel));
  }
  if (stormFactor > 0) {
    sunLightColor = lerp3(sunLightColor, [0.82, 0.88, 0.94], stormFactor * 0.65);
  }

  // Sun direct intensity respects both atmospheric extinction and local mountain ridge occlusion
  const dayLightIntensity =
    lerp(0.85, 1.72, smoothstep(0.0, 0.42, sinSunRel)) * (0.12 + 0.88 * sunDirectVisibility);
  let sunLightIntensity = isNight
    ? moonLightIntensity
    : lerp(moonLightIntensity, dayLightIntensity, smoothstep(-0.04, 0.08, sinSunRel));
  if (stormFactor > 0) {
    sunLightIntensity *= 1 - stormFactor * 0.48;
  }

  // Hemisphere sky & ground fill: pitch-dark unlit shadows on New Moon nights, gently lifted by bright Moon
  const hemiSkyDay: [number, number, number] = lerp3(
    isMorning ? [0.98, 0.80, 0.68] : [0.96, 0.70, 0.56],
    [0.82, 0.91, 1.0],
    noonWeight
  );
  const hemiSkyNight: [number, number, number] = [
    0.018 + moonSkyGlow * 0.14,
    0.032 + moonSkyGlow * 0.20,
    0.078 + moonSkyGlow * 0.34,
  ];
  let hemiSkyColor = lerp3(hemiSkyNight, hemiSkyDay, dayWeight);

  const hemiGroundDay: [number, number, number] = lerp3([0.44, 0.35, 0.28], [0.40, 0.46, 0.34], noonWeight);
  const hemiGroundNight: [number, number, number] = [
    0.005 + moonSkyGlow * 0.042,
    0.007 + moonSkyGlow * 0.056,
    0.012 + moonSkyGlow * 0.072,
  ];
  let hemiGroundColor = lerp3(hemiGroundNight, hemiGroundDay, dayWeight);

  if (stormFactor > 0) {
    hemiSkyColor = lerp3(hemiSkyColor, [0.68, 0.74, 0.80], stormFactor * 0.55);
    hemiGroundColor = lerp3(hemiGroundColor, [0.32, 0.36, 0.33], stormFactor * 0.45);
  }

  const hemiIntensity =
    (lerp(0.068 + moonSkyGlow * 0.26, 1.12, dayWeight) + twilightWeight * 0.26) * (isStorm ? 1.05 : 1.0);
  const sunDiscIntensity = isStorm ? 0.08 * sunExtinction * sunDirectVisibility : sunExtinction * sunDirectVisibility;

  const fogColor = lerp3(skyHorizon, sunGlowColor, twilightWeight * (isStorm ? 0.05 : 0.24));
  const fogDensity = isStorm
    ? weather === 'snow'
      ? 0.00038
      : 0.00034
    : lerp(0.00017, 0.00013, noonWeight) * (0.45 + 0.55 * elevAirFactor);

  const exposure = lerp(0.96 + moonSkyGlow * 0.08, 1.12, dayWeight) + twilightWeight * 0.12;

  // 6. Night-sky visibility for Stars, Planets & Milky Way (respects astronomical twilight, weather & lunar glare)
  const sunRelHorizonDeg = sunAltDeg - horizonDipDeg;
  const astronomicalDarkness = smoothstep(-2.0, -14.5, sunRelHorizonDeg);
  const starVisibility = clamp(astronomicalDarkness * clearSkyFactor * (1 - moonSkyGlow * 0.22), 0, 1);
  const milkyWayDarkness = smoothstep(-5.5, -16.0, sunRelHorizonDeg);
  const milkyWayVisibility = clamp(milkyWayDarkness * clearSkyFactor * (1 - moonSkyGlow * 0.42), 0, 1);

  // 7. Naked-eye Planets (Mercury, Venus, Mars, Jupiter, Saturn) in observer horizontal coordinates
  const planetHorizonCutoffDeg = horizonDipDeg - 0.3;
  for (let i = 0; i < PLANET_SPECS.length; i++) {
    const spec = PLANET_SPECS[i];
    const pOut = out.planets[i];
    let pAz: number;
    let pAlt: number;
    if (isDefaultEarthTilt) {
      const eqP = Astronomy.Equator(spec.body, _scratchDate, observer, true, true);
      const horP = Astronomy.Horizon(_scratchDate, observer, eqP.ra, eqP.dec, 'normal');
      pAz = horP.azimuth;
      pAlt = horP.altitude;
      horizontalToWorldDir(pAz, pAlt, pOut.worldDir);
    } else {
      const vec = Astronomy.GeoVector(spec.body, _scratchDate, true);
      const vLen = Math.hypot(vec.x, vec.y, vec.z) || 1;
      const vx = vec.x / vLen;
      const vy = vec.y / vLen;
      const vz = vec.z / vLen;
      pOut.worldDir[0] = m[0] * vx + m[1] * vy + m[2] * vz;
      pOut.worldDir[1] = m[3] * vx + m[4] * vy + m[5] * vz;
      pOut.worldDir[2] = m[6] * vx + m[7] * vy + m[8] * vz;
      const hor = worldDirToHorizontal(pOut.worldDir);
      pAz = hor.azimuthDeg;
      pAlt = hor.altitudeDeg;
    }
    const pIllum = Astronomy.Illumination(spec.body, _scratchDate);
    pOut.azimuthDeg = pAz;
    pOut.altitudeDeg = pAlt;
    pOut.mag = pIllum.mag;
    computeAtmosphericExtinctionRgb(
      pAlt,
      planetHorizonCutoffDeg,
      elevationM,
      scaleHeightM,
      opticalDepthSeaLevel,
      pOut.extinctionRgb
    );
    pOut.visible = pAlt > planetHorizonCutoffDeg && clearSkyFactor > 0.05;
  }

  out.dateMs = input.dateMs;
  out.latitudeDeg = lat;
  out.longitudeDeg = lon;
  out.elevationM = elevationM;
  out.axialTiltDeg = axialTiltDeg;
  out.horizonDipDeg = horizonDipDeg;
  out.timeHours = localSolarHours;
  out.gastHours = gastHours;
  out.lstHours = lstHours;
  out.sunAzimuthDeg = sunAzDeg;
  out.sunElevationDeg = sunAltDeg;
  out.sunExtinction = sunExtinction;
  out.sunDirectVisibility = sunDirectVisibility;
  out.lightDir = lightDir;
  out.moonAzimuthDeg = moonAzDeg;
  out.moonElevationDeg = moonAltDeg;
  out.moonExtinction = moonExtinction;
  out.moonDirectVisibility = moonDirectVisibility;
  out.moonAngularDiamDeg = moonAngularDiamDeg;
  out.moonParallacticAngleDeg = parallacticAngleDeg;
  out.moonBrightLimbTiltDeg = brightLimbTiltDeg;
  out.moonIllumination = moonIllumination;
  out.moonPhaseAngleDeg = moonPhaseAngleDeg;
  out.moonPhaseName = getMoonPhaseName(moonPhaseAngleDeg);
  out.moonLightColor = moonLightColor;
  out.moonLightIntensity = moonLightIntensity;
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

// ============================================================================
// Volumetric & Layered Cloud Architecture (Mountain-Aware, Sun/Moon-Lit)
// ============================================================================

export type CloudRegimeId =
  | 'cumulus'
  | 'stratocumulus'
  | 'alpine_sea'
  | 'overcast_storm'
  | 'cirrus_fair';

export type CloudQualityId = 'low' | 'balanced' | 'high';

export interface CloudQualityConfig {
  id: CloudQualityId;
  label: string;
  description: string;
  resolutionScale: number;
  maxSteps: number;
  lightSteps: number;
  detailStrength: number;
  godRaysEnabled: boolean;
  shadowMapRes: number;
  shadowSteps: number;
}

export const CLOUD_QUALITY_PRESETS: Record<CloudQualityId, CloudQualityConfig> = {
  low: {
    id: 'low',
    label: 'Low',
    description: '0.35x volumetric buffer, 32 ray steps (fastest FPS)',
    resolutionScale: 0.35,
    maxSteps: 32,
    lightSteps: 3,
    detailStrength: 0.55,
    godRaysEnabled: false,
    shadowMapRes: 192,
    shadowSteps: 5,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    description: '0.50x depth-aware bilateral buffer, 48 ray steps + god rays',
    resolutionScale: 0.5,
    maxSteps: 48,
    lightSteps: 4,
    detailStrength: 0.9,
    godRaysEnabled: true,
    shadowMapRes: 320,
    shadowSteps: 6,
  },
  high: {
    id: 'high',
    label: 'High',
    description: '0.70x crisp volumetric buffer, 68 ray steps & full erosion',
    resolutionScale: 0.7,
    maxSteps: 68,
    lightSteps: 6,
    detailStrength: 1.0,
    godRaysEnabled: true,
    shadowMapRes: 448,
    shadowSteps: 8,
  },
};

export interface CloudRegimePreset {
  id: CloudRegimeId;
  label: string;
  description: string;
  defaultCoverage: number;
  thicknessM: number;
  densityMult: number;
  towerBias: number;
  anvilSpread: number;
  cirrusAmount: number;
  cloudTypeRatio: number;
}

export const CLOUD_REGIME_PRESETS: Record<CloudRegimeId, CloudRegimePreset> = {
  cumulus: {
    id: 'cumulus',
    label: 'Cumulus',
    description: 'Billowing convective cauliflower towers with sunlit crests',
    defaultCoverage: 0.46,
    thicknessM: 1220,
    densityMult: 1.0,
    towerBias: 0.85,
    anvilSpread: 0.34,
    cirrusAmount: 0.32,
    cloudTypeRatio: 0.82,
  },
  stratocumulus: {
    id: 'stratocumulus',
    label: 'Broken Deck',
    description: 'Continuous rolling cloud sheets with dappled sunbeam breaks',
    defaultCoverage: 0.58,
    thicknessM: 760,
    densityMult: 0.92,
    towerBias: 0.42,
    anvilSpread: 0.56,
    cirrusAmount: 0.38,
    cloudTypeRatio: 0.44,
  },
  alpine_sea: {
    id: 'alpine_sea',
    label: 'Cloud Sea',
    description: 'Alpine valley inversion deck weaving around mountain summits',
    defaultCoverage: 0.68,
    thicknessM: 560,
    densityMult: 1.15,
    towerBias: 0.28,
    anvilSpread: 0.72,
    cirrusAmount: 0.28,
    cloudTypeRatio: 0.22,
  },
  overcast_storm: {
    id: 'overcast_storm',
    label: 'Storm Deck',
    description: 'Deep dark-bellied convective decks with dramatic silver rims',
    defaultCoverage: 0.82,
    thicknessM: 1450,
    densityMult: 1.32,
    towerBias: 0.68,
    anvilSpread: 0.76,
    cirrusAmount: 0.18,
    cloudTypeRatio: 0.56,
  },
  cirrus_fair: {
    id: 'cirrus_fair',
    label: 'High Cirrus',
    description: 'Wind-sheared upper-troposphere ice wisps with sparse fair cumulus',
    defaultCoverage: 0.22,
    thicknessM: 720,
    densityMult: 0.76,
    towerBias: 0.52,
    anvilSpread: 0.24,
    cirrusAmount: 0.92,
    cloudTypeRatio: 0.75,
  },
};

export interface CloudUserSettings {
  regime: CloudRegimeId;
  coverage: number;
  altitudeOffsetM: number;
  windSpeedMps: number;
  windDirDeg: number;
  evolutionSpeed: number;
  godRaysEnabled: boolean;
  quality: CloudQualityId;
}

export interface CloudLayerBoundsInput {
  terrainMinM: number;
  terrainMeanM: number;
  terrainMaxM: number;
  regime: CloudRegimeId;
  altitudeOffsetM: number;
}

export interface CloudLayerBounds {
  cloudBaseY: number;
  cloudTopY: number;
  cirrusBaseY: number;
  thicknessM: number;
}

/**
 * Derives terrain-calibrated cloud base, cloud top, and high-altitude cirrus altitudes
 * from loaded DEM elevation bounds so decks hover naturally above valleys and weave
 * around tall mountain ridges/summits.
 */
export function computeCloudLayerBounds(input: CloudLayerBoundsInput): CloudLayerBounds {
  const minM = Number.isFinite(input.terrainMinM) ? input.terrainMinM : 0;
  const maxM = Math.max(minM, Number.isFinite(input.terrainMaxM) ? input.terrainMaxM : minM + 100);
  const meanM = clamp(
    Number.isFinite(input.terrainMeanM) ? input.terrainMeanM : (minM + maxM) * 0.5,
    minM,
    maxM
  );
  const relief = Math.max(0, maxM - minM);
  const preset = CLOUD_REGIME_PRESETS[input.regime];
  const offsetM = clamp(input.altitudeOffsetM, -1500, 3000);

  let baseY: number;
  let thicknessM = preset.thicknessM;

  if (input.regime === 'alpine_sea') {
    if (relief >= 180) {
      // Nestles in mid-mountain valleys so tallest summits rise above the cloud sea
      baseY = minM + Math.max(70, relief * 0.24);
      const targetTop = maxM - Math.min(110, relief * 0.20);
      thicknessM = clamp(targetTop - baseY, 260, preset.thicknessM);
    } else {
      baseY = meanM + 150;
      thicknessM = preset.thicknessM * 0.8;
    }
  } else if (relief >= 280) {
    // High-relief alpine/canyon terrain: clouds intersect/hover near upper mountain ridges
    const ridgeBase = lerp(meanM + 260, maxM - 110, 0.42);
    baseY = Math.max(minM + 220, ridgeBase);
  } else {
    // Gentle hills / lowlands: crisp altitude clearance for towering upward & fly-through views
    const clearOffset = input.regime === 'overcast_storm' ? 320 : 460;
    baseY = maxM + clearOffset;
  }

  const cloudBaseY = Math.max(-350, baseY + offsetM);
  const cloudTopY = cloudBaseY + thicknessM;
  const cirrusBaseY = Math.max(cloudTopY + 1350, maxM + 2200 + Math.max(0, offsetM * 0.35));

  return {
    cloudBaseY,
    cloudTopY,
    cirrusBaseY,
    thicknessM,
  };
}

export interface CloudWindVector {
  vx: number;
  vz: number;
  shearX: number;
  shearZ: number;
  cirrusVx: number;
  cirrusVz: number;
}

/**
 * Computes horizontal cloud advection velocity (m/s), vertical altitude wind shear (m),
 * and faster upper-troposphere ice-crystal cirrus jet drift.
 */
export function computeCloudWindVector(windSpeedMps: number, windDirDeg: number): CloudWindVector {
  const speed = clamp(windSpeedMps, 0, 80);
  const rad = (windDirDeg * Math.PI) / 180;
  const nx = Math.sin(rad);
  const nz = -Math.cos(rad);
  return {
    vx: nx * speed,
    vz: nz * speed,
    shearX: nx * speed * 14.0,
    shearZ: nz * speed * 14.0,
    // Cirrus sits in the upper jet stream: faster with subtle Coriolis directional veer
    cirrusVx: nx * speed * 2.15 + nz * speed * 0.35,
    cirrusVz: nz * speed * 2.15 - nx * speed * 0.35,
  };
}

export interface CloudLightingState {
  primaryLightDir: [number, number, number];
  primaryLightColor: [number, number, number];
  primaryLightIntensity: number;
  ambientSkyColor: [number, number, number];
  ambientGroundColor: [number, number, number];
  horizonHazeColor: [number, number, number];
  cirrusColor: [number, number, number];
  godRayStrength: number;
  groundShadowStrength: number;
}

/**
 * Derives physically motivated linear-HDR cloud illumination from `AtmosphereState`:
 * - Warm golden/crimson rims & deep scatter during sunrise/sunset
 * - Crisp white-silver sunlit turrets at midday
 * - Subtle phase- and elevation-scaled moonlight on bright nights; near-zero dark silhouettes on New Moon
 */
export function computeCloudLightingState(
  atm: AtmosphereState,
  godRaysEnabled: boolean
): CloudLightingState {
  const sunRelHorizon = atm.sunElevationDeg - atm.horizonDipDeg;
  const dayFactor = smoothstep(-5.5, 10.0, sunRelHorizon);
  const twilightBand =
    smoothstep(-9.0, -0.5, sunRelHorizon) * (1.0 - smoothstep(4.0, 22.0, sunRelHorizon));

  // Primary cloud light blends smoothly from Sun (day/twilight) to Moon (night)
  const useSun = sunRelHorizon > -4.0;
  const primaryLightDir: [number, number, number] = useSun
    ? [atm.sunDir[0], Math.max(atm.sunDir[1], -0.14), atm.sunDir[2]]
    : [atm.moonDir[0], Math.max(atm.moonDir[1], 0.04), atm.moonDir[2]];
  const pLen = Math.hypot(primaryLightDir[0], primaryLightDir[1], primaryLightDir[2]) || 1;
  primaryLightDir[0] /= pLen;
  primaryLightDir[1] /= pLen;
  primaryLightDir[2] /= pLen;

  // Solar cloud color carries atmospheric Rayleigh reddening + twilight warmth
  const sunDayColor: [number, number, number] = [
    lerp(atm.sunGlowColor[0], 1.0, 0.25) * (0.45 + 0.55 * atm.sunExtinctionRgb[0]),
    lerp(atm.sunGlowColor[1], 0.96, 0.2) * (0.35 + 0.65 * atm.sunExtinctionRgb[1]),
    lerp(atm.sunGlowColor[2], 0.92, 0.15) * (0.25 + 0.75 * atm.sunExtinctionRgb[2]),
  ];
  const sunIntensity =
    (0.35 + 2.45 * smoothstep(-3.5, 22.0, sunRelHorizon)) *
    (0.3 + 0.7 * atm.sunExtinction) *
    (0.55 + 0.45 * atm.sunDirectVisibility);

  // Night moonlight illumination stays subtle on New Moon (moonLightIntensity ~ 0)
  const moonCloudIntensity = clamp(atm.moonLightIntensity * 1.45, 0, 0.72);

  const primaryLightColor: [number, number, number] = useSun
    ? lerp3(atm.moonLightColor, sunDayColor, smoothstep(-4.0, 1.0, sunRelHorizon))
    : [atm.moonLightColor[0], atm.moonLightColor[1], atm.moonLightColor[2]];

  const primaryLightIntensity = useSun
    ? lerp(moonCloudIntensity, sunIntensity, smoothstep(-4.0, 1.0, sunRelHorizon))
    : moonCloudIntensity;

  // Ambient sky bounce: bright cool blue by day, warm slate-violet in twilight, obsidian/moon-tinted at night
  const moonAmbientBoost = clamp(atm.moonLightIntensity * 0.22, 0, 0.12);
  const ambientSkyDay: [number, number, number] = lerp3(
    [0.24, 0.28, 0.42],
    [atm.hemiSkyColor[0] * 0.68, atm.hemiSkyColor[1] * 0.74, atm.hemiSkyColor[2] * 0.88],
    dayFactor
  );
  const ambientSkyNight: [number, number, number] = [
    0.0022 + moonAmbientBoost * 0.45,
    0.0042 + moonAmbientBoost * 0.58,
    0.0115 + moonAmbientBoost * 0.92,
  ];
  let ambientSkyColor = lerp3(ambientSkyNight, ambientSkyDay, smoothstep(-7.5, 6.0, sunRelHorizon));
  if (twilightBand > 0.01) {
    ambientSkyColor = lerp3(
      ambientSkyColor,
      [atm.skyHorizon[0] * 0.34, atm.skyHorizon[1] * 0.28, atm.skyHorizon[2] * 0.38],
      twilightBand * 0.45
    );
  }

  const ambientGroundDay: [number, number, number] = [
    atm.hemiGroundColor[0] * 0.52,
    atm.hemiGroundColor[1] * 0.52,
    atm.hemiGroundColor[2] * 0.48,
  ];
  const ambientGroundNight: [number, number, number] = [
    0.001 + moonAmbientBoost * 0.14,
    0.0016 + moonAmbientBoost * 0.18,
    0.0032 + moonAmbientBoost * 0.24,
  ];
  const ambientGroundColor = lerp3(
    ambientGroundNight,
    ambientGroundDay,
    smoothstep(-6.0, 8.0, sunRelHorizon)
  );

  // Cirrus ice crystals catch sub-horizon golden sunlight long after lower clouds dim
  const cirrusTwilightBoost = smoothstep(-10.0, 4.0, sunRelHorizon);
  const cirrusColor: [number, number, number] = useSun || cirrusTwilightBoost > 0.08
    ? lerp3(
        atm.moonLightColor,
        lerp3([1.0, 0.52, 0.34], [1.0, 0.98, 0.95], smoothstep(0.0, 18.0, sunRelHorizon)),
        cirrusTwilightBoost
      )
    : [
        atm.moonLightColor[0] * (0.25 + moonCloudIntensity),
        atm.moonLightColor[1] * (0.25 + moonCloudIntensity),
        atm.moonLightColor[2] * (0.25 + moonCloudIntensity),
      ];

  const lowSunShafts =
    smoothstep(-2.5, 4.5, sunRelHorizon) * (1.0 - 0.42 * smoothstep(22.0, 62.0, sunRelHorizon));
  const godRayStrength =
    godRaysEnabled && sunRelHorizon > -2.5
      ? clamp(
          (0.28 + 0.72 * twilightBand + 0.48 * lowSunShafts) *
            (0.22 + 0.78 * atm.sunDirectVisibility),
          0,
          1.05
        )
      : 0;

  const groundShadowStrength =
    !atm.isNight && sunRelHorizon > 1.2
      ? clamp(smoothstep(1.2, 14.0, sunRelHorizon) * atm.sunDirectVisibility * 0.90, 0, 0.92)
      : 0;

  return {
    primaryLightDir,
    primaryLightColor,
    primaryLightIntensity,
    ambientSkyColor,
    ambientGroundColor,
    horizonHazeColor: [atm.fogColor[0], atm.fogColor[1], atm.fogColor[2]],
    cirrusColor,
    godRayStrength,
    groundShadowStrength,
  };
}

