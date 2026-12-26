import React, { useEffect, useState } from 'react';
import { View, Text, ActivityIndicator, ScrollView, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, R, T, bookFont, hcWash } from '../theme';
import { Tap, Cover, Sheet, Button, toast } from './ui';
import { Stars } from './Stars';
import { DayPicker } from './DayPicker';
import { localDay } from '../listening-log';
import { addReadElsewhere } from '../storage';
import { earmarkEntryId, type ReadElsewhere } from '../reading-history';
import { ratingAfterTap } from '../shelf';
import { getHcToken, searchBooks, markHardcoverBookRead, type HcBook, type ReadWhen } from '../hardcover';
import { pickMatchingBook } from '../hardcover-api';

export type MarkReadBook = { title: string; author?: string; cover?: string };
/** Changing the finish date of a book on the Finished shelf. `hardcoverId` is its linked book; null keeps Hardcover out of it. */
export type FinishDateEdit = { finishedAt?: number; save: (at: number) => Promise<void>; hardcoverId?: number | null };

/** Marks a book as read locally, and optionally on Hardcover, without touching TorBox; with `edit`, only changes its date. */
export function MarkReadSheet({ visible, book, onClose, onSaved, edit }: {
  edit?: FinishDateEdit;
  visible: boolean;
  book: MarkReadBook | null;
  onClose: () => void;
  onSaved?: (list: ReadElsewhere[]) => void;
}) {
  const { height } = useWindowDimensions();
  const [today, setToday] = useState(true);
  const [day, setDay] = useState<number | null>(edit?.finishedAt ?? null); // when it was not today
  const [rating, setRating] = useState<number | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<HcBook[] | null>(null);
  const [problem, setProblem] = useState(''); // shown here, because a toast is hidden behind the player

  useEffect(() => {
    if (!visible) return;
    setToday(true); setDay(edit?.finishedAt ?? null); setRating(undefined); setResults(null); setBusy(false); setProblem('');
  }, [visible, book?.title, book?.author]);

  const when: ReadWhen = !edit && today ? 'today' : { ...(day ? { date: localDay(day) } : {}), ...(edit ? { edit: true, ...(edit.finishedAt ? { was: localDay(edit.finishedAt) } : {}) } : {}) };
  const done = edit ? 'Finish date saved' : 'Marked as read';
  const save = async () => {
    if (!book || busy || (edit && !day)) return;
    setBusy(true);
    setProblem('');
    let saved = false;
    try {
      if (edit) {
        await edit.save(day!);
        saved = true;
        if (edit.hardcoverId === null || !(await getHcToken())) { toast(done); onClose(); return; }
        if (edit.hardcoverId !== undefined) { await markHardcoverBookRead(edit.hardcoverId, null, when); toast(done); onClose(); return; }
      }
      const entry: ReadElsewhere = {
        id: earmarkEntryId(book.title, book.author),
        source: 'earmark',
        title: book.title,
        ...(book.author ? { author: book.author } : {}),
        ...(book.cover ? { cover: book.cover } : {}),
        ...(today ? { finishedAt: Date.now() } : day ? { finishedAt: day } : {}),
        ...(rating != null ? { rating } : {}),
      };
      if (!edit) onSaved?.(await addReadElsewhere(entry));
      saved = true;

      const token = await getHcToken();
      if (!token) { toast(done); onClose(); return; }
      const hits = await searchBooks([book.title, book.author].filter(Boolean).join(' ').trim());
      const match = pickMatchingBook(book.title, book.author, hits);
      if (!match) { setResults(hits); return; }
      await markHardcoverBookRead(match.id, edit ? null : rating ?? null, when);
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
      await markHardcoverBookRead(hit.id, edit ? null : rating ?? null, when);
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
    backgroundColor: active ? hcWash(0.22) : C.bg,
    borderWidth: 1, borderColor: active ? C.hc : C.line,
  });

  return (
    <Sheet visible={visible} onClose={onClose} title={results ? 'Which book on Hardcover?' : edit ? 'Finish date' : 'Mark as read'}>
      {book && (
        <ScrollView style={{ maxHeight: height * 0.66 }} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 10, gap: 14 }}>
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
                {edit ? null : <View style={{ flexDirection: 'row', gap: 8, height: 44, marginVertical: -1, alignItems: 'center' }}>
                  <Tap onPress={() => setToday(true)} hitSlop={1} accessibilityLabel="Today" accessibilityState={{ selected: today }} style={choice(today)}>
                    <Text style={{ color: today ? C.hcText : C.text, fontWeight: '700' }}>Today</Text>
                  </Tap>
                  <Tap onPress={() => setToday(false)} hitSlop={1} accessibilityLabel="Earlier" accessibilityState={{ selected: !today }} style={choice(!today)}>
                    <Text style={{ color: !today ? C.hcText : C.text, fontWeight: '700' }}>Earlier</Text>
                  </Tap>
                </View>}
                {edit || !today ? <DayPicker value={day} onChange={setDay} clearable={!edit} /> : null}
                {edit ? null : !today ? <Text style={T.small}>{day ? `Finished ${new Date(day).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}. Tap the day again to take it off.` : 'Pick a day, or leave it empty to save no finish date.'}</Text> : null}
              </View>
              {edit ? null : <View style={{ gap: 4 }}>
                <Text style={[T.small, { color: C.sub, fontWeight: '700' }]}>Rating (optional)</Text>
                <View style={{ marginLeft: -8 }}>
                  <Stars rating={rating} onRate={(star) => setRating(ratingAfterTap(rating, star))} />
                </View>
              </View>}
              <Button label="Save" disabled={!!edit && !day} icon="checkmark-done-outline" loading={busy} onPress={save} />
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
