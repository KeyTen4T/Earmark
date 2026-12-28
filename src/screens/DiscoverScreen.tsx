import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ActivityIndicator, Keyboard, ScrollView, Alert, Animated, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { createAudioPlayer } from 'expo-audio';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, R, T, fmtTime, bookFont, accentWash, accentOnWash } from '../theme';
import { Tap, Cover, Chip, ChipRow, Sheet, Empty, Button, toast, haptic, FadeIn, Pop, Skeleton, HeroHeader, StickyBar, useScrollY, FullCastChip, Input } from '../components/ui';
import { ScraperDef, SearchResult, runSearch, resolveMagnet, dedupeResults, fetchDetail } from '../scrapers/engine';
import { isFullCast, selectSourceResults } from '../scrapers/cast';
import { splitNarrators, isFavourite, resultFavourites, toggleNarrator, favouriteFirst } from '../narrators';
import { hashFromMagnet } from '../scrapers/bencode';
import { addMagnet, canCheckSeeders, canPreviewNarrator, checkCached, debridName, deleteTorrent, getStreamUrl, listTorrents, torrentHealth } from '../debrid';
import { createPreviewController, canPreview, magnetFor, type PreviewController, type PreviewState } from '../preview';
import { usePlayerActions } from '../player/PlayerContext';
import { saveMeta } from '../storage';
import { CatalogSearch, type OpenRequest } from './CatalogSearch';
import { useLayout } from '../layout';
import { noteListed, sentState, type Sent } from '../added';
import { seedersText } from '../torbox';
import type { HistoryItem, KnownBook } from '../recommend';
import { MarkReadSheet } from '../components/MarkReadSheet';
import { markedRead, type ReadElsewhere } from '../reading-history';

type AddState = 'adding' | 'added';
/** How long a count of seeders is good for. */
const SWARM_MS = 10 * 60_000;

type Props = { token: string; inLibrary: Set<string>; history: HistoryItem[]; known: KnownBook[]; scrapers: ScraperDef[]; bottomPad: number; active: boolean; onAdded: (hash?: string) => void; goSources: (to?: 'Sources' | 'Connections') => void; narrators: string[]; onNarrators: (list: string[]) => void; readElsewhere: ReadElsewhere[]; onReadElsewhere: (list: ReadElsewhere[]) => void; openRequest: OpenRequest; onRequestClosed: () => void; onRequestCleared?: () => void };
type Mode = 'catalog' | 'sources';

/** Discover has two searches: the general audiobook catalogue, and the user's own sources (which can add to TorBox). */
function DiscoverScreenView(props: Props) {
  const [mode, setMode] = useState<Mode>('catalog');
  const [seed, setSeed] = useState<{ q: string; n: number } | null>(null);
  useEffect(() => { if (props.openRequest) setMode('catalog'); }, [props.openRequest]);
  // Without an account there is nowhere to send what a source finds, so only the catalogue is left.
  const modeToggle = !props.token ? null : (
    <View style={{ flexDirection: 'row', backgroundColor: C.surface, borderRadius: R.pill, borderWidth: 1, borderColor: C.line, padding: 4, marginBottom: 14 }}>
      {([['catalog', 'All audiobooks', 'library-outline'], ['sources', 'My sources', 'extension-puzzle-outline']] as [Mode, string, any][]).map(([k, label, icon]) => (
        <Tap key={k} onPress={() => setMode(k)} haptic scaleTo={0.97} hitSlop={3} accessibilityLabel={label} accessibilityState={{ selected: mode === k }} style={{ flex: 1, minHeight: 38, borderRadius: R.pill, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: mode === k ? C.accent : 'transparent' }}>
          <Ionicons name={icon} size={15} color={mode === k ? C.accentInk : C.sub} />
          <Text style={{ color: mode === k ? C.accentInk : C.sub, fontWeight: '700', fontSize: 13 }}>{label}</Text>
        </Tap>
      ))}
    </View>
  );
  // Both stay mounted so switching back and forth keeps each one's results.
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1, display: mode === 'catalog' ? 'flex' : 'none' }}>
        <CatalogSearch modeToggle={modeToggle} bottomPad={props.bottomPad} history={props.history} known={props.known} goSettings={() => props.goSources('Connections')}
          readElsewhere={props.readElsewhere} onReadElsewhere={props.onReadElsewhere}
          openRequest={props.openRequest} onRequestClosed={props.onRequestClosed} onRequestCleared={props.onRequestCleared} active={props.active && mode === 'catalog'}
          onFindInSources={(q) => { setSeed({ q, n: Date.now() }); setMode('sources'); }} />
      </View>
      <View style={{ flex: 1, display: mode === 'sources' ? 'flex' : 'none' }}>
        <SourceSearch {...props} modeToggle={modeToggle} seed={seed} />
      </View>
    </View>
  );
}
/** Drawn again only when something it was given changes. */
export const DiscoverScreen = React.memo(DiscoverScreenView);

function SourceSearch({ token, inLibrary, scrapers, bottomPad, active, onAdded, goSources, narrators, onNarrators, modeToggle, seed, readElsewhere, onReadElsewhere }: Props & {
  modeToggle: React.ReactNode; seed: { q: string; n: number } | null; // seed: a search handed over from the catalogue
}) {
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [pending, setPending] = useState<string[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [source, setSource] = useState<string | null>(null);
  const [castOnly, setCastOnly] = useState(false);
  const [cached, setCached] = useState<Set<string>>(new Set());
  const [sent, setAdding] = useState<Record<string, Sent>>({});
  useEffect(() => setAdding((a) => noteListed(a, inLibrary)), [sent, inLibrary]);
  const addState = (id: string) => sentState(sent[id], inLibrary);
  const [asking, setAsking] = useState<Record<string, 'checking' | 'unknown'>>({}); // seeders, by result
  const swarms = useRef(new Map<string, { at: number; done: boolean; answer: Promise<number> }>());
  const [detailId, setDetailId] = useState<string | null>(null);
  const [markOpen, setMarkOpen] = useState(false);
  const [searched, setSearched] = useState('');
  const run = useRef(0);
  const fetchedDetails = useRef(new Set<string>());
  const { y, onScroll } = useScrollY();
  const { wide, contentWidth } = useLayout();
  const listCols = wide && contentWidth >= 980 ? 2 : 1;
  // The sheet reads the live row, so filling in the narrator updates the sheet and the list at once.
  const detail = detailId ? results.find((r) => r.id === detailId) ?? null : null;

  const player = usePlayerActions();
  const [previewState, setPreviewState] = useState<PreviewState>({ phase: 'off', elapsed: 0 });
  // TorBox can only stream what the account already has, so a preview adds the torrent (and removes it
  // again unless the user taps Add). The controller owns that decision; see src/preview.ts.
  const preview = useMemo<PreviewController>(() => createPreviewController({
    listTorrents: () => listTorrents(token),
    addMagnet: (magnet, name) => addMagnet(token, magnet, name),
    getStreamUrl: (torrentId, fileId) => getStreamUrl(token, torrentId, fileId),
    deleteTorrent: (torrentId) => deleteTorrent(token, torrentId),
    createPlayer: (uri, onStatus) => {
      const p = createAudioPlayer({ uri });
      p.addListener('playbackStatusUpdate', (s: any) => onStatus({
        duration: s?.duration ?? 0, position: s?.currentTime ?? 0,
        didJustFinish: !!s?.didJustFinish, error: typeof s?.error === 'string' && s.error ? s.error : null,
      }));
      return p;
    },
    toast,
    onState: setPreviewState,
  }), [token]);

  // A preview belongs to the open sheet: closing it or opening another result ends the preview (and
  // deletes its torrent when it added one the user didn't keep). Leaving Discover ends it too.
  useEffect(() => () => preview.stop(), [detailId, preview]);
  useEffect(() => { if (!active) preview.stop(); }, [active, preview]);

  const search = async (text = q) => {
    const query = text.trim();
    if (!query || !scrapers.length) return;
    Keyboard.dismiss();
    const my = ++run.current;
    setResults([]); setErrors({}); setSource(null); setCastOnly(false); setSearched(query);
    fetchedDetails.current.clear();
    setPending(scrapers.map((s) => s.id));
    await Promise.all(scrapers.map(async (s) => {
      try {
        const r = await runSearch(s, query);
        if (my !== run.current) return;
        setResults((prev) => dedupeResults([...prev, ...r]));
        const hashes = r.map((x) => x.infoHash).filter(Boolean) as string[];
        if (hashes.length) {
          try {
            const c = await checkCached(token, hashes);
            if (my === run.current && c.size) setCached((prev) => new Set([...prev, ...c]));
          } catch { /* the search answered; what is cached is only a bonus */ }
        }
      } catch (e: any) {
        if (my === run.current) setErrors((prev) => ({ ...prev, [s.id]: e.message ?? 'failed' }));
      } finally {
        if (my === run.current) setPending((prev) => prev.filter((id) => id !== s.id));
      }
    }));
  };

  useEffect(() => { if (seed) { setQ(seed.q); search(seed.q); } }, [seed?.n]);
  const retrySearch = () => { if (searched) void search(searched); };
  const shownErrors = Object.entries(errors).filter(([id]) => !source || id === source);

  // A tapped result with a detail page fills in its narrator once. Only the tapped row is touched, so a
  // late answer can't overwrite the sheet when it has moved on to another result.
  useEffect(() => {
    if (!detail || fetchedDetails.current.has(detail.id)) return;
    const def = scrapers.find((s) => s.id === detail.scraperId);
    // The page is also where some sources give the hash, which asking for seeders needs.
    const known = detail.magnet || detail.infoHash || detail.torrentUrl;
    if (!def?.detail || (known && (detail.narrator || !def.detail.fields.narrator))) return;
    const id = detail.id;
    const my = run.current;
    fetchedDetails.current.add(id);
    fetchDetail(def, detail)
      .then((d) => {
        if (my !== run.current) return; // a new search: drop the late answer
        setResults((prev) => prev.map((r) => (r.id === id ? {
          ...r, narrator: d.narrator ?? r.narrator, magnet: d.magnet ?? r.magnet,
          infoHash: d.infoHash ?? r.infoHash, torrentUrl: d.torrentUrl ?? r.torrentUrl,
        } : r)));
      })
      .catch(() => {}); // an unreachable source just leaves the row as it was
  }, [detailId]);

  /** How many are sharing a torrent. Slow to answer, so one answer serves both the sheet and the add button. */
  const seedersOf = (hash: string, magnet: string) => {
    const had = swarms.current.get(hash);
    if (had && Date.now() - had.at < SWARM_MS) return had;
    const ask = { at: Date.now(), done: false, answer: torrentHealth(token, magnet).then((h) => h?.seeds ?? 0) };
    swarms.current.set(hash, ask);
    ask.answer.then(() => { ask.done = true; }, () => { if (swarms.current.get(hash) === ask) swarms.current.delete(hash); });
    return ask;
  };

  // An opened result whose source gives no seeders is looked up, unless the service has it already.
  useEffect(() => {
    if (!detail || detail.seeders || !canCheckSeeders(token) || addState(detail.id)) return;
    const { id } = detail;
    const magnet = detail.magnet ?? magnetFor(detail.infoHash, detail.title);
    const hash = detail.infoHash ?? (magnet ? hashFromMagnet(magnet) : null);
    if (!magnet || !hash || cached.has(hash)) return;
    void (async () => {
      setAsking((a) => ({ ...a, [id]: 'checking' }));
      let left: 'unknown' | undefined;
      try {
        if ((await checkCached(token, [hash])).has(hash)) setCached((prev) => new Set([...prev, hash]));
        else {
          const seeds = await seedersOf(hash, magnet).answer;
          setResults((prev) => prev.map((r) => (r.id === id ? { ...r, seeders: String(seeds) } : r)));
        }
      } catch { left = 'unknown'; }
      setAsking((a) => { const n = { ...a }; if (left) n[id] = left; else delete n[id]; return n; });
    })();
  }, [detail?.id, detail?.magnet, detail?.infoHash]);

  const startPreview = (r: SearchResult) => {
    const magnet = r.magnet ?? magnetFor(r.infoHash, r.title);
    if (!magnet) return;
    if (player.isPlaying()) player.toggle(); // the book stays paused; a preview never resumes it
    void preview.start({ id: r.id, hash: r.infoHash, magnet, title: r.title, narrator: r.narrator });
  };

  // Follow or unfollow one narrator name; the shared list re-renders the sheet and the results at once.
  const toggleFavourite = (name: string) => {
    const next = toggleNarrator(name, narrators);
    onNarrators(next);
    toast(isFavourite(name, next) ? `Following ${name}` : `Stopped following ${name}`);
  };

  const add = async (r: SearchResult) => {
    if (addState(r.id)) return;
    // A preview may already have added the torrent: keep it rather than adding a second copy.
    const handoff = preview.keep(r.id);
    setAdding((a) => ({ ...a, [r.id]: 'adding' }));
    try {
      if (handoff) {
        setAdding((a) => ({ ...a, [r.id]: { hash: handoff.hash, seen: false } }));
        haptic('bump');
        if (handoff.hash) await saveMeta(handoff.hash, { title: r.title, author: r.author, narrator: r.narrator, cover: r.cover, detailsSource: 'discover' });
        toast(`Added “${r.title}” · ready now`);
        onAdded(handoff.hash);
        return;
      }
      const def = scrapers.find((s) => s.id === r.scraperId);
      const magnet = await resolveMagnet(def, r);
      // TorBox can only deliver a book it already has cached or can download from seeders, so check first.
      const known = hashFromMagnet(magnet);
      const isCached = !!known && (cached.has(known) || (await checkCached(token, [known])).has(known));
      let status = 'ready now';
      if (!isCached && !canCheckSeeders(token)) status = 'it joins the library when it’s ready';
      else if (!isCached) {
        const ask = seedersOf(known ?? magnet, magnet);
        if (!ask.done) toast(`Not cached on ${debridName()}. Checking that it’s being seeded, which can take half a minute…`);
        let seeds = 0;
        let failed = false;
        try { seeds = await ask.answer; } catch { failed = true; }
        if (failed || !seeds) {
          // A failed check is unknown, not empty: TorBox simply didn't answer.
          const noSeeders = !failed;
          const title = noSeeders ? 'Nobody seems to be seeding this' : 'Couldn’t check for seeders';
          const why = noSeeders
            ? `It isn’t cached on ${debridName()} and ${debridName()} couldn’t find anyone sharing it, so it would probably never download. Another result may work better.`
            : `${debridName()} didn’t answer, so it’s unknown whether this will download. It may still work, but another result may be safer.`;
          // Alert does nothing on the desktop build, so ask with the window's own confirm box there.
          const go = Platform.OS === 'web' ? !!(globalThis as any).confirm?.(`${title}.\n\n${why}\n\nAdd anyway?`) : await new Promise<boolean>((done) => Alert.alert(
            title,
            why,
            [{ text: 'Cancel', style: 'cancel', onPress: () => done(false) }, { text: 'Add anyway', onPress: () => done(true) }],
            { cancelable: true, onDismiss: () => done(false) }));
          if (!go) { setAdding((a) => { const n = { ...a }; delete n[r.id]; return n; }); return; }
          status = noSeeders ? 'no seeders found' : 'seeders not checked';
        } else status = `downloading from ${seedersText(seeds)}`;
      }
      const res = await addMagnet(token, magnet, r.title);
      const hash = res?.hash ?? known;
      if (hash) await saveMeta(hash, { title: r.title, author: r.author, narrator: r.narrator, cover: r.cover, detailsSource: 'discover' });
      setAdding((a) => ({ ...a, [r.id]: { hash: hash ?? undefined, seen: false } }));
      haptic('bump');
      if (res?.queued_id && !res.torrent_id) toast(`“${r.title}” is queued on ${debridName()}: your download slots are full. It joins the library when it starts.`);
      else toast(`Added “${r.title}” · ${status}`);
      onAdded(hash);
    } catch (e: any) {
      setAdding((a) => { const n = { ...a }; delete n[r.id]; return n; });
      toast(e.message ?? 'Could not add', 'err');
    }
  };

  // Keep the existing order (source grouping when a source chip is active) but float results read by
  // a followed narrator to the top of it, stably: within each group the original order is preserved.
  const base = selectSourceResults(results, source, castOnly);
  const shown = favouriteFirst(base, (r) => r.narrator, narrators);
  const counts = results.reduce<Record<string, number>>((a, r) => ((a[r.scraperId] = (a[r.scraperId] ?? 0) + 1), a), {});
  const castCount = results.filter(isFullCast).length;
  const busy = pending.length > 0;

  const header = (
    <View style={{ paddingTop: insets.top + (wide ? 28 : 12) }}>
      <View style={{ paddingHorizontal: 20, maxWidth: 720 }}>
        <HeroHeader y={y} label="Find something new" title="Discover" style={{ marginBottom: 14 }} />
        {modeToggle}
        <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.surface, borderRadius: R.lg, borderWidth: 1, borderColor: C.line, paddingHorizontal: 14, height: 54 }}>
          <Ionicons name="search" size={20} color={C.faint} />
          <Input value={q} onChangeText={setQ} onSubmitEditing={() => search()} returnKeyType="search" accessibilityLabel="Search sources"
            placeholder="Title, author, narrator…" placeholderTextColor={C.faint}
            style={{ flex: 1, color: C.text, fontSize: 16, marginLeft: 10 }} />
          {busy ? <ActivityIndicator color={C.accent} /> : q ? (
            <Tap onPress={() => setQ('')} hitSlop={12} accessibilityLabel="Clear search"><Ionicons name="close-circle" size={20} color={C.faint} /></Tap>
          ) : null}
        </View>
      </View>

      {searched ? (
        <ChipRow style={{ paddingVertical: 16 }}>
          <Chip label={`All ${results.length}`} active={!source} onPress={() => setSource(null)} />
          {castCount ? <Chip label={`Full cast ${castCount}`} active={castOnly} onPress={() => setCastOnly((v) => !v)} /> : null}
          {scrapers.map((s) => (
            <Chip key={s.id} active={source === s.id} onPress={() => setSource(s.id)}
              label={`${s.name} ${pending.includes(s.id) ? '…' : errors[s.id] ? '!' : counts[s.id] ?? 0}`} />
          ))}
        </ChipRow>
      ) : null}

      {shownErrors.map(([id, msg]) => (
        <View key={id} style={{ marginHorizontal: 20, marginBottom: 10, padding: 12, borderRadius: R.md, backgroundColor: 'rgba(255,107,107,0.1)', flexDirection: 'row', gap: 8 }}>
          <Ionicons name="warning-outline" size={16} color={C.danger} />
          <Text style={{ color: C.sub, flex: 1, fontSize: 13 }}>
            <Text style={{ color: C.text, fontWeight: '700' }}>{scrapers.find((s) => s.id === id)?.name}: </Text>{msg}
          </Text>
        </View>
      ))}
      {shownErrors.length ? (
        <View style={{ paddingHorizontal: 20, marginBottom: 10 }}>
          <Button kind="ghost" icon="refresh" label="Try again" onPress={retrySearch} />
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <Animated.FlatList onScroll={onScroll} scrollEventThrottle={16}
        key={`cols-${listCols}`} numColumns={listCols}
        data={shown}
        keyExtractor={(r) => r.id}
        ListHeaderComponent={header}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingBottom: bottomPad + 24 }}
        ListEmptyComponent={
          !scrapers.length ? (
            <Empty icon="extension-puzzle-outline" title="No sources enabled" body="Discover searches using scraper sources. Turn one on or import a .json scraper."
              action={<Button label="Manage sources" icon="extension-puzzle" onPress={() => goSources()} />} />
          ) : busy ? (
            <View style={{ paddingHorizontal: 20, gap: 20, paddingTop: 10 }}>
              {[0, 1, 2, 3, 4].map((i) => (
                <View key={i} style={{ flexDirection: 'row', gap: 14, alignItems: 'center' }}>
                  <Skeleton width={64} height={64} radius={10} />
                  <View style={{ flex: 1, gap: 8 }}><Skeleton width="85%" height={14} radius={7} /><Skeleton width="50%" height={12} radius={6} /></View>
                </View>
              ))}
            </View>
          ) : searched ? (
            <Empty icon="sad-outline" title="No results" body={`Nothing matched “${searched}”. Try fewer words or another source.`} />
          ) : (
            <Empty icon="sparkles-outline" title="Search your sources" body={`Searching ${scrapers.map((s) => s.name).join(', ')}. Tap a result for details, or + to send it to ${debridName()}.`} />
          )
        }
        renderItem={({ item: r, index }) => (
          <FadeIn index={index} style={listCols > 1 ? { flex: 1 } : undefined}>
            <ResultRow r={r} cached={!!r.infoHash && cached.has(r.infoHash)} favourite={resultFavourites(r.narrator, narrators).length > 0} state={addState(r.id)} onAdd={() => add(r)} onPress={() => { preview.stop(); setMarkOpen(false); setDetailId(r.id); }} />
          </FadeIn>
        )}
      />
      <StickyBar y={y} title={searched ? `“${searched}”` : 'Discover'} />

      <Sheet visible={!!detail} onClose={() => { preview.stop(); setMarkOpen(false); setDetailId(null); }}>
        {detail && (
          <View style={{ paddingHorizontal: 20, paddingTop: 4, gap: 16 }}>
            <View style={{ flexDirection: 'row', gap: 16 }}>
              <Cover title={detail.title} uri={detail.cover} size={120} radius={R.md} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={[T.h2, bookFont(20)]} numberOfLines={4}>{detail.title}</Text>
                {detail.author ? <Text style={T.body}>by {detail.author}</Text> : null}
                {detail.narrator ? (
                  <View style={{ gap: 6, marginTop: 2 }}>
                    <Text style={T.small}>Narrated by</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {splitNarrators(detail.narrator).map((n) => {
                        const fav = isFavourite(n, narrators);
                        return <Chip key={n} label={n} active={fav} icon={fav ? 'heart' : 'heart-outline'}
                          accessibilityLabel={fav ? `Stop following ${n}` : `Follow ${n}`} onPress={() => toggleFavourite(n)} />;
                      })}
                    </View>
                  </View>
                ) : null}
              </View>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              <Meta icon="pricetag-outline" text={`${detail.icon ?? ''} ${detail.scraperName}`.trim()} />
              {detail.size ? <Meta icon="server-outline" text={detail.size} /> : null}
              {detail.duration ? <Meta icon="time-outline" text={detail.duration} /> : null}
              {seedText(detail) ? <Meta icon="people-outline" text={seedText(detail)} />
                : asking[detail.id] ? <Meta icon="people-outline" text={asking[detail.id] === 'checking' ? 'Checking seeders…' : 'Seeders unknown'} /> : null}
              {isFullCast(detail) ? <Meta icon="people-circle-outline" text="Full cast" /> : null}
              {detail.infoHash && cached.has(detail.infoHash) ? <Meta icon="flash" text={`Cached on ${debridName()}`} accent /> : null}
            </View>
            <Button label={addState(detail.id) === 'added' ? 'Added to library' : `Send to ${debridName()}`}
              icon={addState(detail.id) === 'added' ? 'checkmark' : 'cloud-download-outline'}
              loading={addState(detail.id) === 'adding'} disabled={addState(detail.id) === 'added'} onPress={() => add(detail)} />
            {previewState.phase === 'preparing' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 2 }}>
                <ActivityIndicator color={C.accent} />
                <Text style={T.body}>Preparing preview…</Text>
              </View>
            ) : previewState.phase === 'playing' ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.elevated, borderWidth: 1, borderColor: C.line, borderRadius: R.pill, paddingLeft: 16, paddingRight: 8, paddingVertical: 8 }}>
                <Ionicons name="volume-high" size={18} color={C.accent} />
                <Text style={{ color: C.text, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{fmtTime(previewState.elapsed)}</Text>
                {detail.narrator ? <Text numberOfLines={1} style={[T.small, { flex: 1 }]}>{detail.narrator}</Text> : <View style={{ flex: 1 }} />}
                <Tap onPress={() => preview.stop()} hitSlop={8} accessibilityLabel="Stop the narrator preview"
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: R.pill, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line }}>
                  <Ionicons name="stop" size={14} color={C.danger} />
                  <Text style={{ color: C.danger, fontWeight: '700', fontSize: 13 }}>Stop</Text>
                </Tap>
              </View>
            ) : canPreviewNarrator(token) && canPreview(detail, !!detail.infoHash && cached.has(detail.infoHash)) ? (
              <Button kind="ghost" icon="play" label="Preview narrator" onPress={() => startPreview(detail)} />
            ) : null}
            {detail.title && detail.author ? (() => {
              const already = markedRead(readElsewhere, detail.title, detail.author);
              return <Button kind="ghost" icon={already ? 'checkmark-done' : 'checkmark-circle-outline'} label={already ? 'Marked as read' : 'Mark as read'}
                disabled={already} onPress={() => setMarkOpen(true)} />;
            })() : null}
          </View>
        )}
      </Sheet>
      {markOpen && detail && detail.title && detail.author && (
        <MarkReadSheet visible book={{ title: detail.title, author: detail.author, cover: detail.cover }}
          onClose={() => setMarkOpen(false)} onSaved={onReadElsewhere} />
      )}
    </View>
  );
}

// "0 seeds" only means something for a real swarm; archive.org-style results have no count at all.
function seedText(r: SearchResult) {
  if (!r.seeders || (Number(r.seeders) === 0 && !r.magnet && !r.infoHash)) return '';
  return seedersText(r.seeders) || `${r.seeders} seeders`;
}

function Meta({ icon, text, accent }: { icon: any; text: string; accent?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, height: 30, borderRadius: R.pill, backgroundColor: accent ? accentWash(0.15) : C.elevated }}>
      <Ionicons name={icon} size={14} color={accent ? accentOnWash() : C.sub} />
      <Text style={{ color: accent ? accentOnWash() : C.sub, fontSize: 12, fontWeight: '600' }}>{text}</Text>
    </View>
  );
}

function ResultRow({ r, cached, favourite, state, onAdd, onPress }: { r: SearchResult; cached: boolean; favourite?: boolean; state?: AddState; onAdd: () => void; onPress: () => void }) {
  const bits = [r.size, r.duration, seedText(r)].filter(Boolean).join('  ·  ');
  const byline = [r.author, r.narrator ? `read by ${r.narrator}` : ''].filter(Boolean).join('  ·  ');
  return (
    <Tap onPress={onPress} scaleTo={0.98} hoverStyle={{ backgroundColor: C.hover }} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 10 }}>
      <Cover small title={r.title} uri={r.cover} size={64} radius={10} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text numberOfLines={2} style={[T.title, bookFont(15)]}>{r.title}</Text>
        {byline ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <Text numberOfLines={1} style={[T.body, { flex: 1 }]}>{byline}</Text>
            {favourite ? <Ionicons name="heart" size={12} color={C.accent} accessibilityLabel="Read by a narrator you follow" /> : null}
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
          {cached && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: accentWash(0.15), borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1 }}>
              <Ionicons name="flash" size={10} color={accentOnWash()} /><Text style={{ color: accentOnWash(), fontSize: 10, fontWeight: '800' }}>INSTANT</Text>
            </View>
          )}
          {isFullCast(r) && <FullCastChip />}
          <Text numberOfLines={1} style={[T.small, { flex: 1 }]}>{r.icon ? `${r.icon} ` : ''}{bits || r.scraperName}</Text>
        </View>
      </View>
      <Tap onPress={onAdd} hitSlop={8} scaleTo={0.85} accessibilityLabel={state === 'added' ? `Sent ${r.title} to ${debridName()}` : `Send ${r.title} to ${debridName()}`} style={{
        width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center',
        backgroundColor: state === 'added' ? 'rgba(74,222,128,0.15)' : C.elevated, borderWidth: 1, borderColor: state === 'added' ? C.good : C.line,
      }}>
        {state === 'adding' ? <ActivityIndicator size="small" color={C.accent} /> : (
          <Pop on={state === 'added'} from={0.3}>
            <Ionicons name={state === 'added' ? 'checkmark' : 'add'} size={22} color={state === 'added' ? C.good : C.text} />
          </Pop>
        )}
      </Tap>
    </Tap>
  );
}
