import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Animated, useWindowDimensions, findNodeHandle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, R, T, pct, bookFont, accentWash, tint } from '../theme';
import { hasAccount } from '../debrid';
import { Tap, Cover, Pop, FadeIn, Button, IconButton, IconName, SkipIcon } from './ui';
import { Scrubber } from './Scrubber';
import { useChapterSpan } from './BookStrip';
import { CoverBackdrop } from './CoverBackdrop';
import { SIDEBAR_WIDTH, isTV } from '../layout';
import { usePlayback, usePlayer, usePlayerTick } from '../player/PlayerContext';

export type Tab = 'library' | 'search' | 'sources';
/** A full-player sheet the desktop bar can ask to open straight away. */
export type PlayerBarSheet = 'speed' | 'sleep' | 'chapters';
const TABS: { key: Tab; label: string; icon: IconName; active: IconName }[] = [
  { key: 'library', label: 'Library', icon: 'library-outline', active: 'library' },
  { key: 'search', label: 'Discover', icon: 'search-outline', active: 'search' },
  { key: 'sources', label: 'Settings', icon: 'settings-outline', active: 'settings' },
];
export const TAB_BAR_HEIGHT = 62;
// The desktop bar is a roomy two-row block; on a 540-unit TV screen it would take a fifth of the
// height, so there it is a single slim row (see PlayerBar).
export const PLAYER_BAR_HEIGHT = isTV ? 64 : 104;
const BAR_PADDING = isTV ? 12 : 18;
/** The caret that opens the player from the bar. In a desktop window the one that closes it stands in the very same spot. */
export const PLAYER_CARET = 20;
const CARET_BOX = PLAYER_CARET + 20; // IconButton's box
export const PLAYER_CARET_SPOT = { position: 'absolute', right: BAR_PADDING, bottom: (PLAYER_BAR_HEIGHT - 1 - CARET_BOX) / 2 } as const; // 1: the bar's top border
/** What the page beside it keeps free on the right, so the caret never covers anything. */
export const PLAYER_CARET_ROOM = BAR_PADDING + CARET_BOX;

export function TabBar({ tab, onChange }: { tab: Tab; onChange: (t: Tab) => void }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const slot = width / TABS.length;
  const PILL = 58;
  // One highlight pill that slides between the tabs instead of blinking from one to the next.
  const index = TABS.findIndex((t) => t.key === tab);
  const x = useRef(new Animated.Value(index)).current;
  useEffect(() => {
    Animated.spring(x, { toValue: index, useNativeDriver: true, damping: 18, stiffness: 220, mass: 0.8 }).start();
  }, [index]);
  return (
    <View style={{
      flexDirection: 'row', backgroundColor: C.bg, borderTopWidth: 1, borderTopColor: C.line,
      paddingBottom: insets.bottom, height: TAB_BAR_HEIGHT + insets.bottom,
    }}>
      <Animated.View pointerEvents="none" style={{
        position: 'absolute', top: (TAB_BAR_HEIGHT - 17 - 30) / 2, left: (slot - PILL) / 2, width: PILL, height: 30, borderRadius: 15,
        backgroundColor: accentWash(0.14), transform: [{ translateX: Animated.multiply(x, slot) }],
      }} />
      {TABS.map((t) => {
        const on = t.key === tab;
        return (
          <Tap key={t.key} onPress={() => onChange(t.key)} haptic scaleTo={0.9} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={t.label} style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 3 }}>
            <Pop on={on} from={on ? 0.7 : 1} style={{ height: 30, justifyContent: 'center' }}>
              <Ionicons name={on ? t.active : t.icon} size={22} color={on ? C.accent : C.faint} />
            </Pop>
            <Text style={{ fontSize: 11, fontWeight: '700', color: on ? C.text : C.faint }}>{t.label}</Text>
          </Tap>
        );
      })}
    </View>
  );
}

/** The mini player's cover, for the big one to land on as the player closes. */
export const miniCover = React.createRef<View>();
/** The app's whole page, under the player's. */
export const appPage = React.createRef<View>();
export const MINI_COVER = 46;

/** The mini player's progress line, by itself: it is all that has to be drawn again as the book plays. */
function MiniProgress() {
  const t = usePlayerTick();
  return (
    <View style={{ height: 2, backgroundColor: tint(0.08) }}>
      <View style={{ height: 2, width: pct(t.duration > 0 ? t.position / t.duration : 0), backgroundColor: C.accent }} />
    </View>
  );
}

export function MiniPlayer({ onOpen }: { onOpen: () => void }) {
  const p = usePlayer();
  const t = usePlayback(); // the playhead is MiniProgress's
  if (!p.book) return null;
  return (
    <FadeIn y={40}>
    <Tap onPress={onOpen} scaleTo={0.98} style={{
      marginHorizontal: 10, marginBottom: 8, borderRadius: R.lg, backgroundColor: C.elevated, overflow: 'hidden',
      borderWidth: 1, borderColor: C.line, shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 16, elevation: 12,
    }}>
      <CoverBackdrop uri={p.meta.cover} top={0.68} bottom={0.76} />
      <View style={{ flexDirection: 'row', alignItems: 'center', padding: 8, gap: 12 }}>
        <View ref={miniCover} nativeID="mini-cover" collapsable={false}><Cover title={p.displayTitle} uri={p.meta.cover} size={MINI_COVER} radius={10} /></View>
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} style={{ ...bookFont(14), color: C.text }}>{p.displayTitle}</Text>
          <Text numberOfLines={1} style={{ color: C.sub, fontSize: 12, marginTop: 2 }}>
            {p.error ? p.error : t.recovering ? 'Reconnecting…' : t.loading ? 'Loading…' : [p.fileName, p.chapterName].filter(Boolean).join(' · ')}
          </Text>
        </View>
        <Tap onPress={() => p.skip(-p.skipBack)} hitSlop={8} scaleTo={0.85} accessibilityLabel={`Skip back ${p.skipBack} seconds`} style={{ padding: 6 }}>
          <SkipIcon dir="back" seconds={p.skipBack} size={20} color={C.sub} />
        </Tap>
        <Tap onPress={p.toggle} haptic hitSlop={8} scaleTo={0.85} accessibilityLabel={t.playing ? 'Pause' : 'Play'} style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: C.text, alignItems: 'center', justifyContent: 'center' }}>
          <Pop on={t.playing} from={0.6}>
            <Ionicons name={t.playing ? 'pause' : 'play'} size={20} color={C.bg} style={{ marginLeft: t.playing ? 0 : 2 }} />
          </Pop>
        </Tap>
      </View>
      <MiniProgress />
    </Tap>
    </FadeIn>
  );
}

const NAV_ROW = 46;

/** Desktop navigation: the tabs down the left side, with the one way to add a book always in reach. */
export function Sidebar({ tab, onChange, onAdd }: { tab: Tab; onChange: (t: Tab) => void; onAdd: () => void }) {
  const index = TABS.findIndex((t) => t.key === tab);
  const y = useRef(new Animated.Value(index)).current;
  useEffect(() => {
    Animated.spring(y, { toValue: index, useNativeDriver: true, damping: 18, stiffness: 220, mass: 0.8 }).start();
  }, [index]);
  // A tall gap sits between "Settings" and "Add a book", and Android's FocusFinder would rather put Up
  // from Add on a nearer view in the page content than on the item above. Link the four sidebar
  // controls in one line with nextFocus*, which beats the geometry; the ends point at themselves so Up
  // on Library and Down on Add stay put. Right is left alone, to enter the content naturally.
  const refs = [useRef<View>(null), useRef<View>(null), useRef<View>(null), useRef<View>(null)];
  const [tags, setTags] = useState<(number | null)[]>([null, null, null, null]);
  // TV only: react-native-web's findNodeHandle throws, which blanked the whole desktop window.
  useEffect(() => { if (isTV) setTags(refs.map((r) => findNodeHandle(r.current))); }, []);
  // The three tabs are 0..2 and "Add a book" is 3.
  const links = (i: number): any => !isTV ? {} : ({
    nextFocusUp: tags[i === 0 ? 0 : i - 1] ?? undefined,
    nextFocusDown: tags[i === 3 ? 3 : i + 1] ?? undefined,
  } as object); // Android view props the View typings omit
  return (
    <View style={{ width: SIDEBAR_WIDTH, backgroundColor: C.surface, borderRightWidth: 1, borderRightColor: C.line, paddingHorizontal: 14, paddingTop: 22, paddingBottom: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 8, marginBottom: 26 }}>
        <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: C.accent, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="headset" size={19} color={C.accentInk} />
        </View>
        <Text style={[T.h2, { fontSize: 19 }]}>Earmark</Text>
      </View>
      <View>
        <Animated.View pointerEvents="none" style={{
          position: 'absolute', left: 0, right: 0, top: 0, height: NAV_ROW - 6, borderRadius: R.md,
          backgroundColor: accentWash(0.14), transform: [{ translateY: Animated.multiply(y, NAV_ROW) }],
        }} />
        {TABS.map((t, i) => {
          const on = t.key === tab;
          return (
            <Tap key={t.key} ref={refs[i]} {...links(i)} onPress={() => onChange(t.key)} scaleTo={0.98} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={t.label} hoverStyle={{ backgroundColor: C.hover, borderRadius: R.md }} style={{ height: NAV_ROW - 6, marginBottom: 6, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12 }}>
              <Ionicons name={on ? t.active : t.icon} size={19} color={on ? C.accent : C.sub} />
              <Text style={{ fontSize: 14, fontWeight: '700', color: on ? C.text : C.sub }}>{t.label}</Text>
            </Tap>
          );
        })}
      </View>
      <View style={{ flex: 1 }} />
      <Button ref={refs[3]} {...links(3)} label="Add a book" icon="add" onPress={onAdd} />
      <Text style={[T.small, { textAlign: 'center', marginTop: 10 }]}>{hasAccount() ? 'Paste a magnet or pick a .torrent' : 'From a folder on this device'}</Text>
    </View>
  );
}

/** The desktop bar's seek bar, which follows the playhead so the bar does not have to. */
function BarScrubber() {
  const p = usePlayer();
  const span = useChapterSpan();
  return <Scrubber position={span.into} duration={span.length} start={span.start} onSeek={p.seek} step={p.seekStep} bookId={p.book?.id} fileId={p.chapters[p.index]?.id} />;
}

/** Desktop now-playing bar across the bottom of the window. On a TV it is one slim row. */
export function PlayerBar({ onOpen }: { onOpen: (sheet?: PlayerBarSheet) => void }) {
  const p = usePlayer();
  const t = usePlayback();
  if (!p.book) return null;
  const small = isTV;
  const cover = small ? 44 : 58;
  const transport = (
    <>
      <IconButton label="Previous chapter" name="play-skip-back" size={small ? 16 : 18} color={C.sub} onPress={p.prevChapter} />
      <Tap onPress={() => p.skip(-p.skipBack)} hitSlop={small ? 6 : 8} scaleTo={0.88} accessibilityLabel={`Skip back ${p.skipBack} seconds`} style={{ width: small ? 28 : 30, height: small ? 28 : 30, alignItems: 'center', justifyContent: 'center' }}>
        <SkipIcon dir="back" seconds={p.skipBack} size={small ? 22 : 24} color={C.sub} />
      </Tap>
      <Tap onPress={p.toggle} scaleTo={0.88} accessibilityLabel={t.playing ? 'Pause' : 'Play'} style={{ width: small ? 36 : 40, height: small ? 36 : 40, borderRadius: small ? 18 : 20, backgroundColor: C.text, alignItems: 'center', justifyContent: 'center' }}>
        <Pop on={t.playing} from={0.6}>
          <Ionicons name={t.playing ? 'pause' : 'play'} size={small ? 17 : 19} color={C.bg} style={{ marginLeft: t.playing ? 0 : 2 }} />
        </Pop>
      </Tap>
      <Tap onPress={() => p.skip(p.skipForward)} hitSlop={small ? 6 : 8} scaleTo={0.88} accessibilityLabel={`Skip forward ${p.skipForward} seconds`} style={{ width: small ? 28 : 30, height: small ? 28 : 30, alignItems: 'center', justifyContent: 'center' }}>
        <SkipIcon dir="forward" seconds={p.skipForward} size={small ? 22 : 24} color={C.sub} />
      </Tap>
      <IconButton label="Next chapter" name="play-skip-forward" size={small ? 16 : 18} color={C.sub} disabled={!p.hasNextChapter} onPress={p.nextChapter} />
    </>
  );
  return (
    <FadeIn y={30}>
      <View style={{ height: PLAYER_BAR_HEIGHT, backgroundColor: C.elevated, borderTopWidth: 1, borderTopColor: C.line, flexDirection: 'row', alignItems: 'center', paddingHorizontal: BAR_PADDING, gap: small ? 12 : 20 }}>
        <CoverBackdrop uri={p.meta.cover} top={0.74} bottom={0.82} />
        <Tap onPress={() => onOpen()} scaleTo={0.98} style={{ width: small ? 220 : 280, flexDirection: 'row', alignItems: 'center', gap: small ? 8 : 12 }}>
          <Cover title={p.displayTitle} uri={p.meta.cover} size={cover} radius={small ? 8 : 10} />
          <View style={{ flex: 1 }}>
            <Text numberOfLines={1} style={{ ...bookFont(small ? 13 : 14), color: C.text }}>{p.displayTitle}</Text>
            <Text numberOfLines={1} style={{ color: C.sub, fontSize: small ? 11 : 12, marginTop: small ? 2 : 3 }}>{p.error ? p.error : t.recovering ? 'Reconnecting…' : t.loading ? 'Loading…' : [p.fileName, p.chapterName].filter(Boolean).join(' · ')}</Text>
          </View>
        </Tap>
        {small ? (
          // On the TV the transport and the scrubber share one row: the transport keeps its size down
          // and the bar's remaining width goes to the seek bar, whose own time row sits inside 64 units.
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>{transport}</View>
            <View style={{ flex: 1, minWidth: 120 }}>
              <BarScrubber />
            </View>
          </View>
        ) : (
          <View style={{ flex: 1, maxWidth: 720, alignSelf: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 14, marginBottom: -4 }}>{transport}</View>
            <BarScrubber />
          </View>
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 2 }}>
          {/* The chapter name is already under the title, so the "Chapter X of Y" line is dropped on TV. */}
          {small ? null : <Text numberOfLines={1} style={{ color: C.sub, fontSize: 12, fontWeight: '700', marginRight: 4 }}>Chapter {p.chapterIndex + 1} of {p.chapterCount}</Text>}
          <Tap onPress={() => onOpen('speed')} scaleTo={0.9} hitSlop={7} hoverStyle={{ backgroundColor: C.hover }}
            style={{ height: 30, paddingHorizontal: 10, borderRadius: R.pill, backgroundColor: C.elevated, borderWidth: 1, borderColor: p.rate !== 1 ? C.accent : C.line, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: p.rate !== 1 ? C.accent : C.text, fontSize: 12, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{p.rate}×</Text>
          </Tap>
          <IconButton label="Sleep timer" name="moon-outline" size={18} color={p.sleep ? C.accent : C.sub} bg={p.sleep ? accentWash(0.15) : undefined} onPress={() => onOpen('sleep')} />
          <IconButton label="Chapters" name="list" size={18} color={C.sub} onPress={() => onOpen('chapters')} />
          <IconButton label="Open player" name="chevron-up" size={PLAYER_CARET} onPress={() => onOpen()} />
        </View>
      </View>
    </FadeIn>
  );
}
