// Bedtime mode in the player: the fade while it happens, and the way back for someone who fell asleep.
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, R, T, SERIF, accentWash, accentOnWash, fmtTime } from '../theme';
import { Button, Sheet, Tap } from './ui';
import { usePlayer, usePlayerTick } from '../player/PlayerContext';
import { MORE_MINUTES, offerBedtime, spotLabel, type Bedtime, type Spot } from '../bedtime';
import { getBedtime, onBedtime, setBedtime, spotQuotes, spotTarget } from '../bedtime-source';

const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
/** "at 23:48", with the date once that could be another night. */
const when = (ms: number) => (Date.now() - ms < 20 * 3600_000 ? `at ${clock(ms)}`
  : `on ${new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} at ${clock(ms)}`);

/** While the sound fades: one press for anyone still awake. */
export function FadeBar() {
  const p = usePlayer();
  const t = usePlayerTick();
  if (!p.fading || !t.playing) return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: R.md, backgroundColor: accentWash(0.12), marginBottom: 10, paddingLeft: 10, paddingVertical: 6, paddingRight: 6 }}>
      <Ionicons name="moon-outline" size={16} color={C.accent} />
      <Text numberOfLines={1} style={{ color: C.text, flex: 1, fontSize: 13, fontVariant: ['tabular-nums'] }}>
        Fading out{p.sleep?.kind === 'minutes' ? ` · ${fmtTime(Math.ceil((p.sleep.endsAt - Date.now()) / 1000))}` : ''}
      </Text>
      <Button label={`${MORE_MINUTES} more minutes`} onPress={p.sleepMore} />
    </View>
  );
}

function useOffer(): Bedtime | null {
  const p = usePlayer();
  const t = usePlayerTick();
  const [b, setB] = useState(getBedtime());
  useEffect(() => onBedtime(() => setB(getBedtime())), []);
  return offerBedtime(b, { bookId: p.book?.id, index: p.index, position: t.position, at: Date.now() }) ? b : null;
}

/** "The timer stopped this at 23:48. Find my place" */
export function BedtimeBar({ onOpen }: { onOpen: () => void }) {
  const b = useOffer();
  if (!b) return null;
  const text = b.pickedAt ? 'Not the right place?' : b.ended ? `The book ended ${when(b.stoppedAt)}.` : `The timer stopped this ${when(b.stoppedAt)}.`;
  const action = b.pickedAt ? 'Pick another' : 'Find my place';
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: R.md, backgroundColor: accentWash(0.12), marginBottom: 10 }}>
      <Tap onPress={onOpen} accessibilityLabel={`${text} ${action}`} style={{ flex: 1, flexDirection: 'row', gap: 8, alignItems: 'center', padding: 10 }}>
        <Ionicons name="moon-outline" size={16} color={C.accent} />
        <Text numberOfLines={2} style={{ color: C.text, flex: 1, fontSize: 13 }}>{text} <Text style={{ color: accentOnWash(), fontWeight: '700' }}>{action}</Text></Text>
      </Tap>
      <Tap onPress={() => setBedtime(null)} accessibilityLabel="Stay here" style={{ padding: 10 }}>
        <Ionicons name="close" size={16} color={C.sub} />
      </Tap>
    </View>
  );
}

export function BedtimeSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const p = usePlayer();
  const [b, setB] = useState<Bedtime | null>(null);
  const [quotes, setQuotes] = useState<string[]>([]);
  const busy = useRef(false);
  useEffect(() => {
    if (!visible) return;
    const now = getBedtime(); // held while open: playing on must not empty the list
    setB(now);
    setQuotes([]);
    if (!now || !p.book) return;
    let live = true;
    spotQuotes(p.book, now.spots).then((q) => { if (live) setQuotes(q); }, () => {}); // the times stand without the words
    return () => { live = false; };
  }, [visible, p.book?.id]);

  const pick = async (s: Spot) => {
    if (busy.current || !p.book || !b) return;
    busy.current = true;
    try {
      const position = await spotTarget(p.book, s);
      setBedtime({ ...b, pickedAt: Date.now() });
      onClose();
      void p.open(p.book, p.meta, { autoplay: true, chapter: s.index, position });
    } finally { busy.current = false; }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Where did you drift off?">
      <ScrollView style={{ paddingHorizontal: 20 }} contentContainerStyle={{ gap: 8, paddingBottom: 12 }}>
        {b?.spots.map((s, i) => {
          const minutes = Math.round(s.back / 60);
          const time = [clock(s.at), minutes > 0 ? `${minutes} min back` : ''].filter(Boolean).join(' · ');
          return (
            <Tap key={s.kind} onPress={() => { void pick(s); }} accessibilityLabel={`${spotLabel(s.kind, b.ended)}, ${time}`}
              style={{ padding: 14, borderRadius: R.md, backgroundColor: C.elevated, gap: 3 }}>
              <Text style={T.title}>{spotLabel(s.kind, b.ended)}</Text>
              <Text style={[T.body, { fontSize: 13 }]}>{time}</Text>
              {quotes[i] ? <Text numberOfLines={2} style={{ fontFamily: SERIF, fontSize: 14, lineHeight: 21, color: C.text, marginTop: 3 }}>“{quotes[i].replace(/^[“"]|[”"]$/g, '')}”</Text> : null}
            </Tap>
          );
        })}
      </ScrollView>
    </Sheet>
  );
}
