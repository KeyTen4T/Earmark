import React, { useEffect, useState } from 'react';
import { View, Text, ActivityIndicator, ScrollView } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, R, T, bookFont } from '../theme';
import { Tap, Cover, Sheet, Button, toast } from './ui';
import { Stars } from './Stars';
import { addReadElsewhere } from '../storage';
import { earmarkEntryId, type ReadElsewhere } from '../reading-history';
import { ratingAfterTap } from '../shelf';
import { getHcToken, searchBooks, markHardcoverBookRead, type HcBook } from '../hardcover';
import { pickMatchingBook } from '../hardcover-api';

export type MarkReadBook = { title: string; author?: string; cover?: string };

/** Marks a Discover book as read locally, and optionally on Hardcover, without touching TorBox. */
export function MarkReadSheet({ visible, book, onClose, onSaved }: {
  visible: boolean;
  book: MarkReadBook | null;
  onClose: () => void;
  onSaved: (list: ReadElsewhere[]) => void;
}) {
  const [today, setToday] = useState(true);
  const [rating, setRating] = useState<number | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<HcBook[] | null>(null);
  const [problem, setProblem] = useState(''); // shown here, because a toast is hidden behind the player

  useEffect(() => {
    if (!visible) return;
    setToday(true); setRating(undefined); setResults(null); setBusy(false); setProblem('');
  }, [visible, book?.title, book?.author]);

  const save = async () => {
    if (!book || busy) return;
    setBusy(true);
    setProblem('');
    let saved = false;
    try {
      const entry: ReadElsewhere = {
        id: earmarkEntryId(book.title, book.author),
        source: 'earmark',
        title: book.title,
        ...(book.author ? { author: book.author } : {}),
        ...(book.cover ? { cover: book.cover } : {}),
        ...(today ? { finishedAt: Date.now() } : {}),
        ...(rating != null ? { rating } : {}),
      };
      const list = await addReadElsewhere(entry);
      onSaved(list);
      saved = true;

      const token = await getHcToken();
      if (!token) { toast('Marked as read'); onClose(); return; }
      const hits = await searchBooks([book.title, book.author].filter(Boolean).join(' ').trim());
      const match = pickMatchingBook(book.title, book.author, hits);
      if (!match) { setResults(hits); return; }
      await markHardcoverBookRead(match.id, rating ?? null, today);
      toast('Marked as read on Hardcover');
      onClose();
    } catch (e: any) {
      setProblem(saved ? `Saved in Earmark, but not on Hardcover: ${e?.message ?? 'it could not be reached'}` : e?.message ?? 'Could not save it');
    } finally {
      setBusy(false);
    }
  };

  const pick = async (hit: HcBook) => {
    if (busy) return;
    setBusy(true);
    try {
      await markHardcoverBookRead(hit.id, rating ?? null, today);
      toast('Marked as read on Hardcover');
      onClose();
    } catch (e: any) {
      setProblem(e?.message ?? 'Could not mark as read on Hardcover');
    } finally {
      setBusy(false);
    }
  };

  const skip = () => { toast('Saved to Finished'); onClose(); };
  const choice = (active: boolean) => ({
    flex: 1, height: 42, borderRadius: R.md, alignItems: 'center' as const, justifyContent: 'center' as const,
    backgroundColor: active ? 'rgba(124,92,255,0.22)' : C.bg,
    borderWidth: 1, borderColor: active ? '#7C5CFF' : C.line,
  });

  return (
    <Sheet visible={visible} onClose={onClose} title={results ? 'Which book on Hardcover?' : 'Mark as read'}>
      {book && (
        <ScrollView style={{ maxHeight: 480 }} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 10, gap: 14 }}>
          <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
            <Cover title={book.title} uri={book.cover} size={56} radius={R.sm} />
            <View style={{ flex: 1 }}>
              <Text style={[T.title, bookFont(16)]}>{book.title}</Text>
              {book.author ? <Text style={T.body}>{book.author}</Text> : null}
            </View>
          </View>
          {problem ? <Text accessibilityLiveRegion="polite" style={{ color: C.danger, fontSize: 13, lineHeight: 18 }}>{problem}</Text> : null}
          {results === null ? (
            <>
              <View style={{ gap: 8 }}>
                <Text style={[T.small, { color: C.sub, fontWeight: '700' }]}>Date finished</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Tap onPress={() => setToday(true)} accessibilityLabel="Today" accessibilityState={{ selected: today }} style={choice(today)}>
                    <Text style={{ color: today ? '#D8CEFF' : C.text, fontWeight: '700' }}>Today</Text>
                  </Tap>
                  <Tap onPress={() => setToday(false)} accessibilityLabel="Earlier" accessibilityState={{ selected: !today }} style={choice(!today)}>
                    <Text style={{ color: !today ? '#D8CEFF' : C.text, fontWeight: '700' }}>Earlier</Text>
                  </Tap>
                </View>
                {!today ? <Text style={T.small}>No finish date is saved, here or on Hardcover.</Text> : null}
              </View>
              <View style={{ gap: 4 }}>
                <Text style={[T.small, { color: C.sub, fontWeight: '700' }]}>Rating (optional)</Text>
                <View style={{ marginLeft: -8 }}>
                  <Stars rating={rating} onRate={(star) => setRating(ratingAfterTap(rating, star))} />
                </View>
              </View>
              <Button label="Save" icon="checkmark-done-outline" loading={busy} onPress={save} />
              <Button kind="ghost" label="Cancel" onPress={onClose} disabled={busy} />
            </>
          ) : (
            <>
              <Text style={T.body}>
                {results.length ? 'Pick the right book on Hardcover, or skip it for now.' : 'No Hardcover results found. The book is still saved to your Finished shelf.'}
              </Text>
              {results.map((hit) => (
                <Tap key={hit.id} onPress={() => void pick(hit)} disabled={busy} scaleTo={0.99}
                  style={{ flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 6 }}>
                  <Cover title={hit.title} uri={hit.image} size={40} radius={4} />
                  <View style={{ flex: 1 }}>
                    <Text numberOfLines={2} style={[T.title, bookFont(16)]}>{hit.title}</Text>
                    <Text numberOfLines={1} style={T.small}>{[hit.authors.slice(0, 2).join(', '), hit.year].filter(Boolean).join(' · ')}</Text>
                  </View>
                  {busy ? <ActivityIndicator color={C.accent} /> : <Ionicons name="add-circle-outline" size={24} color={C.accent} />}
                </Tap>
              ))}
              <Button kind="ghost" label="Skip Hardcover" onPress={skip} disabled={busy} />
            </>
          )}
        </ScrollView>
      )}
    </Sheet>
  );
}
