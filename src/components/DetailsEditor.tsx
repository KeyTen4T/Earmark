import React, { useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, R, T, bookFont } from '../theme';
import { Tap, Sheet, Button, Cover, toast, Input } from './ui';
import { TBTorrent } from '../torbox';
import { BookMeta, saveMeta } from '../storage';
import { displayAuthor, displayTitle, isBareHash, parseBookName } from '../book-name';
import { cleanCatalogTitle } from '../title-match';
import { lookupDetails, lookupName, searchCandidates, type DetailsCandidate } from '../details';
import { usePlayer } from '../player/PlayerContext';

/**
 * Fixing a book's details by hand: three fields, and a catalogue search that fills them in. What is
 * saved here is marked as the user's, so the automatic lookup leaves it alone. Mounted per opening,
 * so its fields start from the book as it is now.
 */
export function DetailsEditor({ onClose, onCover, book, meta, onSaved }: {
  onClose: () => void; /** Opens the cover picker instead. */ onCover: () => void; book: TBTorrent; meta: BookMeta; onSaved: (all: Record<string, BookMeta>) => void;
}) {
  const player = usePlayer();
  const { height } = useWindowDimensions();
  const nameless = isBareHash(book.name, book.hash);
  const parsed = parseBookName(nameless ? '' : book.name);
  const [title, setTitle] = useState(nameless ? meta.title ?? '' : displayTitle(book.name, meta));
  const [author, setAuthor] = useState(displayAuthor(nameless ? '' : book.name, meta) ?? '');
  const [narrator, setNarrator] = useState(meta.narrator ?? parsed.narrator ?? '');
  const [q, setQ] = useState([title, author].filter(Boolean).join(' '));
  const [results, setResults] = useState<DetailsCandidate[] | null>(null); // null: not searched yet
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [offered, setOffered] = useState<string | null>(null);
  const [useCover, setUseCover] = useState(false);
  const run = useRef(0);
  const closed = useRef(false);
  useEffect(() => { closed.current = false; return () => { closed.current = true; }; }, []);
  const close = () => { closed.current = true; onClose(); };

  const search = async () => {
    const text = q.trim();
    if (!text) return;
    const my = ++run.current;
    setSearching(true); setError(''); setResults(null);
    try {
      const found = await searchCandidates(text);
      if (my === run.current) setResults(found);
    } catch (e: any) {
      if (my === run.current) setError(e?.message ?? 'Could not search the book catalogues');
    } finally {
      if (my === run.current) setSearching(false);
    }
  };
  useEffect(() => { void search(); return () => { run.current++; }; }, []);

  const pick = (c: DetailsCandidate) => {
    if (busy) return;
    setTitle(cleanCatalogTitle(c.title));
    setAuthor(c.author ?? '');
    setOffered(c.cover && c.cover !== meta.cover ? c.cover : null);
    setUseCover(!meta.cover);
  };

  const store = async (patch: BookMeta, done: string) => {
    const all = await saveMeta(book.hash, patch);
    player.updateMeta(book.id, patch);
    onSaved(all);
    if (closed.current) return;
    toast(done);
    close();
  };

  // Author and narrator are saved even when empty: a cleared field has to reach the other devices,
  // which keep their own value for a field that is merely missing.
  const save = async () => {
    setBusy(true);
    try {
      const patch: BookMeta = { title: title.trim(), author: author.trim(), narrator: narrator.trim(), detailsSource: 'user' };
      if (offered && useCover) patch.cover = offered;
      await store(patch, 'Details saved');
    } catch (e: any) {
      if (closed.current) return;
      toast(e?.message ?? 'Could not save details', 'err');
      setBusy(false);
    }
  };

  const reset = async () => {
    const name = lookupName(book, meta);
    if (!name) return;
    setBusy(true);
    try {
      const found = await lookupDetails(name);
      if (closed.current) return;
      if (!found) throw new Error('Could not reach the book catalogues');
      const { cover, ...rest } = found;
      await store({ ...rest, author: rest.author ?? '', narrator: rest.narrator ?? '', ...(meta.cover === undefined && cover ? { cover } : {}) }, 'Details reset');
    } catch (e: any) {
      if (closed.current) return;
      toast(e?.message ?? 'Could not reset details', 'err');
      setBusy(false);
    }
  };

  return (
    <Sheet visible onClose={close} title="Edit details">
      <ScrollView style={{ maxHeight: height * 0.68 }} contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 12, gap: 12 }} keyboardShouldPersistTaps="handled">
        <Field label="Title" value={title} onChangeText={setTitle} placeholder="Book title" editable={!busy} />
        <Field label="Author" value={author} onChangeText={setAuthor} placeholder="Author" editable={!busy} />
        <Field label="Narrator" value={narrator} onChangeText={setNarrator} placeholder="Narrator" editable={!busy} />

        {offered ? (
          <Tap onPress={() => { if (!busy) setUseCover((v) => !v); }} accessibilityLabel="Use this cover too" accessibilityState={{ checked: useCover }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 4 }}>
            <Ionicons name={useCover ? 'checkbox' : 'square-outline'} size={22} color={useCover ? C.accent : C.sub} />
            <Text style={[T.body, { flex: 1 }]}>Use this cover too</Text>
            <Cover title={title} uri={offered} size={44} radius={8} />
          </Tap>
        ) : null}

        <Button label="Save" icon="save-outline" onPress={save} loading={busy} disabled={!title.trim()} />
        {meta.detailsSource === 'user' && !nameless ? (
          <Button kind="ghost" icon="refresh" label="Reset to automatic" onPress={reset} disabled={busy} />
        ) : null}

        <Button kind="ghost" icon="image-outline" label="Change cover" onPress={onCover} disabled={busy} />

        <Text style={[T.label, { marginTop: 8 }]}>Fill in from a catalogue</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.bg, borderRadius: R.md, borderWidth: 1, borderColor: C.line, paddingHorizontal: 12, height: 48 }}>
          <Ionicons name="search" size={18} color={C.faint} />
          <Input value={q} onChangeText={setQ} editable={!busy} onSubmitEditing={() => void search()} returnKeyType="search" placeholderTextColor={C.faint}
            accessibilityLabel="Search book catalogues" placeholder="Title and author" style={{ flex: 1, color: C.text, marginLeft: 8 }} />
          {searching ? <ActivityIndicator color={C.accent} /> : null}
        </View>
        {error ? <Text style={T.small}>{error}</Text> : null}
        {results && !results.length ? <Text style={T.small}>No results. Try just the title, or title and author.</Text> : null}
        {results?.map((c, i) => (
          <Tap key={i} onPress={() => pick(c)} scaleTo={0.99} accessibilityLabel={['Use', cleanCatalogTitle(c.title), c.author && `by ${c.author}`].filter(Boolean).join(' ')}
            style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            <Cover small title={cleanCatalogTitle(c.title)} uri={c.cover} size={44} radius={8} />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={2} style={[T.title, bookFont(16)]}>{cleanCatalogTitle(c.title)}</Text>
              <Text numberOfLines={1} style={[T.small, { marginTop: 2 }]}>{[c.author, c.source].filter(Boolean).join(' · ')}</Text>
            </View>
          </Tap>
        ))}
      </ScrollView>
    </Sheet>
  );
}

function Field({ label, value, onChangeText, placeholder, editable }: {
  label: string; value: string; onChangeText: (v: string) => void; placeholder: string; editable?: boolean;
}) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={T.label}>{label}</Text>
      <Input value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={C.faint} accessibilityLabel={label} editable={editable}
        style={{ backgroundColor: C.bg, color: C.text, borderRadius: R.md, padding: 14, borderWidth: 1, borderColor: C.line }} />
    </View>
  );
}
