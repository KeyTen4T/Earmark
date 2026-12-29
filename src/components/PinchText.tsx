// Text that two fingers make larger or smaller, whatever style the read-along has. On an Android phone the pinch runs without
// JavaScript (`PinchText.kt` in modules/earmark-surround), which hears the size as the fingers lift. In a browser a
// pinch on a trackpad is a wheel with Ctrl held, and so is the wheel itself.
import React, { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View, type ViewProps } from 'react-native';
import { requireNativeView } from 'expo';
import { C, R } from '../theme';
import { isTV } from '../layout';
import { READ_SIZE, readSize } from '../read-style';
import { chooseReadSize, useReadSize } from '../use-read-style';

type Size = { nativeEvent: { size: number } };
type NativeProps = ViewProps & { enabledHere: boolean; size: number; least: number; most: number; onPinchStart: () => void; onPinch: (e: Size) => void; onPinchEnd: (e: Size) => void };
const NativePinch: React.ComponentType<NativeProps> | null = Platform.OS === 'android' && !isTV ? requireNativeView<NativeProps>('EarmarkSurround', 'PinchText') : null;

export function PinchText({ enabled, onStart, onEnd, children }: { enabled: boolean; onStart?: () => void; onEnd?: (changed: boolean) => void; children: React.ReactNode }) {
  const size = useReadSize();
  const now = useRef(size); now.current = size;
  const [told, setTold] = useState<number | null>(null);
  const hide = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tell = (v: number, going: boolean) => {
    setTold(v);
    if (hide.current) clearTimeout(hide.current);
    hide.current = going ? null : setTimeout(() => setTold(null), 700);
  };
  useEffect(() => () => { if (hide.current) clearTimeout(hide.current); }, []);

  const box = useRef<any>(null);
  useEffect(() => {
    const el = box.current;
    if (Platform.OS !== 'web' || !enabled || !el?.addEventListener) return;
    let want = 0;
    let set: ReturnType<typeof setTimeout> | null = null;
    const wheel = (e: any) => {
      if (!e.ctrlKey) return;
      e.preventDefault(); // or the whole page would grow
      e.stopPropagation();
      if (!set) want = now.current;
      want = Math.max(READ_SIZE.least, Math.min(READ_SIZE.most, want * Math.exp(-Math.max(-40, Math.min(40, e.deltaY)) * 0.004)));
      tell(readSize(want), false);
      if (set) clearTimeout(set);
      set = setTimeout(() => { set = null; chooseReadSize(want); }, 160);
    };
    el.addEventListener('wheel', wheel, { capture: true, passive: false });
    return () => { el.removeEventListener('wheel', wheel, { capture: true }); if (set) clearTimeout(set); };
  }, [enabled]);

  const label = told == null ? null : (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
      <View style={{ paddingHorizontal: 20, height: 44, borderRadius: R.pill, justifyContent: 'center', backgroundColor: C.accent }}>
        <Text style={{ color: C.accentInk, fontSize: 15, fontWeight: '700' }}>{`Text size ${Math.round(told * 100)}%`}</Text>
      </View>
    </View>
  );
  return (
    <View ref={box} style={{ flex: 1 }}>
      {NativePinch ? (
        <NativePinch style={{ flex: 1 }} enabledHere={enabled} size={size} least={READ_SIZE.least} most={READ_SIZE.most}
          onPinchStart={() => { onStart?.(); tell(now.current, true); }} onPinch={(e) => tell(e.nativeEvent.size, true)}
          onPinchEnd={(e) => { const v = readSize(e.nativeEvent.size); tell(v, false); onEnd?.(v !== now.current); chooseReadSize(v); }}>
          {children}
        </NativePinch>
      ) : children}
      {label}
    </View>
  );
}
