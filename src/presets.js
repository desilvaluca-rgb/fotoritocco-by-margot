export const DEFAULT_ADJUSTMENTS = {
  exposure: 0,       // -2.0 .. +2.0 EV
  contrast: 0,       // -100 .. +100
  highlights: 0,     // -100 .. +100
  shadows: 0,        // -100 .. +100
  whites: 0,         // -100 .. +100
  blacks: 0,         // -100 .. +100
  temperature: 0,    // -100 .. +100
  tint: 0,           // -100 .. +100
  vibrance: 0,       // -100 .. +100
  saturation: 0,     // -100 .. +100
  bw: false,
  sharpen: 0,        // 0 .. 100
  vignette: 0,       // -100 .. +100
  grain: 0,          // 0 .. 100
  straighten: 0,     // -15 .. +15 deg
  rotate: 0,         // 0, 90, 180, 270
  flipH: false,
  flipV: false,
  crop: { x: 0, y: 0, w: 1, h: 1 },
  aspect: 'free',
};

export const PHOTO_PRESETS = [
  {
    id: 'original',
    name: 'Originale',
    desc: 'Azzera tutte le regolazioni tonali',
    values: {
      exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0,
      temperature: 0, tint: 0, vibrance: 0, saturation: 0, bw: false,
      sharpen: 0, vignette: 0, grain: 0,
    },
  },
  {
    id: 'portra',
    name: 'Portra 400',
    desc: 'Toni pelle caldi, alte luci morbide',
    values: {
      exposure: 0.15, contrast: 8, highlights: -24, shadows: 22, whites: 8, blacks: 10,
      temperature: 16, tint: 4, vibrance: 14, saturation: -4, bw: false,
      sharpen: 12, vignette: -12, grain: 14,
    },
  },
  {
    id: 'trix',
    name: 'Tri-X 400 B&N',
    desc: 'Bianco e nero classico con grana fine',
    values: {
      exposure: 0.05, contrast: 32, highlights: -10, shadows: 14, whites: 18, blacks: -18,
      temperature: 0, tint: 0, vibrance: 0, saturation: 0, bw: true,
      sharpen: 24, vignette: -22, grain: 26,
    },
  },
  {
    id: 'velvia',
    name: 'Fuji Velvia',
    desc: 'Colori intensi e profondi per paesaggi',
    values: {
      exposure: 0, contrast: 22, highlights: -14, shadows: 12, whites: 10, blacks: -10,
      temperature: 6, tint: -4, vibrance: 34, saturation: 14, bw: false,
      sharpen: 28, vignette: -14, grain: 6,
    },
  },
  {
    id: 'editorial',
    name: 'Matte Editoriale',
    desc: 'Neri sollevati, toni desaturati e raffinati',
    values: {
      exposure: 0.1, contrast: -6, highlights: -28, shadows: 18, whites: -10, blacks: 26,
      temperature: -6, tint: 6, vibrance: -8, saturation: -18, bw: false,
      sharpen: 10, vignette: -18, grain: 18,
    },
  },
  {
    id: 'cinema',
    name: 'Cinema Freddo',
    desc: 'Ombre fresche e contrasto cinematografico',
    values: {
      exposure: -0.05, contrast: 20, highlights: -22, shadows: 16, whites: 6, blacks: -12,
      temperature: -20, tint: -8, vibrance: 16, saturation: -8, bw: false,
      sharpen: 18, vignette: -26, grain: 12,
    },
  },
  {
    id: 'golden',
    name: 'Ora d’Oro',
    desc: 'Luce calda da tramonto e contrasto morbido',
    values: {
      exposure: 0.2, contrast: 10, highlights: -18, shadows: 24, whites: 12, blacks: 6,
      temperature: 28, tint: 8, vibrance: 20, saturation: 6, bw: false,
      sharpen: 14, vignette: -15, grain: 8,
    },
  },
];
