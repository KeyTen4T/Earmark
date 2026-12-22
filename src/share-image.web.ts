// Desktop version of share-image.ts: the window takes a picture of itself, so covers from other sites
// are in it (a canvas may not read those back), and it is saved as an ordinary download.
import type { RefObject } from 'react';
import type { View } from 'react-native';

type Rect = { x: number; y: number; width: number; height: number };
const capture = (): ((rect: Rect) => Promise<Uint8Array>) | undefined => (globalThis as any).earmarkDesktop?.capture;

export const shareImageLabel: string | null = capture() ? 'Save picture' : null;

export async function shareImage(view: RefObject<View | null>, name: string): Promise<void> {
  const take = capture();
  const r = (view.current as any)?.getBoundingClientRect?.();
  if (!take || !r) throw new Error('This window cannot take a picture.');
  const png = await take({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) });
  const g = globalThis as any;
  const url = g.URL.createObjectURL(new g.Blob([png], { type: 'image/png' }));
  const a = g.document.createElement('a');
  a.href = url;
  a.download = `${name}.png`;
  g.document.body.appendChild(a);
  a.click();
  a.remove();
  g.setTimeout(() => g.URL.revokeObjectURL(url), 1000);
}
