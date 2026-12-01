/**
 * Multi-scale structural diffusion + boundary texture transfer inpainting.
 * Runs 100% locally in the browser on an ImageData + binary mask (Uint8Array: 1 = remove, 0 = keep).
 */

function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

/**
 * Dilates a binary mask by `radius` pixels so edge halos around objects are cleanly absorbed.
 */
function dilateMask(mask, w, h, radius) {
  if (radius <= 0) return mask;
  const out = new Uint8Array(mask);
  const r2 = radius * radius;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x] === 0) continue;
      const y0 = Math.max(0, y - radius);
      const y1 = Math.min(h - 1, y + radius);
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      for (let ny = y0; ny <= y1; ny++) {
        const dy = ny - y;
        for (let nx = x0; nx <= x1; nx++) {
          const dx = nx - x;
          if (dx * dx + dy * dy <= r2) {
            out[ny * w + nx] = 1;
          }
        }
      }
    }
  }
  return out;
}

/**
 * Fast boundary-inward onion-peel fill + Gauss-Seidel harmonic diffusion inside a bounding box.
 */
function harmonicInpaintBox(data, mask, w, h, bx0, by0, bx1, by1, iterations) {
  const bw = bx1 - bx0 + 1;
  const bh = by1 - by0 + 1;
  const localMask = new Uint8Array(bw * bh);
  const rBuf = new Float32Array(bw * bh);
  const gBuf = new Float32Array(bw * bh);
  const bBuf = new Float32Array(bw * bh);

  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const gx = bx0 + x;
      const gy = by0 + y;
      const li = y * bw + x;
      const gi = (gy * w + gx) * 4;
      localMask[li] = mask[gy * w + gx];
      rBuf[li] = data[gi];
      gBuf[li] = data[gi + 1];
      bBuf[li] = data[gi + 2];
    }
  }

  // Step 1: Onion-peel initialization from known boundary inward (gives instant accurate seed)
  const filled = new Uint8Array(bw * bh);
  for (let i = 0; i < bw * bh; i++) {
    filled[i] = localMask[i] === 0 ? 1 : 0;
  }

  let remaining = 0;
  for (let i = 0; i < bw * bh; i++) {
    if (!filled[i]) remaining++;
  }

  let safety = bw + bh + 4;
  while (remaining > 0 && safety-- > 0) {
    const toFill = [];
    for (let y = 0; y < bh; y++) {
      for (let x = 0; x < bw; x++) {
        const li = y * bw + x;
        if (filled[li]) continue;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let cnt = 0;
        if (x > 0 && filled[li - 1]) { sr += rBuf[li - 1]; sg += gBuf[li - 1]; sb += bBuf[li - 1]; cnt++; }
        if (x < bw - 1 && filled[li + 1]) { sr += rBuf[li + 1]; sg += gBuf[li + 1]; sb += bBuf[li + 1]; cnt++; }
        if (y > 0 && filled[li - bw]) { sr += rBuf[li - bw]; sg += gBuf[li - bw]; sb += bBuf[li - bw]; cnt++; }
        if (y < bh - 1 && filled[li + bw]) { sr += rBuf[li + bw]; sg += gBuf[li + bw]; sb += bBuf[li + bw]; cnt++; }
        if (cnt > 0) {
          toFill.push(li, sr / cnt, sg / cnt, sb / cnt);
        }
      }
    }
    if (toFill.length === 0) break;
    for (let k = 0; k < toFill.length; k += 4) {
      const idx = toFill[k];
      rBuf[idx] = toFill[k + 1];
      gBuf[idx] = toFill[k + 2];
      bBuf[idx] = toFill[k + 3];
      filled[idx] = 1;
      remaining--;
    }
  }

  // Step 2: Successive Over-Relaxation (SOR) harmonic smoothing for seamless gradients
  const omega = 1.65;
  for (let iter = 0; iter < iterations; iter++) {
    for (let y = 1; y < bh - 1; y++) {
      const row = y * bw;
      for (let x = 1; x < bw - 1; x++) {
        const li = row + x;
        if (!localMask[li]) continue;
        const avgR = (rBuf[li - 1] + rBuf[li + 1] + rBuf[li - bw] + rBuf[li + bw]) * 0.25;
        const avgG = (gBuf[li - 1] + gBuf[li + 1] + gBuf[li - bw] + gBuf[li + bw]) * 0.25;
        const avgB = (bBuf[li - 1] + bBuf[li + 1] + bBuf[li - bw] + bBuf[li + bw]) * 0.25;
        rBuf[li] += omega * (avgR - rBuf[li]);
        gBuf[li] += omega * (avgG - gBuf[li]);
        bBuf[li] += omega * (avgB - bBuf[li]);
      }
    }
  }

  // Step 3: Subtle high-frequency texture transfer from surrounding unmasked ring
  // Computes local high-pass detail from known ring pixels and blends naturally into the filled area
  const ringSamples = [];
  for (let y = 1; y < bh - 1; y++) {
    const row = y * bw;
    for (let x = 1; x < bw - 1; x++) {
      const li = row + x;
      if (localMask[li]) continue;
      // Check if within ring near masked region
      if (
        localMask[li - 1] || localMask[li + 1] || localMask[li - bw] || localMask[li + bw] ||
        (x > 3 && localMask[li - 4]) || (x < bw - 4 && localMask[li + 4]) ||
        (y > 3 && localMask[li - bw * 4]) || (y < bh - 4 && localMask[li + bw * 4])
      ) {
        const avgR = (rBuf[li - 1] + rBuf[li + 1] + rBuf[li - bw] + rBuf[li + bw]) * 0.25;
        const avgG = (gBuf[li - 1] + gBuf[li + 1] + gBuf[li - bw] + gBuf[li + bw]) * 0.25;
        const avgB = (bBuf[li - 1] + bBuf[li + 1] + bBuf[li - bw] + bBuf[li + bw]) * 0.25;
        ringSamples.push(rBuf[li] - avgR, gBuf[li] - avgG, bBuf[li] - avgB);
      }
    }
  }

  const sampleCount = Math.floor(ringSamples.length / 3);
  let seed = 4219;

  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const li = y * bw + x;
      if (!localMask[li]) continue;
      const gx = bx0 + x;
      const gy = by0 + y;
      const gi = (gy * w + gx) * 4;
      let r = rBuf[li];
      let g = gBuf[li];
      let b = bBuf[li];

      if (sampleCount > 8) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const sIdx = (seed % sampleCount) * 3;
        r += ringSamples[sIdx] * 0.72;
        g += ringSamples[sIdx + 1] * 0.72;
        b += ringSamples[sIdx + 2] * 0.72;
      }

      data[gi] = clamp255(Math.round(r));
      data[gi + 1] = clamp255(Math.round(g));
      data[gi + 2] = clamp255(Math.round(b));
    }
  }
}

/**
 * Removes masked regions from `canvas` in place.
 * `strokes` is an array of `{ points: [{x, y}], radiusNorm }` in normalized [0..1] image coordinates.
 */
export function inpaintCanvasWithStrokes(canvas, strokes) {
  if (!strokes || strokes.length === 0) return false;
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  // Rasterize strokes into an offscreen mask canvas
  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = w;
  maskCanvas.height = h;
  const mctx = maskCanvas.getContext('2d', { willReadFrequently: true });
  mctx.lineCap = 'round';
  mctx.lineJoin = 'round';
  mctx.strokeStyle = '#ffffff';
  mctx.fillStyle = '#ffffff';

  const longEdge = Math.max(w, h);
  for (const stroke of strokes) {
    const r = Math.max(2, stroke.radiusNorm * longEdge);
    const pts = stroke.points;
    if (!pts || pts.length === 0) continue;
    if (pts.length === 1) {
      mctx.beginPath();
      mctx.arc(pts[0].x * w, pts[0].y * h, r, 0, Math.PI * 2);
      mctx.fill();
    } else {
      mctx.lineWidth = r * 2;
      mctx.beginPath();
      mctx.moveTo(pts[0].x * w, pts[0].y * h);
      for (let i = 1; i < pts.length; i++) {
        mctx.lineTo(pts[i].x * w, pts[i].y * h);
      }
      mctx.stroke();
    }
  }

  const maskRgba = mctx.getImageData(0, 0, w, h).data;
  const rawMask = new Uint8Array(w * h);
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (maskRgba[idx * 4 + 3] > 20) {
        rawMask[idx] = 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return false;

  const mask = dilateMask(rawMask, w, h, 2);
  const pad = Math.max(18, Math.round(Math.max(maxX - minX, maxY - minY) * 0.15));
  const bx0 = Math.max(0, minX - pad);
  const by0 = Math.max(0, minY - pad);
  const bx1 = Math.min(w - 1, maxX + pad);
  const by1 = Math.min(h - 1, maxY + pad);

  const imgData = ctx.getImageData(0, 0, w, h);
  const boxSpan = Math.max(bx1 - bx0, by1 - by0);
  const iterations = Math.min(180, Math.max(45, Math.round(boxSpan * 0.65)));

  harmonicInpaintBox(imgData.data, mask, w, h, bx0, by0, bx1, by1, iterations);
  ctx.putImageData(imgData, 0, 0);
  return true;
}
