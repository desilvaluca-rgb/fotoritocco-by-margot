function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Renders the source image onto a destination canvas with geometry
 * (rotation, flip, straighten auto-crop, and user crop) applied.
 */
export function renderGeometryToCanvas(sourceImg, adj, maxLongEdge = 0) {
  const srcW = sourceImg.naturalWidth || sourceImg.width;
  const srcH = sourceImg.naturalHeight || sourceImg.height;

  const rot90 = adj.rotate === 90 || adj.rotate === 270;
  let baseW = rot90 ? srcH : srcW;
  let baseH = rot90 ? srcW : srcH;

  if (maxLongEdge > 0 && (baseW > maxLongEdge || baseH > maxLongEdge)) {
    const ratio = maxLongEdge / Math.max(baseW, baseH);
    baseW = Math.max(1, Math.round(baseW * ratio));
    baseH = Math.max(1, Math.round(baseH * ratio));
  }

  // Step 1: draw rotated, flipped, straightened full frame
  const geoCanvas = document.createElement('canvas');
  geoCanvas.width = baseW;
  geoCanvas.height = baseH;
  const gctx = geoCanvas.getContext('2d', { willReadFrequently: true });
  gctx.imageSmoothingEnabled = true;
  gctx.imageSmoothingQuality = 'high';

  const rad = ((adj.straighten || 0) * Math.PI) / 180;
  // Auto-scale to avoid black corners when straightening
  const absCos = Math.abs(Math.cos(rad));
  const absSin = Math.abs(Math.sin(rad));
  const scaleFill = rad !== 0
    ? Math.max(
        (baseW * absCos + baseH * absSin) / baseW,
        (baseW * absSin + baseH * absCos) / baseH,
      )
    : 1;

  gctx.save();
  gctx.translate(baseW / 2, baseH / 2);
  gctx.scale(adj.flipH ? -1 : 1, adj.flipV ? -1 : 1);
  gctx.rotate(((adj.rotate || 0) * Math.PI) / 180 + rad);
  gctx.scale(scaleFill, scaleFill);

  const drawW = rot90 ? baseH : baseW;
  const drawH = rot90 ? baseW : baseH;
  gctx.drawImage(sourceImg, -drawW / 2, -drawH / 2, drawW, drawH);
  gctx.restore();

  // Step 2: apply crop if active
  const c = adj.crop || { x: 0, y: 0, w: 1, h: 1 };
  const isCropped = c.x > 0.001 || c.y > 0.001 || c.w < 0.999 || c.h < 0.999;
  if (!isCropped) {
    return geoCanvas;
  }

  const sx = Math.round(clamp01(c.x) * baseW);
  const sy = Math.round(clamp01(c.y) * baseH);
  const sw = Math.max(2, Math.round(clamp01(c.w) * baseW));
  const sh = Math.max(2, Math.round(clamp01(c.h) * baseH));

  const cropCanvas = document.createElement('canvas');
  cropCanvas.width = Math.min(sw, baseW - sx);
  cropCanvas.height = Math.min(sh, baseH - sy);
  const cctx = cropCanvas.getContext('2d', { willReadFrequently: true });
  cctx.drawImage(
    geoCanvas,
    sx,
    sy,
    cropCanvas.width,
    cropCanvas.height,
    0,
    0,
    cropCanvas.width,
    cropCanvas.height,
  );
  return cropCanvas;
}

/**
 * Applies photographic tonal, color, vignette, grain, and sharpen adjustments
 * directly to an ImageData buffer in place.
 */
export function applyPhotographicPipeline(imageData, adj) {
  const { data, width, height } = imageData;
  const expMult = Math.pow(2, adj.exposure || 0);
  const contrastFactor = 1 + (adj.contrast || 0) / 100;
  const highlightsAmt = (adj.highlights || 0) / 100;
  const shadowsAmt = (adj.shadows || 0) / 100;
  const whitesAmt = (adj.whites || 0) / 250;
  const blacksAmt = (adj.blacks || 0) / 250;

  const temp = (adj.temperature || 0) / 100;
  const tint = (adj.tint || 0) / 100;
  const rMult = 1 + temp * 0.18 + tint * 0.06;
  const gMult = 1 - tint * 0.14;
  const bMult = 1 - temp * 0.18 + tint * 0.06;

  const vibranceAmt = (adj.vibrance || 0) / 100;
  const satAmt = (adj.saturation || 0) / 100;
  const isBw = Boolean(adj.bw);
  const vigAmt = (adj.vignette || 0) / 100;
  const grainAmt = (adj.grain || 0) / 100;

  const halfW = width * 0.5;
  const halfH = height * 0.5;
  const invMaxR2 = 1 / (halfW * halfW + halfH * halfH + 1);

  // Deterministic fast PRNG for organic grain without flicker
  let seed = 1337;

  for (let y = 0; y < height; y++) {
    const dy = y - halfH;
    const dy2 = dy * dy;
    const rowOffset = y * width * 4;

    for (let x = 0; x < width; x++) {
      const i = rowOffset + x * 4;
      let r = data[i] / 255;
      let g = data[i + 1] / 255;
      let b = data[i + 2] / 255;

      // 1. Exposure + White Balance
      r *= expMult * rMult;
      g *= expMult * gMult;
      b *= expMult * bMult;

      // 2. Highlights & Shadows (luminance-masked)
      if (highlightsAmt !== 0 || shadowsAmt !== 0) {
        const lum = clamp01(0.2126 * r + 0.7152 * g + 0.0722 * b);
        const hiMask = lum * lum;
        const shMask = (1 - lum) * (1 - lum);
        const delta = highlightsAmt * 0.45 * hiMask + shadowsAmt * 0.45 * shMask;
        r += delta;
        g += delta;
        b += delta;
      }

      // 3. Whites & Blacks
      if (whitesAmt !== 0 || blacksAmt !== 0) {
        r = r + whitesAmt * r * r + blacksAmt * (1 - r) * (1 - r);
        g = g + whitesAmt * g * g + blacksAmt * (1 - g) * (1 - g);
        b = b + whitesAmt * b * b + blacksAmt * (1 - b) * (1 - b);
      }

      // 4. Contrast around mid-gray
      if (contrastFactor !== 1) {
        r = (r - 0.5) * contrastFactor + 0.5;
        g = (g - 0.5) * contrastFactor + 0.5;
        b = (b - 0.5) * contrastFactor + 0.5;
      }

      r = clamp01(r);
      g = clamp01(g);
      b = clamp01(b);

      // 5. B&W or Vibrance + Saturation
      if (isBw) {
        const gray = 0.299 * r + 0.587 * g + 0.114 * b;
        r = gray;
        g = gray;
        b = gray;
      } else if (vibranceAmt !== 0 || satAmt !== 0) {
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const avg = (r + g + b) / 3;
        const curSat = maxC - minC;
        const vibBoost = vibranceAmt * (1 - curSat);
        const totalSat = 1 + satAmt + vibBoost;
        r = clamp01(avg + (r - avg) * totalSat);
        g = clamp01(avg + (g - avg) * totalSat);
        b = clamp01(avg + (b - avg) * totalSat);
      }

      // 6. Vignette
      if (vigAmt !== 0) {
        const dx = x - halfW;
        const dist2 = (dx * dx + dy2) * invMaxR2;
        const falloff = dist2 * dist2;
        if (vigAmt < 0) {
          const factor = clamp01(1 + vigAmt * 1.15 * falloff);
          r *= factor;
          g *= factor;
          b *= factor;
        } else {
          const lift = vigAmt * 0.85 * falloff;
          r = clamp01(r + lift);
          g = clamp01(g + lift);
          b = clamp01(b + lift);
        }
      }

      // 7. Film Grain
      if (grainAmt > 0) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const noise = ((seed / 4294967296) - 0.5) * grainAmt * 0.16;
        r = clamp01(r + noise);
        g = clamp01(g + noise);
        b = clamp01(b + noise);
      }

      data[i] = Math.round(r * 255);
      data[i + 1] = Math.round(g * 255);
      data[i + 2] = Math.round(b * 255);
    }
  }

  // 8. Sharpen / Clarity (3x3 unsharp mask)
  const sharpenAmt = (adj.sharpen || 0) / 100;
  if (sharpenAmt > 0.01 && width > 2 && height > 2) {
    const src = new Uint8ClampedArray(data);
    const amount = sharpenAmt * 1.35;
    const rowStride = width * 4;

    for (let y = 1; y < height - 1; y++) {
      const row = y * rowStride;
      for (let x = 1; x < width - 1; x++) {
        const idx = row + x * 4;
        for (let c = 0; c < 3; c++) {
          const center = src[idx + c];
          const blur =
            (src[idx - rowStride + c] +
              src[idx + rowStride + c] +
              src[idx - 4 + c] +
              src[idx + 4 + c]) *
            0.25;
          data[idx + c] = clamp255(Math.round(center + (center - blur) * amount));
        }
      }
    }
  }

  return imageData;
}

/**
 * Draws a live RGB + Luminance histogram onto the target canvas.
 */
export function drawHistogram(histCanvas, imageData) {
  const ctx = histCanvas.getContext('2d');
  const w = histCanvas.width;
  const h = histCanvas.height;
  ctx.clearRect(0, 0, w, h);

  if (!imageData) return;

  const rBins = new Uint32Array(256);
  const gBins = new Uint32Array(256);
  const bBins = new Uint32Array(256);
  const lBins = new Uint32Array(256);

  const { data } = imageData;
  // Sample every 2nd pixel for blazing speed
  for (let i = 0; i < data.length; i += 8) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    rBins[r]++;
    gBins[g]++;
    bBins[b]++;
    lBins[(r * 77 + g * 150 + b * 29) >> 8]++;
  }

  let maxCount = 1;
  // Ignore extreme 0 and 255 clipping spikes for nicer scaling
  for (let i = 2; i < 254; i++) {
    if (rBins[i] > maxCount) maxCount = rBins[i];
    if (gBins[i] > maxCount) maxCount = gBins[i];
    if (bBins[i] > maxCount) maxCount = bBins[i];
  }

  // Subtle vertical guide lines (shadows / midtones / highlights)
  ctx.strokeStyle = 'rgba(255,255,255,0.06)';
  ctx.lineWidth = 1;
  for (const frac of [0.25, 0.5, 0.75]) {
    ctx.beginPath();
    ctx.moveTo(w * frac, 0);
    ctx.lineTo(w * frac, h);
    ctx.stroke();
  }

  const drawChannel = (bins, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let i = 0; i < 256; i++) {
      const x = (i / 255) * w;
      const norm = Math.min(1, bins[i] / maxCount);
      const y = h - norm * (h - 4);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();
  };

  ctx.globalCompositeOperation = 'screen';
  drawChannel(rBins, 'rgba(235, 87, 87, 0.42)');
  drawChannel(gBins, 'rgba(72, 199, 116, 0.42)');
  drawChannel(bBins, 'rgba(74, 144, 226, 0.42)');
  ctx.globalCompositeOperation = 'source-over';
  drawChannel(lBins, 'rgba(235, 235, 240, 0.18)');
}
