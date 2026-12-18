import { computeOceanDataBuffer, type OceanBounds2D, type OceanDataChunkInput } from './oceanAtlas';

export interface OceanWorkerChunkPayload {
  key: string;
  x: number;
  y: number;
  hBuffer: ArrayBuffer;
  demSeaBuffer?: ArrayBuffer;
  oceanMaskBuffer?: ArrayBuffer;
  waterMaskBuffer?: ArrayBuffer;
  waterSdfBuffer?: ArrayBuffer;
  waterState?: 0 | 1 | 2;
}

export interface OceanWorkerBuildRequest {
  id: number;
  gen: number;
  bounds: OceanBounds2D;
  tx0: number;
  ty0: number;
  cs: number;
  texSize: number;
  upserts: OceanWorkerChunkPayload[];
  removedKeys: string[];
  resetAll?: boolean;
}

export interface OceanWorkerBuildResponse {
  id: number;
  gen: number;
  texSize: number;
  buffer?: ArrayBuffer;
  error?: string;
}

const cachedChunks = new Map<string, OceanDataChunkInput>();

const workerScope = self as unknown as {
  onmessage: ((e: MessageEvent<OceanWorkerBuildRequest>) => void) | null;
  postMessage: (msg: OceanWorkerBuildResponse, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (e: MessageEvent<OceanWorkerBuildRequest>) => {
  const msg = e.data;
  try {
    if (msg.resetAll) {
      cachedChunks.clear();
    }
    for (let i = 0; i < msg.removedKeys.length; i++) {
      cachedChunks.delete(msg.removedKeys[i]);
    }
    for (let i = 0; i < msg.upserts.length; i++) {
      const u = msg.upserts[i];
      cachedChunks.set(u.key, {
        x: u.x,
        y: u.y,
        H: new Float32Array(u.hBuffer),
        demSea: u.demSeaBuffer ? new Uint8Array(u.demSeaBuffer) : null,
        oceanMask: u.oceanMaskBuffer ? new Uint8Array(u.oceanMaskBuffer) : null,
        waterMask: u.waterMaskBuffer ? new Uint8Array(u.waterMaskBuffer) : null,
        waterSdf: u.waterSdfBuffer ? new Uint8Array(u.waterSdfBuffer) : null,
        waterState: u.waterState ?? 0,
      });
    }

    const chunks = Array.from(cachedChunks.values());
    const out = computeOceanDataBuffer(
      msg.bounds,
      chunks,
      msg.tx0,
      msg.ty0,
      msg.cs,
      msg.texSize
    );
    const buf = out.buffer as ArrayBuffer;
    workerScope.postMessage(
      { id: msg.id, gen: msg.gen, texSize: msg.texSize, buffer: buf },
      [buf]
    );
  } catch (err) {
    workerScope.postMessage({
      id: msg.id,
      gen: msg.gen,
      texSize: msg.texSize,
      error: err instanceof Error ? err.message : 'ocean atlas build failed',
    });
  }
};
