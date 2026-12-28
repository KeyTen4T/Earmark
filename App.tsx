import type { CatalogBook } from './src/catalog';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFonts } from 'expo-font';
import { catchUpSeries, onSeriesShelf } from './src/series-shelf';
import { View, AppState, BackHandler, Animated, Easing, Platform, Text, ScrollView } from 'react-native';
import { playbackKeysFree } from './src/escape';
import { useLayout, applyDesktopStyles, DESKTOP_GUTTER } from './src/layout';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, T, isDarkTheme, isFestive } from './src/theme';
import { Snowfall, TreeLine, TREES_H } from './src/components/Festive';
import { initTheme, useThemeVersion } from './src/use-theme';
import { PlayerProvider, usePlayer } from './src/player/PlayerContext';
import { appPage, TabBar, MiniPlayer, Sidebar, PlayerBar, Tab, TAB_BAR_HEIGHT, PLAYER_BAR_HEIGHT, type PlayerBarSheet } from './src/components/Chrome';
import { setHomePermits } from './src/scrapers/home-network';
import { ToastHost, toast, saveFailed, confirmAction, Sheet, Button } from './src/components/ui';
import { CrashGuard, ProblemPage } from './src/components/CrashScreen';
import { withRetries } from './src/retry';
import { SetupScreen } from './src/screens/SetupScreen';
import { LibraryScreen } from './src/screens/LibraryScreen';
import { DiscoverScreen } from './src/screens/DiscoverScreen';
import { SettingsScreen, type SettingsJump } from './src/screens/SettingsScreen';
import { PlayerScreen } from './src/screens/PlayerScreen';
import { EndingPage, useEnding } from './src/components/Ending';
import { restoreEnding } from './src/ending-source';
import { TBTorrent, chapterList, isReady, isStuck } from './src/torbox';
import { streamLinks } from './src/player/stream-links';
import { likelyBooks } from './src/player/likely';
import { runAutoBackup } from './src/auto-backup-io';
import { backupsStopped } from './src/auto-backup';
import { placeIndex } from './src/progress-carry';
import { keepSame } from './src/library-copy';
import { bookMetrics, type BookMetrics } from './src/library-rows';
import {
  getApiKey, clearApiKey, carryOverProgress, loadLibraryCopy, saveLibraryCopy, loadProgress, loadMeta, saveUserScrapers, loadDisabled, saveDisabled, migrateRemoteBuiltins, takePersonalSources, loadHomePermits, loadSettings, takeCorruptKeys,
  loadUpdateCheckedAt, saveUpdateCheckedAt, loadDismissedUpdate, saveDismissedUpdate, loadLastVersion, saveLastVersion,
  loadFavNarrators, saveFavNarrators, loadReadElsewhere, saveMetaMany,
  Progress, BookMeta,
} from './src/storage';
import { fillOnlyMissing } from './src/meta-fill';
import { isBareHash, parsedDetails } from './src/book-name';
import { checkForUpdate, startUpdate, updatesInApp, clearInstalledUpdates, currentVersion, setKnownUpdate, fetchReleaseNotes } from './src/update';
import { shouldAutoCheck, summary, notesToBlocks, whatsNewDecision, type NoteBlock } from './src/update-check';
import { ADD_POLL_MS, NOT_WAITING, awaitAdded, settleAwaited, stillWaiting } from './src/library-poll';
import { fillMissingCovers } from './src/covers';
import { fillMissingDetails } from './src/details';
import { bookFinishedAt, finishedGoneBooks } from './src/shelf';
import type { LibraryBook, ReadElsewhere } from './src/reading-history';
import { initDownloads, localUriFor, noteLibrary, cachedBooks } from './src/downloads';
import { localBooks, onLocalBooks, rescanLocal } from './src/local-books-source';
import { noteReady, watchForReady } from './src/ready-source';
import { askToNotify } from './src/background';
import { initSync, setSyncLibrary, syncNow, onSyncApplied, getSyncStatus, subscribeSyncStatus } from './src/sync';
import { maybeCreateListeningEstimate } from './src/listening-estimate';
import { getHcToken, reconcileFinished } from './src/hardcover';
import { reconcilePendingJobs } from './src/readalong/background';
import { BUILTIN_SCRAPERS } from './src/scrapers/builtin';
import type { ScraperDef } from './src/scrapers/engine';
import { tasteHistory, type HistoryItem, type KnownBook } from './src/recommend';
import { isTorbox, listBooks } from './src/debrid';

const readLocal = () => Promise.all([loadProgress(), loadMeta(), loadSettings()]);

// Readable names for the stored keys that can go corrupt; anything else is shown as its raw key.
const CORRUPT_LABELS: Record<string, string> = {
  progress: 'progress', settings: 'settings', meta: 'book details', hidden_books: 'hidden books',
  wishlist: 'want to listen', readalong: 'read-alongs', downloads: 'downloads',
  read_elsewhere: 'books read elsewhere',
};

const newestFirst = (books: TBTorrent[]) => [...books].sort((x, y) => (y.created_at ?? '').localeCompare(x.created_at ?? ''));

export default function App() {
  // Drawn only once the title font is there: Android does not redraw text when a font arrives later. An error
  // (never seen) must not keep the app shut, so it then goes on with the system font.
  const [fontsLoaded, fontError] = useFonts({
    Literata: require('./assets/fonts/Literata-Regular.ttf'),
    'Literata-SemiBold': require('./assets/fonts/Literata-SemiBold.ttf'),
  });
  // Empty without an account: Earmark then plays what is on this device.
  const [token, setToken] = useState<string | undefined>(undefined);
  const [connecting, setConnecting] = useState(false);
  const connect = useCallback(() => setConnecting(true), []);
  const stopConnecting = useCallback(() => setConnecting(false), []);
  // A key that can't be read is not a missing one: asking for it again would look like being signed out.
  const [keyProblem, setKeyProblem] = useState(false);
  const readKey = useCallback(() => {
    setKeyProblem(false);
    withRetries(getApiKey).then((k) => setToken(k ?? ''), () => setKeyProblem(true));
  }, []);
  useEffect(readKey, [readKey]);
  // The look is set before the first screen draws, so it never flashes the default first.
  const [themeReady, setThemeReady] = useState(false);
  useEffect(() => { initTheme().catch(() => {}).finally(() => setThemeReady(true)); }, []);
  useThemeVersion();
  // Cross-device sync: read the stored GitHub token, then take a first look at the gist.
  useEffect(() => { void initSync().then(() => syncNow(), () => toast('Sync couldn’t start: its saved token couldn’t be read.', 'err')); }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style={isDarkTheme() ? 'light' : 'dark'} />
      <View style={{ flex: 1, backgroundColor: C.bg }}>
        {!themeReady || !(fontsLoaded || fontError) ? null : token === undefined ? keyProblem && (
          <ProblemPage title="Your saved key couldn’t be read" body="Earmark couldn’t open this device’s secure storage. Your books and saved places have not been touched. If trying again doesn’t help, restart the device, or enter the key again.">
            <Button label="Try again" icon="refresh" onPress={readKey} />
            <Button kind="ghost" label="Enter the key again" onPress={() => { setToken(''); setConnecting(true); }} />
          </ProblemPage>
        ) : (
          <PlayerProvider token={token}>
            <CrashGuard>
              <Shell key={token ? 'account' : 'device'} token={token} onConnect={connect} onSignOut={async () => { await clearApiKey(); setToken(''); }} />
            </CrashGuard>
          </PlayerProvider>
        )}
        {connecting ? <View style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }}><SetupScreen onDone={(k) => { setToken(k); setConnecting(false); }} onCancel={stopConnecting} /></View> : null}
        <ToastHost />
      </View>
    </SafeAreaProvider>
  );
}

function Shell({ token, onConnect, onSignOut }: { token: string; onConnect: () => void; onSignOut: () => void }) {
  const insets = useSafeAreaInsets();
  const player = usePlayer();
  const [tab, setTab] = useState<Tab>('library');
  const [playerOpen, setPlayerOpen] = useState(false);
  const ending = useEnding();
  const [playerSheet, setPlayerSheet] = useState<PlayerBarSheet | undefined>();

  const [account, setBooks] = useState<TBTorrent[]>([]); // what the debrid account has
  const [locals, setLocals] = useState<TBTorrent[]>([]); // what is on this device
  useEffect(() => onLocalBooks(setLocals), []);
  const books = useMemo(() => (locals.length ? newestFirst([...locals, ...account]) : account), [locals, account]);
  const [loaded, setLoaded] = useState(false); // the account's list has been asked for (or could not be reached)
  const [copyShown, setCopyShown] = useState(false); // the list kept from last time is on screen meanwhile
  const [refreshing, setRefreshing] = useState(false);
  // Why the account's list could not be read. `brief`: the first miss, tried again in a moment before it is mentioned.
  const [listProblem, setListProblem] = useState<{ text: string; brief: boolean } | null>(null);
  const misses = useRef(0);
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [meta, setMeta] = useState<Record<string, BookMeta>>({});
  const [lastBookId, setLastBookId] = useState<number | undefined>();
  const [userScrapers, setUserScrapers] = useState<ScraperDef[]>([]);
  const [disabled, setDisabled] = useState<string[]>([]);
  const [narrators, setNarrators] = useState<string[]>([]);
  const [readElsewhere, setReadElsewhere] = useState<ReadElsewhere[]>([]);
  const [whatsNew, setWhatsNew] = useState<{ version: string; blocks: NoteBlock[] } | null>(null);
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const awaited = useRef(NOT_WAITING); // books just sent to TorBox that the list doesn't show yet
  const mounted = useRef(false);
  const refreshSeq = useRef(0);
  const appliedSeq = useRef(0); // latest fresh TorBox list that was applied
  const corruptChecked = useRef(false);
  const updateChecked = useRef(false);
  const hcReconciled = useRef(false);
  const legacyFinishedChecked = useRef(false);

  const refresh = useCallback(async (quiet = false, reading = readLocal()) => {
    const my = ++refreshSeq.current;
    if (!quiet) setRefreshing(true);
    try {
      const [p, m, s] = await reading;
      const here = await localBooks().catch(() => []);
      if (!mounted.current) return;
      setLocals(here);
      let b: TBTorrent[];
      let usedCache = false;
      let failure = 'Could not load library';
      try {
        b = token ? await listBooks(token) : await cachedBooks();
      } catch (e: any) {
        // Offline: fall back to the books already downloaded on this device rather than showing empty.
        b = await cachedBooks();
        usedCache = true;
        failure = e?.message ?? failure;
      }
      if (!mounted.current) return;
      // An older answer than a fresh TorBox list already applied must not overwrite it; a failed or cached
      // newer answer does not count as applied, so an older good one still lands.
      if (my < appliedSeq.current) return;
      const brief = usedCache && quiet && misses.current === 0;
      misses.current = usedCache ? misses.current + 1 : 0;
      setListProblem(usedCache ? { text: failure, brief } : null);
      const listed = appliedSeq.current > 0; // a real list is on screen, not the one kept from last time
      if (!usedCache) appliedSeq.current = my;
      const sorted = newestFirst(b);
      const all = here.length ? [...here, ...sorted] : sorted;
      // A transient failure while books are already on screen shouldn't replace them with the smaller cache.
      // The list kept from last time does give way to the downloads: offline, those are what can be played.
      const settled = sorted.every(isReady); // one being prepared changes in ways worth drawing
      setBooks((prev) => (usedCache && prev.length && (listed || !b.length) ? prev : settled ? keepSame(prev, sorted) : sorted));
      const places = usedCache ? p : await carryOverProgress(all, m).catch(() => p);
      if (!mounted.current) return;
      if (!usedCache) setSyncLibrary(all);
      if (!usedCache && token) { void saveLibraryCopy(sorted).catch(() => {}); void noteLibrary(sorted).catch(() => {}); void noteReady(sorted).catch(() => {}); }
      setProgress((was) => keepSame(was, places)); setMeta((was) => keepSame(was, m)); setLastBookId(s.lastBookId);
      fillMissingDetails(all, m, setMeta).catch(() => {});
      fillMissingCovers(all, m, setMeta).catch(() => {});
      // Poll while anything is still downloading so it flips to ready on its own.
      if (pollTimer.current) clearTimeout(pollTimer.current);
      // A book that was just added is looked for more often until it shows up.
      if (!usedCache) awaited.current = settleAwaited(awaited.current, b.map((t) => t.hash), Date.now());
      if (brief) pollTimer.current = setTimeout(() => refresh(true), 5000);
      else if (stillWaiting(awaited.current, Date.now())) pollTimer.current = setTimeout(() => refresh(true), ADD_POLL_MS);
      else if (!usedCache && b.some((t) => !isReady(t) && !isStuck(t))) pollTimer.current = setTimeout(() => refresh(true), 15000);
    } catch (e: any) {
      if (mounted.current && !quiet && my >= appliedSeq.current) toast(e.message ?? 'Could not load library', 'err');
    } finally {
      if (mounted.current) {
        setLoaded(true);
        setRefreshing(false);
      }
    }
  }, [token]);

  useEffect(() => {
    mounted.current = true;
    // What was there last time is shown at once; the real list replaces it when it comes.
    const reading = readLocal(); // once for both
    void Promise.all([loadLibraryCopy(), reading]).then(([b, [p, m, s]]) => {
      if (!mounted.current || appliedSeq.current > 0 || !b.length) return;
      setSyncLibrary(b, false);
      setBooks((prev) => (prev.length ? prev : b)); setProgress(p); setMeta(m); setLastBookId(s.lastBookId);
      setCopyShown(true);
    }).catch(() => {});
    refresh(true, reading);
    const sources = takePersonalSources().catch(() => {}).then(migrateRemoteBuiltins);
    Promise.all([sources, loadDisabled(), loadFavNarrators(), loadReadElsewhere(), loadHomePermits()]).then(([s, d, n, r, home]) => {
      setHomePermits(home);
      // An import from before a source became built-in would otherwise show up twice.
      if (!mounted.current) return;
      setUserScrapers(s.filter((u) => !BUILTIN_SCRAPERS.some((b) => b.id === u.id)));
      setDisabled(d);
      setNarrators(n);
      setReadElsewhere(r);
    });
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') { refresh(true); void syncNow(); } });
    return () => { mounted.current = false; sub.remove(); if (pollTimer.current) clearTimeout(pollTimer.current); };
  }, [refresh]);

  // Once the first load is done, warn about any stored value that could not be read (a copy was kept).
  useEffect(() => {
    if (!loaded || corruptChecked.current) return;
    corruptChecked.current = true;
    const keys = takeCorruptKeys();
    if (!keys.length) return;
    const names = keys.map((k) => CORRUPT_LABELS[k] ?? k).join(', ');
    toast(`Some saved data couldn’t be read and was reset (${names}). A copy was kept.`, 'err');
  }, [loaded]);

  // Once per start, quietly look for a newer release and offer it (unless the user already said Later).
  // First, a version that has not run here shows its release notes once; when it does, the update
  // prompt waits for the next start so the two never appear together.
  const showWhatsNew = async (): Promise<boolean> => {
    const current = currentVersion();
    const action = whatsNewDecision(await loadLastVersion(), current);
    if (action === 'none') return false;
    if (action === 'record') { await saveLastVersion(current); return false; }
    const release = await fetchReleaseNotes(current);
    if (!release) return false; // offline or no tag: leave the stored version so it is tried again
    const blocks = notesToBlocks(release.notes);
    await saveLastVersion(current);
    if (!blocks.length) return false;
    setWhatsNew({ version: current, blocks });
    return true;
  };

  useEffect(() => {
    if (!loaded || updateChecked.current) return;
    updateChecked.current = true;
    clearInstalledUpdates();
    void (async () => {
      if (await showWhatsNew()) return;
      try {
        if (!shouldAutoCheck(await loadUpdateCheckedAt(), Date.now())) return;
        const { release, newer } = await checkForUpdate();
        await saveUpdateCheckedAt(Date.now());
        if (!newer) return;
        setKnownUpdate(release);
        if ((await loadDismissedUpdate()) === release.version) return;
        const body = `${summary(release.notes, 6)}\nYou have ${currentVersion()}.`;
        if (await confirmAction(`Earmark ${release.version} is available`, body, updatesInApp() ? 'Update' : 'Download')) {
          if (startUpdate(release)) toast('Downloading the update…'); // the install module reports any failure
        } else await saveDismissedUpdate(release.version);
      } catch { /* a failed check is silent */ }
    })();
  }, [loaded]);

  // The book on the Continue card is the likeliest tap, then the others in progress: their links are made ready, so
  // they start sooner. Only the first with other services, which may count or list every link that is made.
  const nothingOpen = !player.book;
  useEffect(() => {
    if (!nothingOpen || !token) return;
    for (const b of likelyBooks(books.filter(isReady), progress, lastBookId, isTorbox(token) ? 4 : 1)) {
      const files = chapterList(b), p = progress[b.id];
      const at = p && !p.finished ? placeIndex(files.map((f) => f.id), p) : 0;
      const file = files[Math.max(0, at)];
      if (file && !localUriFor(b.hash, file.id)) streamLinks.warm(token, b.id, file.id);
    }
  }, [books, lastBookId, nothingOpen, token]);

  // Offline downloads are device-local; load the queue once the token is known.
  useEffect(() => { void initDownloads(token); }, [token]);

  // Read-alongs building on the server: check on launch and whenever the app comes back.
  useEffect(() => {
    const check = () => { reconcilePendingJobs().catch(() => {}); };
    check();
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') check(); });
    return () => sub.remove();
  }, []);

  // Sync on first library load, and refresh the on-screen data whenever a sync cycle changes it.
  useEffect(() => { if (loaded) void syncNow(); }, [loaded]);
  useEffect(() => onSyncApplied(() => {
    void refresh(true);
    loadProgress().then(setProgress);
    loadReadElsewhere().then(setReadElsewhere);
  }), [refresh]);

  // Books of a series download the listener is past get their own place on the Finished shelf.
  useEffect(() => onSeriesShelf(setReadElsewhere), []);
  useEffect(() => { if (loaded) void catchUpSeries(books, meta, progress).catch(() => {}); }, [loaded, books, meta, progress]);

  // Once per app start, record each library book's torrent id and a missing title on its meta (so
  // listening stats can still name it after the torrent leaves TorBox), and give books finished
  // before finish dates existed a legacy `finished` flag (and a title/author if missing), so their
  // shelf row survives too. One write for both passes, and only when something actually changes.
  useEffect(() => {
    if (!loaded || legacyFinishedChecked.current) return;
    legacyFinishedChecked.current = true;
    const patch: Record<string, BookMeta> = {};
    for (const b of books) {
      const hash = b.hash?.toLowerCase();
      if (!hash) continue;
      const base = patch[hash] ?? meta[hash];
      const ids = Array.isArray(base?.torrentIds) ? base!.torrentIds! : [];
      const needsId = !ids.includes(b.id);
      // The torrent's name is kept in its own field: `title` is for the book's real one.
      const needsName = !base?.torrentName && !isBareHash(b.name, hash);
      const needsLegacyFinish = !!progress[b.id]?.finished
        && !(typeof base?.finishedAt === 'number' && base.finishedAt > 0)
        && base?.finished !== true;
      if (!needsId && !needsName && !needsLegacyFinish) continue;
      let next: BookMeta = { ...(base ?? {}) };
      if (needsLegacyFinish) next = fillOnlyMissing(base, parsedDetails(b.name));
      if (needsName) next = { ...next, torrentName: b.name };
      if (needsId) next = { ...next, torrentIds: [...ids, b.id] };
      if (needsLegacyFinish) next = { ...next, finished: true };
      patch[hash] = next;
    }
    if (!Object.keys(patch).length) return;
    void saveMetaMany(patch).then(setMeta).catch(() => {});
  }, [loaded]);

  // One-time Hardcover catch-up for books already finished locally: after the first library and
  // progress load, quietly push their links to Read one at a time (if a token is set).
  useEffect(() => {
    if (!loaded || hcReconciled.current) return;
    hcReconciled.current = true;
    void (async () => {
      if (!(await getHcToken())) return;
      await reconcileFinished(progress);
    })().catch(() => {});
  }, [loaded, progress]);

  // The one-time estimate of listening done before tracking. It waits for sync to be identified and
  // for the first cycle to finish (so a snapshot from another device has had the chance to arrive),
  // unless sync is off, then builds once and freezes. A failure or an unavailable length is retried
  // on the next launch.
  const [estimateReady, setEstimateReady] = useState(false);
  const syncIdentified = useRef(false);
  useEffect(() => {
    let alive = true;
    // ignore the immediate callback until sync has actually read the stored token, so a not-yet-read
    // token is not mistaken for "sync is off" and a snapshot is built too early.
    const evaluate = (s: { connected: boolean; lastSyncAt: number }) => {
      if (!syncIdentified.current) return;
      if (!s.connected || s.lastSyncAt > 0) setEstimateReady(true);
    };
    const off = subscribeSyncStatus(evaluate);
    // Shell's effects run before App's, so make sure sync has read the stored token before deciding.
    void initSync().then(() => { if (!alive) return; syncIdentified.current = true; evaluate(getSyncStatus()); }, () => {}); // unknown: the estimate waits for the next start
    return () => { alive = false; off(); };
  }, []);
  const estimateTried = useRef(false);
  useEffect(() => {
    if (!loaded || estimateTried.current || !estimateReady || !books.length) return;
    estimateTried.current = true;
    void maybeCreateListeningEstimate(books).catch(() => { estimateTried.current = false; });
  }, [loaded, estimateReady, books]);

  // Progress changes while listening; re-read it when returning to the library.
  useEffect(() => { if (tab === 'library' && !playerOpen) loadProgress().then((p) => setProgress((was) => keepSame(was, p))); }, [tab, playerOpen]);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (tab !== 'library') { setTab('library'); return true; }
      return false;
    });
    return () => sub.remove();
  }, [tab]);

  // TorBox's list can lag an add by a few seconds; without a second look the new book wouldn't appear.
  const refreshAfterAdd = useCallback((hash?: string) => { 
    awaited.current = awaitAdded(awaited.current, hash, Date.now());
    // Watched before the list is read, or a book that is there at once would be noted as new after it was seen.
    void (hash ? watchForReady(hash) : Promise.resolve()).catch(() => {}).then(() => { void askToNotify(); return refresh(true); });
  }, [refresh]);
  // Stable identities for the screen callbacks: a memoised Library card is skipped when only unrelated
  // Shell state changes.
  const openPlayer = useCallback(() => { setPlayerSheet(undefined); setPlayerOpen(true); }, []);
  const doRefresh = useCallback(() => { refresh(); void rescanLocal().then(() => refresh(true)).catch(() => {}); }, [refresh]);
  const localAdded = useCallback(() => { void refresh(true); }, [refresh]);
  // Discover asks what is still in the library. The text keeps the set the same through refreshes that change nothing.
  const hashText = books.map((b) => b.hash?.toLowerCase()).filter(Boolean).sort().join(' ');
  const inLibrary = useMemo(() => new Set(hashText.split(' ').filter(Boolean)), [hashText]);
  const goDiscover = useCallback(() => setTab('search'), []);
  const [settingsJump, setSettingsJump] = useState<SettingsJump | null>(null);
  const goSources = useCallback((to: SettingsJump['to'] = 'Sources') => { setSettingsJump({ to }); setTab('sources'); }, []);
  // A saved book tapped in the Library opens its details in Discover; closing them comes back here.
  const [savedRequest, setSavedRequest] = useState<{ book: CatalogBook; n: number } | null>(null);
  const openSaved = useCallback((book: CatalogBook) => { setSavedRequest({ book, n: Date.now() }); setTab('search'); }, []);
  const clearSavedRequest = useCallback(() => setSavedRequest(null), []);
  const goLibrary = useCallback(() => { setSavedRequest(null); setTab('library'); }, []);

  // The per-book numbers, done once per change of the underlying data so history and the import
  // match set share the same work rather than each mapping the books again.
  const metrics = useMemo(() => {
    const map = new Map<number, BookMetrics>();
    for (const b of books) map.set(b.id, bookMetrics({ book: b, progress: progress[b.id], meta: meta[b.hash?.toLowerCase()] ?? {} }));
    return map;
  }, [books, meta, progress]);

  // What the listener has listened to (and how they rated it), for personal recommendations: books
  // in progress or finished in the library, finished books that left TorBox, and books read elsewhere.
  const history = useMemo<HistoryItem[]>(() => tasteHistory({
    library: books.map((b) => {
      const f = metrics.get(b.id)!;
      const status: 'finished' | 'listening' | 'not started' = f.fraction >= 1 ? 'finished' : f.fraction > 0 ? 'listening' : 'not started';
      return { hash: b.hash, title: f.title, author: f.author, status, percent: f.fraction * 100 };
    }),
    meta,
    readElsewhere,
  }), [books, metrics, meta, readElsewhere]);

  // Everything the listener already knows (any library status, finished-gone books and read-elsewhere
  // entries), so "Surprise me" never suggests a book they have read or are listening to.
  const knownBooks = useMemo<KnownBook[]>(() => {
    const library = books.map((b) => {
      const f = metrics.get(b.id)!;
      return { title: f.title, author: f.author };
    });
    const gone = finishedGoneBooks(meta, books.map((b) => b.hash ?? ''), [])
      .map((g) => ({ title: g.meta.title ?? '', author: g.meta.author }))
      .filter((b) => !!b.title.trim());
    const elsewhere = readElsewhere.map((e) => ({ title: e.title, author: e.author }));
    return [...library, ...gone, ...elsewhere];
  }, [books, metrics, meta, readElsewhere]);

  // The books an import can match against: the same finished books the shelf shows, with the date and
  // rating it would fill only where they are blank.
  const library = useMemo<LibraryBook[]>(() => books.filter(isReady).map((b) => {
    const m = meta[b.hash?.toLowerCase()] ?? {};
    const f = metrics.get(b.id)!;
    return {
      hash: b.hash,
      title: f.title,
      author: f.author,
      finished: f.finished,
      rating: m.rating,
      finishedAt: bookFinishedAt(m, progress[b.id]),
    };
  }), [books, meta, progress, metrics]);

  const { wide } = useLayout();
  // The page of a finished book, over the player when that is open (a window can only be opened from the one on top).
  const playerShown = playerOpen && !!player.book;
  const endingPage = ending?.kind === 'book' && loaded ? (
    <EndingPage key={ending.at} ending={ending} library={books} metaOf={(b) => meta[b.hash?.toLowerCase() ?? ''] ?? {}} onPlaying={openPlayer} onMeta={setMeta} onLibrary={() => { setPlayerOpen(false); setTab('library'); }}
      onStart={(b) => { void player.open(b, meta[b.hash?.toLowerCase() ?? ''] ?? {}, { autoplay: true }); openPlayer(); }}
      onSaved={(b) => { setPlayerOpen(false); openSaved(b); }} />
  ) : null;
  useEffect(() => { void restoreEnding().catch(() => {}); }, []);
  useEffect(() => { // finishing changes the shelves; the player's saves need a moment to land
    const id = setTimeout(() => { loadProgress().then(setProgress); loadMeta().then(setMeta); }, 800);
    return () => clearTimeout(id);
  }, [ending]);

  const [addRequest, setAddRequest] = useState(0); // bumped to ask the library to open its "add a book" sheet
  const clearAddRequest = useCallback((handled: number) => setAddRequest((cur) => (cur === handled ? 0 : cur)), []);
  useEffect(applyDesktopStyles, []);

  // Desktop keyboard: space plays and pauses, the arrows skip. Typing in a field is left alone, and so is an open sheet.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKey = (e: any) => {
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName ?? '') || e.target?.isContentEditable || e.ctrlKey || e.metaKey || e.altKey || !playbackKeysFree()) return;
      if (e.code === 'Space') { e.preventDefault(); player.toggle(); }
      else if (e.code === 'ArrowLeft') player.skip(-player.skipBack);
      else if (e.code === 'ArrowRight') player.skip(player.skipForward);
    };
    (globalThis as any).addEventListener?.('keydown', onKey);
    return () => (globalThis as any).removeEventListener?.('keydown', onKey);
  }, [player.toggle, player.skip, player.skipBack, player.skipForward]);

  const builtins = BUILTIN_SCRAPERS;
  const enabledScrapers = useMemo(() => [...builtins, ...userScrapers].filter((s) => !disabled.includes(s.id)), [userScrapers, disabled]);
  const changeNarrators = useCallback((l: string[]) => { setNarrators(l); saveFavNarrators(l).catch(saveFailed); }, []);
  const changeScrapers = useCallback((s: ScraperDef[]) => { setUserScrapers(s); saveUserScrapers(s).catch(saveFailed); }, []);
  const changeDisabled = useCallback((d: string[]) => { setDisabled(d); saveDisabled(d).catch(saveFailed); }, []);
  const imported = useCallback(() => { void refresh(true); }, [refresh]);
  const leave = useRef(onSignOut);
  leave.current = onSignOut;
  const signOut = useCallback(() => { player.stop(); leave.current(); }, [player.stop]);
  // Discover and Settings are made a moment after the Library is up, so they do not hold it back, or at the first tap.
  const [early, setEarly] = useState(0);
  const up = loaded || copyShown;
  useEffect(() => {
    if (!up || early > 1) return;
    const id = setTimeout(() => setEarly((n) => n + 1), early ? 800 : 2000);
    return () => clearTimeout(id);
  }, [up, early]);
  const miniH = player.book ? 72 : 0;
  // On desktop the navigation and player bar sit beside and below the screens, not on top of them.
  // A festive theme's trees stand above the bottom bars, so the screens leave room for them too.
  const festive = isFestive();
  const bottomPad = (wide ? 0 : TAB_BAR_HEIGHT + insets.bottom + miniH) + (festive ? TREES_H : 0);

  // Any press shows the listener is awake, which bedtime mode remembers. On a phone the player's own Modal
  // reports its touches itself; in a browser window one listener hears them all.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const w = globalThis as any;
    const onPress = () => player.touch();
    w.addEventListener?.('pointerdown', onPress, true);
    w.addEventListener?.('keydown', onPress, true);
    return () => { w.removeEventListener?.('pointerdown', onPress, true); w.removeEventListener?.('keydown', onPress, true); };
  }, [player.touch]);

  // A new theme redraws everything below Shell (its state, the library and the open tab, stays), because
  // memoised cards would not redraw by themselves. The player's state lives above, in PlayerProvider.
  const themeKey = useThemeVersion();

  // A backup a day, if that is on: a little after the start, when the app comes back, and hourly for a window left open.
  useEffect(() => {
    let told = false;
    const run = () => { void runAutoBackup().then((s) => {
      if (told || !backupsStopped(s, Date.now())) return;
      told = true;
      toast('Automatic backups have stopped working. See Settings → Backup.', 'err');
    }); };
    const first = setTimeout(run, 20_000), hourly = setInterval(run, 3_600_000);
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') run(); });
    return () => { clearTimeout(first); clearInterval(hourly); sub.remove(); };
  }, []);

  return (
    <View key={themeKey} ref={appPage} collapsable={false} style={{ flex: 1, backgroundColor: C.bg }} onTouchStart={player.touch}>
     <View style={{ flex: 1, flexDirection: 'row' }}>
      {wide ? <Sidebar tab={tab} onChange={setTab} onAdd={() => { setTab('library'); setAddRequest((n) => n + 1); }} /> : null}
      <View style={{ flex: 1, paddingHorizontal: wide ? DESKTOP_GUTTER : 0 }}>
      <TabPane active={tab === 'library'}>
        <LibraryScreen token={token} books={books} progress={progress} meta={meta} readElsewhere={readElsewhere} refreshing={refreshing} loaded={loaded || copyShown} problem={listProblem}
          lastBookId={lastBookId} addRequest={addRequest} onAddRequestHandled={clearAddRequest} bottomPad={bottomPad} refresh={doRefresh} onAdded={refreshAfterAdd} onLocal={localAdded} onConnect={onConnect} onOpen={openPlayer} onMeta={setMeta} onProgress={setProgress} onReadElsewhere={setReadElsewhere} goDiscover={goDiscover} known={knownBooks} onOpenSaved={openSaved} />
      </TabPane>
      <TabPane active={tab === 'search'} ready={early > 0}>
        <DiscoverScreen token={token} inLibrary={inLibrary} history={history} known={knownBooks} scrapers={enabledScrapers} bottomPad={bottomPad} active={tab === 'search'} onAdded={refreshAfterAdd} goSources={goSources}
          narrators={narrators} onNarrators={changeNarrators}
          readElsewhere={readElsewhere} onReadElsewhere={setReadElsewhere} openRequest={savedRequest} onRequestClosed={goLibrary} onRequestCleared={clearSavedRequest} />
      </TabPane>
      <TabPane active={tab === 'sources'} ready={early > 1}>
        <SettingsScreen jump={settingsJump} builtins={builtins} userScrapers={userScrapers} disabled={disabled} bottomPad={bottomPad}
          narrators={narrators}
          library={library} books={books} meta={meta} readElsewhere={readElsewhere}
          onNarrators={changeNarrators}
          onScrapers={changeScrapers}
          onDisabled={changeDisabled}
          onReadElsewhere={setReadElsewhere}
          onImported={imported}
          onPlay={openPlayer}
          onSignOut={signOut} onConnect={onConnect} />
      </TabPane>

      </View>
     </View>

      {wide && festive ? <TreeLine style={{ position: 'absolute', left: 0, right: 0, bottom: player.book ? PLAYER_BAR_HEIGHT : 0 }} /> : null}
      {wide ? <PlayerBar onOpen={(sheet) => { setPlayerSheet(sheet); setPlayerOpen(true); }} /> : (
        <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
          {festive ? <TreeLine /> : null}
          <MiniPlayer onOpen={() => { setPlayerSheet(undefined); setPlayerOpen(true); }} />
          <TabBar tab={tab} onChange={setTab} />
        </View>
      )}

      {festive ? <Snowfall /> : null}
      {playerShown ? null : endingPage}
      <PlayerScreen ending={endingPage} visible={playerShown} openSheet={playerSheet} onSheetOpened={() => setPlayerSheet(undefined)}
        onClose={() => { setPlayerOpen(false); setPlayerSheet(undefined); }} onMeta={setMeta} />

      <Sheet visible={!!whatsNew} onClose={() => setWhatsNew(null)} title={`What's new in ${whatsNew?.version ?? ''}`}>
        <ScrollView style={{ paddingHorizontal: 20 }} contentContainerStyle={{ gap: 10, paddingBottom: 12 }}>
          {(whatsNew?.blocks ?? []).map((b, i) => b.kind === 'label' ? (
            <Text key={i} style={[T.label, { color: C.accent, marginTop: 4 }]}>{b.text}</Text>
          ) : b.kind === 'bullet' ? (
            <View key={i} style={{ flexDirection: 'row', gap: 8 }}>
              <Text style={[T.body, { color: C.faint }]}>•</Text>
              <Text style={[T.body, { flex: 1 }]}>
                {b.lead ? <Text style={{ color: C.text, fontWeight: '700' }}>{b.lead}</Text> : null}{b.lead && b.text ? ' ' : ''}{b.text}
              </Text>
            </View>
          ) : (
            <Text key={i} style={T.body}>{b.text}</Text>
          ))}
          <Button label="Done" onPress={() => setWhatsNew(null)} />
        </ScrollView>
      </Sheet>
    </View>
  );
}

/**
 * One tab's screen; the one being switched to fades and rises into place. Once made it stays, and while hidden it keeps
 * what it last showed: it is brought up to date when it is opened, not on every change behind the other tab.
 */
function TabPane({ active, ready = true, children }: { active: boolean; ready?: boolean; children: React.ReactNode }) {
  const wasActive = useRef(false);
  const kept = useRef<React.ReactNode>(null);
  if (active || wasActive.current || (ready && kept.current === null)) kept.current = children;
  wasActive.current = active;
  const v = useRef(new Animated.Value(active ? 1 : 0)).current;
  useEffect(() => {
    if (!active) return;
    v.setValue(0);
    Animated.timing(v, { toValue: 1, duration: 160, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [active]);
  return (
    <Animated.View style={{ flex: 1, display: active ? 'flex' : 'none', opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }] }}>
      {kept.current}
    </Animated.View>
  );
}
