// "From your clips": an old clip back on the Library for a day, about once a week.
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, R, T, fmtTime } from '../theme';
import { FadeIn, IconButton, Tap } from './ui';
import { usePlayer, usePlayerTick } from '../player/PlayerContext';
import { clipHash, playClip } from '../clip-source';
import { clipAge } from '../clip-memory';
import { dismissClipMemory, onClips, todaysClip, type BookMeta } from '../storage';
import { onSyncApplied } from '../sync/events';
import type { Clip } from '../clips';
import type { TBTorrent } from '../torbox';

/** On its own because it needs the position, which changes several times a second. */
function PlayClip({ clip, book, meta, onPlay }: { clip: Clip; book: TBTorrent; meta: BookMeta; onPlay: (b: TBTorrent) => void }) {
  const p = usePlayer();
  const t = usePlayerTick();
  const [missing, setMissing] = useState(false);
  const play = async () => {
    if (await playClip(clip, book, meta, p, t.position)) onPlay(book);
    else setMissing(true);
  };
  if (missing) return <Text style={T.small}>That part of the book is missing from the download.</Text>;
  return (
    <Tap onPress={() => { void play(); }} accessibilityLabel={`Play the clip from ${clip.book}`} haptic
      style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: R.pill, backgroundColor: C.elevated, borderWidth: 1, borderColor: C.line, paddingHorizontal: 14, height: 36 }}>
      <Ionicons name="play" size={14} color={C.accent} />
      <Text style={{ color: C.text, fontSize: 13, fontWeight: '700' }}>Listen again</Text>
    </Tap>
  );
}

export function ClipMemoryCard({ books, metaOf, onPlay }: { books: TBTorrent[]; metaOf: (b: TBTorrent) => BookMeta; onPlay: (b: TBTorrent) => void }) {
  const [clip, setClip] = useState<Clip | null>(null);
  // The library list is replaced on every poll; only a book coming or going matters here.
  const hashes = useMemo(() => books.map(clipHash).sort().join(' '), [books]);
  useEffect(() => {
    let alive = true;
    const load = () => { todaysClip(new Set(hashes.split(' '))).then((c) => { if (alive) setClip(c); }, () => {}); };
    load();
    const offClips = onClips(load);
    const offSync = onSyncApplied(load);
    return () => { alive = false; offClips(); offSync(); };
  }, [hashes]);
  if (!clip) return null;
  const book = books.find((b) => clipHash(b) === clip.hash);
  const where = [clip.chapter, fmtTime(clip.position)].filter(Boolean).join(' · ');
  return (
    <FadeIn style={{ marginHorizontal: 20, marginBottom: 22, maxWidth: 640 }}>
      <View style={{ backgroundColor: C.surface, borderRadius: R.lg, borderWidth: 1, borderColor: C.line, padding: 16, gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={[T.label, { flex: 1 }]}>From your clips, {clipAge(clip.created, Date.now())}</Text>
          <IconButton name="close" label="Hide this clip" size={16} color={C.sub} style={{ margin: -8 }}
            onPress={() => { setClip(null); void dismissClipMemory(clip.id).catch(() => {}); }} />
        </View>
        {clip.quote ? <Text numberOfLines={6} style={{ color: C.text, fontSize: 15, lineHeight: 22, fontStyle: 'italic' }}>“{clip.quote}”</Text> : null}
        {clip.note ? <Text numberOfLines={4} style={{ color: C.text, fontSize: 14, lineHeight: 20, fontWeight: '600' }}>{clip.note}</Text> : null}
        <Text numberOfLines={2} style={T.small}>{[clip.book, where].filter(Boolean).join(' · ')}</Text>
        {book ? <PlayClip clip={clip} book={book} meta={metaOf(book)} onPlay={onPlay} /> : null}
      </View>
    </FadeIn>
  );
}
