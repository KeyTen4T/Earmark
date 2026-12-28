import React, { useRef, useState } from 'react';
import { Animated, Image, Platform, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { bgWash, isDarkTheme } from '../theme';
import { isSeen, markSeen } from '../seen-pictures';

/** A light theme's veil is the page colour, so it has to be thicker for dark text to read on a dark cover. */
const veil = (v: number) => bgWash(isDarkTheme() ? v : Math.min(0.92, v + 0.3));

/** The picture is blurred at this size and then stretched, which costs next to nothing even on a TV. */
const BASE = 64;
/** The blur fades out at the picture's edges; this much extra size pushes those edges out of view. */
const OVERSCAN = 1.4;
// Android halves the radius it is given, the web does not.
const BLUR = Platform.OS === 'web' ? 5 : 14;

/** The picture under its dark layer, fading in together, the first time. Keyed by uri, for the reason given at `FadeInImage`. */
function Artwork({ uri, w, h, top, bottom }: { uri: string; w: number; h: number; top: number; bottom: number }) {
  const known = useRef(isSeen(`blurred ${uri}`)).current;
  const fade = useRef(new Animated.Value(known ? 1 : 0)).current;
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity: fade }]}>
      <Image source={{ uri }} fadeDuration={0} blurRadius={BLUR} resizeMethod="resize" resizeMode="cover"
        onLoad={() => { markSeen(`blurred ${uri}`); if (!known) Animated.timing(fade, { toValue: 1, duration: 400, useNativeDriver: true }).start(); }}
        style={{ position: 'absolute', width: BASE, height: BASE, left: (w - BASE) / 2, top: (h - BASE) / 2,
          transform: [{ scaleX: (w / BASE) * OVERSCAN }, { scaleY: (h / BASE) * OVERSCAN }] }} />
      <LinearGradient colors={[veil(top), veil(bottom)]} locations={[0, 0.7]} style={StyleSheet.absoluteFill} />
    </Animated.View>
  );
}

/**
 * Fills its parent with the cover, blurred and darkened by `shade` (at the top and at the bottom) so text on it
 * stays readable. Until the picture has loaded, or when there is none, `fallback` shows instead.
 * It is stretched to the parent's shape, not cropped: blurred, that is invisible, and a wide card gets all the colours.
 * The parent has to clip its children. Memoised: the bars that use it draw again on every playback tick.
 */
export const CoverBackdrop = React.memo(function CoverBackdrop({ uri, top, bottom, fallback }: {
  uri?: string; top: number; bottom: number; fallback?: React.ReactNode;
}) {
  const [box, setBox] = useState({ w: 0, h: 0 });
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}
      accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      onLayout={(e) => { const { width: w, height: h } = e.nativeEvent.layout; setBox((b) => (b.w === w && b.h === h ? b : { w, h })); }}>
      {fallback}
      {!!uri && box.w > 0 && <Artwork key={uri} uri={uri} w={box.w} h={box.h} top={top} bottom={bottom} />}
    </View>
  );
});
