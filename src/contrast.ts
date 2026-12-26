// Small pure colour helpers: reading CSS colours, compositing a translucent colour over another,
// relative luminance and contrast (WCAG), and picking readable ink. No React Native imports, so
// it runs under the plain Node test runner (test/contrast.test.ts).

export type RGBA = [number, number, number, number];

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const hex2 = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');

/** `#rrggbb` (or `#rgb`) from RGB channels 0–255. */
export const rgbToHex = (r: number, g: number, b: number): string => `#${hex2(r)}${hex2(g)}${hex2(b)}`;

/** Parse `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb(...)`, `rgba(...)` or `transparent`. */
export function parseColor(color: string): RGBA {
  const s = color.trim().toLowerCase();
  if (s === 'transparent') return [0, 0, 0, 0];
  if (s.startsWith('#')) {
    const h = s.slice(1);
    const parts = h.length === 3 || h.length === 4
      ? h.split('').map((c) => parseInt(c + c, 16))
      : h.length === 6 || h.length === 8
        ? [0, 2, 4, 6].slice(0, h.length / 2).map((i) => parseInt(h.slice(i, i + 2), 16))
        : [];
    if (!parts.length || parts.some(Number.isNaN)) throw new Error(`Unsupported colour: ${color}`);
    const [r, g, b, a = 255] = parts;
    return [r, g, b, a / 255];
  }
  const m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m) {
    const p = m[1].split(',').map((v) => Number(v.trim()));
    if (p.length < 3 || p.slice(0, 3).some(Number.isNaN)) throw new Error(`Unsupported colour: ${color}`);
    const [r, g, b, a = 1] = p;
    if (Number.isNaN(a)) throw new Error(`Unsupported colour: ${color}`);
    return [clamp(r, 0, 255), clamp(g, 0, 255), clamp(b, 0, 255), clamp(a, 0, 1)];
  }
  throw new Error(`Unsupported colour: ${color}`);
}

/** `rgba(r,g,b,a)` for a colour at the given opacity. */
export function rgba(color: string, alpha: number): string {
  const [r, g, b] = parseColor(color);
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${clamp(alpha, 0, 1)})`;
}

/** `fg` (which may be translucent) composited over an opaque `bg`, as an opaque `#rrggbb`. */
export function composite(fg: string, bg: string): string {
  const f = parseColor(fg);
  const b = parseColor(bg);
  const a = clamp(f[3], 0, 1);
  return rgbToHex(f[0] * a + b[0] * (1 - a), f[1] * a + b[1] * (1 - a), f[2] * a + b[2] * (1 - a));
}

/** `amount` of `fg` mixed into an opaque `bg`, as an opaque `#rrggbb`. */
export const mixColor = (fg: string, bg: string, amount: number): string => composite(rgba(fg, amount), bg);

/** WCAG relative luminance of an opaque colour. */
export function luminance(color: string): number {
  const [r, g, b] = parseColor(color);
  const lin = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

/** WCAG contrast ratio of `fg` (composited over `bg` when translucent) against opaque `bg`. */
export function contrastRatio(fg: string, bg: string): number {
  const a = luminance(composite(fg, bg));
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Black or white, whichever reads better on `bg`. */
export function bestInk(bg: string): string {
  return contrastRatio('#000000', bg) >= contrastRatio('#FFFFFF', bg) ? '#000000' : '#FFFFFF';
}
