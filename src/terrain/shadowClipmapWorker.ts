import { computeShadowClipmap } from './shadowClipmap';

export interface ShadowClipmapWorkerRequest {
  id: number;
  gen: number;
  size: number;
  originX: number;
  originZ: number;
  spanM: number;
  texelM: number;
  sunDir: [number, number, number];
  heightsBuffer: ArrayBuffer;
  softBlur: boolean;
}

export interface ShadowClipmapWorkerResponse {
  id: number;
  gen: number;
  size: number;
  originX: number;
  originZ: number;
  spanM: number;
  elapsedMs: number;
  visBuffer?: ArrayBuffer;
  error?: string;
}

const workerScope = self as unknown as {
  onmessage: ((e: MessageEvent<ShadowClipmapWorkerRequest>) => void) | null;
  postMessage: (msg: ShadowClipmapWorkerResponse, transfer?: Transferable[]) => void;
};

workerScope.onmessage = (e: MessageEvent<ShadowClipmapWorkerRequest>) => {
  const msg = e.data;
  const t0 = performance.now();
  try {
    const heights = new Float32Array(msg.heightsBuffer);
    const vis = computeShadowClipmap({
      heights,
      size: msg.size,
      texelM: msg.texelM,
      sunDir: msg.sunDir,
      softBlur: msg.softBlur,
    });
    const elapsedMs = performance.now() - t0;
    const visBuffer = vis.buffer as ArrayBuffer;
    workerScope.postMessage(
      {
        id: msg.id,
        gen: msg.gen,
        size: msg.size,
        originX: msg.originX,
        originZ: msg.originZ,
        spanM: msg.spanM,
        elapsedMs,
        visBuffer,
      },
      [visBuffer]
    );
  } catch (err) {
    workerScope.postMessage({
      id: msg.id,
      gen: msg.gen,
      size: msg.size,
      originX: msg.originX,
      originZ: msg.originZ,
      spanM: msg.spanM,
      elapsedMs: performance.now() - t0,
      error: err instanceof Error ? err.message : 'shadow clipmap build failed',
    });
  }
};
