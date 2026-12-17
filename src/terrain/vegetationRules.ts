import { clamp, fbm2, hash2 } from './math';

export const MASK_SIZE = 512;

export const enum BiomeCell {
  Excluded = 0,  // Roads, buildings, snow/ice, urban, non-water exclusions
  Meadow = 1,    // Grassland, pasture, open clearing -> grass tufts + rare shrubs/trees
  Shrub = 2,     // Heath, scrubland, chaparral, forest edge
  Forest = 3,    // Dense canopy -> conifer, broadleaf, birch, palm, cypress
  Rock = 4,      // Neutral gray rocky slope, scree, boulder field
  AridScrub = 5, // Warm desert, red-rock mesa, dry steppe, canyonland
  Water = 6,     // Open sea, lakes, rivers, waterways (excluded for vegetation)
}

export type VegetationSpecies =
  | 'conifer'
  | 'broadleaf'
  | 'birch'
  | 'cypress'
  | 'cactus'
  | 'palm'
  | 'shrub'
  | 'grass'
  | 'rock';

export type Ecoregion =
  | 'americas_desert'
  | 'boreal_taiga'
  | 'carpathian_temperate'
  | 'mediterranean'
  | 'tropical_subtropical'
  | 'arid_oldworld'
  | 'temperate';

/**
 * Approximate alpine treeline altitude (meters) as a function of absolute latitude.
 * Equatorial mountains support forest up to ~3800m; mid-latitudes ~2200m; polar ~350m.
 */
export function getTreelineAltitude(lat: number): number {
  const absLat = clamp(Math.abs(lat), 0, 85);
  return clamp(3900 - absLat * 34 - Math.max(0, absLat - 45) * 35, 250, 4000);
}

/**
 * Estimates mean annual temperature (deg C) from latitude, longitude (maritime Gulf Stream), and altitude.
 */
export function estimateMeanTempC(lat: number, lon: number, altitude: number): number {
  const absLat = clamp(Math.abs(lat), 0, 85);
  const maritimeWarmth = lat >= 50 && lat <= 71 && lon >= -10 && lon <= 28 ? 2.2 : 0;
  return 27.5 - 0.16 * absLat - 0.0032 * absLat * absLat + maritimeWarmth - 0.0065 * Math.max(0, altitude);
}

/**
 * Maps geographic coordinates & temperature to a faithful global ecoregion.
 */
export function classifyEcoregion(lat: number, lon: number, altitude: number, biome: BiomeCell): Ecoregion {
  const absLat = Math.abs(lat);
  const tempC = estimateMeanTempC(lat, lon, altitude);

  // Coastal California & Channel Islands -> Mediterranean chaparral / coastal pine
  const isCalifCoast = lat >= 32.4 && lat <= 38.8 && lon >= -124.5 && lon <= -117.3;
  if (isCalifCoast) return 'mediterranean';

  // Americas deserts & mesas (New Mexico, Arizona, Sonora, Chihuahua, Mojave, Utah, Atacama/Patagonia)
  const isNorthAmDesert = lat >= 15 && lat <= 41 && lon >= -117.3 && lon <= -98;
  const isSouthAmDesert = lat <= -12 && lat >= -40 && lon >= -76 && lon <= -63;
  if ((isNorthAmDesert || isSouthAmDesert) && (biome === BiomeCell.AridScrub || biome === BiomeCell.Rock || biome === BiomeCell.Shrub)) {
    return 'americas_desert';
  }
  // Even greener washes/savannas inside New Mexico / Arizona mesas stay arid-adapted
  if (lat >= 30 && lat <= 38 && lon >= -114 && lon <= -102 && altitude < 2400 && biome !== BiomeCell.Forest) {
    return 'americas_desert';
  }

  // Boreal Taiga (Sweden, Norway, Finland, northern Canada/Alaska, Siberia)
  if (absLat >= 55) return 'boreal_taiga';

  // Romanian / Central-Eastern Carpathian mixed broadleaf-to-spruce belt
  if (lat >= 43.5 && lat <= 49.5 && lon >= 17 && lon <= 27) return 'carpathian_temperate';

  // Mediterranean basin & SE/SW Australian coastal sclerophyll
  const isMedEurope = lat >= 30 && lat <= 44.5 && lon >= -11 && lon <= 36;
  const isAusSouth = lat <= -31 && lat >= -39 && lon >= 114 && lon <= 151;
  if (isMedEurope || isAusSouth) return 'mediterranean';

  // Warm tropical & subtropical lowlands (e.g., Byron Bay / Gold Coast, Hawaii, Florida, tropics)
  if (absLat <= 30 && tempC >= 17.5 && biome !== BiomeCell.AridScrub) {
    return 'tropical_subtropical';
  }

  // Old-World & Australian arid steppes / deserts (Sahara, Arabia, Outback, Central Asia)
  if (biome === BiomeCell.AridScrub) {
    return 'arid_oldworld';
  }

  return 'temperate';
}

/**
 * Computes a 512x512 biome mask from RGBA satellite imagery pixel data.
 * Uses color dominance, chroma, brightness, and 3x3 local canopy texture variance so
 * blue oceans AND murky brown/gray/green estuary waters are cleanly excluded, while
 * textured canopies, meadows, neutral rock, and warm desert mesas are accurately separated.
 */
export function computeBiomeMaskFromImageData(
  rgba: Uint8ClampedArray,
  size: number = MASK_SIZE
): Uint8Array {
  const n = size * size;
  const mask = new Uint8Array(n);
  const lum = new Float32Array(n);
  const chromaArr = new Float32Array(n);

  for (let k = 0; k < n; k++) {
    const r = rgba[k * 4];
    const g = rgba[k * 4 + 1];
    const b = rgba[k * 4 + 2];
    lum[k] = 0.299 * r + 0.587 * g + 0.114 * b;
    chromaArr[k] = Math.max(r, g, b) - Math.min(r, g, b);
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const k = y * size + x;
      const r = rgba[k * 4];
      const g = rgba[k * 4 + 1];
      const b = rgba[k * 4 + 2];
      const l = lum[k];
      const chroma = chromaArr[k];

      // Local texture contrast & chroma variance over 3x3 neighborhood
      let minL = l;
      let maxL = l;
      let minC = chroma;
      let maxC = chroma;
      let flatCount = 0;
      const y0 = Math.max(0, y - 1);
      const y1 = Math.min(size - 1, y + 1);
      const x0 = Math.max(0, x - 1);
      const x1 = Math.min(size - 1, x + 1);
      for (let ny = y0; ny <= y1; ny++) {
        for (let nx = x0; nx <= x1; nx++) {
          const nk = ny * size + nx;
          const nl = lum[nk];
          const nc = chromaArr[nk];
          if (nl < minL) minL = nl;
          if (nl > maxL) maxL = nl;
          if (nc < minC) minC = nc;
          if (nc > maxC) maxC = nc;
          if (Math.abs(nl - l) <= 6) flatCount++;
        }
      }
      const contrast = maxL - minL;
      const chromaContrast = maxC - minC;
      const greenExcess = g - Math.max(r, b);
      const isLocallyFlat = contrast <= 7 || flatCount >= 5;
      const isLowTextureSmooth =
        (contrast <= 7 && chromaContrast <= 6 && flatCount >= 5) ||
        (contrast <= 5 && flatCount >= 6);

      // 1. Water & smooth surface exclusion (vector tiles are primary; color is fallback only):
      //    catches blue ocean, teal/cyan lakes e.g. RGB(60,120,110), dark algal lakes e.g. RGB(45,62,48),
      //    and murky flat estuary water without letting smooth green/teal water become Meadow/Forest.
      const isBlueOrTealWater =
        b > r + 4 &&
        (b >= g - 12 || (isLocallyFlat && g >= r + 6 && b >= r + 14));
      const isDarkWater = l < 42 && (contrast < 8 || flatCount >= 5) && greenExcess < 5;
      const isSmoothWater =
        (isLocallyFlat && chroma <= 26 && l < 115 && greenExcess < 4) ||
        (isLocallyFlat && chroma <= 20 && l < 135 && greenExcess < 6) ||
        (isLowTextureSmooth && (b >= r - 2 || (l < 88 && r - b < 12 && greenExcess < 22)));

      if (isBlueOrTealWater || isDarkWater || isSmoothWater) {
        mask[k] = BiomeCell.Excluded;
        continue;
      }

      // 2. Snow / bright glare / white roofs
      if (l > 205 && chroma < 22) {
        mask[k] = BiomeCell.Excluded;
        continue;
      }

      // 3. Textured forest canopy vs sunlit meadow vs warm desert/mesa vs exposed neutral rock
      const isTexturedCanopy = flatCount <= 5 && contrast >= 7;
      const trueGreen =
        isTexturedCanopy &&
        greenExcess >= 5 &&
        l >= 18 &&
        l <= 135 &&
        r + 6 >= b;
      const texturedOlive =
        g >= r &&
        g > b + 4 &&
        l >= 20 &&
        l <= 125 &&
        contrast >= 9 &&
        (l <= 95 || flatCount <= 4);

      if (trueGreen || texturedOlive) {
        mask[k] = BiomeCell.Forest;
      } else if (
        g > b + 12 &&
        r + 4 >= b &&
        g >= r * 0.90 &&
        l >= 55 &&
        l < 175 &&
        (!isLowTextureSmooth || greenExcess >= 16)
      ) {
        mask[k] = contrast > 14 && flatCount <= 4 ? BiomeCell.Shrub : BiomeCell.Meadow;
      } else if (r > g && g >= b + 2 && r - b >= 14 && l >= 62 && l <= 212 && contrast <= 30) {
        // Warm tan / ochre / terracotta desert, red-rock mesa, dry savanna earth
        mask[k] = BiomeCell.AridScrub;
      } else if (Math.abs(r - b) < 24 && l >= 50 && l <= 170 && greenExcess < 0 && contrast >= 5) {
        mask[k] = BiomeCell.Rock;
      } else {
        mask[k] = BiomeCell.Excluded;
      }
    }
  }
  return mask;
}

/**
 * Stamps OSM roads, waterways, and building edges as Excluded in the biome mask.
 */
export function excludeSegmentOnMask(
  mask: Uint8Array,
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  radiusUv: number,
  size: number = MASK_SIZE,
  value: number = BiomeCell.Excluded
): void {
  const px0 = u0 * (size - 1);
  const py0 = v0 * (size - 1);
  const px1 = u1 * (size - 1);
  const py1 = v1 * (size - 1);
  const radPx = Math.max(1.5, radiusUv * size);
  const steps = Math.max(1, Math.ceil(Math.hypot(px1 - px0, py1 - py0)));

  for (let s = 0; s <= steps; s++) {
    const cx = px0 + ((px1 - px0) * s) / steps;
    const cy = py0 + ((py1 - py0) * s) / steps;
    if (cx < -radPx || cy < -radPx || cx > size + radPx || cy > size + radPx) continue;
    const minY = Math.max(0, Math.floor(cy - radPx));
    const maxY = Math.min(size - 1, Math.ceil(cy + radPx));
    const minX = Math.max(0, Math.floor(cx - radPx));
    const maxX = Math.min(size - 1, Math.ceil(cx + radPx));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= radPx * radPx) {
          mask[y * size + x] = value;
        }
      }
    }
  }
}

export const TREE_BANK_SETBACK_M = 2.0;
export const SHORELINE_BAND_M = 3.5;

export function isTreeSpecies(species: VegetationSpecies | null | undefined): boolean {
  return (
    species === 'conifer' ||
    species === 'broadleaf' ||
    species === 'birch' ||
    species === 'cypress' ||
    species === 'palm'
  );
}

/**
 * Scanline-fills a closed UV polygon with optional island holes as Excluded on the biome mask.
 * Holes (islands) are preserved via combined even-odd scanline crossings.
 */
export function excludePolygonWithHolesOnMask(
  mask: Uint8Array,
  outerUv: ReadonlyArray<[number, number]>,
  holesUv: ReadonlyArray<ReadonlyArray<[number, number]>>,
  size: number = MASK_SIZE,
  value: number = BiomeCell.Excluded
): void {
  if (outerUv.length < 3) return;
  const allRings: Array<Array<[number, number]>> = [];
  let minY = size;
  let maxY = -1;

  const convert = (ring: ReadonlyArray<[number, number]>) =>
    ring.map(([u, v]) => {
      const px = u * (size - 1);
      const py = v * (size - 1);
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      return [px, py] as [number, number];
    });

  allRings.push(convert(outerUv));
  for (let h = 0; h < holesUv.length; h++) {
    if (holesUv[h].length >= 3) allRings.push(convert(holesUv[h]));
  }

  const yStart = Math.max(0, Math.floor(minY));
  const yEnd = Math.min(size - 1, Math.ceil(maxY));
  if (yStart > yEnd) return;

  const xs: number[] = [];
  for (let y = yStart; y <= yEnd; y++) {
    xs.length = 0;
    const sy = y + 0.5;
    for (let r = 0; r < allRings.length; r++) {
      const pts = allRings[r];
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i];
        const [x2, y2] = pts[(i + 1) % pts.length];
        if ((y1 <= sy && y2 > sy) || (y2 <= sy && y1 > sy)) {
          xs.push(x1 + ((sy - y1) * (x2 - x1)) / (y2 - y1));
        }
      }
    }
    if (xs.length < 2) continue;
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const x0 = Math.max(0, Math.floor(xs[i]));
      const x1 = Math.min(size - 1, Math.ceil(xs[i + 1]));
      for (let x = x0; x <= x1; x++) {
        mask[y * size + x] = value;
      }
    }
  }
}

/**
 * Scanline-fills a closed UV polygon (e.g. OSM lake, reservoir, or riverbank) on the biome mask.
 */
export function excludePolygonOnMask(
  mask: Uint8Array,
  uvPts: Array<[number, number]>,
  size: number = MASK_SIZE,
  value: number = BiomeCell.Excluded
): void {
  excludePolygonWithHolesOnMask(mask, uvPts, [], size, value);
}

export interface PlacementDecision {
  species: VegetationSpecies | null;
  scale: number;
  yaw: number;
  tiltX: number;
  tiltZ: number;
  hueShift: number;
  satShift: number;
  lightShift: number;
}

/**
 * Decides which realistic vegetation species (if any) belongs at world (x, z)
 * given biome cell, ground elevation, raw DEM elevation, surface normal Y (slope),
 * latitude, longitude, cell hash, and optional geometric distance to nearest water edge (meters).
 */
export function chooseVegetationAt(
  gx: number,
  gz: number,
  wx: number,
  wz: number,
  biome: BiomeCell,
  altitude: number,
  normalY: number,
  lat: number,
  isNearField: boolean,
  lon: number = 0,
  rawAltitude: number = altitude,
  waterEdgeDistM: number = Infinity
): PlacementDecision | null {
  const decision = chooseVegetationBaseAt(
    gx,
    gz,
    wx,
    wz,
    biome,
    altitude,
    normalY,
    lat,
    isNearField,
    lon,
    rawAltitude,
    waterEdgeDistM
  );

  // Enforce shoreline setback: no vegetation inside water (<= 0m), no trees within 2m of water edge,
  // while allowing riparian shrubs/reeds/grass in the thin bank-edge band.
  if (waterEdgeDistM <= 0) return null;
  if (waterEdgeDistM < TREE_BANK_SETBACK_M && decision && isTreeSpecies(decision.species)) {
    const rBank = hash2(gx + 613, gz + 887);
    if (rBank < 0.42 && waterEdgeDistM >= 0.45) {
      return {
        ...decision,
        species: 'shrub',
        scale: clamp(decision.scale * 0.72, 0.45, 1.05),
      };
    }
    if (isNearField && rBank < 0.88) {
      return {
        ...decision,
        species: 'grass',
        scale: 0.85 + rBank * 0.55,
      };
    }
    return null;
  }
  return decision;
}

function chooseVegetationBaseAt(
  gx: number,
  gz: number,
  wx: number,
  wz: number,
  biome: BiomeCell,
  altitude: number,
  normalY: number,
  lat: number,
  isNearField: boolean,
  lon: number,
  rawAltitude: number,
  waterEdgeDistM: number
): PlacementDecision | null {
  if (biome === BiomeCell.Excluded || biome === BiomeCell.Water || waterEdgeDistM <= 0) return null;

  // Hard sea-level flat water guard (prevents trees on ocean/estuaries outside deep inland basins)
  if (rawAltitude <= 0.6 && rawAltitude > -15 && normalY > 0.992) {
    return null;
  }

  const treeline = getTreelineAltitude(lat);
  const altRatio = altitude / treeline;
  const tempC = estimateMeanTempC(lat, lon, altitude);
  const ecoregion = classifyEcoregion(lat, lon, altitude, biome);

  // Thin bank-edge riparian rule (0..3.5m from water): allow reeds/grass/shrubs along vegetated banks
  if (
    waterEdgeDistM > 0 &&
    waterEdgeDistM <= SHORELINE_BAND_M &&
    normalY >= 0.72 &&
    altRatio <= 1.05 &&
    biome !== BiomeCell.Rock &&
    biome !== BiomeCell.AridScrub
  ) {
    const rShore = hash2(gx + 433, gz + 509);
    const rShore2 = hash2(gx + 701, gz + 919);
    if (waterEdgeDistM < TREE_BANK_SETBACK_M) {
      if (rShore < 0.36 && waterEdgeDistM >= 0.4) {
        return {
          species: 'shrub',
          scale: 0.58 + rShore2 * 0.52,
          yaw: rShore2 * Math.PI * 2,
          tiltX: (rShore - 0.5) * 0.1,
          tiltZ: (rShore2 - 0.5) * 0.1,
          hueShift: (rShore - 0.5) * 0.05,
          satShift: 0.04,
          lightShift: (rShore2 - 0.5) * 0.08,
        };
      }
      if (isNearField && rShore < 0.85) {
        return {
          species: 'grass',
          scale: 0.8 + rShore2 * 0.6,
          yaw: rShore * Math.PI * 2,
          tiltX: (rShore2 - 0.5) * 0.12,
          tiltZ: (rShore - 0.5) * 0.12,
          hueShift: (rShore2 - 0.5) * 0.05,
          satShift: 0.06,
          lightShift: (rShore - 0.5) * 0.08,
        };
      }
      return null;
    }
  }

  const r1 = hash2(gx + 31, gz + 17);
  const r2 = hash2(gx + 97, gz + 53);
  const r3 = hash2(gx + 193, gz + 241);
  const grove = fbm2(wx * 0.011, wz * 0.011);

  // 1. Sheer vertical cliffs (> ~53 deg): occasional rock boulders only
  if (normalY < 0.60) {
    if ((biome === BiomeCell.Rock || biome === BiomeCell.AridScrub) && r1 < 0.22) {
      return {
        species: 'rock',
        scale: 0.7 + r2 * 1.4,
        yaw: r3 * Math.PI * 2,
        tiltX: (r1 - 0.5) * 0.35,
        tiltZ: (r2 - 0.5) * 0.35,
        hueShift: biome === BiomeCell.AridScrub ? -0.18 : 0,
        satShift: biome === BiomeCell.AridScrub ? 0.12 : 0,
        lightShift: (r3 - 0.5) * 0.12,
      };
    }
    return null;
  }

  // 2. Steep slopes (normalY 0.60..0.76)
  if (normalY < 0.76) {
    if (biome === BiomeCell.Rock || r1 < 0.32) {
      return {
        species: 'rock',
        scale: 0.65 + r2 * 1.25,
        yaw: r3 * Math.PI * 2,
        tiltX: (r1 - 0.5) * 0.3,
        tiltZ: (r2 - 0.5) * 0.3,
        hueShift: biome === BiomeCell.AridScrub ? -0.18 : 0,
        satShift: biome === BiomeCell.AridScrub ? 0.1 : 0,
        lightShift: (r3 - 0.5) * 0.1,
      };
    }
    if (biome === BiomeCell.Forest && altRatio < 0.98 && r2 < 0.42) {
      const slopeSp: VegetationSpecies =
        ecoregion === 'tropical_subtropical'
          ? 'broadleaf'
          : ecoregion === 'mediterranean'
            ? r3 < 0.5 ? 'cypress' : 'conifer'
            : 'conifer';
      return {
        species: slopeSp,
        scale: 0.55 + r3 * 0.55,
        yaw: r1 * Math.PI * 2,
        tiltX: (r2 - 0.5) * 0.08,
        tiltZ: (r3 - 0.5) * 0.08,
        hueShift: (r1 - 0.5) * 0.04,
        satShift: (r2 - 0.5) * 0.08,
        lightShift: (r3 - 0.5) * 0.06,
      };
    }
    if (isNearField && r3 < 0.36) {
      return {
        species: ecoregion === 'americas_desert' && r1 < 0.25 && tempC > 6 ? 'cactus' : 'shrub',
        scale: 0.6 + r1 * 0.55,
        yaw: r2 * Math.PI * 2,
        tiltX: (r1 - 0.5) * 0.1,
        tiltZ: (r3 - 0.5) * 0.1,
        hueShift: ecoregion === 'americas_desert' ? -0.05 : (r2 - 0.5) * 0.05,
        satShift: 0,
        lightShift: (r1 - 0.5) * 0.08,
      };
    }
    return null;
  }

  // 3. Above alpine/polar treeline: tundra shrubs & boulders only
  if (altRatio > 1.05 || tempC < -1.5) {
    if (biome === BiomeCell.Rock && r1 < 0.32) {
      return {
        species: 'rock',
        scale: 0.7 + r2 * 1.3,
        yaw: r3 * Math.PI * 2,
        tiltX: (r1 - 0.5) * 0.25,
        tiltZ: (r2 - 0.5) * 0.25,
        hueShift: 0,
        satShift: 0,
        lightShift: (r3 - 0.5) * 0.1,
      };
    }
    if (altRatio < 1.18 && (biome === BiomeCell.Shrub || biome === BiomeCell.Forest) && r2 < 0.35) {
      return {
        species: 'shrub',
        scale: 0.45 + r1 * 0.45,
        yaw: r3 * Math.PI * 2,
        tiltX: (r1 - 0.5) * 0.1,
        tiltZ: (r2 - 0.5) * 0.1,
        hueShift: (r2 - 0.5) * 0.05,
        satShift: -0.05,
        lightShift: (r3 - 0.5) * 0.06,
      };
    }
    return null;
  }

  // 4. Americas Arid Deserts & Mesas (New Mexico, Arizona, Sonora, Grand Canyon, Mojave)
  if (ecoregion === 'americas_desert') {
    const highMesa = altitude > 1850 || tempC < 6.0;
    if (biome === BiomeCell.AridScrub || biome === BiomeCell.Rock || biome === BiomeCell.Shrub || biome === BiomeCell.Meadow) {
      // High New Mexico / Colorado Plateau mesas (>1850m): compact piñon-juniper + sagebrush
      if (highMesa && r1 < 0.12 && grove > 0.48) {
        return {
          species: altitude > 2050 && r2 < 0.55 ? 'conifer' : 'cypress',
          scale: 0.42 + r3 * 0.34,
          yaw: r2 * Math.PI * 2,
          tiltX: (r1 - 0.5) * 0.07,
          tiltZ: (r3 - 0.5) * 0.07,
          hueShift: -0.04 + (r2 - 0.5) * 0.04,
          satShift: -0.12,
          lightShift: (r1 - 0.5) * 0.07,
        };
      }
      // Native cacti (Saguaro, Cholla, Prickly Pear) in sunny desert mesas & valleys (< ~2150m, tempC >= 5)
      if (tempC >= 5 && altitude < 2150 && r1 < (biome === BiomeCell.AridScrub ? 0.25 : 0.16)) {
        return {
          species: 'cactus',
          scale: 0.68 + r2 * 0.72,
          yaw: r3 * Math.PI * 2,
          tiltX: (r1 - 0.5) * 0.08,
          tiltZ: (r2 - 0.5) * 0.08,
          hueShift: (r2 - 0.5) * 0.04,
          satShift: (r3 - 0.5) * 0.06,
          lightShift: (r1 - 0.5) * 0.08,
        };
      }
      // Creosote / sagebrush desert shrubs
      if (r1 < 0.48) {
        return {
          species: 'shrub',
          scale: 0.55 + r2 * 0.55,
          yaw: r3 * Math.PI * 2,
          tiltX: (r1 - 0.5) * 0.1,
          tiltZ: (r2 - 0.5) * 0.1,
          hueShift: -0.06 + (r2 - 0.5) * 0.04,
          satShift: -0.12,
          lightShift: 0.06 + (r1 - 0.5) * 0.08,
        };
      }
      // Red-rock / sandstone boulders
      if (r1 < 0.58) {
        return {
          species: 'rock',
          scale: 0.55 + r2 * 0.9,
          yaw: r3 * Math.PI * 2,
          tiltX: (r1 - 0.5) * 0.22,
          tiltZ: (r2 - 0.5) * 0.22,
          hueShift: -0.18,
          satShift: 0.12,
          lightShift: (r3 - 0.5) * 0.1,
        };
      }
      // Sparse golden dry desert bunchgrass
      if (isNearField && r2 < 0.48) {
        return {
          species: 'grass',
          scale: 0.6 + r3 * 0.55,
          yaw: r1 * Math.PI * 2,
          tiltX: (r2 - 0.5) * 0.1,
          tiltZ: (r3 - 0.5) * 0.1,
          hueShift: -0.11,
          satShift: -0.14,
          lightShift: 0.16,
        };
      }
      return null;
    }
  }

  // 5. Old-World / Australian Arid Scrub (Sahara, Arabia, Outback — ZERO cacti!)
  if (biome === BiomeCell.AridScrub) {
    if (r1 < 0.24) {
      return {
        species: 'shrub',
        scale: 0.5 + r2 * 0.6,
        yaw: r3 * Math.PI * 2,
        tiltX: (r1 - 0.5) * 0.1,
        tiltZ: (r2 - 0.5) * 0.1,
        hueShift: -0.07 + (r2 - 0.5) * 0.04,
        satShift: -0.1,
        lightShift: (r3 - 0.5) * 0.08,
      };
    }
    if (r1 < 0.34) {
      return {
        species: 'rock',
        scale: 0.55 + r2 * 0.85,
        yaw: r3 * Math.PI * 2,
        tiltX: (r1 - 0.5) * 0.22,
        tiltZ: (r2 - 0.5) * 0.22,
        hueShift: -0.14,
        satShift: 0.08,
        lightShift: (r3 - 0.5) * 0.1,
      };
    }
    if (isNearField && r2 < 0.38) {
      return {
        species: 'grass',
        scale: 0.6 + r3 * 0.5,
        yaw: r1 * Math.PI * 2,
        tiltX: (r2 - 0.5) * 0.1,
        tiltZ: (r3 - 0.5) * 0.1,
        hueShift: -0.11,
        satShift: -0.14,
        lightShift: 0.16,
      };
    }
    return null;
  }

  // 6. Exposed neutral rock / scree
  if (biome === BiomeCell.Rock) {
    if (r1 < 0.28) {
      return {
        species: 'rock',
        scale: 0.6 + r2 * 1.1,
        yaw: r3 * Math.PI * 2,
        tiltX: (r1 - 0.5) * 0.25,
        tiltZ: (r2 - 0.5) * 0.25,
        hueShift: 0,
        satShift: 0,
        lightShift: (r3 - 0.5) * 0.12,
      };
    }
    return null;
  }

  // 7. Dense Forest Canopy — faithfully tailored per ecoregion & elevation
  if (biome === BiomeCell.Forest) {
    if (grove < 0.24 && r1 > 0.25) {
      if (isNearField && r2 < 0.55) {
        return {
          species: r3 < 0.4 ? 'shrub' : 'grass',
          scale: 0.8 + r1 * 0.6,
          yaw: r2 * Math.PI * 2,
          tiltX: (r1 - 0.5) * 0.1,
          tiltZ: (r3 - 0.5) * 0.1,
          hueShift: (r2 - 0.5) * 0.05,
          satShift: 0,
          lightShift: (r1 - 0.5) * 0.08,
        };
      }
      return null;
    }

    let species: VegetationSpecies = 'broadleaf';
    let hueShift = (r2 - 0.5) * 0.06;
    let satShift = (r3 - 0.5) * 0.1;

    if (ecoregion === 'boreal_taiga') {
      // Sweden, Norway, Finland: Scots pine & Norway spruce (~82%) + silver/downy birch (~18%)
      const birchChance = clamp(0.14 + (altRatio > 0.65 ? 0.18 : 0) + Math.max(0, 62 - Math.abs(lat)) * 0.01, 0.12, 0.34);
      species = r1 < birchChance ? 'birch' : 'conifer';
    } else if (ecoregion === 'carpathian_temperate') {
      // Romania / Carpathians: oak & beech lowlands -> mixed beech/spruce -> spruce/pine above 1150m
      const coniferChance = clamp(0.16 + Math.max(0, altitude - 450) / 950 * 0.72, 0.15, 0.88);
      if (r1 < coniferChance) species = 'conifer';
      else if (r2 < 0.18) species = 'birch';
      else species = 'broadleaf';
    } else if (ecoregion === 'mediterranean') {
      // Southern Europe / coastal California: cypress & stone pine + holm/cork oak & chaparral
      if (r1 < 0.34) species = 'cypress';
      else if (r1 < 0.55) species = 'conifer';
      else species = 'broadleaf';
      hueShift -= 0.025; // Mediterranean olive-sage cast
      satShift -= 0.04;
    } else if (ecoregion === 'tropical_subtropical') {
      // Warm humid coastal & equatorial forests (Byron Bay, tropics): palms + lush broadleaf (no spruce!)
      const palmChance = altitude < 250 ? 0.28 : 0.08;
      if (r1 < palmChance) species = 'palm';
      else if (altitude > 1600 && r1 < 0.35) species = 'conifer';
      else species = 'broadleaf';
      hueShift += 0.02;
      satShift += 0.06;
    } else {
      // General temperate / montane
      const absLat = Math.abs(lat);
      const coniferBias = clamp(
        0.24 + (altRatio > 0.48 ? (altRatio - 0.48) * 1.15 : 0) + Math.max(0, absLat - 45) * 0.015 + (1 - normalY) * 1.1,
        0.16,
        0.92
      );
      if (r1 < coniferBias) species = 'conifer';
      else if (r2 < 0.24 && absLat > 34) species = 'birch';
      else species = 'broadleaf';
    }

    if (r3 > 0.94) species = 'rock';
    else if (r3 > 0.85) species = 'shrub';

    const scale =
      species === 'rock'
        ? 0.55 + r2 * 0.75
        : species === 'shrub'
          ? 0.7 + r2 * 0.6
          : species === 'palm'
            ? 0.75 + r2 * 0.55
            : 0.68 + r2 * 0.78 + grove * 0.22;

    return {
      species,
      scale,
      yaw: r3 * Math.PI * 2,
      tiltX: (r1 - 0.5) * 0.07,
      tiltZ: (r2 - 0.5) * 0.07,
      hueShift,
      satShift,
      lightShift: (r1 - 0.5) * 0.08,
    };
  }

  // 8. Woodland Edge / Heath / Chaparral Scrub
  if (biome === BiomeCell.Shrub) {
    if (r1 < 0.16 && altRatio < 0.95) {
      let sp: VegetationSpecies = 'broadleaf';
      if (ecoregion === 'boreal_taiga' || altRatio > 0.65) sp = r2 < 0.25 ? 'birch' : 'conifer';
      else if (ecoregion === 'mediterranean') sp = r2 < 0.55 ? 'cypress' : 'broadleaf';
      else if (ecoregion === 'tropical_subtropical' && altitude < 250) sp = r2 < 0.5 ? 'palm' : 'broadleaf';
      else if (r2 < 0.42) sp = 'birch';

      return {
        species: sp,
        scale: 0.6 + r3 * 0.65,
        yaw: r2 * Math.PI * 2,
        tiltX: (r1 - 0.5) * 0.07,
        tiltZ: (r3 - 0.5) * 0.07,
        hueShift: (r2 - 0.5) * 0.05,
        satShift: 0,
        lightShift: (r1 - 0.5) * 0.07,
      };
    }
    if (r1 < 0.58) {
      return {
        species: 'shrub',
        scale: 0.65 + r2 * 0.75,
        yaw: r3 * Math.PI * 2,
        tiltX: (r1 - 0.5) * 0.1,
        tiltZ: (r2 - 0.5) * 0.1,
        hueShift: ecoregion === 'mediterranean' ? -0.04 : (r2 - 0.5) * 0.06,
        satShift: (r3 - 0.5) * 0.08,
        lightShift: (r1 - 0.5) * 0.08,
      };
    }
    if (isNearField && r2 < 0.65) {
      return {
        species: 'grass',
        scale: 0.75 + r3 * 0.65,
        yaw: r1 * Math.PI * 2,
        tiltX: (r2 - 0.5) * 0.12,
        tiltZ: (r3 - 0.5) * 0.12,
        hueShift: (r1 - 0.5) * 0.06,
        satShift: 0,
        lightShift: (r3 - 0.5) * 0.08,
      };
    }
    return null;
  }

  // 9. Open Meadow / Pasture / Coastal Grassland
  if (biome === BiomeCell.Meadow) {
    if (r1 < 0.025 && normalY > 0.92 && altRatio < 0.85) {
      const solitary: VegetationSpecies =
        ecoregion === 'boreal_taiga'
          ? 'conifer'
          : ecoregion === 'mediterranean'
            ? 'cypress'
            : ecoregion === 'tropical_subtropical' && altitude < 180
              ? 'palm'
              : 'broadleaf';
      return {
        species: solitary,
        scale: 0.85 + r2 * 0.55,
        yaw: r3 * Math.PI * 2,
        tiltX: (r1 - 0.5) * 0.04,
        tiltZ: (r2 - 0.5) * 0.04,
        hueShift: (r2 - 0.5) * 0.05,
        satShift: 0,
        lightShift: (r3 - 0.5) * 0.06,
      };
    }
    if (isNearField && r1 < 0.78) {
      return {
        species: r2 < 0.08 ? 'shrub' : 'grass',
        scale: 0.7 + r3 * 0.7,
        yaw: r2 * Math.PI * 2,
        tiltX: (r1 - 0.5) * 0.1,
        tiltZ: (r3 - 0.5) * 0.1,
        hueShift: (r2 - 0.5) * 0.07,
        satShift: (r1 - 0.5) * 0.08,
        lightShift: (r3 - 0.5) * 0.08,
      };
    }
    return null;
  }

  return null;
}
