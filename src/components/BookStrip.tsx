// The whole book as a thin strip, one piece per chapter sized by its length. It only shows where you are:
// seeking is the chapter bar's job, so a stray touch here can't lose your place.
import React, { memo, useMemo, useRef } from 'react';
import { View, Text } from 'react-native';
import { C, T, fmtApprox, pct } from '../theme';
import { usePlayer, usePlayerTick } from '../player/PlayerContext';
import { remainingBookSeconds, sizeWeightedFraction } from '../book-math';
import { embeddedLengths, secondsPerByte, stripWeights } from '../chapter-names';
import { chapterBounds } from '../chapters/embedded';
import { Bar, Tap } from './ui';

/** The current chapter's stretch of its file (all of it, unless the file holds several) and the spot in it. */
export function useChapterSpan(): { start: number; length: number; into: number } {
  const p = usePlayer();
  const t = usePlayerTick();
  if (!p.embedded || !(t.duration > 0)) return { start: 0, length: t.duration, into: t.position };
  const { start, end } = chapterBounds(p.embedded, p.embeddedIndex, t.duration);
  return { start, length: end - start, into: Math.max(0, t.position - start) };
}

/** Each chapter's length in seconds; null until known. */
export function useChapterLengths(): (number | null)[] {
  const { embedded, chapters, index, book } = usePlayer();
  const { duration } = usePlayerTick();
  // The other files' lengths are estimated from this one's. The last known rate stays while the next loads.
  const rate = useRef<{ book?: number; value: number | null }>({ value: null });
  const measured = secondsPerByte(duration, chapters[index]?.size);
  if (rate.current.book !== book?.id || measured) rate.current = { book: book?.id, value: measured };
  const perByte = rate.current.value;
  return useMemo(() => (embedded
    ? embeddedLengths(embedded.map((c) => c.start), duration)
    : chapters.map((c) => (perByte ? c.size * perByte : null))), [embedded, chapters, perByte, embedded ? duration : 0]);
}

const Piece = memo(function Piece({ weight, fill }: { weight: number; fill: number }) {
  return (
    <View style={{ flexGrow: weight, flexShrink: 1, flexBasis: 0, minWidth: 2, height: 4, borderRadius: 1, backgroundColor: 'rgba(255,255,255,0.18)', overflow: 'hidden' }}>
      {fill > 0 ? <View style={{ width: pct(fill), height: '100%', backgroundColor: C.accent }} /> : null}
    </View>
  );
});

/** `place` puts "5 of 12" under the strip, else the share listened to. `onPress` makes it a button. */
export function BookStrip({ place, onPress }: { place?: boolean; onPress?: () => void }) {
  const p = usePlayer();
  const t = usePlayerTick();
  const { length, into } = useChapterSpan();
  const { embedded, chapters } = p;
  // Relative sizes only, so the files' own sizes do and nothing moves when another file loads.
  const weights = useMemo(() => stripWeights(embedded
    ? embeddedLengths(embedded.map((c) => c.start), t.duration)
    : chapters.map((c) => c.size)), [embedded, chapters, embedded ? t.duration : 0]);
  const sizes = chapters.map((c) => c.size);
  const fraction = sizeWeightedFraction(sizes, p.index, t.position, t.duration, chapters.length);
  const left = remainingBookSeconds(sizes, p.index, t.position, t.duration, chapters.length);
  const leftText = left != null ? `About ${fmtApprox(left)} left` : ' ';
  const where = `${p.chapterIndex + 1} of ${p.chapterCount}`;
  const inside = length > 0 ? Math.min(1, into / length) : 0;
  const body = (
    <>
      {weights ? (
        <View style={{ flexDirection: 'row', gap: 2 }}>
          {weights.map((w, i) => <Piece key={i} weight={w} fill={i < p.chapterIndex ? 1 : i === p.chapterIndex ? inside : 0} />)}
        </View>
      ) : <Bar value={fraction} />}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, marginTop: 7 }}>
        <Text numberOfLines={1} style={[T.small, place ? { color: C.sub } : { color: C.text, fontWeight: '700' }]}>{place ? where : leftText}</Text>
        <Text style={[T.small, { color: C.sub, fontVariant: ['tabular-nums'] }]}>{place ? leftText : `${Math.round(fraction * 100)}%`}</Text>
      </View>
    </>
  );
  return onPress
    ? <Tap onPress={onPress} scaleTo={0.99} accessibilityLabel={`Chapter ${where}, ${leftText.trim()}. Show chapters`} style={{ paddingVertical: 8 }}>{body}</Tap>
    : <View>{body}</View>;
}
