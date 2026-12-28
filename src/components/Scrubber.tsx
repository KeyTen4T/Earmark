import React, { useEffect, useRef, useState } from 'react';
import { Animated, View, PanResponder, Text, LayoutChangeEvent, findNodeHandle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, R, accentWash, accentOnWash, fmtTime, pct, tint } from '../theme';
import { Tap, haptic } from './ui';
import { isTV } from '../layout';
import { SlideText, useGlide } from './motion';
import { scrubStep } from '../player/scrub';
import { scrubTicks } from '../scroll-ticks';
import { brush } from '../touch';

type Props = {
  position: number; duration: number; onSeek: (s: number) => void;
  step?: number; // seconds per remote press (TV)
  /** Where the bar's stretch begins in the file; `position` and `duration` are within it, `onSeek` gets file time. */
  start?: number;
  /** Which book and file this bar is showing, so a waiting nudge is never sent to another. */
  bookId?: number; fileId?: number;
  label?: string; // shown between the two times
  /** After a jump: the way back, shown in place of the label. `mark` is the old spot when it is on this bar. */
  back?: { text: string; mark: number | null; onPress: () => void } | null;
};

/** Draggable seek bar. Shows a live preview time while dragging, with faint notches under the finger, and seeks on release. */
export function Scrubber(props: Props) {
  return isTV ? <TVScrubber {...props} /> : <TouchScrubber {...props} />;
}

const TV_COMMIT_MS = 800; // the seek happens once the remote has been still this long

/**
 * The seek bar for a remote. It takes the focus like a button; Left and Right then move the position.
 * React Native passes no arrow keys to JS inside a Modal, so the presses are read from the focus.
 * Three identical invisible focus targets are stacked over the bar and linked in a ring with
 * nextFocusLeft/nextFocusRight: Right moves the focus to the next one, Left to the previous one, and
 * which way it went is the key that was pressed. Up and Down leave the bar as from any other control.
 */
function TVScrubber({ position, duration, onSeek, step = 5, start = 0, bookId, fileId, label, back }: Props) {
  const refs = [useRef<View>(null), useRef<View>(null), useRef<View>(null)];
  const [tags, setTags] = useState<(number | null)[]>([null, null, null]);
  const [focused, setFocused] = useState(false);
  const [preview, setPreview] = useState<number | null>(null); // seconds, while nudging
  const target = useRef<number | null>(null);
  const at = useRef<number | null>(null); // which of the three has the focus; null when the bar has none
  const commit = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leave = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useRef({ position, duration, onSeek, step, start, bookId, fileId });
  live.current = { position, duration, onSeek, step, start, bookId, fileId };
  // The stretch being nudged in. Playback may cross into the next chapter before the seek happens.
  const held = useRef<{ start: number; duration: number; bookId?: number; fileId?: number } | null>(null);

  useEffect(() => { setTags(refs.map((r) => findNodeHandle(r.current))); }, []);

  // Sends a nudge still waiting for the timer, unless the bar has moved to another book or file.
  const sendPending = () => {
    if (commit.current) clearTimeout(commit.current);
    commit.current = null;
    const h = held.current, to = target.current;
    held.current = null;
    target.current = null;
    if (to === null || !h || h.bookId !== live.current.bookId || h.fileId !== live.current.fileId) return;
    live.current.onSeek(h.start + to);
  };

  const flush = () => {
    sendPending();
    setPreview(null);
  };

  useEffect(() => () => {
    if (leave.current) clearTimeout(leave.current);
    sendPending(); // a nudge waiting for TV_COMMIT_MS is sent before the bar goes
  }, []);
  useEffect(() => {
    if (held.current && target.current !== null && (held.current.bookId !== bookId || held.current.fileId !== fileId)) flush();
  }, [bookId, fileId]);

  const nudge = (dir: -1 | 1) => {
    const { position: pos, step: seconds } = live.current;
    held.current ??= { start: live.current.start, duration: live.current.duration, bookId: live.current.bookId, fileId: live.current.fileId };
    const dur = held.current.duration;
    if (!(dur > 0)) { held.current = null; return; }
    target.current = Math.max(0, Math.min(dur - 1, (target.current ?? pos) + dir * seconds));
    setPreview(target.current);
    if (commit.current) clearTimeout(commit.current);
    commit.current = setTimeout(flush, TV_COMMIT_MS);
  };

  const onFocus = (i: number) => {
    if (leave.current) clearTimeout(leave.current);
    const from = at.current;
    at.current = i;
    setFocused(true);
    if (from !== null && from !== i) nudge((i - from + 3) % 3 === 1 ? 1 : -1);
  };
  const onBlur = () => {
    // Between two of the three the focus is nowhere for an instant; only a real departure counts.
    leave.current = setTimeout(() => { at.current = null; setFocused(false); flush(); }, 200);
  };

  const shown = preview ?? position;
  const span = (preview !== null && held.current?.duration) || duration;
  const f = span > 0 ? Math.max(0, Math.min(1, shown / span)) : 0;
  return (
    <View>
      <View style={{ height: 32, justifyContent: 'center' }}>
        <View style={{ height: focused ? 10 : 5, borderRadius: 5, backgroundColor: tint(0.14), overflow: 'hidden' }}>
          <View style={{ width: pct(f), height: '100%', backgroundColor: C.accent }} />
        </View>
        <Mark at={preview === null ? back?.mark : null} span={span} />
        <View style={{
          position: 'absolute', left: pct(f), marginLeft: focused ? -12 : -8, width: focused ? 24 : 16, height: focused ? 24 : 16, borderRadius: 12,
          backgroundColor: C.knob, borderWidth: focused ? 3 : 0, borderColor: C.accent, elevation: 4,
        }} />
        {refs.map((r, i) => (
          <View key={i} ref={r} focusable accessible={i === 0} importantForAccessibility={i === 0 ? 'yes' : 'no'}
            accessibilityRole="adjustable" accessibilityLabel="Position, left and right to seek"
            accessibilityValue={{ min: 0, max: Math.round(span || 0), now: Math.round(shown || 0), text: fmtTime(shown) }}
            {...({ nextFocusRight: tags[(i + 1) % 3] ?? undefined, nextFocusLeft: tags[(i + 2) % 3] ?? undefined } as object) /* Android view props the View typings omit */}
            onFocus={() => onFocus(i)} onBlur={onBlur}
            style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ color: preview !== null ? C.accent : focused ? C.text : C.sub, fontSize: 12, fontVariant: ['tabular-nums'] }}>{fmtTime(shown)}</Text>
        {back ? <Back back={back} /> : focused ? <Text style={{ color: C.sub, fontSize: 12 }}>◀ ▶ to seek</Text> : label ? <Label text={label} /> : null}
        <Text style={{ color: C.sub, fontSize: 12, fontVariant: ['tabular-nums'] }}>-{fmtTime(Math.max(0, span - shown))}</Text>
      </View>
    </View>
  );
}

/** The old spot, as a ring on the bar. */
const Mark = ({ at, span }: { at: number | null | undefined; span: number }) => (at == null || !(span > 0) ? null : (
  <View pointerEvents="none" style={{ position: 'absolute', left: pct(at / span), marginLeft: -7, width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: C.text, backgroundColor: C.bg }} />
));

/** The negative margin keeps the row as low as the times alone, so nothing moves when this comes and goes. */
const Back = ({ back }: { back: NonNullable<Props['back']> }) => (
  <View style={{ flex: 1, alignItems: 'center', marginHorizontal: 10, marginVertical: -6 }}>
    <Tap onPress={back.onPress} hitSlop={8} accessibilityLabel={back.text}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 5, maxWidth: '100%', paddingHorizontal: 11, paddingVertical: 5, borderRadius: R.pill, backgroundColor: accentWash(0.14) }}>
      <Ionicons name="return-up-back" size={14} color={accentOnWash()} />
      <Text numberOfLines={1} style={{ flexShrink: 1, color: accentOnWash(), fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{back.text}</Text>
    </Tap>
  </View>
);

// The chapter's name slides to the next one when it changes.
const Label = ({ text }: { text: string }) => (
  <View pointerEvents="none" style={{ flex: 1, marginHorizontal: 10 }}>
    <SlideText value={text} style={{ textAlign: 'center', color: C.text, fontSize: 12 }} />
  </View>
);

function TouchScrubber({ position, duration, onSeek, step = 15, start = 0, label, back }: Props) {
  const [width, setWidth] = useState(1);
  const [drag, setDrag] = useState<number | null>(null);
  const w = useRef(1);
  const d = useRef({ start, duration });
  const held = useRef({ start, duration }); // the stretch the drag began in: playback may cross into the next chapter
  const startX = useRef(0);
  const ticks = useRef(scrubTicks()).current;
  const mark = useRef<number | null>(null);
  mark.current = back?.mark ?? null;
  w.current = width;
  d.current = { start, duration };

  const frac = (x: number) => Math.max(0, Math.min(1, x / w.current));
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => d.current.duration > 0,
    onMoveShouldSetPanResponder: () => d.current.duration > 0,
    onPanResponderGrant: (e) => { held.current = d.current; startX.current = e.nativeEvent.locationX; const f = frac(startX.current); ticks.hold(f); setDrag(f); },
    onPanResponderMove: (_e, g) => {
      const f = frac(startX.current + g.dx);
      const felt = ticks.move(f, mark.current === null ? null : mark.current / held.current.duration);
      if (felt === 'tick') haptic(); else if (felt) void brush();
      setDrag(f);
    },
    onPanResponderRelease: (_e, g) => { const f = frac(startX.current + g.dx); setDrag(null); haptic(); onSeekRef.current(held.current.start + f * held.current.duration); },
    onPanResponderTerminate: () => setDrag(null),
  })).current;
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;
  const seekStep = (direction: 1 | -1) => {
    const span = drag !== null ? held.current : d.current;
    if (!(span.duration > 0)) return;
    const at = drag !== null ? drag * span.duration : position;
    onSeekRef.current(span.start + scrubStep(at, span.duration, step, direction));
  };

  const f = drag ?? (duration > 0 ? position / duration : 0);
  const span = drag !== null ? held.current.duration : duration;
  const shown = drag !== null ? drag * span : position;
  // A skip glides there (more than 3 s at once); playback and a drag follow at once.
  const g = useGlide(f, { jump: duration > 0 ? 3 / duration : 1, hold: drag !== null, stretch: start });
  return (
    <View>
      <View {...pan.panHandlers} focusable={false} accessible={!isTV} accessibilityRole="adjustable" accessibilityLabel="Position"
        accessibilityValue={{ min: 0, max: Math.round(span || 0), now: Math.round(shown || 0), text: fmtTime(shown) }}
        accessibilityActions={[{ name: 'increment', label: 'Forward' }, { name: 'decrement', label: 'Back' }]}
        onAccessibilityAction={(e) => {
          if (e.nativeEvent.actionName === 'increment') seekStep(1);
          else if (e.nativeEvent.actionName === 'decrement') seekStep(-1);
        }}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)} style={{ height: 44, marginBottom: -12, justifyContent: 'flex-start' }}>
        <View pointerEvents="none" style={{ height: 32, justifyContent: 'center' }}>
          <View style={{ height: drag !== null ? 8 : 5, borderRadius: 4, backgroundColor: tint(0.14), overflow: 'hidden' }}>
            <Animated.View style={{ width: g.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'], extrapolate: 'clamp' }), height: '100%', backgroundColor: C.accent }} />
          </View>
          <Mark at={back?.mark} span={span} />
          <Animated.View pointerEvents="none" style={{
            position: 'absolute', left: g.interpolate({ inputRange: [0, 1], outputRange: [-8, width - 8], extrapolate: 'clamp' }), width: 16, height: 16, borderRadius: 8, backgroundColor: C.knob,
            transform: [{ scale: drag !== null ? 1.3 : 1 }], shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 4, elevation: 4,
          }} />
        </View>
      </View>
      {/* The bar's touch area reaches down behind these, so they let touches through; only "Back to …" takes its own. */}
      <View pointerEvents="box-none" style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <View pointerEvents="none"><Text style={{ color: drag !== null ? C.accent : C.sub, fontSize: 12, fontVariant: ['tabular-nums'] }}>{fmtTime(shown)}</Text></View>
        {back ? <Back back={back} /> : label ? <Label text={label} /> : null}
        <View pointerEvents="none"><Text style={{ color: C.sub, fontSize: 12, fontVariant: ['tabular-nums'] }}>-{fmtTime(Math.max(0, span - shown))}</Text></View>
      </View>
    </View>
  );
}
