import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, Platform, Share, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, R, T, fmtTime, accentWash } from '../theme';
import { Tap, Sheet, Button, Empty, Input, confirmAction, saveFailed } from './ui';
import { usePlayer, usePlayerTick } from '../player/PlayerContext';
import { clipsByBook, clipsText, showReturn, type Clip } from '../clips';
import { clipHash, clipNow, getReturnSpot, onReturnSpot, playClip, setReturnSpot } from '../clip-source';
import { loadClips, onClips, removeClip, updateClip, type BookMeta } from '../storage';
import { chapterList, chapterTitle, type TBTorrent } from '../torbox';
import { tidyChapterNames } from '../chapter-names';
import { isTV } from '../layout';
import { debridName, hasAccount } from '../debrid';

/** How long the button offers a note for the clip just saved, before it saves a new one again. */
const NOTE_OFFER_MS = 8000;

/** The clip button's state: a press saves; for a few seconds after that `saved` is the new clip. */
let clipButton: { saved: Clip | null; failed: boolean } = { saved: null, failed: false };
let clipButtonBook: number | undefined;
let clipButtonBusy = false;
let clipButtonTimer: ReturnType<typeof setTimeout> | null = null;
const clipButtonWatchers = new Set<() => void>();
const setClipButton = (s: { saved: Clip | null; failed: boolean }) => { clipButton = s; clipButtonWatchers.forEach((f) => f()); };

export function useClipButton() {
  const p = usePlayer();
  const [, setVersion] = useState(0);
  useEffect(() => {
    const f = () => setVersion((n) => n + 1);
    clipButtonWatchers.add(f);
    return () => { clipButtonWatchers.delete(f); };
  }, []);
  const reset = useCallback(() => {
    if (clipButtonTimer) clearTimeout(clipButtonTimer);
    clipButtonTimer = null;
    setClipButton({ saved: null, failed: false });
  }, []);
  // Player and car mode share the state; only a change of book resets it.
  useEffect(() => {
    if (clipButtonBook === p.book?.id) return;
    clipButtonBook = p.book?.id;
    reset();
  }, [p.book?.id, reset]);
  const save = async () => {
    if (clipButtonBusy) return;
    clipButtonBusy = true;
    reset();
    const clip = await clipNow(p, p.positionNow()).catch(() => null);
    clipButtonBusy = false;
    setClipButton({ saved: clip, failed: !clip });
    if (clipButtonTimer) clearTimeout(clipButtonTimer);
    clipButtonTimer = setTimeout(reset, NOTE_OFFER_MS);
  };
  return { saved: clipButton.saved, failed: clipButton.failed, save, reset };
}

/** Where the listener was before playing a clip, while there is a way back to offer. */
export function useReturnSpot() {
  const p = usePlayer();
  const t = usePlayerTick();
  const [spot, setSpot] = useState(getReturnSpot());
  useEffect(() => onReturnSpot(() => setSpot(getReturnSpot())), []);
  return showReturn(spot, { bookId: p.book?.id, index: p.index, position: t.position }) ? spot : null;
}

/** The same spot read once when a sheet opens, without following every playhead tick. */
export function useReturnSpotNow() {
  const p = usePlayer();
  const spot = getReturnSpot();
  return showReturn(spot, { bookId: p.book?.id, index: p.index, position: p.positionNow() }) ? spot : null;
}

/** "Go back to where you were", shown in the player after a clip was played. */
export function ReturnBar() {
  const p = usePlayer();
  const spot = useReturnSpot();
  if (!spot || !p.book) return null;
  const file = p.chapters[spot.index];
  const where = [p.chapters.length > 1 && file ? tidyChapterNames(p.chapters.map(chapterTitle))[p.chapters.indexOf(file)] ?? '' : '', fmtTime(spot.position)].filter(Boolean).join(' · ');
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: R.md, backgroundColor: accentWash(0.12), marginBottom: 10 }}>
      <Tap onPress={() => { const s = spot; setReturnSpot(null); void p.open(p.book!, p.meta, { autoplay: true, chapter: s.index, position: s.position }); }}
        accessibilityLabel={`Go back to where you were, ${where}`}
        style={{ flex: 1, flexDirection: 'row', gap: 8, alignItems: 'center', padding: 10 }}>
        <Ionicons name="return-up-back" size={16} color={C.accent} />
        <Text numberOfLines={1} style={{ color: C.text, flex: 1, fontSize: 13 }}>Go back to where you were · {where}</Text>
      </Tap>
      <Tap onPress={() => setReturnSpot(null)} accessibilityLabel="Stay here" style={{ padding: 10 }}>
        <Ionicons name="close" size={16} color={C.sub} />
      </Tap>
    </View>
  );
}

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** Clips of one book (`only`), or of every book. `edit` opens straight on that clip's note. */
export function ClipsSheet({ visible, onClose, books, metaOf, only, edit, onPlay }: {
  visible: boolean; onClose: () => void; books: TBTorrent[]; metaOf: (b: TBTorrent) => BookMeta;
  only?: TBTorrent; edit?: string | null; onPlay?: (b: TBTorrent) => void;
}) {
  const p = usePlayer();
  const { height } = useWindowDimensions();
  const [clips, setClips] = useState<Clip[] | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!visible) return;
    let live = true;
    const load = () => loadClips().then((l) => { if (live) setClips(l); return l; });
    setMessage('');
    setEditing(edit ?? null);
    setNote('');
    void load().then((l) => { if (live && edit) setNote(l.find((c) => c.id === edit)?.note ?? ''); });
    const off = onClips(() => { void load(); });
    return () => { live = false; off(); };
  }, [visible, edit]);

  const shown = (clips ?? []).filter((c) => !only || c.hash === clipHash(only));
  const groups = clipsByBook(shown);
  const current = editing ? shown.find((c) => c.id === editing) : undefined;

  const saveNote = async () => {
    // On a failure the note stays open, with what was typed.
    try { if (current) await updateClip(current.id, { note: note.trim() || undefined }); } catch { saveFailed(); return; }
    setEditing(null);
  };
  const play = async (c: Clip) => {
    const book = books.find((b) => clipHash(b) === c.hash);
    if (!book) { setMessage(`This book is no longer in your ${hasAccount() ? debridName() : 'library'}, so the clip can’t be played.`); return; }
    if (!(await playClip(c, book, metaOf(book), p, p.positionNow()))) { setMessage('That part of the book is missing from the download.'); return; }
    onClose();
    onPlay?.(book);
  };
  const share = async () => {
    const text = clipsText(shown, fmtTime);
    if (Platform.OS !== 'web') { await Share.share({ message: text }).catch(() => {}); return; }
    try { await (globalThis as any).navigator.clipboard.writeText(text); setMessage('Copied. Paste it anywhere.'); }
    catch { setMessage('Couldn’t copy the clips.'); }
  };
  const remove = async (c: Clip) => {
    if (await confirmAction('Delete this clip?', c.note ? 'Its note is deleted too, on all your devices.' : 'It is deleted on all your devices.', 'Delete')) await removeClip(c.id).catch(saveFailed);
  };
  const where = (c: Clip) => [c.chapter, fmtTime(c.position)].filter(Boolean).join(' · ');

  return (
    <Sheet visible={visible} onClose={onClose} title={current ? 'Your note' : 'Clips and notes'}>
      {current ? (
        <ScrollView style={{ maxHeight: height * 0.6 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, gap: 12, paddingBottom: 6 }}>
          <Text style={T.small}>{where(current)}</Text>
          {current.quote ? <Text style={{ color: C.text, fontSize: 15, lineHeight: 22, fontStyle: 'italic' }}>“{current.quote}”</Text> : null}
          <Input value={note} onChangeText={setNote} multiline autoFocus={!isTV} placeholder="What do you want to remember?" placeholderTextColor={C.faint} accessibilityLabel="Note"
            style={{ color: C.text, fontSize: 16, minHeight: 90, textAlignVertical: 'top', backgroundColor: C.elevated, borderRadius: R.md, padding: 12 }} />
          <Button label="Save note" icon="checkmark" onPress={() => { void saveNote(); }} />
          <Button kind="ghost" label="All clips" icon="bookmarks-outline" onPress={() => setEditing(null)} />
        </ScrollView>
      ) : (
        <ScrollView style={{ maxHeight: height * 0.65 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 10, paddingBottom: 6 }}>
          {message ? <Text accessibilityLiveRegion="polite" style={{ color: C.accent, fontSize: 13 }}>{message}</Text> : null}
          {clips && !shown.length ? (
            <Empty icon="bookmark-outline" title="No clips yet" body="Press Clip in the player when you hear something worth keeping. With a read-along, the words are saved too." />
          ) : null}
          {groups.map((g) => (
            <View key={g.hash} style={{ gap: 10 }}>
              {only ? null : <Text numberOfLines={1} style={[T.label, { marginTop: 8 }]}>{g.book}</Text>}
              {g.clips.map((c) => (
                <View key={c.id} style={{ backgroundColor: C.elevated, borderRadius: R.md, padding: 12, gap: 8 }}>
                  {c.quote ? <Text style={{ color: C.text, fontSize: 15, lineHeight: 22, fontStyle: 'italic' }}>“{c.quote}”</Text> : null}
                  {c.note ? <Text style={{ color: C.text, fontSize: 14, lineHeight: 20, fontWeight: '600' }}>{c.note}</Text> : null}
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Text numberOfLines={2} style={[T.small, { flex: 1 }]}>{where(c)}{'\n'}{day(c.created)}</Text>
                    <Tap onPress={() => { void play(c); }} accessibilityLabel={`Play the clip at ${where(c)}`} style={{ padding: 10 }}><Ionicons name="play" size={20} color={C.accent} /></Tap>
                    <Tap onPress={() => { setMessage(''); setNote(c.note ?? ''); setEditing(c.id); }} accessibilityLabel={c.note ? 'Edit note' : 'Add a note'} style={{ padding: 10 }}><Ionicons name="create-outline" size={20} color={C.sub} /></Tap>
                    <Tap onPress={() => { void remove(c); }} accessibilityLabel="Delete clip" style={{ padding: 10 }}><Ionicons name="trash-outline" size={20} color={C.sub} /></Tap>
                  </View>
                </View>
              ))}
            </View>
          ))}
          {shown.length && !isTV ? <Button kind="ghost" icon={Platform.OS === 'web' ? 'copy-outline' : 'share-outline'} label={Platform.OS === 'web' ? 'Copy all as text' : 'Share all as text'} onPress={() => { void share(); }} /> : null}
        </ScrollView>
      )}
    </Sheet>
  );
}
