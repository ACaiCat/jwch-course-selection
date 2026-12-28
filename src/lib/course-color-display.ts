// Ported from fzuhelper-app/utils/course-color-display.ts
import { PAGE_BACKGROUND_LIGHTNESS } from './constants';

interface CourseColorDisplayOptions {
  compensate: boolean;
}

type Triple = readonly [number, number, number];

const ALPHA = 0.78;
const MAX_LIGHTNESS_SHIFT = 0.12;
const MAX_CHROMA_SHIFT = 0.04;
const MAX_CHROMA_RATIO = 0.35;
const CACHE_LIMIT = 512;
const displayColorCache = new Map<string, string>();

const clamp = (value: number, min = 0, max = 1): number => Math.min(max, Math.max(min, value));

const decodeSrgb = (value: number): number =>
  Math.abs(value) <= 0.04045 ? value / 12.92 : Math.sign(value) * ((Math.abs(value) + 0.055) / 1.055) ** 2.4;

const encodeSrgb = (value: number): number =>
  Math.abs(value) <= 0.0031308 ? value * 12.92 : Math.sign(value) * (1.055 * Math.abs(value) ** (1 / 2.4) - 0.055);

const srgbToOklab = ([red, green, blue]: Triple): Triple => {
  const r = decodeSrgb(red);
  const g = decodeSrgb(green);
  const b = decodeSrgb(blue);
  const l = Math.cbrt(0.41222146947076305 * r + 0.5363325372617348 * g + 0.05144599326750221 * b);
  const m = Math.cbrt(0.21190349581782522 * r + 0.6806995506452344 * g + 0.10739695353694056 * b);
  const s = Math.cbrt(0.08830245919005643 * r + 0.2817188391361215 * g + 0.6299787016738222 * b);
  return [
    0.210454268309314 * l + 0.7936177747023054 * m - 0.0040720430116193 * s,
    1.9779985324311684 * l - 2.42859224204858 * m + 0.450593709617411 * s,
    0.0259040424655478 * l + 0.7827717124575296 * m - 0.8086757549230774 * s,
  ];
};

const oklchToLinearSrgb = (lightness: number, chroma: number, hue: number): Triple => {
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const l = (lightness + 0.3963377773761749 * a + 0.2158037573099136 * b) ** 3;
  const m = (lightness - 0.1055613458156586 * a - 0.0638541728258133 * b) ** 3;
  const s = (lightness - 0.0894841775298119 * a - 1.2914855480194092 * b) ** 3;
  return [
    4.076741636075958 * l - 3.3077115392580616 * m + 0.2309699031821043 * s,
    -1.2684379732850317 * l + 2.6097573492876887 * m - 0.34131937600265727 * s,
    -0.004196076138675564 * l - 0.7034186179359363 * m + 1.7076146940746117 * s,
  ];
};

const isInGamut = (rgb: Triple): boolean => rgb.every((c) => c >= -1e-9 && c <= 1 + 1e-9);

const gamutMap = (lightness: number, chroma: number, hue: number): { rgb: Triple; chroma: number } => {
  let rgb = oklchToLinearSrgb(lightness, chroma, hue);
  if (isInGamut(rgb)) return { rgb, chroma };
  let lower = 0;
  let upper = chroma;
  rgb = oklchToLinearSrgb(lightness, 0, hue);
  for (let i = 0; i < 12; i++) {
    const mid = (lower + upper) / 2;
    const cand = oklchToLinearSrgb(lightness, mid, hue);
    if (isInGamut(cand)) {
      lower = mid;
      rgb = cand;
    } else {
      upper = mid;
    }
  }
  return { rgb, chroma: lower };
};

const quantize = (linearRgb: Triple): Triple => [
  Math.round(clamp(encodeSrgb(linearRgb[0])) * 255),
  Math.round(clamp(encodeSrgb(linearRgb[1])) * 255),
  Math.round(clamp(encodeSrgb(linearRgb[2])) * 255),
];

const compositeError = (source: Triple, background: number, target: Triple): number => {
  const backdrop = (1 - ALPHA) * background;
  const composite = srgbToOklab([
    (ALPHA * source[0] + backdrop) / 255,
    (ALPHA * source[1] + backdrop) / 255,
    (ALPHA * source[2] + backdrop) / 255,
  ]);
  return (composite[0] - target[0]) ** 2 + (composite[1] - target[1]) ** 2 + (composite[2] - target[2]) ** 2;
};

const compensateColor = (original: Triple, background: number): Triple => {
  const target = srgbToOklab([original[0] / 255, original[1] / 255, original[2] / 255]);
  const targetChroma = Math.hypot(target[1], target[2]);
  const chroma = targetChroma <= 0.000004 ? 0 : targetChroma;
  const hue = chroma === 0 ? 0 : Math.atan2(target[2], target[1]);
  const lightnessShift = MAX_LIGHTNESS_SHIFT;
  const chromaShift = Math.min(MAX_CHROMA_SHIFT, chroma * MAX_CHROMA_RATIO);
  const minL = clamp(target[0] - lightnessShift);
  const maxL = clamp(target[0] + lightnessShift);
  const minC = Math.max(0, chroma - chromaShift);
  const maxC = chroma + chromaShift;

  let bestRgb = original;
  let bestL = target[0];
  let bestC = chroma;
  let bestError = compositeError(original, background, target);

  const consider = (lRaw: number, cRaw: number) => {
    const l = clamp(lRaw, minL, maxL);
    const c = clamp(cRaw, minC, maxC);
    const mapped = gamutMap(l, c, hue);
    if (mapped.chroma < minC - 1e-9) return;
    const cand = quantize(mapped.rgb);
    const err = compositeError(cand, background, target);
    if (err < bestError - 1e-14) {
      bestError = err;
      bestRgb = cand;
      bestL = l;
      bestC = mapped.chroma;
    }
  };

  let stepL = (maxL - minL) / 6;
  let stepC = (maxC - minC) / 4;
  for (let i = 0; i <= 6; i++) {
    for (let j = 0; j <= 4; j++) {
      consider(minL + stepL * i, minC + stepC * j);
    }
  }
  for (let iter = 0; iter < 2; iter++) {
    stepL /= 2;
    stepC /= 2;
    const cL = bestL;
    const cC = bestC;
    for (let dl = -1; dl <= 1; dl++) {
      for (let dc = -1; dc <= 1; dc++) {
        consider(cL + dl * stepL, cC + dc * stepC);
      }
    }
  }
  return bestRgb;
};

export const getCourseDisplayColor = (
  color: string,
  darkMode: boolean,
  { compensate }: CourseColorDisplayOptions = { compensate: true },
): string => {
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) return color;
  const background = Math.round((PAGE_BACKGROUND_LIGHTNESS[darkMode ? 'dark' : 'light'] / 100) * 255);
  const hex = color.toUpperCase();
  const key = compensate ? `${hex}:${background}` : hex;
  const cached = displayColorCache.get(key);
  if (cached !== undefined) return cached;

  const rgb: Triple = [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
  const result = compensate ? compensateColor(rgb, background) : rgb;
  const rgba = `rgba(${result[0]}, ${result[1]}, ${result[2]}, ${ALPHA})`;
  displayColorCache.set(key, rgba);
  if (displayColorCache.size > CACHE_LIMIT) {
    const oldest = displayColorCache.keys().next().value;
    if (oldest !== undefined) displayColorCache.delete(oldest);
  }
  return rgba;
};

export const getCourseSolidColor = (color: string): string => color;
