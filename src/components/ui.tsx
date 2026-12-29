import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, PanResponder, PixelRatio, Platform, ScrollView, Pressable, PressableProps, StyleProp, ViewStyle, Text, TextInput, View, Modal, StyleSheet, ActivityIndicator, Keyboard, useWindowDimensions, Alert, Switch } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, R, T, paletteFor, prettyName, audioTags, pct, bookFont, tint, isDarkTheme, accentWash, accentOnWash } from '../theme';
import { smallCover } from '../cover-size';
import { forgetSeen, isSeen, markSeen } from '../seen-pictures';
import { touch } from '../touch';
import { shouldAnimateProgress } from '../player/visibility';
import { isTV, useLayout } from '../layout';
import { useEscape } from '../escape';
import { useCalm } from './motion';

export type IconName = React.ComponentProps<typeof Ionicons>['name'];

/** The same mark for a control that is not a Tap (the Switch): an outline, which needs room around it. */
export const tvFocusRing = (): ViewStyle => ({ outlineWidth: 3, outlineColor: C.text, outlineOffset: 2, outlineStyle: 'solid', borderRadius: 8 });

/**
 * Marks the focused control on a TV. It is drawn inside the control's own box: an outline around it
 * is cut off wherever a card or a scroll view clips its children, which left the focus invisible.
 */
// White, not the accent: half the buttons are the accent colour and an accent ring vanishes on them.
function TVFocusRing({ radius }: { radius?: unknown }) {
  return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderWidth: 3, borderColor: C.text, borderRadius: typeof radius === 'number' ? radius : 8, backgroundColor: tint(0.08) }]} />;
}

/** A light touch under your thumb: 'tick' for selections, 'bump' for something that happened. */
export const haptic = (kind: 'tick' | 'bump' = 'tick') => { if (Platform.OS === 'android' && !isTV) void touch(kind === 'bump'); };

/** Scale that springs back from a squeeze every time `trigger` changes (not on first render). */
export function usePop(trigger: unknown, from = 0.8) {
  const v = useRef(new Animated.Value(1)).current;
  const calm = useCalm();
  const prev = useRef(trigger);
  useEffect(() => {
    const changed = prev.current !== trigger;
    prev.current = trigger;
    if (!changed) {
      if (calm) { v.stopAnimation(); v.setValue(1); }
      return;
    }
    if (calm) { v.stopAnimation(); v.setValue(1); return; }
    v.setValue(from);
    Animated.spring(v, { toValue: 1, useNativeDriver: true, speed: 18, bounciness: 14 }).start();
  }, [trigger, calm]);
  return v;
}

/** Wraps something (an icon, say) so it pops whenever `on` changes. */
export function Pop({ on, from, style, children }: { on: unknown; from?: number; style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const v = usePop(on, from);
  return <Animated.View style={[style, { transform: [{ scale: v }] }]}>{children}</Animated.View>;
}

/** Fades and slides its children in when it appears. `index` staggers the first few items of a list. */
export function FadeIn({ index = 0, delay = 0, y = 16, style, children }: { index?: number; delay?: number; y?: number; style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  const calm = useCalm();
  // Start at 1 when calm so the first render is already visible, with no blank frame.
  const v = useRef(new Animated.Value(calm ? 1 : 0)).current;
  const started = useRef(false);
  useEffect(() => {
    if (calm) {
      v.stopAnimation();
      v.setValue(1);
      started.current = true;
      return;
    }
    // Calm can switch off after mount; the content has already appeared, so never hide it again.
    if (started.current) return;
    started.current = true;
    // Only the first screenful waits its turn; rows that scroll in later shouldn't lag behind the finger.
    Animated.timing(v, { toValue: 1, duration: 220, delay: delay + (index < 9 ? index * 18 : 0), easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [calm]);
  return (
    <Animated.View style={[style, calm ? { opacity: 1 } : { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [y, 0] }) }] }]}>
      {children}
    </Animated.View>
  );
}

/** Placeholder block that breathes while the real thing loads. */
export function Skeleton({ width, height, radius = R.md, style }: { width?: number | `${number}%`; height: number; radius?: number; style?: StyleProp<ViewStyle> }) {
  const v = useRef(new Animated.Value(0.45)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(v, { toValue: 0.45, duration: 700, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, []);
  return <Animated.View style={[{ width, height, borderRadius: radius, backgroundColor: C.elevated, opacity: v }, style]} />;
}

/** Scroll position for a screen, wired for the native driver. Spread `onScroll` onto an Animated list. */
export function useScrollY() {
  const y = useRef(new Animated.Value(0)).current;
  const onScroll = useMemo(() => Animated.event([{ nativeEvent: { contentOffset: { y } } }], { useNativeDriver: true }), []);
  return { y, onScroll };
}

/** The big screen title. Shrinks and fades as the page scrolls; StickyBar takes over from it. */
export function HeroHeader({ y, label, title, right, style }: { y: Animated.Value; label: string; title: string; right?: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const fade = y.interpolate({ inputRange: [0, 70], outputRange: [1, 0], extrapolate: 'clamp' });
  const scale = y.interpolate({ inputRange: [0, 90], outputRange: [1, 0.86], extrapolate: 'clamp' });
  const lift = y.interpolate({ inputRange: [0, 90], outputRange: [0, 18], extrapolate: 'clamp' });
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }, style]}>
      <Animated.View style={{ opacity: fade, transform: [{ translateY: lift }, { scale }], transformOrigin: 'left bottom' } as any}>
        <Text style={T.label}>{label}</Text>
        <Text style={[T.hero, { marginTop: 4 }]}>{title}</Text>
      </Animated.View>
      {right}
    </View>
  );
}

/** Slim title bar that fades in over the top of the screen once the hero title has scrolled away. */
export function StickyBar({ y, title }: { y: Animated.Value; title: string }) {
  const insets = useSafeAreaInsets();
  const show = y.interpolate({ inputRange: [50, 100], outputRange: [0, 1], extrapolate: 'clamp' });
  const drop = y.interpolate({ inputRange: [50, 100], outputRange: [-8, 0], extrapolate: 'clamp' });
  // Not on a TV: the remote scrolls by moving the focus, which parks the selected row under this bar,
  // and the sidebar already says which screen this is.
  if (isTV) return null;
  return (
    <Animated.View pointerEvents="none" style={{
      position: 'absolute', left: 0, right: 0, top: 0, height: insets.top + 46, paddingTop: insets.top, opacity: show,
      backgroundColor: C.bg, borderBottomWidth: 1, borderBottomColor: C.line, alignItems: 'center', justifyContent: 'center',
    }}>
      <Animated.Text style={{ color: C.text, fontWeight: '700', fontSize: 16, transform: [{ translateY: drop }] }}>{title}</Animated.Text>
    </Animated.View>
  );
}

export type TapProps = Omit<PressableProps, 'style' | 'children'> & { style?: StyleProp<ViewStyle>; scaleTo?: number; haptic?: boolean; onMenu?: () => void; hoverStyle?: StyleProp<ViewStyle>; children?: React.ReactNode };

/**
 * Pressable that gently scales down while held, with a tick when pressed. `haptic={false}` leaves the tick out,
 * for a press that gives its own.
 * `onMenu` opens the item's options: a long press on a phone, a right-click on desktop.
 * `ref` reaches the focusable native view, so a TV screen can link controls with nextFocus*.
 */
export const Tap = React.forwardRef<View, TapProps>(function Tap({ style, children, scaleTo = 0.96, haptic: buzz = true, onMenu, hoverStyle, accessibilityLabel, accessibilityRole = 'button', accessibilityState, ...rest }, ref) {
  const v = useRef(new Animated.Value(1)).current;
  // Hover is a desktop nicety only: on a touch screen these never fire, so the mobile look is untouched.
  const [hovered, setHovered] = React.useState(false);
  // A remote has no hover, so on a TV the same highlight (and the accent ring) marks the focused control.
  const [focused, setFocused] = React.useState(false);
  const to = (x: number) => Animated.spring(v, { toValue: x, useNativeDriver: true, speed: 40, bounciness: 6 }).start();
  // The style goes on the inner view, but how the button sizes itself within its parent
  // (flex: 1 in a row of tabs, say) has to be on the outer Pressable or it's ignored.
  const { flex, flexGrow, flexShrink, flexBasis, alignSelf, ...inner } = StyleSheet.flatten(style) ?? {};
  // The inner view must not get `flex: 1` too: on Android that sets a zero flex basis, which beats
  // `height` inside the auto-height Pressable and collapses the button to a sliver (the player's
  // bottom row). It only needs to fill whatever space the Pressable was given.
  const innerStyle: ViewStyle = flex != null || flexGrow != null ? { ...inner, flexGrow: 1 } : inner;
  const menuProps: any = !onMenu ? null : Platform.OS === 'web'
    ? { onContextMenu: (e: any) => { e.preventDefault(); e.stopPropagation(); onMenu(); } }
    : { onLongPress: () => { haptic('bump'); onMenu(); } };
  // A disabled control is skipped by the remote; `accessible` has to go too, or Android keeps it focusable.
  const skip: any = isTV && rest.disabled ? { focusable: false, accessible: false } : null;
  const lit = (hovered || (isTV && focused)) && !rest.disabled;
  const ring = isTV && focused && !rest.disabled;
  return (
    <Pressable ref={ref} {...rest} {...menuProps} {...skip} accessibilityLabel={accessibilityLabel} accessibilityRole={accessibilityRole} accessibilityState={accessibilityState} style={{ flex, flexGrow, flexShrink, flexBasis, alignSelf }}
      onPress={rest.onPress ? (e) => { if (buzz) haptic(); rest.onPress?.(e); } : undefined}
      onFocus={(e) => { if (isTV) setFocused(true); rest.onFocus?.(e); }}
      onBlur={(e) => { if (isTV) setFocused(false); rest.onBlur?.(e); }}
      onHoverIn={(e) => { if (Platform.OS === 'web') setHovered(true); rest.onHoverIn?.(e); }}
      onHoverOut={(e) => { if (Platform.OS === 'web') setHovered(false); rest.onHoverOut?.(e); }}
      onPressIn={(e) => { to(scaleTo); rest.onPressIn?.(e); }} onPressOut={(e) => { to(1); rest.onPressOut?.(e); }}>
      <Animated.View style={[innerStyle, { transform: [{ scale: v }] }, rest.disabled ? { opacity: 0.45 } : null, lit ? hoverStyle : null]}>{children}{ring ? <TVFocusRing radius={inner.borderRadius} /> : null}</Animated.View>
    </Pressable>
  );
});

/**
 * The app's text field. On a phone and on desktop it is a plain TextInput. On a TV it is a button
 * showing the value until it is selected: React Native's Android text field refuses the focus a
 * remote's D-pad offers it, so a real field in the way stops the remote dead. Selecting the button
 * swaps in the real field, focused from JS, and leaving it swaps the button back.
 */
export function Input(props: React.ComponentProps<typeof TextInput>) {
  return isTV ? <TVInput {...props} /> : <TextInput {...props} />;
}

function TVInput({ style, autoFocus, onBlur, onSubmitEditing, ...props }: React.ComponentProps<typeof TextInput>) {
  const [editing, setEditing] = React.useState(!!autoFocus);
  // After Done on the keyboard the field goes away while focused; the button takes the focus back.
  const [reclaim, setReclaim] = React.useState(false);
  const flat = (StyleSheet.flatten(style) ?? {}) as Record<string, any>;
  if (editing) {
    return (
      <TextInput {...props} autoFocus style={[style, { borderWidth: 3, borderColor: C.text, borderRadius: flat.borderRadius ?? 8 }]}
        onBlur={(e) => { setEditing(false); onBlur?.(e); }}
        onSubmitEditing={(e) => { onSubmitEditing?.(e); if (!props.multiline) { setReclaim(true); setEditing(false); } }} />
    );
  }
  const { color, fontSize, fontWeight, fontFamily, lineHeight, letterSpacing, textAlign, textAlignVertical, ...box } = flat;
  const value = props.value ?? '';
  const shown = value ? (props.secureTextEntry ? '•'.repeat(Math.min(value.length, 24)) : value) : props.placeholder ?? '';
  const focusProps: any = reclaim ? { hasTVPreferredFocus: true } : null;
  return (
    <Tap {...focusProps} scaleTo={1} disabled={props.editable === false} onPress={() => setEditing(true)} onBlur={() => setReclaim(false)}
      accessibilityLabel={props.accessibilityLabel ?? props.placeholder} accessibilityHint="Select to type"
      style={[{ minHeight: 44, justifyContent: props.multiline ? 'flex-start' : 'center', overflow: 'hidden' }, box]}>
      <Text numberOfLines={props.multiline ? undefined : 1} style={{ color: value ? color ?? C.text : props.placeholderTextColor ?? C.faint, fontSize, fontWeight, fontFamily, lineHeight, letterSpacing, textAlign }}>{shown}</Text>
    </Tap>
  );
}

/**
 * One picture that fades in once it has loaded. Give it `key={uri}`: a new picture then starts with its own fade.
 * Resetting a shared fade in an effect instead could run after a cached picture had already loaded, which stopped
 * the fade at its start and left the cover invisible. One that has been shown before is there at once.
 */
export function FadeInImage({ uri, duration, style, onShown, ...rest }: { uri: string; duration: number; onShown?: () => void } & Omit<React.ComponentProps<typeof Animated.Image>, 'source' | 'onLoad'>) {
  const known = useRef(isSeen(uri)).current;
  const fade = useRef(new Animated.Value(known ? 1 : 0)).current;
  return (
    // `fadeDuration` is Android's own fade, which would come on top of this one.
    <Animated.Image {...rest} source={{ uri }} fadeDuration={0} style={[style, { opacity: fade }]}
      onLoad={() => { markSeen(uri); if (known) { onShown?.(); return; } Animated.timing(fade, { toValue: 1, duration, useNativeDriver: true }).start(({ finished }) => { if (finished) onShown?.(); }); }} />
  );
}

/** `small` asks for a smaller picture where there is one. Not for a library book's cover, which is loaded large on its shelf anyway. */
export function Cover({ title, uri: full, size, small, ranked, marked, radius = R.md, style, accessible = false, onReady }: { /** A number sits in the top left corner, where the placeholder has its headphones. */ ranked?: boolean; /** Badges sit in the bottom right corner, so the placeholder's title goes to the top. */ marked?: boolean; /** The picture, or the placeholder that stands in for it, is on screen. */ onReady?: () => void; title: string; uri?: string; size: number; small?: boolean; radius?: number; style?: StyleProp<ViewStyle>; accessible?: boolean }) {
  const uri = full && small ? smallCover(full, size * PixelRatio.get()) : full;
  const [a, b] = paletteFor(title);
  const clean = prettyName(title);
  const initials = clean.split(/\s+/).filter((w) => /^[a-z0-9]/i.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join('');
  const [failedUri, setFailedUri] = React.useState<string>();
  // The placeholder stays up while the image loads and until the fade-in finishes, then it is dropped
  // so a transparent PNG cannot show it through. Both are kept per uri, so a new one starts over.
  const [shownUri, setShownUri] = React.useState(() => (isSeen(uri) ? uri : undefined));
  const failed = !!uri && failedUri === uri;
  const showPlaceholder = !uri || failed || shownUri !== uri;
  useEffect(() => { if (!uri || failed) onReady?.(); }, [uri, failed]);
  return (
    <View accessible={accessible} accessibilityElementsHidden={!accessible} importantForAccessibility={accessible ? 'auto' : 'no-hide-descendants'}
      style={[{ width: size, height: size, borderRadius: radius, overflow: 'hidden', backgroundColor: C.elevated }, style]}>
      <LinearGradient colors={[a, b]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      {showPlaceholder && (
        <View style={[StyleSheet.absoluteFill, { padding: size * 0.1, justifyContent: marked ? 'flex-start' : 'space-between', gap: marked ? size * 0.04 : 0 }]}>
          {ranked ? <View /> : <Ionicons name="headset" size={Math.max(12, size * 0.14)} color="rgba(255,255,255,0.55)" />}
          {size >= 90 ? (
            <Text numberOfLines={3} style={{ ...bookFont(size * 0.11), color: '#fff' }}>{clean}</Text>
          ) : (
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: size * 0.32 }}>{initials}</Text>
          )}
        </View>
      )}
      {!!uri && !failed && (
        <FadeInImage key={uri} uri={uri} duration={280} style={StyleSheet.absoluteFill} resizeMode="cover" onError={() => { forgetSeen(uri); setFailedUri(uri); }} onShown={() => { setShownUri(uri); onReady?.(); }} />
      )}
    </View>
  );
}

export function Bar({ value, height = 4, color = C.accent, track = tint(0.12) }: { value: number; height?: number; color?: string; track?: string }) {
  // Fills from empty when it appears and glides to each new value. The playhead moves in tiny steps
  // every status tick, so only a real jump animates; anything smaller is set directly.
  const v = useRef(new Animated.Value(0)).current;
  const target = useRef(0);
  useEffect(() => {
    const to = Math.max(0, Math.min(1, value || 0));
    if (shouldAnimateProgress(target.current, to)) {
      Animated.timing(v, { toValue: to, duration: 500, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start();
    } else {
      v.setValue(to);
    }
    target.current = to;
  }, [value]);
  return (
    <View style={{ height, borderRadius: height, backgroundColor: track, overflow: 'hidden' }}>
      <Animated.View style={{ width: v.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }), height, backgroundColor: color, borderRadius: height }} />
    </View>
  );
}

const InMenu = React.createContext(false);
/**
 * One group of a long menu: a card in which every Button is a row, under a heading. Left empty, nothing shows, so a child that may
 * draw nothing has to be left out by the caller (as with `hasDownloadControls`).
 */
export function MenuGroup({ title, children }: { title?: string; children: React.ReactNode }) {
  if (!React.Children.toArray(children).length) return null;
  return (
    <View style={{ gap: 6 }}>
      {title ? <Text accessibilityRole="header" style={[T.label, { paddingHorizontal: 4 }]}>{title}</Text> : null}
      <View style={{ backgroundColor: C.elevated, borderRadius: R.md, borderWidth: 1, borderColor: C.line, overflow: 'hidden' }}>
        {/* Each row draws the line above it; the first one's is moved out of sight. */}
        <View style={{ marginTop: -1 }}><InMenu.Provider value>{children}</InMenu.Provider></View>
      </View>
    </View>
  );
}

export const Button = React.forwardRef<View, {
  label: string; icon?: IconName; onPress?: () => void; kind?: 'primary' | 'ghost' | 'danger'; loading?: boolean; disabled?: boolean; style?: StyleProp<ViewStyle>;
}>(function Button({ label, icon, onPress, kind = 'primary', loading, disabled, style, ...rest }, ref) {
  const row = React.useContext(InMenu);
  const primary = kind === 'primary' && !row;
  const fg = primary ? C.accentInk : kind === 'danger' ? C.danger : C.text;
  const inner = (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: row ? 'flex-start' : 'center', gap: row ? 14 : 8, paddingHorizontal: row ? 16 : 18, height: row ? 48 : 50 }}>
      {loading ? <ActivityIndicator color={fg} /> : icon ? <Ionicons name={icon} size={18} color={fg} /> : null}
      <Text numberOfLines={row ? 1 : undefined} style={{ color: fg, fontWeight: row ? '600' : '700', fontSize: 15, flexShrink: row ? 1 : undefined }}>{label}</Text>
    </View>
  );
  // `rest` is for Android focus props (nextFocus*) a TV screen links the button with; nothing else uses it.
  return (
    <Tap ref={ref} {...rest} accessibilityLabel={label} accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }} onPress={onPress} haptic disabled={disabled || loading} hoverStyle={{ opacity: 0.9 }} style={[row ? { borderTopWidth: 1, borderColor: C.line } : { borderRadius: R.pill, overflow: 'hidden' }, !primary && !row && { backgroundColor: C.elevated, borderWidth: 1, borderColor: C.line }, style]}>
      {primary ? <LinearGradient colors={[C.accent, C.accentDeep]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }}>{inner}</LinearGradient> : inner}
    </Tap>
  );
});

export function IconButton({ name, label, onPress, size = 22, color = C.text, bg, style, disabled, tvFocus }: {
  name: IconName; label: string; onPress?: () => void; size?: number; color?: string; bg?: string; style?: StyleProp<ViewStyle>; disabled?: boolean;
  /** On a TV, takes the remote's focus when it appears. */
  tvFocus?: boolean;
}) {
  const box = size + 20;
  // A small icon still needs a fingertip-sized target: grow the slop until the box reaches 44px.
  const hitSlop = Math.max(8, Math.ceil((44 - box) / 2));
  return (
    <Tap {...(isTV && tvFocus ? { hasTVPreferredFocus: true } as any : null)} accessibilityLabel={label} onPress={onPress} haptic disabled={disabled} hitSlop={hitSlop} scaleTo={0.88} hoverStyle={{ backgroundColor: C.hover }}
      style={[{ width: box, height: box, borderRadius: box / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: bg }, style]}>
      <Ionicons name={name} size={size} color={color} />
    </Tap>
  );
}

export function SkipIcon({ dir, seconds, size = 34, color = C.text }: { dir: 'back' | 'forward'; seconds: number; size?: number; color?: string }) {
  const known = [5, 10, 15, 30, 45, 60];
  const name = (dir === 'back' ? `rewind-${seconds}` : `fast-forward-${seconds}`) as any;
  if (known.includes(seconds)) return <MaterialCommunityIcons name={name} size={size} color={color} />;
  return <Ionicons name={dir === 'back' ? 'play-back' : 'play-forward'} size={size - 4} color={color} />;
}

export function Chip({ label, active, onPress, icon, accessibilityLabel, disabled, loading }: { label: string; active?: boolean; onPress?: () => void; icon?: IconName; accessibilityLabel?: string; disabled?: boolean; loading?: boolean }) {
  const pop = usePop(!!active, 0.88);
  // A remote has no hover: on a TV the focused chip gets a light fill and white text as well as the
  // ring, so it stands out on both the accent-filled active chips and the plain inactive ones.
  const [focused, setFocused] = React.useState(false);
  const lit = isTV && focused && !disabled;
  const fg = lit ? C.text : active ? C.accentInk : C.sub;
  return (
    <Animated.View style={{ transform: [{ scale: pop }] }}>
      <Tap disabled={disabled} accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ selected: !!active, disabled: !!disabled }} onPress={onPress} haptic hitSlop={5}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} style={{
        paddingHorizontal: 14, height: 34, borderRadius: R.pill, flexDirection: 'row', alignItems: 'center', gap: 6,
        backgroundColor: lit ? tint(0.18) : active ? C.accent : C.elevated, borderWidth: 1, borderColor: active ? C.accent : C.line,
      }}>
        {loading ? <ActivityIndicator size="small" color={fg} /> : icon ? <Ionicons name={icon} size={13} color={fg} /> : null}
        <Text numberOfLines={1} style={{ color: fg, fontWeight: '700', fontSize: 13, maxWidth: 200 }}>{label}</Text>
      </Tap>
    </Animated.View>
  );
}

/** The small green badge that marks a full-cast or dramatised recording. */
export function FullCastChip() {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: `rgba(74,222,128,${isDarkTheme() ? 0.15 : 0.07})`, borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1 }}>
      <Ionicons name="people" size={10} color={C.good} />
      <Text style={{ color: C.good, fontSize: 10, fontWeight: '800' }}>FULL CAST</Text>
    </View>
  );
}

/**
 * The torrent's audio format, as at most two small pills. Plain, non-interactive views: on Android a
 * view with `accessible` becomes focusable, and a badge must never take the remote's focus. Derived
 * from the torrent name even when a saved title exists, because that title carries no format info.
 */
export function AudioBadges({ name, style }: { name: string; style?: StyleProp<ViewStyle> }) {
  const tags = audioTags(name).slice(0, 2);
  if (!tags.length) return null;
  return (
    <View focusable={false} accessible={false} style={[{ flexDirection: 'row', gap: 4, alignItems: 'center' }, style]}>
      {tags.map((t) => (
        <View key={t} focusable={false} accessible={false} style={{ backgroundColor: tint(0.08), borderWidth: 1, borderColor: C.line, borderRadius: R.pill, paddingHorizontal: 6, paddingVertical: 1 }}>
          <Text style={{ color: C.sub, fontSize: 10, fontWeight: '800', letterSpacing: 0.3 }}>{t}</Text>
        </View>
      ))}
    </View>
  );
}

/** A row of chips: swipes sideways on a phone, wraps onto more lines on desktop where there's no swiping. */
export function ChipRow({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const { wide } = useLayout();
  // On a TV the remote scrolls the focused chip into view natively (Android's ScrollView asks for the
  // focused child), so one horizontal row reaches every chip without the many Down presses a wrapped
  // stack costs. The passed style stays on a wrapper, so its margins/padding behave as on desktop.
  if (isTV) return (
    <View style={style}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, gap: 8, alignItems: 'center' }}>
        {children}
      </ScrollView>
    </View>
  );
  if (wide) return <View style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 20 }, style]}>{children}</View>;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={[{ paddingHorizontal: 20, gap: 8 }, style]}>
      {children}
    </ScrollView>
  );
}

/** Height of the on-screen keyboard, 0 when hidden. Android draws edge-to-edge, so nothing moves out of its way for us. */
export function useKeyboardHeight() {
  const [h, setH] = React.useState(0);
  React.useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) => setH(e.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardDidHide', () => setH(0));
    return () => { show.remove(); hide.remove(); };
  }, []);
  return h;
}

const LeavingCtx = React.createContext(false);
/** True inside a {@link Lingering} whose panel was closed: it plays its way out and is then gone. */
export const useLeaving = () => React.useContext(LeavingCtx);

/** Longer than any panel takes to close. */
const LINGER_MS = 350;

/**
 * Keeps a panel that is only made while open (`{open && <Panel />}`) long enough for it to slide away. Any Sheet
 * inside closes by itself; each opening starts the panel afresh.
 */
export function Lingering({ children }: { children: React.ReactNode }) {
  const on = !!children;
  const last = useRef<React.ReactNode>(null);
  const opening = useRef(0);
  const was = useRef(false);
  if (on) { if (!was.current) opening.current++; last.current = children; }
  was.current = on;
  const [, redraw] = useState(0);
  useEffect(() => {
    if (on || !last.current) return;
    const id = setTimeout(() => { last.current = null; redraw((n) => n + 1); }, LINGER_MS);
    return () => clearTimeout(id);
  }, [on]);
  if (!last.current) return null;
  return <LeavingCtx.Provider value={!on}><React.Fragment key={opening.current}>{last.current}</React.Fragment></LeavingCtx.Provider>;
}

/** Bottom sheet built on Modal, with a dimmed backdrop that closes it. Lifts itself above the keyboard. */
/** `book` marks a title that is the name of a book, which is set in the book font. */
export function Sheet({ visible: wanted, onClose, title, book, children }: { visible: boolean; onClose: () => void; title?: string; book?: boolean; children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { wide, dialogWidth } = useLayout();
  const kb = useKeyboardHeight();
  const leaving = useLeaving();
  const visible = wanted && !leaving;
  const maxHeight = kb ? height - kb - insets.top - 12 : height * 0.8;
  useEscape(onClose, visible);

  // The backdrop fades while the sheet springs up, and both play in reverse on the way out, so the
  // Modal has to outlive `visible` by the length of the closing animation, with its last contents.
  const [mounted, setMounted] = React.useState(visible);
  const open = useRef(new Animated.Value(0)).current;
  const drag = useRef(new Animated.Value(0)).current;
  const last = useRef({ title, children });
  if (visible) last.current = { title, children };
  useEffect(() => {
    if (visible) {
      setMounted(true);
      drag.setValue(0);
      Animated.spring(open, { toValue: 1, useNativeDriver: true, damping: 24, stiffness: 260, mass: 0.9 }).start();
    } else {
      Animated.timing(open, { toValue: 0, duration: 150, easing: Easing.in(Easing.cubic), useNativeDriver: true }).start(({ finished }) => { if (finished) setMounted(false); });
    }
  }, [visible]);

  // Pull the handle down to dismiss; let go early and it springs back.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: (_e, g) => g.dy > 4,
    onPanResponderMove: (_e, g) => drag.setValue(Math.max(0, g.dy)),
    onPanResponderRelease: (_e, g) => {
      if (g.dy > 110 || g.vy > 0.9) { haptic(); closeRef.current(); }
      else Animated.spring(drag, { toValue: 0, useNativeDriver: true, bounciness: 8 }).start();
    },
    onPanResponderTerminate: () => Animated.spring(drag, { toValue: 0, useNativeDriver: true }).start(),
  })).current;

  // On desktop it's a dialog in the middle of the window that eases up a little, not a sheet from the bottom edge.
  const slide = Animated.add(open.interpolate({ inputRange: [0, 1], outputRange: [wide ? 28 : height * 0.7, 0] }), drag);
  return (
    <Modal visible={mounted} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View pointerEvents={visible ? 'auto' : 'none'} style={{ flex: 1, justifyContent: wide ? 'center' : 'flex-end', alignItems: wide ? 'center' : undefined }}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.6)', opacity: open }]}>
          {/* On Android `accessible` alone makes a view focusable; left so, the backdrop takes the remote's focus and keeps it. */}
          <Pressable style={{ flex: 1 }} onPress={onClose} focusable={false} accessible={!isTV} />
        </Animated.View>
        <Animated.View accessibilityViewIsModal style={[{ backgroundColor: C.surface, borderTopLeftRadius: R.xl, borderTopRightRadius: R.xl, paddingBottom: (kb || insets.bottom) + 12, maxHeight: maxHeight + (kb || 0), borderTopWidth: 1, borderColor: C.line, transform: [{ translateY: slide }] },
          wide && { width: dialogWidth, borderRadius: R.xl, borderWidth: 1, paddingBottom: 20, opacity: open }]}>
          <View focusable={false} {...(wide ? {} : pan.panHandlers)}>
            {wide ? <View style={{ height: 14 }} /> : <View style={{ alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: C.line, marginTop: 10, marginBottom: 8 }} />}
            {last.current.title ? <Text accessibilityRole="header" style={[T.h2, book && bookFont(20), { paddingHorizontal: 20, paddingVertical: 8 }]}>{last.current.title}</Text> : null}
          </View>
          {last.current.children}
        </Animated.View>
        {/* A message sent while this is open would otherwise show dimmed, behind it. */}
        {visible ? <ToastHost /> : null}
      </View>
    </Modal>
  );
}

export function Empty({ icon, title, body, action }: { icon: IconName; title: string; body?: string; action?: React.ReactNode }) {
  return (
    <View style={{ alignItems: 'center', paddingHorizontal: 32, paddingVertical: 56, gap: 10 }}>
      <View style={{ width: 76, height: 76, borderRadius: 38, backgroundColor: C.elevated, alignItems: 'center', justifyContent: 'center', marginBottom: 6 }}>
        <Ionicons name={icon} size={34} color={C.accent} />
      </View>
      <Text style={[T.h2, { textAlign: 'center' }]}>{title}</Text>
      {body ? <Text style={[T.body, { textAlign: 'center', lineHeight: 20 }]}>{body}</Text> : null}
      {action ? <View style={{ marginTop: 10 }}>{action}</View> : null}
    </View>
  );
}

type ToastMessage = { text: string; kind: 'ok' | 'err'; onPress?: () => void; action?: string };
type ToastSetter = (m: ToastMessage | null) => void;
/** Mounted hosts, newest last. The player and every Sheet are Modals drawn above the app's own host, so each
 * mounts a host of its own; while it is open that one shows the toasts. When it closes, the one below takes
 * over, along with a message still on screen (most are sent just as their sheet closes). */
const toastSetters: ToastSetter[] = [];
export const toast = (text: string, kind: 'ok' | 'err' = 'ok', onPress?: () => void, action?: string) =>
  toastSetters[toastSetters.length - 1]?.({ text, kind, onPress, action });

/** For a change the user made that could not be stored. */
export const saveFailed = () => toast('Couldn’t save that change', 'err');

/** The app's yes/no confirmation: a native Alert on a phone, the window's own confirm on desktop. */
export async function confirmAction(title: string, message: string, confirmLabel: string, cancelLabel = 'Cancel'): Promise<boolean> {
  if (Platform.OS === 'web') return !!(globalThis as any).confirm?.(`${title}\n\n${message}`);
  return new Promise<boolean>((done) => Alert.alert(title, message, [
    { text: cancelLabel, style: 'cancel', onPress: () => done(false) },
    { text: confirmLabel, style: 'destructive', onPress: () => done(true) },
  ], { cancelable: true, onDismiss: () => done(false) }));
}

export function ToastHost() {
  const [msg, setMsg] = React.useState<ToastMessage | null>(null);
  const y = useRef(new Animated.Value(0)).current;
  const seq = useRef<ReturnType<typeof Animated.sequence> | null>(null);
  const showing = useRef<ToastMessage | null>(null);
  const insets = useSafeAreaInsets();
  React.useEffect(() => {
    const setter: ToastSetter = (m) => {
      if (m && Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(m.text);
      const old = seq.current;
      seq.current = null;
      old?.stop();
      showing.current = m;
      setMsg(m);
      y.setValue(0);
      const next = Animated.sequence([
        Animated.spring(y, { toValue: 1, useNativeDriver: true }),
        Animated.delay(m?.action ? 7000 : m?.onPress ? 5500 : 2600),
        Animated.timing(y, { toValue: 0, duration: 220, useNativeDriver: true }),
      ]);
      seq.current = next;
      // A newer message stops this sequence, and that ends here too: only a finished one still current clears the
      // screen, or the newer message would vanish as it appeared.
      next.start(({ finished }) => { if (finished && seq.current === next) { seq.current = null; showing.current = null; setMsg(null); } });
    };
    toastSetters.push(setter);
    return () => {
      const old = seq.current;
      seq.current = null;
      old?.stop();
      const i = toastSetters.lastIndexOf(setter);
      if (i >= 0) toastSetters.splice(i, 1);
      if (showing.current) toastSetters[toastSetters.length - 1]?.(showing.current);
    };
  }, []);
  if (!msg) return null;
  const cardStyle = {
    backgroundColor: C.elevated, borderRadius: R.md, padding: 14, flexDirection: 'row' as const, gap: 10, alignItems: 'center' as const,
    borderWidth: 1, borderColor: msg.kind === 'err' ? C.danger : C.line,
  };
  const content = (
    <>
      <Ionicons name={msg.kind === 'err' ? 'alert-circle' : 'checkmark-circle'} size={20} color={msg.kind === 'err' ? C.danger : C.good} />
      <Text style={{ color: C.text, flex: 1, fontWeight: '600' }}>{msg.text}</Text>
    </>
  );
  const onPress = msg.onPress;
  const dismiss = () => {
    const old = seq.current;
    seq.current = null;
    old?.stop();
    showing.current = null;
    setMsg(null);
  };
  return (
    <Animated.View pointerEvents={msg.action || onPress ? 'box-none' : 'none'} accessibilityRole={Platform.OS === 'web' ? 'alert' : undefined} style={{
      position: 'absolute', left: 0, right: 0, top: insets.top + 8, zIndex: 100, paddingHorizontal: 16, alignItems: 'center',
      opacity: y, transform: [{ translateY: y.interpolate({ inputRange: [0, 1], outputRange: [-30, 0] }) }],
    }}>
      {msg.action ? (
        <View style={[cardStyle, { width: '100%', maxWidth: 520 }]}>
          {content}
          <Tap onPress={() => { dismiss(); onPress?.(); }} accessibilityLabel={msg.action} haptic
            style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: R.pill, backgroundColor: accentWash(0.14) }}>
            <Text style={{ color: accentOnWash(), fontWeight: '700', fontSize: 13 }}>{msg.action}</Text>
          </Tap>
        </View>
      ) : onPress ? (
        <View style={{ width: '100%', maxWidth: 520 }}>
          <Tap onPress={() => { dismiss(); onPress(); }} scaleTo={0.98} style={cardStyle} accessibilityLabel={msg.text}>
            {content}
          </Tap>
        </View>
      ) : (
        <View style={[cardStyle, { width: '100%', maxWidth: 520 }]}>{content}</View>
      )}
    </Animated.View>
  );
}

/** A Switch with a tick when flipped, wrapped so a TV remote's focus shows the accent ring; a phone never sees that. */
export function FocusSwitch(props: React.ComponentProps<typeof Switch>) {
  const [focused, setFocused] = useState(false);
  return (
    // In a browser the click would go on to a row around it, which opens something.
    <View style={isTV && focused ? tvFocusRing() : null} {...(Platform.OS === 'web' ? { onClick: (e: any) => e.stopPropagation() } : {}) as object}>
      <Switch {...props} onValueChange={(v) => { haptic(); return props.onValueChange?.(v); }} onFocus={(e) => { setFocused(true); props.onFocus?.(e); }} onBlur={(e) => { setFocused(false); props.onBlur?.(e); }} />
    </View>
  );
}
