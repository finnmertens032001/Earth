import { bakeNaturalGroundWithMask } from './groundBake';

interface GroundBakeWorkerRequest {
  id: number;
  rgbaBuffer: ArrayBuffer;
  size: number;
  maskBuffer: ArrayBuffer;
  maskSize?: number;
  oceanMaskBuffer?: ArrayBuffer;
  roadMaskBuffer?: ArrayBuffer;
  heightsBuffer?: ArrayBuffer;
  heightSize?: number;
  slopeBuffer?: ArrayBuffer;
  altitudeBuffer?: ArrayBuffer;
  slopeAltSize?: number;
  macroRgbaBuffer?: ArrayBuffer;
  macroGridSize?: number;
  macroChunkTexels?: number;
  macroPad?: number;
  paddedMaskBuffer?: ArrayBuffer;
  paddedOceanMaskBuffer?: ArrayBuffer;
  paddedRoadMaskBuffer?: ArrayBuffer;
  maskPad?: number;
  paddedHeightsBuffer?: ArrayBuffer;
  heightPad?: number;
  lat: number;
  lon: number;
  worldX: number;
  worldZ: number;
  chunkSizeM: number;
}

const workerScope = self as unknown as {
  onmessage: ((e: MessageEvent<GroundBakeWorkerRequest>) => void) | null;
  postMessage: (msg: unknown, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (e: MessageEvent<GroundBakeWorkerRequest>) => {
  const msg = e.data;
  try {
    const out = bakeNaturalGroundWithMask({
      rgba: new Uint8ClampedArray(msg.rgbaBuffer),
      size: msg.size,
      mask: new Uint8Array(msg.maskBuffer),
      maskSize: msg.maskSize,
      oceanMask: msg.oceanMaskBuffer ? new Uint8Array(msg.oceanMaskBuffer) : undefined,
      roadMask: msg.roadMaskBuffer ? new Uint8Array(msg.roadMaskBuffer) : undefined,
      heights: msg.heightsBuffer ? new Float32Array(msg.heightsBuffer) : undefined,
      heightSize: msg.heightSize,
      slope: msg.slopeBuffer ? new Float32Array(msg.slopeBuffer) : undefined,
      altitude: msg.altitudeBuffer ? new Float32Array(msg.altitudeBuffer) : undefined,
      slopeAltSize: msg.slopeAltSize,
      macroRgba: msg.macroRgbaBuffer ? new Uint8ClampedArray(msg.macroRgbaBuffer) : undefined,
      macroGridSize: msg.macroGridSize,
      macroChunkTexels: msg.macroChunkTexels,
      macroPad: msg.macroPad,
      paddedMask: msg.paddedMaskBuffer ? new Uint8Array(msg.paddedMaskBuffer) : undefined,
      paddedOceanMask: msg.paddedOceanMaskBuffer ? new Uint8Array(msg.paddedOceanMaskBuffer) : undefined,
      paddedRoadMask: msg.paddedRoadMaskBuffer ? new Uint8Array(msg.paddedRoadMaskBuffer) : undefined,
      maskPad: msg.maskPad,
      paddedHeights: msg.paddedHeightsBuffer ? new Float32Array(msg.paddedHeightsBuffer) : undefined,
      heightPad: msg.heightPad,
      lat: msg.lat,
      lon: msg.lon,
      worldX: msg.worldX,
      worldZ: msg.worldZ,
      chunkSizeM: msg.chunkSizeM,
    });
    const rgbaBuf = out.rgba.buffer;
    const maskBuf = out.naturalMask.buffer;
    workerScope.postMessage(
      { id: msg.id, rgbaBuffer: rgbaBuf, naturalMaskBuffer: maskBuf },
      [rgbaBuf, maskBuf]
    );
  } catch (err) {
    workerScope.postMessage({
      id: msg.id,
      error: err instanceof Error ? err.message : 'ground bake failed',
    });
  }
};
