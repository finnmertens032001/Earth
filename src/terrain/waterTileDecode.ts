import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

export type TilePoint = [number, number];

export interface DecodedWaterPolygon {
  /** Normalized [0..1] tile-space rings (all outer & hole rings; filled with evenodd rule). */
  rings: TilePoint[][];
  waterClass: string;
  intermittent: boolean;
}

export interface DecodedWaterwayLine {
  /** Normalized [0..1] tile-space polyline points. */
  lines: TilePoint[][];
  waterwayClass: string;
  widthM: number;
}

export interface DecodedRoadLine {
  /** Normalized [0..1] tile-space polyline points. */
  lines: TilePoint[][];
  roadClass: string;
  widthM: number;
  bridge: boolean;
}

export interface DecodedWaterTile {
  polygons: DecodedWaterPolygon[];
  waterways: DecodedWaterwayLine[];
  roads: DecodedRoadLine[];
}

export const WATERWAY_CLASS_WIDTH_M: Record<string, number> = {
  river: 25,
  canal: 12,
  stream: 4,
  brook: 3,
  creek: 3,
  drain: 2,
  ditch: 2,
};

export const ROAD_CLASS_WIDTH_M: Record<string, number> = {
  motorway: 25,
  trunk: 20,
  primary: 14,
  secondary: 12,
  tertiary: 10,
  minor: 8,
  service: 6,
  track: 5,
  path: 3,
  rail: 8,
};

const ROAD_CLASS_ALIASES: Record<string, string> = {
  motorway_link: 'motorway',
  trunk_link: 'trunk',
  primary_link: 'primary',
  secondary_link: 'secondary',
  tertiary_link: 'tertiary',
  residential: 'minor',
  unclassified: 'minor',
  living_street: 'minor',
  street: 'minor',
  footway: 'path',
  cycleway: 'path',
  bridleway: 'path',
  steps: 'path',
};

export function resolveVectorWaterwayWidthM(waterwayClass: string): number {
  return WATERWAY_CLASS_WIDTH_M[waterwayClass] ?? 4;
}

export function resolveVectorRoadWidthM(roadClass: string): number | null {
  const canonical = ROAD_CLASS_ALIASES[roadClass] ?? roadClass;
  return ROAD_CLASS_WIDTH_M[canonical] ?? null;
}

/**
 * Decodes an OpenMapTiles-compatible Mapbox Vector Tile (.pbf) buffer into normalized [0..1]
 * "water" polygons (with holes), "waterway" centerlines, and "transportation" road/rail lines.
 */
export function decodeWaterTileFromPbf(buffer: ArrayBuffer): DecodedWaterTile {
  const tile = new VectorTile(new PbfReader(new Uint8Array(buffer)));
  const polygons: DecodedWaterPolygon[] = [];
  const waterways: DecodedWaterwayLine[] = [];
  const roads: DecodedRoadLine[] = [];

  const waterLayer = tile.layers.water;
  if (waterLayer) {
    for (let i = 0; i < waterLayer.length; i++) {
      const feat = waterLayer.feature(i);
      // type 3 === Polygon in MVT spec
      if (feat.type !== 3) continue;
      const props = feat.properties || {};
      const waterClass = String(props.class ?? 'water').toLowerCase();
      const intermittent = Number(props.intermittent ?? 0) === 1;
      // Skip seasonal dry washes/intermittent ditches unless major body, or keep? Keep real water, skip intermittent=1 dry beds
      if (intermittent && waterClass !== 'ocean' && waterClass !== 'lake') continue;

      const invExt = 1 / (feat.extent || 4096);
      const rawRings = feat.loadGeometry();
      const rings: TilePoint[][] = [];
      for (let r = 0; r < rawRings.length; r++) {
        const rr = rawRings[r];
        if (rr.length < 3) continue;
        const pts: TilePoint[] = new Array(rr.length);
        for (let p = 0; p < rr.length; p++) {
          pts[p] = [rr[p].x * invExt, rr[p].y * invExt];
        }
        rings.push(pts);
      }
      if (rings.length > 0) {
        polygons.push({ rings, waterClass, intermittent });
      }
    }
  }

  const waterwayLayer = tile.layers.waterway;
  if (waterwayLayer) {
    for (let i = 0; i < waterwayLayer.length; i++) {
      const feat = waterwayLayer.feature(i);
      // type 2 === LineString in MVT spec
      if (feat.type !== 2) continue;
      const props = feat.properties || {};
      const waterwayClass = String(props.class ?? 'stream').toLowerCase();
      if (Number(props.intermittent ?? 0) === 1 && waterwayClass !== 'river') continue;

      const invExt = 1 / (feat.extent || 4096);
      const rawLines = feat.loadGeometry();
      const lines: TilePoint[][] = [];
      for (let l = 0; l < rawLines.length; l++) {
        const rl = rawLines[l];
        if (rl.length < 2) continue;
        const pts: TilePoint[] = new Array(rl.length);
        for (let p = 0; p < rl.length; p++) {
          pts[p] = [rl[p].x * invExt, rl[p].y * invExt];
        }
        lines.push(pts);
      }
      if (lines.length > 0) {
        waterways.push({
          lines,
          waterwayClass,
          widthM: resolveVectorWaterwayWidthM(waterwayClass),
        });
      }
    }
  }

  const roadLayer = tile.layers.transportation;
  if (roadLayer) {
    for (let i = 0; i < roadLayer.length; i++) {
      const feat = roadLayer.feature(i);
      // type 2 === LineString in MVT spec
      if (feat.type !== 2) continue;
      const props = feat.properties || {};
      const rawClass = String(props.class ?? '').toLowerCase();
      const widthM = resolveVectorRoadWidthM(rawClass);
      if (widthM === null) continue;
      const roadClass = ROAD_CLASS_ALIASES[rawClass] ?? rawClass;
      const brunnel = String(props.brunnel ?? '').toLowerCase();
      const bridge = brunnel === 'bridge' || Number(props.bridge ?? 0) === 1;

      const invExt = 1 / (feat.extent || 4096);
      const rawLines = feat.loadGeometry();
      const lines: TilePoint[][] = [];
      for (let l = 0; l < rawLines.length; l++) {
        const rl = rawLines[l];
        if (rl.length < 2) continue;
        const pts: TilePoint[] = new Array(rl.length);
        for (let p = 0; p < rl.length; p++) {
          pts[p] = [rl[p].x * invExt, rl[p].y * invExt];
        }
        lines.push(pts);
      }
      if (lines.length > 0) {
        roads.push({ lines, roadClass, widthM, bridge });
      }
    }
  }

  return { polygons, waterways, roads };
}
