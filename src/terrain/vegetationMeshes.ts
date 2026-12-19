import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { patchLightsFragmentBeginForShadowClipmap } from './shadowClipmap';
import { hash2 } from './math';

const _srgb = new THREE.Color();

/**
 * Converts an sRGB [0..1] triple into linear-sRGB for Three.js r152+ vertex colors.
 */
function srgbToLinear(r: number, g: number, b: number): [number, number, number] {
  _srgb.setRGB(r, g, b, THREE.SRGBColorSpace);
  return [_srgb.r, _srgb.g, _srgb.b];
}

/**
 * Paints linear vertex colors onto a non-indexed geometry while preserving UVs.
 * Recomputes flat per-face normals when converting from indexed geometry for crisp PSX facets.
 */
function paintGeometry(
  geo: THREE.BufferGeometry,
  colorFn: (x: number, y: number, z: number, nx: number, ny: number, nz: number) => [number, number, number]
): THREE.BufferGeometry {
  const nonIndexed = geo.index ? geo.toNonIndexed() : geo;
  if (geo.index) nonIndexed.computeVertexNormals();
  const pos = nonIndexed.attributes.position;
  const norm = nonIndexed.attributes.normal;
  if (!nonIndexed.attributes.uv) {
    nonIndexed.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  }
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const [sr, sg, sb] = colorFn(
      pos.getX(i),
      pos.getY(i),
      pos.getZ(i),
      norm ? norm.getX(i) : 0,
      norm ? norm.getY(i) : 1,
      norm ? norm.getZ(i) : 0
    );
    const [lr, lg, lb] = srgbToLinear(sr, sg, sb);
    colors[i * 3] = lr;
    colors[i * 3 + 1] = lg;
    colors[i * 3 + 2] = lb;
  }
  nonIndexed.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return nonIndexed;
}

/**
 * Flat-shaded per-triangle vertex coloring (one uniform color per face) for chunky PS1 facets.
 */
function paintFlat(
  geo: THREE.BufferGeometry,
  colorFn: (cx: number, cy: number, cz: number, nx: number, ny: number, nz: number) => [number, number, number]
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.computeVertexNormals();
  const pos = g.attributes.position;
  const norm = g.attributes.normal;
  if (!g.attributes.uv) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  }
  const col = new Float32Array(pos.count * 3);
  for (let t = 0; t < pos.count; t += 3) {
    const cx = (pos.getX(t) + pos.getX(t + 1) + pos.getX(t + 2)) / 3;
    const cy = (pos.getY(t) + pos.getY(t + 1) + pos.getY(t + 2)) / 3;
    const cz = (pos.getZ(t) + pos.getZ(t + 1) + pos.getZ(t + 2)) / 3;
    const [sr, sg, sb] = colorFn(
      cx,
      cy,
      cz,
      norm ? norm.getX(t) : 0,
      norm ? norm.getY(t) : 1,
      norm ? norm.getZ(t) : 0
    );
    const [lr, lg, lb] = srgbToLinear(sr, sg, sb);
    for (let k = 0; k < 3; k++) {
      col[(t + k) * 3] = lr;
      col[(t + k) * 3 + 1] = lg;
      col[(t + k) * 3 + 2] = lb;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function perturbVertices(geo: THREE.BufferGeometry, seed: number, ampX: number, ampY: number, ampZ: number): void {
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const qx = Math.round(x * 100);
    const qy = Math.round(y * 100);
    const qz = Math.round(z * 100);
    const hx = hash2(qx + seed, qy * 13 + qz * 37) - 0.5;
    const hy = hash2(qy + seed + 101, qx * 29 + qz * 17) - 0.5;
    const hz = hash2(qz + seed + 211, qx * 19 + qy * 43) - 0.5;
    pos.setXYZ(i, x + hx * ampX, y + hy * ampY, z + hz * ampZ);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

/**
 * Combines bark/stem parts (material group 0) and foliage card parts (material group 1)
 * into a single BufferGeometry so InstancedMesh renders both in one draw call.
 */
function mergeBarkAndFoliage(
  barkParts: THREE.BufferGeometry[],
  foliageParts: THREE.BufferGeometry[]
): THREE.BufferGeometry {
  const barkGeo = mergeGeometries(barkParts, false);
  const foliageGeo = mergeGeometries(foliageParts, false);
  barkParts.forEach((p) => p.dispose());
  foliageParts.forEach((p) => p.dispose());

  const barkCount = barkGeo.attributes.position.count;
  const foliageCount = foliageGeo.attributes.position.count;
  const combined = mergeGeometries([barkGeo, foliageGeo], false);
  barkGeo.dispose();
  foliageGeo.dispose();

  combined.clearGroups();
  combined.addGroup(0, barkCount, 0);
  combined.addGroup(barkCount, foliageCount, 1);
  return combined;
}

// ---- 4x supersampled organic foliage textures -> nearest-downscaled with 50% alpha cut ----

const cl = (v: number, a = 0, b = 1): number => Math.min(b, Math.max(a, v));

function rgbStr(r: number, g: number, b: number, a = 1): string {
  const cr = Math.min(255, Math.max(0, Math.round(r)));
  const cg = Math.min(255, Math.max(0, Math.round(g)));
  const cb = Math.min(255, Math.max(0, Math.round(b)));
  return a >= 0.999 ? `rgb(${cr},${cg},${cb})` : `rgba(${cr},${cg},${cb},${a.toFixed(3)})`;
}

/**
 * Paints onto a 4x supersampled canvas, downscales with imageSmoothingEnabled = false
 * (preserving fine organic pixelation without blurring), and thresholds alpha strictly at 50% (0 or 255).
 * Full 8-bit color is preserved for natural dappled leaf variation.
 */
function renderSupersampledTexture(
  w: number,
  h: number,
  drawHiRes: (ctx: CanvasRenderingContext2D, hw: number, hh: number) => void,
  options: { repeat?: boolean; opaque?: boolean; scale?: number } = {}
): THREE.CanvasTexture {
  const scale = options.scale ?? 4;
  const hw = w * scale;
  const hh = h * scale;

  const hi = document.createElement('canvas');
  hi.width = hw;
  hi.height = hh;
  const hctx = hi.getContext('2d')!;
  drawHiRes(hctx, hw, hh);

  const lo = document.createElement('canvas');
  lo.width = w;
  lo.height = h;
  const lctx = lo.getContext('2d')!;
  lctx.imageSmoothingEnabled = false;
  lctx.drawImage(hi, 0, 0, w, h);

  const img = lctx.getImageData(0, 0, w, h);
  const data = img.data;
  for (let i = 0; i < data.length; i += 4) {
    if (options.opaque) {
      data[i + 3] = 255;
    } else {
      data[i + 3] = data[i + 3] >= 128 ? 255 : 0;
    }
  }
  lctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(lo);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestMipmapLinearFilter;
  tex.anisotropy = 1;
  if (options.repeat) {
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  }
  return tex;
}

/** Draws a pointed organic leaf silhouette centered at (x, y) oriented along angle `ang`. */
function drawPointedLeaf(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  len: number,
  wid: number,
  ang: number
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  ctx.beginPath();
  ctx.moveTo(-len * 0.5, 0);
  ctx.quadraticCurveTo(-len * 0.05, -wid * 0.68, len * 0.5, 0);
  ctx.quadraticCurveTo(-len * 0.05, wid * 0.68, -len * 0.5, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * 64x128 (drawn at 256x512) fine weathered bark texture.
 * Low-contrast organic grain and subtle horizontal lenticels without harsh dark stripes,
 * allowing per-vertex colors to tint cleanly into dark oak, conifer brown, palm tan, or silver birch.
 */
export function createBarkTexture(): THREE.CanvasTexture {
  return renderSupersampledTexture(
    64,
    128,
    (ctx, W, H) => {
      ctx.fillStyle = 'rgb(192, 184, 174)';
      ctx.fillRect(0, 0, W, H);

      // Fine vertical bark ridges & subtle fiber grain (tiled cleanly across seam)
      for (let i = 0; i < 420; i++) {
        const x = hash2(i, 11) * W;
        const y = hash2(i, 23) * H;
        const pw = 3 + hash2(i, 37) * 6;
        const ph = 18 + hash2(i, 53) * 52;
        const tone = 0.8 + hash2(i, 71) * 0.24;
        ctx.fillStyle = rgbStr(196 * tone, 188 * tone, 178 * tone);
        for (const dy of [-H, 0, H]) {
          for (const dx of [-W, 0, W]) {
            ctx.beginPath();
            ctx.ellipse(x + dx, y + dy, pw * 0.5, ph * 0.5, (hash2(i, 83) - 0.5) * 0.1, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Subtle narrow bark fissures (avoid heavy vertical black stripes)
      for (let i = 0; i < 240; i++) {
        const x = hash2(i + 300, 17) * W;
        const y = hash2(i + 300, 41) * H;
        const fw = 1.4 + hash2(i + 300, 59) * 2.0;
        const fh = 14 + hash2(i + 300, 79) * 36;
        const dark = 0.58 + hash2(i + 300, 97) * 0.18;
        ctx.fillStyle = rgbStr(178 * dark, 168 * dark, 158 * dark, 0.72);
        for (const dy of [-H, 0, H]) {
          for (const dx of [-W, 0, W]) {
            ctx.beginPath();
            ctx.ellipse(x + dx, y + dy, fw * 0.5, fh * 0.5, 0, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Fine horizontal weathered lenticel flecks (adds birch/alder realism)
      for (let i = 0; i < 75; i++) {
        const x = hash2(i + 700, 13) * W;
        const y = hash2(i + 700, 29) * H;
        const lw = 8 + hash2(i + 700, 43) * 18;
        const lh = 1.5 + hash2(i + 700, 61) * 2.0;
        ctx.fillStyle = 'rgba(92, 86, 80, 0.45)';
        for (const dx of [-W, 0, W]) {
          ctx.beginPath();
          ctx.ellipse(x + dx, y, lw * 0.5, lh * 0.5, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    },
    { repeat: true, opaque: true }
  );
}

/**
 * 256x256 (drawn at 1024x1024) broadleaf crown texture:
 * PS2 / early-2000s downscaled real-leaf look with dense overlapping leafy twig clusters,
 * balanced muted olive-forest greens (neither neon chartreuse nor crushed black),
 * subtle branching inner twigs, and natural ragged bough openings without Swiss-cheese pinholes.
 */
export function createLeafClusterTexture(): THREE.CanvasTexture {
  return renderSupersampledTexture(256, 256, (ctx, W, H) => {
    const cx = W * 0.5;
    const cy = H * 0.48;

    // 22 organic bough clusters forming a full, naturally lobed crown
    const lobes = Array.from({ length: 22 }, (_, i) => {
      if (i < 7) {
        const a = (i / 7) * Math.PI * 2 + 0.35;
        const d = 82 + hash2(i, 19) * 52;
        return {
          x: cx + Math.cos(a) * d,
          y: cy + Math.sin(a) * d * 0.88,
          rx: 150 + hash2(i, 43) * 38,
          ry: 136 + hash2(i, 59) * 34,
        };
      }
      const j = i - 7;
      const a = (j / 15) * Math.PI * 2 + (hash2(j, 71) - 0.5) * 0.28;
      const dist = 205 + (hash2(j, 89) - 0.5) * 68;
      const ySquash = Math.sin(a) > 0.32 ? 0.78 : 0.92;
      return {
        x: cx + Math.cos(a) * dist,
        y: cy + Math.sin(a) * dist * ySquash - 10,
        rx: 126 + hash2(j, 103) * 44,
        ry: 112 + hash2(j, 113) * 38,
      };
    });

    // Only 4 subtle bough-gap notches + lower trunk fork opening (no noisy pinhole static)
    const skyHoles = [
      { x: cx - 150, y: cy - 68, r: 22 },
      { x: cx + 148, y: cy - 84, r: 20 },
      { x: cx - 88, y: cy + 102, r: 18 },
      { x: cx + 112, y: cy + 88, r: 18 },
    ];

    const isSkyGap = (px: number, py: number): boolean => {
      if (py > H * 0.81 && Math.abs(px - cx) < 28) return true;
      for (const h of skyHoles) {
        if (Math.hypot(px - h.x, py - h.y) < h.r) return true;
      }
      return false;
    };

    // Calibrated muted olive-forest green palette: natural depth without pitch-black crush or neon yellow
    const palette: Array<[number, number, number]> = [
      [32, 46, 24],   // 0 deep shadow crevice olive
      [46, 66, 34],   // 1 shaded inner foliage
      [60, 86, 44],   // 2 deep forest olive
      [74, 104, 52],  // 3 core body olive-green
      [88, 122, 60],  // 4 mid canopy green
      [104, 140, 68], // 5 lit natural leaf green
      [120, 156, 78], // 6 upper sage-olive highlight
      [136, 172, 88], // 7 warm sunlit leaf cluster
      [152, 186, 98], // 8 rare sunlit tip fleck
    ];

    // Subtle woody inner branches glimpsed inside lower fork
    ctx.strokeStyle = 'rgb(78, 64, 48)';
    ctx.lineCap = 'round';
    for (let b = 0; b < 6; b++) {
      const side = (b - 2.5) / 2.5;
      ctx.lineWidth = 7;
      ctx.beginPath();
      ctx.moveTo(cx + side * 8, H * 0.9);
      ctx.quadraticCurveTo(
        cx + side * 80,
        H * 0.67,
        cx + side * 195 + (hash2(b, 41) - 0.5) * 50,
        H * (0.36 + hash2(b, 67) * 0.22)
      );
      ctx.stroke();
    }

    // Pass 1: Dense shaded inner leaf mass so boughs read as solid overlapping foliage
    for (let i = 0; i < 1350; i++) {
      const lobe = lobes[i % lobes.length];
      const ang = hash2(i, 131) * Math.PI * 2;
      const rad = Math.pow(hash2(i, 149), 0.56);
      const px = lobe.x + Math.cos(ang) * lobe.rx * 0.9 * rad;
      const py = lobe.y + Math.sin(ang) * lobe.ry * 0.9 * rad + 8;
      if (px < 10 || px > W - 10 || py < 10 || py > H - 10 || isSkyGap(px, py)) continue;

      const idx = hash2(i, 167) < 0.45 ? 0 : 1;
      const c = palette[idx];
      const jitter = 0.9 + hash2(i, 181) * 0.2;
      ctx.fillStyle = rgbStr(c[0] * jitter, c[1] * jitter, c[2] * jitter);
      drawPointedLeaf(
        ctx,
        px,
        py,
        22 + hash2(i, 193) * 16,
        12 + hash2(i, 197) * 8,
        hash2(i, 211) * Math.PI * 2
      );
    }

    // Pass 2: Main overlapping leaf sprays grouped into coherent bough textures
    for (let i = 0; i < 3600; i++) {
      const lobe = lobes[(i * 7 + 3) % lobes.length];
      const ang = hash2(i + 2000, 19) * Math.PI * 2;
      const rad = Math.pow(hash2(i + 2000, 37), 0.54);
      const lx = Math.cos(ang) * lobe.rx * rad;
      const ly = Math.sin(ang) * lobe.ry * rad;
      const px = lobe.x + lx;
      const py = lobe.y + ly;
      if (px < 12 || px > W - 12 || py < 12 || py > H - 12 || isSkyGap(px, py)) continue;

      const heightLight = 1 - py / H;
      const rightLight = px / W;
      const lobeTop = 1 - (ly / Math.max(1, lobe.ry) + 1) * 0.5;
      const crownDist = Math.hypot(px - cx, py - cy) / (W * 0.45);
      const light =
        0.12 +
        heightLight * 0.3 +
        rightLight * 0.14 +
        lobeTop * 0.28 +
        cl(crownDist) * 0.14 +
        (hash2(i + 2000, 59) - 0.5) * 0.24;

      const len = 16 + hash2(i + 2000, 73) * 13;
      const wid = 8.5 + hash2(i + 2000, 89) * 6;
      const rot = ang + (hash2(i + 2000, 101) - 0.5) * 1.7;

      ctx.fillStyle = 'rgba(22, 34, 16, 0.26)';
      drawPointedLeaf(ctx, px - 1.5, py + 3.0, len * 1.02, wid * 1.02, rot);

      const pIdx = Math.min(7, Math.max(1, Math.floor(light * 7.8)));
      const c = palette[pIdx];
      const hueJitter = (hash2(i + 2000, 113) - 0.5) * 12;
      const valJitter = 0.92 + hash2(i + 2000, 127) * 0.16;
      ctx.fillStyle = rgbStr((c[0] + hueJitter) * valJitter, c[1] * valJitter, c[2] * valJitter);
      drawPointedLeaf(ctx, px, py, len, wid, rot);
    }

    // Pass 3: Sunlit upper & outer leaf clusters (muted sage-olive flecks)
    for (let i = 0; i < 720; i++) {
      const lobe = lobes[(i * 5 + 1) % lobes.length];
      const ang = hash2(i + 6000, 29) * Math.PI * 2;
      const rad = 0.3 + hash2(i + 6000, 47) * 0.74;
      const px = lobe.x + Math.cos(ang) * lobe.rx * rad;
      const py = lobe.y + Math.sin(ang) * lobe.ry * rad;
      if (px < 10 || px > W - 10 || py < 10 || py > H - 10 || isSkyGap(px, py)) continue;

      const upperBias = (1 - py / H) * 0.55 + (px / W) * 0.32;
      if (upperBias + hash2(i + 6000, 61) * 0.42 < 0.46) continue;

      const len = 12 + hash2(i + 6000, 79) * 10;
      const wid = 6.5 + hash2(i + 6000, 83) * 4.5;
      const rot = ang + (hash2(i + 6000, 97) - 0.5) * 1.2;

      ctx.fillStyle = 'rgba(28, 42, 20, 0.24)';
      drawPointedLeaf(ctx, px - 1, py + 2.2, len, wid, rot);

      const c = hash2(i + 6000, 109) > 0.65 ? palette[8] : palette[7];
      const vj = 0.94 + hash2(i + 6000, 121) * 0.12;
      ctx.fillStyle = rgbStr(c[0] * vj, c[1] * vj, c[2] * vj);
      drawPointedLeaf(ctx, px, py, len, wid, rot);
    }
  });
}

/**
 * 256x512 (drawn at 512x1024, 2x supersampled) conifer spruce/fir texture:
 * 16 overlapping drooping branch tiers with fine crisp needle strokes and natural spruce greens.
 */
export function createPineNeedleTexture(): THREE.CanvasTexture {
  return renderSupersampledTexture(
    256,
    512,
    (ctx, W, H) => {
      const cx = W * 0.5;
      const crownTop = 22;
      const crownBottom = 954;
      const tierCount = 16;

      const needlePalette: Array<[number, number, number]> = [
        [24, 38, 24],   // 0 deep interior shadow
        [34, 56, 36],   // 1 shaded tier underside
        [46, 74, 48],   // 2 dark spruce green
        [58, 94, 62],   // 3 core spruce needle
        [74, 114, 74],  // 4 mid bough green
        [92, 134, 88],  // 5 lit upper bough
        [112, 154, 104],// 6 outer needle tip
        [132, 172, 120],// 7 rare sunlit needle fleck
      ];

      // Dense inner spruce core so tiers read as full 3D boughs
      for (let i = 0; i < 1100; i++) {
        const tNorm = Math.pow(hash2(i, 13), 0.72);
        const ny = crownTop + 20 + tNorm * (crownBottom - crownTop - 34);
        const coreHalfW = (16 + Math.pow(tNorm, 0.82) * 162) * (0.72 + hash2(i, 29) * 0.3);
        const nx = cx + (hash2(i, 41) * 2 - 1) * coreHalfW;
        const len = 10 + hash2(i, 59) * 12;
        const ang = Math.PI * 0.5 + (nx > cx ? -0.42 : 0.42) + (hash2(i, 73) - 0.5) * 0.6;
        const c = hash2(i, 89) < 0.5 ? needlePalette[0] : needlePalette[1];
        ctx.strokeStyle = rgbStr(c[0], c[1], c[2]);
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(nx, ny);
        ctx.lineTo(nx + Math.cos(ang) * len, ny + Math.sin(ang) * len);
        ctx.stroke();
      }

      // Subtle central woody leader glimpsed inside lower gaps
      ctx.strokeStyle = 'rgb(76, 60, 46)';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(cx, crownTop + 70);
      ctx.lineTo(cx, H - 36);
      ctx.stroke();

      // Draw 16 overlapping drooping bough tiers
      for (let tIdx = 0; tIdx < tierCount; tIdx++) {
        const tNorm = tIdx / (tierCount - 1);
        const tierY = crownTop + tNorm * (crownBottom - crownTop);
        const tierHalfW = 22 + Math.pow(tNorm, 0.84) * 218 + (hash2(tIdx, 19) - 0.5) * 24;
        const tierDrop = 28 + tNorm * 58;

        const armCount = 5 + Math.floor(tNorm * 5);
        for (let a = 0; a < armCount; a++) {
          const u = armCount === 1 ? 0 : (a / (armCount - 1)) * 2 - 1;
          const side = Math.sign(u);
          const absU = Math.abs(u);
          const startX = cx + u * tierHalfW * 0.08;
          const startY = tierY + absU * 6;
          const endX = cx + u * tierHalfW * (0.85 + hash2(tIdx * 13 + a, 31) * 0.22);
          const endY = tierY + tierDrop * (0.36 + absU * 0.68) + (hash2(tIdx * 13 + a, 47) - 0.5) * 12;

          const needles = 58 + Math.floor(tNorm * 68);
          for (let n = 0; n < needles; n++) {
            const s = hash2(n + tIdx * 300 + a * 41, 61);
            const bx = startX + (endX - startX) * s;
            const by = startY + (endY - startY) * s + Math.sin(s * Math.PI) * 5;
            const spread = (hash2(n + a * 17, tIdx * 23 + 71) - 0.5) * (20 + s * 18);
            const len = 8 + hash2(n, tIdx * 31 + 83) * (13 + tNorm * 7);
            const wid = 2.1 + hash2(n, a * 29 + 97) * 1.4;

            const baseAng = side === 0 ? Math.PI * 0.5 : side > 0 ? 0.52 + s * 0.45 : Math.PI - (0.52 + s * 0.45);
            const ang = baseAng + (hash2(n, 107) - 0.5) * 0.88;

            const nx = bx + (hash2(n, 113) - 0.5) * 9;
            const ny = by + spread * 0.45;

            ctx.strokeStyle = rgbStr(needlePalette[0][0], needlePalette[0][1], needlePalette[0][2], 0.36);
            ctx.lineWidth = wid + 0.8;
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(nx, ny + 1.8);
            ctx.lineTo(nx + Math.cos(ang) * len, ny + 1.8 + Math.sin(ang) * len);
            ctx.stroke();

            const upperOfTier = cl(0.54 - spread / 34);
            const tipBoost = s * 0.34;
            const sunBoost = (nx / W) * 0.2 + (1 - tNorm) * 0.14;
            const tone =
              0.24 +
              upperOfTier * 0.3 +
              tipBoost +
              sunBoost +
              (hash2(n + tIdx * 97, a * 53) - 0.5) * 0.26;
            const pIdx = Math.min(7, Math.max(1, Math.floor(tone * 7.6)));
            const c = needlePalette[pIdx];
            const vj = 0.92 + hash2(n, 137) * 0.16;

            ctx.strokeStyle = rgbStr(c[0] * vj, c[1] * vj, c[2] * vj);
            ctx.lineWidth = wid;
            ctx.beginPath();
            ctx.moveTo(nx, ny);
            ctx.lineTo(nx + Math.cos(ang) * len, ny + Math.sin(ang) * len);
            ctx.stroke();
          }
        }
      }
    },
    { scale: 2 }
  );
}

/**
 * 128x128 (drawn at 512x512) grass tuft texture:
 * Dense fine curved tapered grass blades fanning outward from dark roots to natural meadow tips.
 */
export function createGrassBladeTexture(): THREE.CanvasTexture {
  return renderSupersampledTexture(128, 128, (ctx, W, H) => {
    const bladeCount = 62;
    for (let i = 0; i < bladeCount; i++) {
      const layer = i / bladeCount;
      const rootX = 28 + (i / (bladeCount - 1)) * (W - 56) + (hash2(i, 17) - 0.5) * 24;
      const height = H * (0.4 + hash2(i, 31) * 0.56);
      const lean = ((rootX / W - 0.5) * 1.45 + (hash2(i, 53) - 0.5) * 0.9) * 104;
      const baseW = 7 + hash2(i, 71) * 6;

      const tipX = cl(rootX + lean, 12, W - 12);
      const tipY = H - height;
      const ctrlX = rootX + lean * 0.35;
      const ctrlY = H - height * 0.56;

      const grad = ctx.createLinearGradient(rootX, H, tipX, tipY);
      const rDark = 34 + layer * 14;
      const gDark = 52 + layer * 20;
      const bDark = 24 + layer * 10;
      const tipTone = 0.8 + layer * 0.32 + (hash2(i, 89) - 0.5) * 0.14;
      grad.addColorStop(0, rgbStr(rDark, gDark, bDark));
      grad.addColorStop(0.5, rgbStr(72 * tipTone, 102 * tipTone, 46 * tipTone));
      grad.addColorStop(1, rgbStr(112 * tipTone, 146 * tipTone, 68 * tipTone));

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(rootX - baseW * 0.5, H + 6);
      ctx.quadraticCurveTo(ctrlX - baseW * 0.25, ctrlY, tipX, tipY);
      ctx.quadraticCurveTo(ctrlX + baseW * 0.25, ctrlY, rootX + baseW * 0.5, H + 6);
      ctx.closePath();
      ctx.fill();
    }
  });
}

/**
 * 64x64 (drawn at 256x256) ribbed desert cactus texture with sun-bleached spine tufts.
 */
export function createCactusTexture(): THREE.CanvasTexture {
  return renderSupersampledTexture(
    64,
    64,
    (ctx, W, H) => {
      ctx.fillStyle = 'rgb(56, 90, 38)';
      ctx.fillRect(0, 0, W, H);

      const ribs = 6;
      const ribW = W / ribs;
      for (let r = 0; r < ribs; r++) {
        const x0 = r * ribW;
        const grad = ctx.createLinearGradient(x0, 0, x0 + ribW, 0);
        grad.addColorStop(0, 'rgb(28, 50, 20)');
        grad.addColorStop(0.28, 'rgb(56, 92, 38)');
        grad.addColorStop(0.5, 'rgb(84, 122, 54)');
        grad.addColorStop(0.75, 'rgb(54, 88, 36)');
        grad.addColorStop(1, 'rgb(28, 50, 20)');
        ctx.fillStyle = grad;
        ctx.fillRect(x0, 0, ribW + 0.5, H);

        // Pale spine clusters along ridge crest
        const ridgeX = x0 + ribW * 0.5;
        for (let y = 16; y < H; y += 26) {
          ctx.strokeStyle = 'rgb(206, 198, 166)';
          ctx.lineWidth = 2;
          for (let s = -1; s <= 1; s++) {
            ctx.beginPath();
            ctx.moveTo(ridgeX, y);
            ctx.lineTo(ridgeX + s * 6, y - 5 + Math.abs(s) * 2);
            ctx.stroke();
          }
        }
      }
    },
    { repeat: true, opaque: true }
  );
}

/**
 * 256x256 (drawn at 512x512, 2x supersampled) pinnate palm frond texture:
 * Curved woody rachis with feathery overlapping lanceolate leaflets and 50% alpha cut-outs.
 */
export function createPalmFrondTexture(): THREE.CanvasTexture {
  return renderSupersampledTexture(
    256,
    256,
    (ctx, W, H) => {
      const cx = W * 0.5;

      // Central woody rachis tapering toward tip
      ctx.strokeStyle = 'rgb(86, 102, 42)';
      ctx.lineWidth = 11;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx, H - 6);
      ctx.lineTo(cx, 12);
      ctx.stroke();

      // Paired feathery leaflets thick enough to survive 2x -> 1x nearest-downscaling cleanly
      const pairs = 38;
      for (let i = 0; i < pairs; i++) {
        const t = i / (pairs - 1);
        const ry = H - 20 - t * (H - 40);
        const span = Math.sin(Math.pow(t, 0.58) * Math.PI * 0.94) * (W * 0.44) + 26;

        for (const side of [-1, 1]) {
          const droop = 20 + (1 - t) * 14 + (hash2(i, side + 9) - 0.5) * 10;
          const tipX = cx + side * span * (0.94 + hash2(i, side + 23) * 0.12);
          const tipY = ry - 20 + droop;
          const midX = cx + side * span * 0.5;
          const midY = ry - 20;

          const shade = 0.74 + t * 0.3 + (side > 0 ? 0.06 : -0.04);
          ctx.fillStyle = rgbStr(64 * shade, 102 * shade, 36 * shade);
          ctx.beginPath();
          ctx.moveTo(cx, ry + 8);
          ctx.quadraticCurveTo(midX, midY - 9, tipX, tipY);
          ctx.quadraticCurveTo(midX, midY + 10, cx, ry - 7);
          ctx.closePath();
          ctx.fill();
        }
      }
    },
    { scale: 2 }
  );
}

// ---- Geometry helpers: exactly TWO crossing foliage cards per crown/bush/grass ----

/**
 * Assigns outward+upward canopy normals to flat foliage cards so crossed double-sided
 * cards receive balanced sky & sun lighting while keeping the center X seam clear.
 */
function setCanopyNormals(geo: THREE.BufferGeometry, crownMidY: number, upBias = 2.6): THREE.BufferGeometry {
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const nx = pos.getX(i);
    const ny = Math.max(0.45, pos.getY(i) - crownMidY + upBias);
    const nz = pos.getZ(i);
    const inv = 1 / Math.hypot(nx, ny, nz);
    norm.setXYZ(i, nx * inv, ny * inv, nz * inv);
  }
  norm.needsUpdate = true;
  return geo;
}

/**
 * Single vertical foliage card grounded at `baseY`, pivoted cleanly so slight 2-4 deg
 * tilts rotate around the trunk attachment rather than floating away.
 */
function crownCard(
  w: number,
  h: number,
  baseY: number,
  yaw: number,
  tiltX = 0,
  tiltZ = 0
): THREE.BufferGeometry {
  const card = new THREE.PlaneGeometry(w, h, 1, 1);
  card.translate(0, h * 0.5, 0);
  card.rotateX(tiltX);
  card.rotateZ(tiltZ);
  card.rotateY(yaw);
  card.translate(0, baseY, 0);
  return setCanopyNormals(card, baseY + h * 0.45, 2.6);
}

/** Arched palm frond card with bottom edge at origin. */
function makePalmFrondCard(width: number, length: number, droop = 0.34, vFold = 0.22): THREE.BufferGeometry {
  const plane = new THREE.PlaneGeometry(width, length, 1, 2);
  plane.translate(0, length * 0.5, 0);
  const pos = plane.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const x = pos.getX(i);
    const t = y / length;
    pos.setZ(i, t * t * length * droop - Math.abs(x) * vFold);
  }
  plane.computeVertexNormals();
  return plane;
}

const lerpShade = (y: number, y0: number, h: number, lo: number, hi: number): number =>
  lo + (hi - lo) * cl((y - y0) / h);

/**
 * PSX Spruce / Conifer (14 triangles < 24, ~11.5m tall):
 * - 5-sided tapered trunk running ~60% up into the crown (y = 0..7.7m, Group 0)
 * - EXACTLY 2 vertical cards crossing at 90 degrees (one ~10% larger, tilted ~3 deg, Group 1)
 */
export function buildConiferGeometry(): THREE.BufferGeometry {
  const bark: THREE.BufferGeometry[] = [];
  const fol: THREE.BufferGeometry[] = [];

  // 5-sided tapered trunk running 60% into the 1.8..11.6m crown (10 tris)
  const trunk = new THREE.CylinderGeometry(0.07, 0.36, 7.7, 5, 1, true);
  trunk.translate(0, 3.85, 0);
  bark.push(
    paintFlat(trunk, (_x, y, _z, nx) => {
      const lit = 0.92 + nx * 0.12 + cl(y / 8) * 0.08;
      return [cl(0.52 * lit), cl(0.42 * lit), cl(0.33 * lit)];
    })
  );

  // Exactly 2 vertical cards crossing at 90 deg (4 tris); second card ~10% larger
  const cardSpecs = [
    { w: 5.5, h: 9.2, baseY: 1.8, yaw: 0.2, tiltX: 0.045, tiltZ: -0.035, tone: 1.0 },
    { w: 6.05, h: 10.0, baseY: 1.7, yaw: 0.2 + Math.PI / 2, tiltX: -0.05, tiltZ: 0.04, tone: 0.92 },
  ];
  for (const s of cardSpecs) {
    const card = crownCard(s.w, s.h, s.baseY, s.yaw, s.tiltX, s.tiltZ);
    fol.push(
      paintGeometry(card, (_x, y) => {
        const v = lerpShade(y, s.baseY, s.h, 0.84, 1.02) * s.tone;
        return [cl(0.95 * v), cl(1.0 * v), cl(0.96 * v)];
      })
    );
  }

  return mergeBarkAndFoliage(bark, fol);
}

/**
 * PSX Oak / Beech Broadleaf (42 triangles < 44, ~10.6m tall, ~8.5m wide):
 * - Flared 5-sided trunk rising ~60% into crown (y = 0..7.5m) + 3 crooked lower limbs (Group 0)
 * - EXACTLY 2 vertical cards crossing at 90 degrees (one ~10% larger, tilted ~3 deg, Group 1)
 */
export function buildBroadleafGeometry(): THREE.BufferGeometry {
  const bark: THREE.BufferGeometry[] = [];
  const fol: THREE.BufferGeometry[] = [];

  // 5-sided 2-segment flared trunk entering ~60% of the 3.0..10.6m crown (20 tris)
  const trunk = new THREE.CylinderGeometry(0.11, 0.42, 7.5, 5, 2, true);
  trunk.translate(0, 3.75, 0);
  const tPos = trunk.attributes.position;
  for (let i = 0; i < tPos.count; i++) {
    if (tPos.getY(i) < 0.6) {
      tPos.setX(i, tPos.getX(i) * 1.28);
      tPos.setZ(i, tPos.getZ(i) * 1.28);
    }
  }
  perturbVertices(trunk, 301, 0.06, 0.0, 0.06);
  bark.push(
    paintFlat(trunk, (_x, y, _z, nx) => {
      const lit = 0.92 + nx * 0.12 + cl(y / 7.5) * 0.08;
      return [cl(0.54 * lit), cl(0.44 * lit), cl(0.35 * lit)];
    })
  );

  // 3 primary limbs branching into the crown (3 * 6 = 18 tris)
  [0.35, 2.45, 4.55].forEach((yaw, i) => {
    const limb = new THREE.CylinderGeometry(0.06, 0.14, 2.2, 3, 1, true);
    limb.translate(0, 1.1, 0);
    limb.rotateX(0.46 + i * 0.05);
    limb.rotateY(yaw);
    limb.translate(0, 3.6, 0);
    bark.push(paintFlat(limb, () => [0.5, 0.41, 0.32]));
  });

  // Exactly 2 vertical cards crossing at 90 deg (4 tris); second card ~10% larger
  const cardSpecs = [
    { w: 8.1, h: 7.2, baseY: 3.1, yaw: 0.25, tiltX: 0.045, tiltZ: -0.04, tone: 1.0 },
    { w: 8.9, h: 7.85, baseY: 2.95, yaw: 0.25 + Math.PI / 2, tiltX: -0.05, tiltZ: 0.038, tone: 0.92 },
  ];
  for (const s of cardSpecs) {
    const card = crownCard(s.w, s.h, s.baseY, s.yaw, s.tiltX, s.tiltZ);
    fol.push(
      paintGeometry(card, (_x, y) => {
        const v = lerpShade(y, s.baseY, s.h, 0.84, 1.02) * s.tone;
        return [cl(0.96 * v), cl(1.0 * v), cl(0.95 * v)];
      })
    );
  }

  return mergeBarkAndFoliage(bark, fol);
}

/**
 * PSX Silver Birch (82 triangles < 90, ~10.0m tall):
 * - Slender curving 5-sided pale trunk with dark patches running ~60% up into crown (y = 0..7.7m) + 3 twigs (Group 0)
 * - EXACTLY 2 vertical cards crossing at 90 degrees in natural sage-olive green (one ~10% larger, tilted ~3 deg, Group 1)
 */
export function buildBirchGeometry(): THREE.BufferGeometry {
  const bark: THREE.BufferGeometry[] = [];
  const fol: THREE.BufferGeometry[] = [];

  // 5-sided 6-segment curved pale trunk with flared base and per-face dark patches (60 tris)
  const trunk = new THREE.CylinderGeometry(0.06, 0.22, 7.7, 5, 6, true);
  trunk.translate(0, 3.85, 0);
  const pos = trunk.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const flare = y < 0.6 ? 1.25 : 1.0;
    pos.setX(i, pos.getX(i) * flare + Math.sin(y * 0.4) * 0.14);
    pos.setZ(i, pos.getZ(i) * flare);
  }
  bark.push(
    paintFlat(trunk, (cx, cy, cz, nx) => {
      const seg = Math.floor(cy / 1.15);
      const faceSeed = Math.round((cx + cz) * 19);
      const darkPatch = hash2(seg * 3 + 7, faceSeed + 11) > 0.84;
      const baseWeather = cy < 0.7 ? 0.82 : 1.0;
      const lit = (0.92 + nx * 0.08) * baseWeather;
      return darkPatch ? [0.46 * baseWeather, 0.45 * baseWeather, 0.42 * baseWeather] : [cl(0.84 * lit), cl(0.84 * lit), cl(0.81 * lit)];
    })
  );

  // 3 slender pale twigs inside the crown (3 * 6 = 18 tris)
  [
    { y: 4.3, yaw: 0.7, tilt: 0.52, len: 1.9 },
    { y: 5.0, yaw: 2.8, tilt: 0.5, len: 1.8 },
    { y: 5.6, yaw: 4.9, tilt: 0.46, len: 1.6 },
  ].forEach((b) => {
    const limb = new THREE.CylinderGeometry(0.03, 0.07, b.len, 3, 1, true);
    limb.translate(0, b.len * 0.5, 0);
    limb.rotateX(b.tilt);
    limb.rotateY(b.yaw);
    limb.translate(Math.sin(b.y * 0.4) * 0.14, b.y, 0);
    bark.push(paintFlat(limb, () => [0.78, 0.78, 0.74]));
  });

  // Exactly 2 vertical cards crossing at 90 deg (4 tris); natural olive-birch foliage
  const cardSpecs = [
    { w: 5.2, h: 5.4, baseY: 4.2, yaw: 0.15, tiltX: 0.045, tiltZ: -0.04, tone: 1.0 },
    { w: 5.75, h: 5.95, baseY: 4.05, yaw: 0.15 + Math.PI / 2, tiltX: -0.055, tiltZ: 0.035, tone: 0.93 },
  ];
  for (const s of cardSpecs) {
    const card = crownCard(s.w, s.h, s.baseY, s.yaw, s.tiltX, s.tiltZ);
    fol.push(
      paintGeometry(card, (_x, y) => {
        const v = lerpShade(y, s.baseY, s.h, 0.86, 1.04) * s.tone;
        return [cl(0.95 * v), cl(1.0 * v), cl(0.88 * v)];
      })
    );
  }

  return mergeBarkAndFoliage(bark, fol);
}

/**
 * PSX Bush / Shrub (22 triangles = 4 foliage + 18 stems, ~1.55m tall):
 * - 3 woody crooked stems fanning upward from ground (Group 0)
 * - EXACTLY 2 vertical cards crossing at 90 degrees (one ~10% larger, tilted ~3.5 deg, Group 1)
 */
export function buildShrubGeometry(): THREE.BufferGeometry {
  const bark: THREE.BufferGeometry[] = [];
  const fol: THREE.BufferGeometry[] = [];

  // 3 thin woody stems inside the bush (3 * 6 = 18 tris)
  [0.4, 2.5, 4.6].forEach((yaw, i) => {
    const stem = new THREE.CylinderGeometry(0.025, 0.06, 0.95, 3, 1, true);
    stem.translate(0, 0.475, 0);
    stem.rotateX(0.32 + i * 0.05);
    stem.rotateY(yaw);
    bark.push(paintFlat(stem, () => [0.46, 0.37, 0.28]));
  });

  // Exactly 2 vertical cards crossing at 90 deg (4 tris); second card ~10% larger
  const cardSpecs = [
    { w: 1.85, h: 1.42, baseY: 0.0, yaw: 0.35, tiltX: 0.05, tiltZ: -0.04, tone: 1.0 },
    { w: 2.04, h: 1.56, baseY: 0.0, yaw: 0.35 + Math.PI / 2, tiltX: -0.055, tiltZ: 0.045, tone: 0.92 },
  ];
  for (const s of cardSpecs) {
    const card = crownCard(s.w, s.h, s.baseY, s.yaw, s.tiltX, s.tiltZ);
    fol.push(
      paintGeometry(card, (_x, y) => {
        const v = lerpShade(y, 0, s.h, 0.84, 1.02) * s.tone;
        return [cl(0.94 * v), cl(1.0 * v), cl(0.9 * v)];
      })
    );
  }

  return mergeBarkAndFoliage(bark, fol);
}

/**
 * PSX Grass Tuft (4 triangles exact, ~0.95m tall):
 * EXACTLY 2 crossed vertical cards (one ~10% larger, tilted ~3.5 deg), dark roots to natural tips.
 */
export function buildGrassTuftGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const cardSpecs = [
    { w: 1.3, h: 0.9, yaw: 0.3, tiltX: 0.06, tiltZ: -0.04, tone: 1.0 },
    { w: 1.43, h: 0.99, yaw: 0.3 + Math.PI / 2, tiltX: -0.05, tiltZ: 0.055, tone: 0.92 },
  ];
  for (const s of cardSpecs) {
    const card = crownCard(s.w, s.h, -0.02, s.yaw, s.tiltX, s.tiltZ);
    parts.push(
      paintGeometry(card, (_x, y) => {
        const t = cl(y / s.h);
        const v = (0.82 + t * 0.2) * s.tone;
        return [cl(0.94 * v), cl(1.0 * v), cl(0.9 * v)];
      })
    );
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * PSX Boulder (~72 triangles):
 * Two faceted low-poly rocks, flat per-face colors, mossy upper surfaces.
 */
export function buildBoulderGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const stones = [
    { x: 0, y: 0.3, z: 0, r: 0.92, sx: 1.22, sy: 0.72, sz: 0.95, seed: 809 },
    { x: 0.62, y: 0.12, z: 0.38, r: 0.48, sx: 1.1, sy: 0.65, sz: 1.0, seed: 823 },
  ];
  for (const s of stones) {
    const geo = new THREE.DodecahedronGeometry(s.r, 0);
    geo.scale(s.sx, s.sy, s.sz);
    perturbVertices(geo, s.seed, 0.2, 0.14, 0.2);
    geo.translate(s.x, s.y, s.z);
    parts.push(
      paintFlat(geo, (_x, y, _z, _nx, ny) => {
        const moss = ny > 0.52 && y > 0.18;
        const base = 0.44 + Math.max(0, ny) * 0.22;
        return moss ? [base - 0.1, base + 0.09, base - 0.14] : [base, base, base - 0.02];
      })
    );
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * PSX Desert Saguaro Cactus (~74 triangles):
 * Flat-shaded 6-sided column with pyramid tip and 2 blocky upward arms.
 */
export function buildCactusGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const stem = new THREE.CylinderGeometry(0.24, 0.29, 3.85, 6, 2, true);
  stem.translate(0, 1.925, 0);
  parts.push(
    paintFlat(stem, (_x, y, _z, nx) => {
      const t = cl(y / 3.9);
      const lit = 0.92 + nx * 0.12;
      return [cl((0.76 + t * 0.14) * lit), cl((0.88 + t * 0.1) * lit), cl((0.72 + t * 0.12) * lit)];
    })
  );

  const cap = new THREE.ConeGeometry(0.24, 0.28, 6, 1, true);
  cap.translate(0, 3.99, 0);
  parts.push(paintFlat(cap, () => [0.9, 0.98, 0.82]));

  const arms = [
    { y: 1.85, yaw: 0.35, out: 0.58, up: 1.35, r: 0.17 },
    { y: 2.35, yaw: 3.45, out: 0.52, up: 1.05, r: 0.16 },
  ];
  for (const a of arms) {
    const horiz = new THREE.CylinderGeometry(a.r, a.r * 1.05, a.out, 5, 1, true);
    horiz.rotateZ(-Math.PI / 2);
    horiz.translate(a.out * 0.5, 0, 0);
    horiz.rotateY(a.yaw);
    horiz.translate(0, a.y, 0);
    parts.push(paintFlat(horiz, () => [0.78, 0.9, 0.74]));

    const vert = new THREE.CylinderGeometry(a.r * 0.9, a.r, a.up, 5, 1);
    vert.translate(Math.cos(a.yaw) * a.out, a.y + a.up * 0.5, -Math.sin(a.yaw) * a.out);
    parts.push(paintFlat(vert, () => [0.88, 0.98, 0.82]));
  }

  const merged = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return merged;
}

/**
 * PSX Coastal / Subtropical Palm (~92 triangles):
 * 5-sided curved ringed trunk (Group 0) + 8 pixel-cut arching frond cards (Group 1).
 */
export function buildPalmGeometry(): THREE.BufferGeometry {
  const barkParts: THREE.BufferGeometry[] = [];
  const foliageParts: THREE.BufferGeometry[] = [];

  const trunk = new THREE.CylinderGeometry(0.14, 0.28, 8.6, 5, 6, true);
  trunk.translate(0, 4.3, 0);
  const pos = trunk.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.max(0, y / 8.6);
    const flare = y < 0.5 ? 1.25 : 1.0;
    pos.setX(i, pos.getX(i) * flare + t * t * 0.85);
    pos.setZ(i, pos.getZ(i) * flare);
  }
  barkParts.push(
    paintFlat(trunk, (_x, y, _z, nx) => {
      const seg = Math.floor(y / 1.35);
      const band = seg % 2 === 0 ? 1.0 : 0.84;
      const lit = (0.92 + nx * 0.1) * band;
      return [cl(0.66 * lit), cl(0.55 * lit), cl(0.44 * lit)];
    })
  );

  const crownX = 0.85;
  const crownY = 8.2;
  const frondCount = 8;
  for (let i = 0; i < frondCount; i++) {
    const yaw = (i / frondCount) * Math.PI * 2 + (hash2(i, 17) - 0.5) * 0.2;
    const tilt = i % 2 === 0 ? 1.3 : 0.92;
    const frond = makePalmFrondCard(2.45, 3.8, 0.36, 0.22);
    frond.rotateX(tilt);
    frond.rotateY(yaw);
    frond.translate(crownX, crownY, 0);
    foliageParts.push(
      paintGeometry(frond, (_x, y) => {
        const lift = cl((y - 6.5) / 3.0);
        return [0.9 + lift * 0.1, 0.98 + lift * 0.02, 0.8 + lift * 0.12];
      })
    );
  }

  return mergeBarkAndFoliage(barkParts, foliageParts);
}

/**
 * PSX Cypress / Columnar Poplar (14 triangles, ~9.5m tall):
 * - Slim 5-sided tapered trunk running ~60% into crown (y = 0..6.2m, Group 0)
 * - EXACTLY 2 narrow vertical cards crossing at 90 degrees (one ~10% larger, tilted ~2.5 deg, Group 1)
 */
export function buildCypressGeometry(): THREE.BufferGeometry {
  const bark: THREE.BufferGeometry[] = [];
  const fol: THREE.BufferGeometry[] = [];

  // 5-sided tapered trunk rising 60% into the 1.1..9.5m crown (10 tris)
  const trunk = new THREE.CylinderGeometry(0.06, 0.26, 6.2, 5, 1, true);
  trunk.translate(0, 3.1, 0);
  bark.push(paintFlat(trunk, () => [0.45, 0.36, 0.28]));

  // Exactly 2 narrow flame-proportioned cards crossing at 90 deg (4 tris)
  // Remap UV slightly inward & upward onto dense cypress flame profile of pineTex
  const cardSpecs = [
    { w: 2.55, h: 7.9, baseY: 1.15, yaw: 0.1, tiltX: 0.04, tiltZ: -0.035, tone: 1.0 },
    { w: 2.8, h: 8.6, baseY: 1.0, yaw: 0.1 + Math.PI / 2, tiltX: -0.042, tiltZ: 0.035, tone: 0.92 },
  ];
  for (const s of cardSpecs) {
    const card = crownCard(s.w, s.h, s.baseY, s.yaw, s.tiltX, s.tiltZ);
    const uv = card.attributes.uv;
    for (let i = 0; i < uv.count; i++) {
      uv.setY(i, 0.08 + uv.getY(i) * 0.9);
    }
    fol.push(
      paintGeometry(card, (_x, y) => {
        const v = lerpShade(y, s.baseY, s.h, 0.78, 0.96) * s.tone;
        return [cl(0.86 * v), cl(0.96 * v), cl(0.8 * v)];
      })
    );
  }

  return mergeBarkAndFoliage(bark, fol);
}

export interface FoliageUniforms {
  uTime: { value: number };
  uWind: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSunGlow: { value: THREE.Color };
  uShaderQuality: { value: number };
  uCloudShadowMap: { value: THREE.Texture | null };
  uShadowCenterXZ: { value: THREE.Vector2 };
  uShadowSpanM: { value: number };
  uCloudBaseY: { value: number };
  uCloudTopY: { value: number };
  uCloudCover: { value: number };
  uCloudShadowStrength: { value: number };
  uShadowClipmap: { value: THREE.Texture | null };
  uShadowClipmapBounds: { value: THREE.Vector4 };
}

/**
 * Creates a fast MeshLambertMaterial with alpha-tested foliage/bark texture,
 * trunk-anchored crown wind sway (or height-based sway for grass/bushes),
 * subtle ground-root AO, backlit solar translucency, projected cloud shadows,
 * and smooth outer-radius scale fade.
 */
export function createFoliageMaterial(options: {
  map?: THREE.Texture;
  alphaTest?: number;
  doubleSided?: boolean;
  windAmplitude: number;
  fadeStart: number;
  fadeEnd: number;
  translucency?: number;
  uniforms: FoliageUniforms;
}): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    map: options.map ?? null,
    alphaTest: options.alphaTest ?? 0,
    vertexColors: true,
    side: options.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    shadowSide: options.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });

  // Tree foliage cards use fadeEnd >= 600 & alphaTest > 0; grass/bushes keep height-based sway.
  const isTreeFoliage = options.fadeEnd >= 600 && (options.alphaTest ?? 0) > 0;

  mat.customProgramCacheKey = () => 'foliage-shader-v5';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = options.uniforms.uTime;
    shader.uniforms.uWind = options.uniforms.uWind;
    shader.uniforms.uSunDir = options.uniforms.uSunDir;
    shader.uniforms.uSunGlow = options.uniforms.uSunGlow;
    shader.uniforms.uShaderQuality = options.uniforms.uShaderQuality;
    shader.uniforms.uCloudShadowMap = options.uniforms.uCloudShadowMap;
    shader.uniforms.uShadowCenterXZ = options.uniforms.uShadowCenterXZ;
    shader.uniforms.uShadowSpanM = options.uniforms.uShadowSpanM;
    shader.uniforms.uCloudBaseY = options.uniforms.uCloudBaseY;
    shader.uniforms.uCloudTopY = options.uniforms.uCloudTopY;
    shader.uniforms.uCloudCover = options.uniforms.uCloudCover;
    shader.uniforms.uCloudShadowStrength = options.uniforms.uCloudShadowStrength;
    shader.uniforms.uShadowClipmap = options.uniforms.uShadowClipmap;
    shader.uniforms.uShadowClipmapBounds = options.uniforms.uShadowClipmapBounds;
    shader.uniforms.uFadeStart = { value: options.fadeStart };
    shader.uniforms.uFadeEnd = { value: options.fadeEnd };
    shader.uniforms.uWindAmp = { value: options.windAmplitude };
    shader.uniforms.uTreeCrownSway = { value: isTreeFoliage ? 1.0 : 0.0 };
    shader.uniforms.uTranslucency = { value: options.translucency ?? 0.0 };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWind;
        uniform float uFadeStart;
        uniform float uFadeEnd;
        uniform float uWindAmp;
        uniform float uTreeCrownSway;
        varying float vRootY;
        varying vec3 vFolWP;
        varying vec3 vFolViewDir;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRootY = position.y;
        vec3 instPos = vec3(0.0);
        #ifdef USE_INSTANCING
          instPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        if (uWindAmp > 0.001) {
          float hWeight;
          if (uTreeCrownSway > 0.5) {
            float uvY = clamp(uv.y, 0.0, 1.0);
            float axisDist = length(position.xz);
            float radial = smoothstep(0.15, 1.8, axisDist);
            hWeight = smoothstep(0.02, 0.88, uvY) * (0.28 + 0.72 * radial);
          } else {
            hWeight = smoothstep(0.15, 3.5, position.y);
          }
          float phase = instPos.x * 0.13 + instPos.z * 0.17 + uTime * 1.8;
          float gust = sin(phase) * 0.65 + cos(phase * 1.7 + instPos.z * 0.07) * 0.35;
          transformed.x += gust * hWeight * uWind * uWindAmp;
          transformed.z += sin(phase * 0.83 + 1.1) * 0.6 * hWeight * uWind * uWindAmp;
        }
        float camDist = length(instPos.xz - cameraPosition.xz);
        float distFade = 1.0 - smoothstep(uFadeStart, uFadeEnd, camDist);
        transformed *= mix(0.01, 1.0, distFade);
        vec4 fWp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          fWp = instanceMatrix * fWp;
        #endif
        fWp = modelMatrix * fWp;
        vFolWP = fWp.xyz;
        vFolViewDir = fWp.xyz - cameraPosition;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform vec3 uSunGlow;
        uniform float uShaderQuality;
        uniform float uTranslucency;
        uniform sampler2D uCloudShadowMap;
        uniform vec2 uShadowCenterXZ;
        uniform float uShadowSpanM;
        uniform float uCloudBaseY;
        uniform float uCloudTopY;
        uniform float uCloudCover;
        uniform float uCloudShadowStrength;
        uniform sampler2D uShadowClipmap;
        uniform vec4 uShadowClipmapBounds;
        varying float vRootY;
        varying vec3 vFolWP;
        varying vec3 vFolViewDir;

        float sampleFoliageShadowClipmap(vec2 wxz) {
          if (uShadowClipmapBounds.w < 0.5 || uSunDir.y <= 0.0) return 1.0;
          vec2 cUv = (wxz - uShadowClipmapBounds.xy) / max(100.0, uShadowClipmapBounds.z);
          vec2 e = abs(cUv - 0.5) * 2.0;
          float edgeFade = smoothstep(0.88, 1.0, max(e.x, e.y));
          if (edgeFade >= 0.999) return 1.0;
          float vis = texture2D(uShadowClipmap, clamp(cUv, vec2(0.001), vec2(0.999))).r;
          float sunFade = smoothstep(0.0, 0.03, uSunDir.y);
          return mix(1.0, mix(vis, 1.0, edgeFade), sunFade);
        }

        float sampleFoliageCloudShadow(vec3 wp) {
          if (uCloudShadowStrength <= 0.005 || uCloudCover <= 0.005 || uSunDir.y <= 0.02) return 1.0;
          float sy = max(0.16, uSunDir.y);
          float elevBelow = max(0.0, uCloudBaseY - wp.y);
          vec2 baseXZ = wp.xz + uSunDir.xz * (elevBelow / sy);
          vec2 sUv = (baseXZ - uShadowCenterXZ) / max(100.0, uShadowSpanM) + 0.5;
          vec2 edgeDist = abs(sUv - 0.5) * 2.0;
          float mapValid = 1.0 - smoothstep(0.84, 1.0, max(edgeDist.x, edgeDist.y));
          float tMap = texture2D(uCloudShadowMap, clamp(sUv, vec2(0.002), vec2(0.998))).r;
          float fallbackT = 1.0 - uCloudCover * 0.45;
          float cloudT = mix(fallbackT, tMap, mapValid);
          float aboveFade = smoothstep(uCloudTopY, uCloudBaseY, wp.y);
          float atten = (1.0 - cloudT) * uCloudShadowStrength * aboveFade;
          return clamp(1.0 - atten, 0.08, 1.0);
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        if (uShaderQuality > 0.5) {
          diffuseColor.rgb *= mix(0.76, 1.0, smoothstep(0.0, 0.75, vRootY));
        }`
      )
      .replace(
        '#include <lights_fragment_begin>',
        `float _fClipVis = sampleFoliageShadowClipmap(vFolWP.xz);
        ${patchLightsFragmentBeginForShadowClipmap(THREE.ShaderChunk.lights_fragment_begin, '_fClipVis')}`
      )
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        float fCloudShadow = sampleFoliageCloudShadow(vFolWP);
        reflectedLight.directDiffuse *= fCloudShadow;
        reflectedLight.indirectDiffuse *= mix(vec3(0.54, 0.60, 0.72), vec3(1.0), fCloudShadow);`
      )
      .replace(
        '#include <opaque_fragment>',
        `if (uShaderQuality > 0.5 && uTranslucency > 0.01 && uSunDir.y > -0.05) {
          vec3 vDir = normalize(vFolViewDir);
          float backLit = pow(clamp(dot(vDir, uSunDir), 0.0, 1.0), 3.0);
          float sunVis = smoothstep(-0.04, 0.14, uSunDir.y);
          float sssScale = uTranslucency * (uShaderQuality > 1.5 ? 0.85 : 0.55) * fCloudShadow * _fClipVis;
          outgoingLight += diffuseColor.rgb * uSunGlow * backLit * sunVis * sssScale;
        }
        #include <opaque_fragment>`
      );
  };

  return mat;
}
