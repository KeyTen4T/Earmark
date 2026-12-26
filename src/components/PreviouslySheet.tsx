import React, { useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, R, T, accentWash, accentOnWash } from '../theme';
import { Tap, Sheet, Button, Empty } from './ui';
import { usePlayer } from '../player/PlayerContext';
import { awayText, getAway, onAway, setAway, OFFER_MS } from '../away';
import { createPreviously, recapTarget } from '../previously-source';
import type { Previously } from '../previously';
import { storyPlace } from '../story';
import { useReturnSpot } from './ClipsSheet';

/** The offer in the player after days away. Shown only when a recap can really be made. */
export function PreviouslyBar({ onOpen }: { onOpen: () => void }) {
  const p = usePlayer();
  const [away, setLocal] = useState(getAway());
  const [able, setAble] = useState(false);
  const [, setExpired] = useState(0);
  useEffect(() => onAway(() => setLocal(getAway())), []);
  const mine = !!away && !!p.book && away.bookId === p.book.id;
  const fileId = p.chapters[p.index]?.id ?? -1;
  // Nothing else redraws the bar, playing or paused, so it hides itself when the offer runs out.
  useEffect(() => {
    if (!away) return;
    const id = setTimeout(() => setExpired((n) => n + 1), Math.max(0, away.at + OFFER_MS - Date.now()) + 50);
    return () => clearTimeout(id);
  }, [away?.at]);
  useEffect(() => {
    setAble(false);
    if (!mine || !p.book) return;
    let live = true;
    recapTarget(p.book, p.meta, { fileId, position: p.positionNow() })
      .then((r) => { if (live) setAble(r.hasKey && !!r.target); }, () => {});
    return () => { live = false; };
  }, [mine, p.book?.id, fileId]);
  if (!mine || !able || Date.now() - away!.at > OFFER_MS) return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: R.md, backgroundColor: accentWash(0.12), marginBottom: 10 }}>
      <Tap onPress={() => { setAway(null); onOpen(); }} accessibilityLabel={`It’s been ${awayText(away!.days)}. Previously on this book`}
        style={{ flex: 1, flexDirection: 'row', gap: 8, alignItems: 'center', padding: 10 }}>
        <Ionicons name="play-back-circle-outline" size={18} color={C.accent} />
        <Text numberOfLines={1} style={{ color: C.text, flex: 1, fontSize: 13 }}>It’s been {awayText(away!.days)}. <Text style={{ color: accentOnWash(), fontWeight: '700' }}>Previously on…</Text></Text>
      </Tap>
      <Tap onPress={() => setAway(null)} accessibilityLabel="No recap" style={{ padding: 10 }}>
        <Ionicons name="close" size={16} color={C.sub} />
      </Tap>
    </View>
  );
}

/** The recap. The book pauses while it is read and goes on when the sheet closes, if it was playing. */
export function PreviouslySheet({ onClose }: { onClose: () => void }) {
  const p = usePlayer();
  const { height } = useWindowDimensions();
  const [recap, setRecap] = useState<Previously | null>(null);
  const [error, setError] = useState('');
  const [missing, setMissing] = useState<'' | 'key' | 'text'>('');
  const paused = useRef(false);
  const run = useRef(0);
  const clipReturn = useReturnSpot();
  // After a jump ahead or while a clip plays, the recap ends where the listener came from, as the story does.
  const spot = useRef((() => {
    const { index, position } = storyPlace({ index: p.index, position: p.positionNow() }, p.jump?.offer ? p.jump : null, clipReturn);
    return { fileId: p.chapters[index]?.id ?? -1, position };
  })());

  const load = async () => {
    const my = ++run.current;
    setError('');
    try {
      const { target, hasKey } = await recapTarget(p.book!, p.meta, spot.current);
      if (my !== run.current) return;
      if (!hasKey || !target) { setMissing(hasKey ? 'text' : 'key'); return; }
      const made = await createPreviously(p.book!, target, spot.current);
      if (my === run.current) setRecap(made);
    } catch (e: any) {
      if (my === run.current) setError(e?.message ?? 'The recap failed.');
    }
  };
  useEffect(() => {
    if (p.isPlaying()) { paused.current = true; p.toggle(); }
    void load();
    return () => { run.current++; };
  }, []);

  const close = (play = paused.current) => {
    if (play && !p.isPlaying()) p.toggle();
    paused.current = false;
    onClose();
  };

  return (
    <Sheet visible onClose={() => close()} title="Previously on…">
      <ScrollView style={{ maxHeight: height * 0.65 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 12, paddingBottom: 6 }}>
        <Text numberOfLines={1} style={T.small}>{[p.displayTitle, p.fileName, p.chapterName].filter((s, i, a) => s && a.indexOf(s) === i).join(' · ')}</Text>
        {missing ? (
          <Empty icon={missing === 'key' ? 'key-outline' : 'book-outline'} title={missing === 'key' ? 'It needs an AI key' : 'It needs a read-along'}
            body={missing === 'key'
              ? 'Add a free key in Settings → Recommendations → Personal picks.'
              : 'Recaps are made from the book’s own text, so they never go past your spot. This part of the book has no read-along yet.'} />
        ) : error ? (
          <>
            <Text accessibilityLiveRegion="polite" style={{ color: C.danger, fontSize: 14, lineHeight: 20 }}>{error}</Text>
            <Button kind="ghost" icon="refresh" label="Try again" onPress={() => { void load(); }} />
          </>
        ) : !recap ? (
          <View style={{ alignItems: 'center', gap: 12, paddingVertical: 30 }}>
            <ActivityIndicator color={C.accent} />
            <Text style={T.body}>Reading back over the last part…</Text>
          </View>
        ) : (
          <>
            <Text style={{ color: C.text, fontSize: 17, lineHeight: 26 }}>{recap.lines.join(' ')}</Text>
            {recap.people.length ? (
              <View style={{ backgroundColor: C.elevated, borderRadius: R.md, padding: 12, gap: 8 }}>
                {recap.people.map((x) => (
                  <Text key={x.name} style={{ color: C.sub, fontSize: 14, lineHeight: 20 }}><Text style={{ color: C.text, fontWeight: '700' }}>{x.name}</Text>  {x.who}</Text>
                ))}
              </View>
            ) : null}
            <Text style={T.small}>{recap.checked ? 'Written by AI from the part you heard last.' : 'Written by AI from the part you heard last. It couldn’t be double-checked this time.'}</Text>
          </>
        )}
        <Button icon="play" label="Continue listening" onPress={() => close(true)} />
      </ScrollView>
    </Sheet>
  );
}
