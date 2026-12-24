import React, { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, type StyleProp, type TextStyle, View, type ViewStyle } from 'react-native';
import { isTV } from '../layout';

// Small movements that explain what just happened (1.3.42). Each lasts 0.2–0.4 s. All of them stay still on a
// TV, where a remote makes waiting on movement feel slow, and when the device asks for less motion
// (Android's "Remove animations", the browser's prefers-reduced-motion).

let reduce = false;
let watching = false;
const subs = new Set<(v: boolean) => void>();
function watch() {
  if (watching) return;
  watching = true;
  const set = (v: boolean) => { reduce = !!v; subs.forEach((f) => f(reduce)); };
  AccessibilityInfo.isReduceMotionEnabled?.().then(set, () => {});
  AccessibilityInfo.addEventListener?.('reduceMotionChanged', set);
}

/** True when movement should be left out: on a TV, or when the device asks for less motion. */
export function useCalm(): boolean {
  const [r, setR] = useState(reduce);
  useEffect(() => {
    watch();
    subs.add(setR);
    setR(reduce);
    return () => { subs.delete(setR); };
  }, []);
  return isTV || r;
}

/** Runs `effect` each time `trigger` changes, but not on the first render. */
function useOnChange(trigger: unknown, effect: () => void | (() => void)) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    return effect();
  }, [trigger]);
}

/** A ring that spreads from behind a round button each time `trigger` changes. Put it beside the button, centred. */
export function Ring({ trigger, size, color }: { trigger: unknown; size: number; color: string }) {
  const calm = useCalm();
  const v = useRef(new Animated.Value(1)).current;
  useOnChange(trigger, () => {
    if (calm) return;
    v.setValue(0);
    Animated.timing(v, { toValue: 1, duration: 420, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  });
  return (
    <Animated.View pointerEvents="none" style={{
      position: 'absolute', width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: color,
      opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.6, 0] }),
      transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.55] }) }],
    }} />
  );
}

/** One line of text; when it changes the old line slides up and out and the new one rises into its place. */
export function SlideText({ value, style }: { value: string; style?: StyleProp<TextStyle> }) {
  const calm = useCalm();
  const [shown, setShown] = useState(value);
  const [old, setOld] = useState<string | null>(null);
  const v = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (value === shown) return;
    if (calm) { setShown(value); return; }
    setOld(shown);
    setShown(value);
    v.setValue(0);
    Animated.timing(v, { toValue: 1, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver: true })
      .start(({ finished }) => { if (finished) setOld(null); });
  }, [value]);
  const lift = 14;
  return (
    <View style={{ overflow: 'hidden', alignSelf: 'stretch' }}>
      <Animated.Text numberOfLines={1} style={[style, old == null ? null : {
        opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [lift, 0] }) }],
      }]}>{shown}</Animated.Text>
      {old == null ? null : (
        <Animated.Text numberOfLines={1} accessibilityElementsHidden importantForAccessibility="no" style={[style, {
          position: 'absolute', left: 0, right: 0, top: 0,
          opacity: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }),
          transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, -lift] }) }],
        }]}>{old}</Animated.Text>
      )}
    </View>
  );
}

/**
 * Something small that rises into view, stays for `hold` ms and fades, each time `trigger` changes to a value
 * other than null or undefined. With less motion it still shows, without moving: it carries information.
 */
export function RiseNote({ trigger, hold = 1600, style, children }: { trigger: unknown; hold?: number; style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const calm = useCalm();
  const v = useRef(new Animated.Value(0)).current;
  const [on, setOn] = useState(false);
  useOnChange(trigger, () => {
    if (trigger == null) { setOn(false); return; }
    setOn(true);
    v.setValue(calm ? 1 : 0);
    const run = Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: calm ? 0 : 240, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.delay(hold),
      Animated.timing(v, { toValue: 2, duration: calm ? 0 : 300, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    ]);
    run.start(({ finished }) => { if (finished) setOn(false); });
    return () => run.stop();
  });
  if (!on) return null;
  return (
    <Animated.View pointerEvents="none" style={[style, {
      opacity: v.interpolate({ inputRange: [0, 1, 2], outputRange: [0, 1, 0] }),
      transform: [{ translateY: v.interpolate({ inputRange: [0, 1, 2], outputRange: [10, 0, -6] }) }],
    }]}>{children}</Animated.View>
  );
}

/** Rises a little into place when it first appears (the cover on the book ending page). */
export function Lift({ delay = 120, style, children }: { delay?: number; style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const calm = useCalm();
  const v = useRef(new Animated.Value(calm ? 1 : 0)).current;
  useEffect(() => {
    if (calm) { v.setValue(1); return; }
    Animated.spring(v, { toValue: 1, delay, speed: 9, bounciness: 7, useNativeDriver: true }).start();
  }, []);
  return (
    <Animated.View style={[style, { transform: [
      { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [14, 0] }) },
      { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.94, 1] }) },
    ] }]}>{children}</Animated.View>
  );
}

/** Springs from `from` to full size each time `trigger` changes, after `delay` ms (stars lighting one by one). */
export function PopLater({ trigger, delay = 0, from = 0.55, children }: { trigger: unknown; delay?: number; from?: number; children: React.ReactNode }) {
  const calm = useCalm();
  const v = useRef(new Animated.Value(1)).current;
  useOnChange(trigger, () => {
    if (calm || trigger == null) return;
    v.setValue(from);
    const run = Animated.sequence([Animated.delay(delay), Animated.spring(v, { toValue: 1, speed: 20, bounciness: 14, useNativeDriver: true })]);
    run.start();
    return () => run.stop();
  });
  return <Animated.View style={{ transform: [{ scale: v }] }}>{children}</Animated.View>;
}

/**
 * A fraction (0–1) that glides to a new value when it jumps by more than `jump` (a skip, a chapter pick) and
 * follows small steps (playback) at once. `hold` (a drag) makes it follow exactly.
 */
export function useGlide(f: number, { jump = 0.004, hold = false, stretch }: { jump?: number; hold?: boolean; stretch?: unknown } = {}) {
  const calm = useCalm();
  const v = useRef(new Animated.Value(f)).current;
  const at = useRef(f);
  const gliding = useRef(false);
  const lastStretch = useRef(stretch);
  useEffect(() => {
    const from = at.current;
    at.current = f;
    // A new chapter starts a new bar: it jumps there, rather than sliding back across it.
    const moved = lastStretch.current !== stretch;
    lastStretch.current = stretch;
    if (hold || calm || moved || Math.abs(f - from) < jump) {
      if (moved) gliding.current = false;
      if (!gliding.current || hold) { v.stopAnimation(); gliding.current = false; v.setValue(f); }
      return;
    }
    gliding.current = true;
    Animated.timing(v, { toValue: f, duration: 300, easing: Easing.out(Easing.cubic), useNativeDriver: false })
      .start(({ finished }) => { gliding.current = false; if (finished) v.setValue(at.current); });
  }, [f, hold, calm, stretch]);
  return v;
}
