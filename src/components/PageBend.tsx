// A turning leaf in a browser: narrow strips hinged to one another, each turned a little further than the one before it,
// so that together they bend like paper. The free edge goes first and the spine follows. Only for the web (it is made of plain divs).
import React, { useLayoutEffect, useRef } from 'react';
import type { Animated } from 'react-native';

const STRIPS = 18;
/** How far the spine is behind the free edge. */
const LAG = 0.42;
const smooth = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
const div = 'div' as any;

export function PageBend({ u, start, x, w, h, front, back, fades }: {
  /** How far the leaf is over: 0 on the right, 1 on the left. */
  u: Animated.Value;
  start: number;
  /** Where the spine is. */
  x: number;
  w: number; h: number;
  front: React.ReactNode; back: React.ReactNode;
  /** A single page has no place on the left: it is gone by then. */
  fades: boolean;
}) {
  const root = useRef<any>(null);
  const strips = useRef<any[]>([]).current;
  const shades = useRef<any[]>([]).current;
  useLayoutEffect(() => {
    const draw = (v: number) => {
      let before = 0;
      for (let i = 0; i < STRIPS; i++) {
        const angle = 180 * smooth(v * (1 + LAG) - LAG * (1 - i / (STRIPS - 1)));
        if (strips[i]) strips[i].style.transform = `rotateY(${(before - angle).toFixed(3)}deg)`;
        const dark = (0.42 * Math.pow(Math.max(0, Math.sin((angle * Math.PI) / 180)), 1.4)).toFixed(3);
        for (const s of [shades[2 * i], shades[2 * i + 1]]) if (s) s.style.opacity = dark;
        before = angle;
      }
      if (fades && root.current) root.current.style.opacity = String(1 - smooth((v - 0.7) / 0.28));
    };
    draw(start);
    const id = u.addListener(({ value }) => draw(value));
    return () => u.removeListener(id);
  }, [u, start, w, h, fades]);

  const wide = w / STRIPS;
  const face = (i: number, back_: boolean, child: React.ReactNode) => (
    <div style={{ position: 'absolute', left: 0, top: 0, width: wide + 0.7, height: h, overflow: 'hidden', backfaceVisibility: 'hidden', transform: back_ ? `translateX(${-0.7}px) rotateY(180deg)` : undefined }}>
      <div style={{ position: 'absolute', top: 0, left: back_ ? -(w - (i + 1) * wide) : -i * wide, width: w, height: h }}>{child}</div>
      <div ref={(e: any) => { shades[2 * i + (back_ ? 1 : 0)] = e; }} style={{ position: 'absolute', inset: 0, background: '#000', opacity: 0 }} />
    </div>
  );
  let leaf: React.ReactNode = null;
  for (let i = STRIPS - 1; i >= 0; i--) {
    const inner: React.ReactNode = leaf;
    leaf = React.createElement(div, { ref: (e: any) => { strips[i] = e; }, style: { position: 'absolute', left: i ? wide : 0, top: 0, width: wide, height: h, transformStyle: 'preserve-3d', transformOrigin: '0 50%' } },
      face(i, false, front), face(i, true, back), inner);
  }
  return <div ref={root} aria-hidden data-leaf="" style={{ position: 'absolute', left: x, top: 0, width: w, height: h, perspective: 2400, perspectiveOrigin: '0 50%', pointerEvents: 'none' }}>{leaf}</div>;
}
