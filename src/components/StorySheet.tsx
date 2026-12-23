import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, R, T, accentWash, bookFont } from '../theme';
import { Tap, Sheet, Button, Empty } from './ui';
import { usePlayer, usePlayerTick } from '../player/PlayerContext';
import { useReturnSpot } from './ClipsSheet';
import { fillStory, loadStory, personTime, type StoryBook } from '../story-source';
import type { ChapterStory, StoryChapter } from '../story';

/** A stop on the timeline. The rail runs through all of them. */
function Stop({ dim, children }: { dim?: boolean; children: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row' }}>
      <View style={{ width: 28, alignItems: 'center' }}>
        <View style={{ position: 'absolute', top: 0, bottom: 0, width: 2, backgroundColor: accentWash(0.3) }} />
        <View style={{ marginTop: 6, width: 12, height: 12, borderRadius: 6, backgroundColor: dim ? C.surface : C.accent, borderWidth: 2, borderColor: C.accent }} />
      </View>
      <View style={{ flex: 1, paddingBottom: 20, paddingLeft: 6 }}>{children}</View>
    </View>
  );
}

/** What happened in each finished chapter, the latest first. The missing ones are written while this is open. */
export function StorySheet({ onClose, onJump }: { onClose: () => void; onJump: () => void }) {
  const p = usePlayer();
  const t = usePlayerTick();
  const { height } = useWindowDimensions();
  const clipReturn = useReturnSpot();
  // After a jump the listener's place is where they came from: jumping ahead must not tell what lies in between,
  // and going back must not shorten the story.
  const place = useRef((() => {
    const from = clipReturn ?? (p.jump?.offer ? p.jump : null);
    const index = from?.index ?? p.index;
    return { fileId: p.chapters[index]?.id ?? -1, position: from?.position ?? t.position };
  })());
  const [story, setStory] = useState<StoryBook | null | undefined>(undefined);
  const [made, setMade] = useState<Record<string, ChapterStory | null>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  const run = useRef<AbortController | null>(null);

  const fill = async (b: StoryBook) => {
    run.current?.abort();
    const mine = new AbortController();
    run.current = mine;
    const live = () => run.current === mine && !mine.signal.aborted;
    setError('');
    try {
      await fillStory(b, mine.signal, {
        start: (key) => { if (live()) setBusy(key); },
        done: (key, s) => { b.saved = s ? { ...b.saved, [key]: s } : b.saved; if (live()) setMade((m) => ({ ...m, [key]: s })); },
        waiting: (yes) => { if (live()) setWaiting(yes); },
      });
    } catch (e: any) {
      if (live()) setError(e?.message ?? 'The story couldn’t be written.');
    }
    if (live()) { setBusy(null); setWaiting(false); }
  };

  const load = async () => {
    setError('');
    setStory(undefined);
    try {
      const b = await loadStory(p.book!, p.meta, place.current);
      if (closed.current) return;
      setStory(b);
      if (b?.hasKey) void fill(b);
    } catch (e: any) {
      if (!closed.current) { setStory(null); setError(e?.message ?? 'The story couldn’t be loaded.'); }
    }
  };
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    void load();
    return () => { closed.current = true; run.current?.abort(); };
  }, []);

  const go = (c: StoryChapter, at: number) => {
    if (c.index === p.index) p.seek(at); else p.goChapter(c.index, at);
    onJump();
  };

  const told = (c: StoryChapter): ChapterStory | null | undefined => made[c.key] ?? story?.saved[c.key] ?? made[c.key];
  // Chapters told before stay when the listener goes back to hear something again.
  const shown = useMemo(() => (story ? story.chapters.filter((c) => c.heard || story.saved[c.key]).reverse() : []), [story]);
  const nothing = !story ? null
    : !story.hasKey && !shown.some(told) ? { icon: 'key-outline' as const, title: 'It needs an AI key', body: 'Add a free key in Settings → Recommendations → Personal picks.' }
      : !shown.length ? {
        icon: 'book-outline' as const, title: 'Nothing to tell yet',
        body: story.divided ? 'Each chapter appears here a little after you finish it.' : 'This book has no chapter marks, so it can’t be told chapter by chapter.',
      } : null;

  return (
    <Sheet visible onClose={onClose} title="The story so far">
      <ScrollView style={{ maxHeight: height * 0.65 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 6 }}>
        {story === undefined ? (
          <View style={{ alignItems: 'center', paddingVertical: 40 }}><ActivityIndicator color={C.accent} /></View>
        ) : story === null && !error ? (
          <Empty icon="book-outline" title="It needs a read-along" body="The story is told from the book’s own text, so it never goes past your spot. This part of the book has no read-along yet." />
        ) : nothing ? <Empty {...nothing} /> : null}

        {error ? (
          <View style={{ gap: 10, marginBottom: 18 }}>
            <Text accessibilityLiveRegion="polite" style={{ color: C.danger, fontSize: 14, lineHeight: 20 }}>{error}</Text>
            <Button kind="ghost" icon="refresh" label="Try again" onPress={() => { if (story) void fill(story); else void load(); }} />
          </View>
        ) : waiting ? (
          <Text accessibilityLiveRegion="polite" style={[T.small, { color: C.sub, marginBottom: 14 }]}>The AI service allows only so much a minute. Going on in a moment…</Text>
        ) : null}

        {story && !nothing ? (
          <>
            {story.here ? (
              <Stop dim>
                <Text style={[bookFont(16), { color: C.text }]}>{story.here}</Text>
                <Text style={{ color: C.accent, fontSize: 13, marginTop: 2 }}>You are here</Text>
              </Stop>
            ) : null}
            {shown.map((c) => {
              const s = told(c);
              return (
                <Stop key={c.key} dim={!s}>
                  <Tap onPress={() => go(c, c.start)} scaleTo={0.99} accessibilityLabel={`Play ${c.name}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text style={[bookFont(16), { color: C.text, flexShrink: 1 }]}>{c.name}</Text>
                    <Ionicons name="play" size={12} color={C.faint} />
                  </Tap>
                  {s ? <Text style={{ color: C.sub, fontSize: 15, lineHeight: 23, marginTop: 4 }}>{s.lines.join(' ')}</Text>
                    : s === null ? <Text style={[T.small, { marginTop: 4 }]}>This one couldn’t be checked against the book. It’s tried again next time.</Text>
                      : busy === c.key ? (
                        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 6 }}>
                          <ActivityIndicator color={C.accent} size="small" />
                          <Text style={T.small}>Reading this chapter…</Text>
                        </View>
                      ) : <Text style={[T.small, { marginTop: 4 }]}>Not written yet</Text>}
                  {s?.people.length ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 10 }}>
                      <Text style={T.small}>First met</Text>
                      {s.people.map((x) => (
                        <Tap key={x.name} onPress={() => go(c, personTime(story, c, x.para))} accessibilityLabel={`Play where ${x.name} is first named`}
                          style={{ flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: R.pill, backgroundColor: accentWash(0.12) }}>
                          <Ionicons name="person-outline" size={12} color={C.accent} />
                          <Text style={{ color: C.accent, fontSize: 12 }}>{x.name}</Text>
                        </Tap>
                      ))}
                    </View>
                  ) : null}
                </Stop>
              );
            })}
            {story.here ? (
              <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                <Ionicons name="lock-closed-outline" size={14} color={C.faint} />
                <Text style={T.small}>What lies ahead stays hidden.</Text>
              </View>
            ) : null}
            <Text style={T.small}>Written by AI from the chapters you’ve heard, and checked against the text. {busy ? 'Missing chapters are written while this is open.' : ''}</Text>
          </>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
