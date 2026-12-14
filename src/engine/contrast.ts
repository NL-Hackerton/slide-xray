import { clampChroma, converter, type Oklch, type Rgb } from 'culori';
import { contrastRatio, type RGBA } from './color';

const toOklch = converter('oklch');
const toRgb = converter('rgb');

/** WCAG 1.4.3: large text is at least 18 pt, or at least 14 pt and bold. */
export function requiredRatio(sizePt: number, bold: boolean): number {
  return sizePt >= 18 || (bold && sizePt >= 14) ? 3 : 4.5;
}

/** Worst (lowest) contrast of a text color against every candidate background color. */
export function worstContrast(text: RGBA, backgrounds: RGBA[]): number {
  return Math.min(...backgrounds.map((b) => contrastRatio(text, b)));
}

function fromOklch(c: Oklch): RGBA {
  const rgb = toRgb(clampChroma(c, 'oklch')) as Rgb;
  const ch = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  return { r: ch(rgb.r), g: ch(rgb.g), b: ch(rgb.b), a: 1 };
}

/**
 * Smallest change in OKLCH lightness (hue and chroma kept where the sRGB gamut allows)
 * that makes `text` reach `required` against every background. A small safety margin
 * keeps rounding to hex from dropping the result back under the threshold.
 */
export function nearestPassingColor(text: RGBA, backgrounds: RGBA[], required: number): RGBA {
  const target = required + 0.05;
  const start = toOklch({ mode: 'rgb', r: text.r / 255, g: text.g / 255, b: text.b / 255 }) as Oklch;
  const passes = (l: number) => worstContrast(fromOklch({ ...start, l }), backgrounds) >= target;
  let best: { color: RGBA; delta: number } | null = null;
  for (const dir of [-1, 1] as const) {
    const edge = dir < 0 ? 0 : 1;
    if (!passes(edge)) continue;
    // Binary search between the current lightness (fails) and the edge (passes).
    let lo = start.l, hi = edge;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (passes(mid)) hi = mid;
      else lo = mid;
    }
    const delta = Math.abs(hi - start.l);
    if (!best || delta < best.delta) best = { color: fromOklch({ ...start, l: hi }), delta };
  }
  if (best) return best.color;
  // Neither direction reaches the target with this hue (e.g. mid-gray background): use black or white.
  const black: RGBA = { r: 0, g: 0, b: 0, a: 1 };
  const white: RGBA = { r: 255, g: 255, b: 255, a: 1 };
  return worstContrast(black, backgrounds) >= worstContrast(white, backgrounds) ? black : white;
}
