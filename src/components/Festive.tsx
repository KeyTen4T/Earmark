import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, View, useWindowDimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { FESTIVE, bgWash, isFestive } from '../theme';
import { useCalm } from './motion';

// What a festive theme (Christmas) draws on top of the app: snow falling over everything and a row of snowy pine trees
// above the bottom bars. Both are drawn from plain shapes (no generated artwork) and never take a touch. The snow stays
// off on a TV and with reduced motion; the trees always show.

/** Height of the tree row; the screens leave this much more room at the bottom while it shows. */
export const TREES_H = 58;

/** A fixed sequence of numbers between 0 and 1, so the trees and flakes keep their places between redraws. */
function seeded(seed: number) {
  let x = seed;
  return () => {
    x = (x * 16807) % 2147483647;
    return (x - 1) / 2147483646;
  };
}

/** A triangle pointing up, `w` wide and `h` tall. */
const Tri = ({ w, h, color, style }: { w: number; h: number; color: string; style?: object }) => (
  <View style={[{ width: 0, height: 0, borderLeftWidth: w / 2, borderRightWidth: w / 2, borderBottomWidth: h,
    borderLeftColor: 'transparent', borderRightColor: 'transparent', borderBottomColor: color }, style]} />
);

/** One pine tree, `h` tall: three tiers with snow on each, a trunk, and on the bigger ones a star and baubles. */
function Tree({ h, dark, star }: { h: number; dark: boolean; star: boolean }) {
  const green = dark ? FESTIVE.pineDark : FESTIVE.pine;
  const trunkH = h * 0.14;
  const tiers = [0.5, 0.72, 0.95].map((f) => ({ w: h * f * 0.78, t: h * 0.36 }));
  return (
    <View style={{ alignItems: 'center', width: tiers[2].w }}>
      {star ? <View style={{ width: h * 0.11, height: h * 0.11, backgroundColor: FESTIVE.star, transform: [{ rotate: '45deg' }], marginBottom: -h * 0.04, zIndex: 2 }} /> : null}
      {tiers.map((tier, i) => (
        <View key={i} style={{ alignItems: 'center', marginTop: i === 0 ? 0 : -tier.t * 0.55 }}>
          <Tri w={tier.w} h={tier.t} color={green} />
          {/* Snow resting on the tier. */}
          <Tri w={tier.w * 0.42} h={tier.t * 0.42} color={FESTIVE.snow} style={{ position: 'absolute', top: 0 }} />
          {i === 2 && star ? (
            <>
              <View style={{ position: 'absolute', bottom: tier.t * 0.22, left: tier.w * 0.3, width: 4, height: 4, borderRadius: 2, backgroundColor: FESTIVE.bauble }} />
              <View style={{ position: 'absolute', bottom: tier.t * 0.36, right: tier.w * 0.32, width: 4, height: 4, borderRadius: 2, backgroundColor: FESTIVE.baubleGold }} />
            </>
          ) : null}
        </View>
      ))}
      <View style={{ width: h * 0.12, height: trunkH, backgroundColor: FESTIVE.trunk }} />
    </View>
  );
}

/** A row of trees standing in a bank of snow, as wide as its parent. Place it with `style` (absolute, at the bottom). */
export function TreeLine({ style }: { style?: object }) {
  const { width } = useWindowDimensions();
  const trees = useMemo(() => {
    const r = seeded(7);
    const out: { x: number; h: number; dark: boolean; star: boolean }[] = [];
    for (let x = 6; x < width - 10; x += 46 + r() * 34) {
      if (r() < 0.18) continue; // a gap now and then
      const h = 26 + r() * 26;
      out.push({ x, h, dark: r() < 0.4, star: h > 44 });
    }
    return out;
  }, [width]);
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[{ height: TREES_H, overflow: 'hidden' }, style]}>
      {/* The page fades out behind the trees, so a list scrolling under them does not show between the trunks. */}
      <LinearGradient colors={[bgWash(0), bgWash(0.95)]} locations={[0, 0.55]} style={StyleSheet.absoluteFill} />
      {/* The bank of snow behind the trunks: soft mounds on a low strip. */}
      {Array.from({ length: Math.ceil(width / 70) + 1 }, (_, i) => (
        <View key={`m${i}`} style={{ position: 'absolute', bottom: 0, left: i * 70 - 14, width: 96, height: 16, borderTopLeftRadius: 48, borderTopRightRadius: 48, backgroundColor: FESTIVE.snow }} />
      ))}
      {trees.map((t, i) => (
        <View key={i} style={{ position: 'absolute', left: t.x, bottom: 5 }}><Tree h={t.h} dark={t.dark} star={t.star} /></View>
      ))}
      {/* A thin drift in front, so the trunks stand in the snow. */}
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 7, backgroundColor: FESTIVE.snow }} />
    </View>
  );
}

/** One flake: falls from above the top to below the bottom, swaying, then starts over. */
function Flake({ x, size, fall, sway, start, height }: { x: number; size: number; fall: number; sway: number; start: number; height: number }) {
  const v = useRef(new Animated.Value(start)).current;
  useEffect(() => {
    let live = true;
    const run = (from: number) => {
      v.setValue(from);
      Animated.timing(v, { toValue: 1, duration: fall * (1 - from), easing: Easing.linear, useNativeDriver: true })
        .start(({ finished }) => { if (finished && live) run(0); });
    };
    run(start);
    return () => { live = false; v.stopAnimation(); };
  }, [fall, start]);
  return (
    <Animated.View style={{
      position: 'absolute', left: x, top: 0, width: size, height: size, borderRadius: size / 2,
      backgroundColor: FESTIVE.snow, borderWidth: size > 4 ? 1 : 0.5, borderColor: FESTIVE.snowEdge, opacity: 0.95,
      transform: [
        { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [-12, height + 12] }) },
        { translateX: v.interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: [0, sway, 0, -sway, 0] }) },
      ],
    }} />
  );
}

/** Snow falling over its parent; draw it last so it is on top. Nothing on a TV or with reduced motion. */
export function Snowfall() {
  const calm = useCalm();
  const { width, height } = useWindowDimensions();
  const flakes = useMemo(() => {
    const r = seeded(11);
    const n = Math.min(40, Math.max(14, Math.round(width / 16)));
    return Array.from({ length: n }, () => {
      const size = 4 + Math.round(r() * 5);
      return { x: r() * width, size, fall: (9000 + r() * 7000) * (6 / (size + 2)), sway: 8 + r() * 14, start: r() };
    });
  }, [width]);
  if (calm) return null;
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
      {flakes.map((f, i) => <Flake key={i} {...f} height={height} />)}
    </View>
  );
}

/**
 * Snow lying along the top edge of its parent (a cover, a button, a bar), building up over half a minute. Draw it last
 * inside the parent; `inset` keeps it off rounded corners. Nothing unless a festive theme shows.
 */
export function SnowCap({ inset = 6, h = 8, seed = 3, style }: { inset?: number; h?: number; seed?: number; style?: object }) {
  const calm = useCalm();
  const v = useRef(new Animated.Value(calm ? 1 : 0)).current;
  useEffect(() => {
    if (calm) { v.setValue(1); return; }
    Animated.timing(v, { toValue: 1, duration: 30000, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, []);
  const mounds = useMemo(() => {
    const r = seeded(seed);
    // Five mounds spread so the last one ends inside the edge: left at most 66%, width at most 34%.
    return Array.from({ length: 5 }, (_, i) => ({ left: `${i * 16 + r() * 2}%`, width: `${30 + r() * 4}%`, height: h * (0.75 + r() * 0.5) }));
  }, [seed, h]);
  if (!isFestive()) return null;
  return (
    <Animated.View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[{ position: 'absolute', left: inset, right: inset, top: -h * 0.7, height: h * 1.3 }, style, {
        opacity: v.interpolate({ inputRange: [0, 0.15, 1], outputRange: [0, 0.8, 1] }),
        transform: [
          { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [h * 0.45, 0] }) },
          { scaleY: v.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) },
        ],
      }]}>
      {/* Each mound twice: a faint edge one point taller behind the white, so the snow's top edge shows on a white page. */}
      {mounds.map((m, i) => (
        <View key={`e${i}`} style={{ position: 'absolute', bottom: 0, left: m.left as `${number}%`, width: m.width as `${number}%`, height: m.height + 1,
          borderTopLeftRadius: 99, borderTopRightRadius: 99, backgroundColor: FESTIVE.snowEdge }} />
      ))}
      {mounds.map((m, i) => (
        <View key={i} style={{ position: 'absolute', bottom: 0, left: m.left as `${number}%`, width: m.width as `${number}%`, height: m.height,
          borderTopLeftRadius: 99, borderTopRightRadius: 99, backgroundColor: FESTIVE.snow }} />
      ))}
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: h * 0.5, borderRadius: h, backgroundColor: FESTIVE.snow }} />
    </Animated.View>
  );
}

/** A drift of snow along the bottom of its parent. Nothing unless a festive theme shows. */
export function SnowDrift({ height = 16 }: { height?: number }) {
  const { width } = useWindowDimensions();
  if (!isFestive()) return null;
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height, overflow: 'hidden' }}>
      {Array.from({ length: Math.ceil(width / 70) + 1 }, (_, i) => (
        <View key={i} style={{ position: 'absolute', bottom: -4, left: i * 70 - 14, width: 96, height: height + 4 - (i % 3) * 3,
          borderTopLeftRadius: 48, borderTopRightRadius: 48, backgroundColor: FESTIVE.snow }} />
      ))}
    </View>
  );
}

/**
 * Snow lying on a round button, `size` across: a white disc behind it, risen a few points over half a minute, so a
 * crescent shows above the button, thickest on top and thinning to nothing at the sides. Put it just before the
 * button, in a parent centred on it. Nothing unless a festive theme shows.
 */
export function SnowDome({ size, depth = 8 }: { size: number; depth?: number }) {
  const calm = useCalm();
  const v = useRef(new Animated.Value(calm ? 1 : 0)).current;
  useEffect(() => {
    if (calm) { v.setValue(1); return; }
    Animated.timing(v, { toValue: 1, duration: 30000, easing: Easing.out(Easing.quad), useNativeDriver: true }).start();
  }, []);
  if (!isFestive()) return null;
  // A little narrower than the button, so no edge of the disc ever shows at its sides.
  const d = size * 0.86;
  const disc = (color: string, extra: number) => (
    <Animated.View style={{
      position: 'absolute', top: 0, width: d, height: d, borderRadius: d / 2, backgroundColor: color,
      transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [(size - d) / 2 - 1, -(depth + extra)] }) }],
    }}>
      {/* Two lumps on the crown. */}
      <View style={{ position: 'absolute', top: -3 - extra, left: d * 0.3, width: d * 0.2, height: 9, borderRadius: 5, backgroundColor: color }} />
      <View style={{ position: 'absolute', top: -2 - extra, left: d * 0.48, width: d * 0.16, height: 7, borderRadius: 4, backgroundColor: color }} />
    </Animated.View>
  );
  return (
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ position: 'absolute', top: 0, width: size, height: size, alignItems: 'center' }}>
      {disc(FESTIVE.snowEdge, 1)}
      {disc(FESTIVE.snow, 0)}
    </View>
  );
}
