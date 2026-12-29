import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import { View, Text, RefreshControl, Animated, BackHandler, Platform, ScrollView, StyleSheet, ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, R, T, paletteFor, fmtApprox, bookFont, isDarkTheme, accentWash, onPill } from '../theme';
import { ShelfScroll } from '../components/ShelfScroll';
import { Tap, Cover, Bar, Sheet, Lingering, Empty, Button, MenuGroup, IconButton, toast, saveFailed, FadeIn, Pop, Skeleton, HeroHeader, StickyBar, useScrollY, confirmAction, Input, AudioBadges, haptic } from '../components/ui';
import { TBTorrent, isReady, isStuck, chapterList, magnetForHash, prepStatus } from '../torbox';
import { useHasAiKey } from '../use-ai-key';
import { Progress, BookMeta, bookFraction, loadHiddenBooks, hideBook, saveMeta, fillMissingMeta, loadMeta, loadProgress, saveProgress, editReadElsewhere, addReadElsewhere, removeReadElsewhere, loadWishlist, loadSetAside, setBookAside, loadPurchased, setPurchased, mayRemove, loadKindleGist } from '../storage';
import { remainingBookSeconds } from '../book-math';
import { onSyncApplied, syncAfterProgress } from '../sync';
import { onLocalChange } from '../sync/events';
import { savedNotStarted, sameSaved } from '../saved-books';
import type { CatalogBook } from '../catalog';
import type { KnownBook } from '../recommend';
import { formatBytes } from '../scrapers/template';
import { useNowPlayingId, usePlayback, usePlayer, usePlayerActions } from '../player/PlayerContext';
import { CoverPicker } from '../components/CoverPicker';
import { DetailsEditor } from '../components/DetailsEditor';
import { QuizSheet } from '../components/QuizSheet';
import { ClipMemoryCard } from '../components/ClipMemoryCard';
import { ClipsSheet } from '../components/ClipsSheet';
import { CoverBackdrop } from '../components/CoverBackdrop';
import type { ShelfBook } from '../quiz-source';
import { chapterLabel, displayAuthor, displayTitle, isBareHash, magnetDisplayName, parsedDetails } from '../book-name';
import { useLayout, isTV } from '../layout';
import { torrentToMagnet } from '../scrapers/bencode';
import { getDownloads, subscribeDownloads, removeDownload } from '../downloads';
import { epubToSend, sendToKindle } from '../kindle/send';
import { canSaveFiles, removableCopy, saveBookFiles, savedText } from '../save-files';
import { isComplete, type DownloadBook, type Downloads } from '../downloads/state';
import { DownloadControls, downloadStatus, hasDownloadControls } from '../components/DownloadControls';
import { DownloadsSheet } from '../components/DownloadsSheet';
import { matchesLibrarySearch } from '../library-search';
import { bookFinishedAt, entryFinishedAt, finishedGoneBooks, formatFinishedDate, ratingAfterTap, shelfGroups } from '../shelf';
import { syncRating, syncFinished, getLink } from '../hardcover';
import { hasRange } from '../hardcover-math';
import { MarkReadSheet, type FinishDateEdit, type MarkReadBook } from '../components/MarkReadSheet';
import { bookSeries } from '../series-shelf';
import { updateBookMetrics, cardRows, finishedRows, type BookMetrics, type BookMetricsState } from '../library-rows';
import { SHELF_NAMES, sortShelves, torboxLine, type ShelfKey } from '../library-shelves';
import { useEscape } from '../escape';
import { finishedPlace, reopenedPlace } from '../finish-place';
import { NEAR_END } from '../ending';
import type { ReadElsewhere } from '../reading-history';
import { StatsButton } from '../components/ListeningGoal';
import { ListeningStatsSheet } from './ListeningStats';
import { YearReviewScreen } from './YearReview';
import { reviewSeason, reviewYear } from '../year-review';
import { Stars, StarsShown } from '../components/Stars';
import { isPurchased, type Purchased } from '../purchased';
import { isSetAside, type SetAside } from '../set-aside';
import { addLocal, canAddLocal, removeLocal } from '../local-books-source';
import { addMagnet, debridName, hasAccount, notInLibrary, deleteTorrent, reannounceTorrent } from '../debrid';

/** A shelf opened to fill the screen, or the books hidden from the library. Null is the page with all the shelves. */
type OpenShelf = ShelfKey | 'hidden' | null;

/** Covers in a shelf that scrolls sideways; the tile after them opens the rest. */
const SHELF_MAX = 15;

// On a TV the card's focus ring is a 3px border drawn inside it; without inner padding it lies on
// top of the title's first letters ("arry Potter"). The cover shrinks by the same amount so the cell
// keeps its width and the grid does not reflow.
const CARD_PAD = 4;

/** Secondary text on the Continue listening card, whose background can be any cover's colours. */
/** Text on the Continue card's blurred cover: light on a dark theme's dark veil, the theme's grey on a light one. */
const onCover = () => (isDarkTheme() ? 'rgba(255,255,255,0.78)' : C.sub);

type FinishedItem =
  | { kind: 'book'; book: TBTorrent; finishedAt?: number }
  | { kind: 'gone'; hash: string; meta: BookMeta; finishedAt?: number }
  | { kind: 'elsewhere'; entry: ReadElsewhere; finishedAt?: number };

/** A book in a grid: one in TorBox, or one saved in Discover that is still to be added. */
type GridItem =
  | { kind: 'ready'; id: string; book: TBTorrent }
  | { kind: 'saved'; id: string; book: CatalogBook };

/** One row of the virtualised list: a shelf of covers, a heading, a row of grid cards, or one finished book. */
type Row =
  | { kind: 'shelf'; key: string; shelf: ShelfKey; count: number; items: (GridItem | FinishedItem)[] }
  | { kind: 'blank'; key: string; shelf: ShelfKey }
  | { kind: 'heading'; key: string; label: string }
  | { kind: 'cards'; key: string; books: GridItem[] }
  | { kind: 'item'; key: string; index: number; item: FinishedItem };

const finishedKey = (item: FinishedItem) =>
  item.kind === 'book' ? `b${item.book.id}` : item.kind === 'gone' ? `g${item.hash}` : item.entry.id;

const rowKey = (row: { key: string }) => row.key;

function LibraryScreenView(props: {
  token: string;
  books: TBTorrent[];
  progress: Record<string, Progress>;
  meta: Record<string, BookMeta>;
  readElsewhere: ReadElsewhere[];
  refreshing: boolean;
  loaded: boolean;
  problem: { text: string; brief: boolean } | null; // why the account's list could not be read, if it could not
  lastBookId?: number;
  addRequest?: number; // changes when something outside the screen asks for the add sheet
  onAddRequestHandled?: (request: number) => void; // clears the request once the sheet has opened
  bottomPad: number;
  refresh: () => void;
  onAdded: (hash?: string) => void; // a book was just sent to TorBox: look for it until it is listed
  onLocal: () => void; // books on this device were added
  onConnect: () => void; // asks for a debrid account
  onOpen: (b: TBTorrent) => void;
  onMeta: (all: Record<string, BookMeta>) => void;
  onProgress: (all: Record<string, Progress>) => void;
  onReadElsewhere: (list: ReadElsewhere[]) => void;
  goDiscover: () => void;
  known: KnownBook[]; // every book already in the library, finished or read elsewhere
  onOpenSaved: (b: CatalogBook) => void; // shows a saved book's details
}) {
  const { progress, meta, refreshing, refresh, onOpen } = props;
  const insets = useSafeAreaInsets();
  const { wide, contentWidth } = useLayout();
  const player = usePlayerActions();
  const nowPlayingId = useNowPlayingId();
  // Offline downloads for this device. On the desktop/web build nothing is ever recorded, so the
  // indicators and menu entries below stay hidden.
  const [downloads, setDownloads] = useState<Downloads>(() => getDownloads());
  useEffect(() => subscribeDownloads(setDownloads), []);
  const [open, setOpen] = useState<OpenShelf>(null);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const { y, onScroll } = useScrollY();
  // Opening or leaving a shelf starts a fresh list at the top, and the title bar has to hear about it.
  // Coming back, a remote lands on the shelf it left.
  const lastOpen = useRef<OpenShelf>(null);
  const goTo = useCallback((next: OpenShelf) => { if (next) lastOpen.current = next; y.setValue(0); setQuery(''); setSearching(false); setOpen(next); }, [y]);
  const goHome = useCallback(() => goTo(null), [goTo]);
  useEscape(goHome, open !== null, true);
  useEffect(() => {
    if (open === null) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { goHome(); return true; });
    return () => sub.remove();
  }, [open, goHome]);
  const [addOpen, setAddOpen] = useState(false);
  useEffect(() => {
    if (!props.addRequest) return;
    setAddOpen(true);
    props.onAddRequestHandled?.(props.addRequest);
  }, [props.addRequest]);
  const [menu, setMenu] = useState<TBTorrent | null>(null);
  const [kindleOn, setKindleOn] = useState(false);
  useEffect(() => { if (menu) void loadKindleGist().then((id) => setKindleOn(!!id)).catch(() => {}); }, [menu]);
  const [elsewhereMenu, setElsewhereMenu] = useState<ReadElsewhere | null>(null);
  // The finished book outside TorBox whose cover is being changed: a synced meta record or a shelf entry.
  const [shelfCoverFor, setShelfCoverFor] = useState<{ hash: string; meta: BookMeta } | ReadElsewhere | null>(null);
  const [goneMenu, setGoneMenu] = useState<{ hash: string; meta: BookMeta } | null>(null);
  const aiOn = useHasAiKey();
  const [coverFor, setCoverFor] = useState<TBTorrent | null>(null);
  const [editFor, setEditFor] = useState<TBTorrent | null>(null);
  const [quizFor, setQuizFor] = useState<TBTorrent | null>(null);
  const [shelfQuizFor, setShelfQuizFor] = useState<ShelfBook | null>(null);
  const [showTorbox, setShowTorbox] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [clipsOpen, setClipsOpen] = useState(false);
  const [downloadListOpen, setDownloadListOpen] = useState(false);
  const [yearOpen, setYearOpen] = useState<number | null>(null);
  // Books being removed. TorBox can keep listing one for a few seconds after confirming the delete.
  const [removing, setRemoving] = useState<number[]>([]);
  const books = useMemo(() => props.books.filter((b) => !removing.includes(b.id)), [props.books, removing]);

  // Books moved out of the main library. They stay in TorBox and are listed under Hidden books in the page's menu.
  const [hiddenHashes, setHiddenHashes] = useState<string[]>([]);
  useEffect(() => { loadHiddenBooks().then(setHiddenHashes); }, []);
  // A sync from another device may have hidden or unhidden books.
  useEffect(() => onSyncApplied(() => { loadHiddenBooks().then(setHiddenHashes); }), []);
  // Books saved from Discover. Saving one there counts as a local change; another device's arrives with a sync.
  const [saved, setSaved] = useState<CatalogBook[]>([]);
  useEffect(() => {
    const load = () => { loadWishlist().then((next) => setSaved((prev) => (sameSaved(prev, next) ? prev : next))); };
    load();
    const offs = [onLocalChange(load), onSyncApplied(load)];
    return () => offs.forEach((off) => off());
  }, []);
  // Started books put back under Want to listen, here or on another device.
  const [setAside, setSetAside] = useState<SetAside>({});
  const [bought, setBought] = useState<Purchased>({});
  useEffect(() => {
    const load = () => { void loadSetAside().then(setSetAside); void loadPurchased().then(setBought); };
    load();
    return onSyncApplied(load);
  }, []);
  const isBought = (b: TBTorrent) => isPurchased(bought, b.hash);
  const aside = useCallback((b: TBTorrent) => isSetAside(setAside[b.hash?.toLowerCase() ?? ''], progress[b.id]), [setAside, progress]);
  const isHidden = useCallback((b: TBTorrent) => hiddenHashes.includes(b.hash?.toLowerCase()), [hiddenHashes]);
  const setBookHidden = (b: TBTorrent, hide: boolean) => {
    const hash = b.hash?.toLowerCase();
    if (!hash) return;
    setHiddenHashes((all) => (hide ? [...all.filter((h) => h !== hash), hash] : all.filter((h) => h !== hash)));
    void hideBook(hash, hide).then(setHiddenHashes);
  };
  const shelf = useMemo(() => books.filter((b) => !isHidden(b)), [books, isHidden]);
  const hiddenBooks = useMemo(() => books.filter(isHidden), [books, isHidden]);

  /** Says so and answers false for a purchased book. Every removal from the account asks first. */
  const removable = async (b: TBTorrent): Promise<boolean> => {
    if (!b.hash) return true;
    try {
      if (await mayRemove(b.hash)) return true;
      toast(`“${titleOf(b)}” is marked as purchased, so it stays in ${debridName()}`, 'err');
      void loadPurchased().then(setBought);
    } catch (e: any) { toast(e?.message ?? 'Couldn’t check whether this book is purchased', 'err'); }
    return false;
  };

  const markPurchased = async (b: TBTorrent, on: boolean) => {
    if (!on && !(await confirmAction('Take off the purchased mark?', `“${titleOf(b)}” can then be removed from ${debridName()} again. Nothing is removed now.`, 'Take off'))) return;
    await setPurchased(b.hash, on);
    setBought(await loadPurchased());
    toast(on ? `Marked as purchased. It can’t be removed from ${debridName()} in Earmark` : 'No longer marked as purchased');
  };

  const remove = async (b: TBTorrent) => {
    if (!(await removable(b))) return;
    const unhide = () => setRemoving((h) => h.filter((id) => id !== b.id));
    if (nowPlayingId === b.id) player.stop();
    setRemoving((h) => [...h, b.id]);
    try {
      await deleteTorrent(props.token, b.id);
      toast('Removed');
      refresh();
      setTimeout(refresh, 6000);
      setTimeout(unhide, 20000); // if TorBox somehow still has it by then, show it again
    } catch (e: any) {
      unhide();
      console.warn(`Remove failed for torrent ${b.id} (${b.download_state}):`, e?.message ?? e);
      // Don't leave a book TorBox won't delete sitting on the shelf: put it in Hidden instead.
      if (!isHidden(b) && b.hash) {
        setBookHidden(b, true);
        toast(`${debridName()} wouldn’t delete it, so it’s been moved to Hidden`, 'err');
      } else {
        toast(`Couldn’t remove: ${e?.message ?? 'unknown error'}`, 'err');
      }
      refresh();
    }
  };

  const saveFiles = async (b: TBTorrent) => {
    try {
      const saved = await saveBookFiles(b, m(b), (folder) => toast(`Saving “${folder}”…`));
      if (!saved) return;
      toast(savedText(saved), saved.epubError ? 'err' : undefined);
      const bytes = await removableCopy(b.hash);
      if (!bytes) return;
      // The dialog covers the toast, so it says again what was saved.
      const remove = await confirmAction(`Free up ${formatBytes(bytes)}?`,
        `${savedText(saved)}.\n\nEarmark still has its own copy of “${titleOf(b)}”. Without it the book streams from ${debridName()} and needs a connection. The saved files stay where they are.`,
        'Remove copy', 'Keep both');
      if (!remove) return;
      await removeDownload(b.hash);
      toast(`Earmark’s copy removed, ${formatBytes(bytes)} freed`);
    } catch (e: any) { toast(e?.message ?? 'Could not save the files', 'err'); }
  };

  const toKindle = async (b: TBTorrent) => {
    try {
      const epub = await epubToSend(b, m(b));
      if (!epub.sure && !(await confirmAction('Is this the right EPUB?', `This book has no read-along, so the EPUB was picked by its name:\n\n${epub.name}`, 'Send to Kindle'))) return;
      toast(`Sending “${titleOf(b)}”…`);
      await sendToKindle(b, m(b), epub);
      toast('Ready. Open KOReader with Wi-Fi on, and the Kindle offers to download it');
    } catch (e: any) { toast(e?.message ?? 'Could not send the book', 'err'); }
  };

  // Progress needs the same explicit sync nudge the player uses when it pauses or finishes, since saving
  // alone does not emit a change.
  const setFinished = async (b: TBTorrent, finished: boolean) => {
    const ids = chapterList(b).map((f) => f.id);
    const prev = progress[b.id];
    const p: Progress = finished ? finishedPlace(prev, ids, Date.now()) : reopenedPlace(prev, ids, Date.now());
    await saveProgress(b.id, p);
    props.onProgress({ ...progress, [b.id]: p });
    if (b.hash) {
      if (finished) {
        await saveMeta(b.hash, { finishedAt: Date.now() });
        props.onMeta(await fillMissingMeta({ [b.hash.toLowerCase()]: parsedDetails(b.name) }));
      } else {
        props.onMeta(await saveMeta(b.hash, { finishedAt: undefined, finished: undefined }));
      }
    }
    syncAfterProgress(true);
    void syncFinished(b.id, finished, b.hash);
    toast(finished ? 'Marked as finished' : 'Marked as not finished');
  };

  // Puts a started book back under Want to listen with its place kept. The player saves the position as it stops, so
  // that comes first: a later save would count as playing it again.
  const putBack = async (b: TBTorrent) => {
    if (!b.hash) return;
    if (nowPlayingId === b.id) player.stop();
    await setBookAside(b.hash, progress[b.id]?.updated ?? 0);
    const [all, next] = await Promise.all([loadProgress(), loadSetAside()]);
    props.onProgress(all);
    setSetAside(next);
    toast('Moved to Want to listen. Your place is kept');
  };

  // Ratings shown but not stored yet. A save that ends meanwhile hands back everything stored, without them.
  const unsavedRatings = useRef(new Map<string, { rating: number | undefined }>());
  const withRatings = (all: Record<string, BookMeta>) => {
    const out = { ...all };
    for (const [hash, r] of unsavedRatings.current) out[hash] = { ...out[hash], ...r };
    return out;
  };
  // A tap on a star sets or clears the book's own rating. The local change is saved and shown at
  // once; a linked Hardcover book is pushed in the background.
  const rate = async (b: TBTorrent, star: number) => {
    if (!b.hash) return;
    const key = b.hash.toLowerCase();
    const before = m(b).rating, next = ratingAfterTap(before, star);
    const mine = { rating: next };
    unsavedRatings.current.set(key, mine);
    props.onMeta(withRatings(meta));
    try {
      const all = await saveMeta(b.hash, { rating: next });
      if (unsavedRatings.current.get(key) === mine) unsavedRatings.current.delete(key);
      props.onMeta(withRatings(all));
    } catch {
      if (unsavedRatings.current.get(key) === mine) unsavedRatings.current.delete(key);
      props.onMeta(withRatings(await loadMeta()));
      toast('Couldn’t save your rating', 'err');
      return;
    }
    void syncRating(b.id, next ?? null);
  };

  // A "read elsewhere" entry's rating lives only in the device-local shelf list; the tap rule is the
  // same as a library book's, but nothing is pushed anywhere.
  const rateElsewhere = async (e: ReadElsewhere, star: number) => {
    const next = ratingAfterTap(e.rating, star);
    const show = (rating: number | undefined) => props.onReadElsewhere(props.readElsewhere.map((x) => (x.id === e.id ? { ...x, rating } : x)));
    show(next);
    try {
      const updated = await editReadElsewhere(e.id, { rating: next });
      if (updated) props.onReadElsewhere(updated);
    } catch { show(e.rating); toast('Couldn’t save your rating', 'err'); }
  };
  // Changing when a finished book was finished. A library book reaches Hardcover only through its link.
  const [dateFor, setDateFor] = useState<{ book: MarkReadBook; edit: FinishDateEdit } | null>(null);
  const dateBook = async (b: TBTorrent) => {
    const link = await getLink(b.id).catch(() => undefined);
    setDateFor({
      book: { title: titleOf(b), author: authorOf(b), cover: m(b).cover },
      edit: { finishedAt: bookFinishedAt(m(b), progress[b.id]), hardcoverId: link && !hasRange(link) ? link.bookId : null, save: async (at) => props.onMeta(await saveMeta(b.hash, { finishedAt: at })) },
    });
  };
  const dateGone = (g: { hash: string; meta: BookMeta }) => setDateFor({
    book: { title: g.meta.title ?? 'Untitled', author: g.meta.author, cover: g.meta.cover },
    edit: { finishedAt: bookFinishedAt(g.meta), hardcoverId: null, save: async (at) => props.onMeta(await saveMeta(g.hash, { finishedAt: at })) },
  });
  const dateElsewhere = (e: ReadElsewhere) => setDateFor({
    book: { title: e.title, author: e.author, cover: e.cover },
    edit: { finishedAt: entryFinishedAt(e), save: async (at) => props.onReadElsewhere(await addReadElsewhere({ ...e, finishedAt: at })) },
  });
  const saveShelfCover = async (cover: string) => {
    const x = shelfCoverFor;
    if (!x) return;
    if ('hash' in x) { props.onMeta(await saveMeta(x.hash, { cover })); return; }
    const updated = await editReadElsewhere(x.id, { cover: cover || undefined });
    if (updated) props.onReadElsewhere(updated);
  };
  /** Asks first when there is still a good part to go. */
  const finishFromMenu = async (b: TBTorrent) => {
    const at = metrics.get(b.id);
    if (at?.hasProgress && at.fraction < NEAR_END && !(await confirmAction('Mark as finished?', `“${titleOf(b)}” goes on the Finished shelf. Your place is kept.`, 'Mark as finished'))) return;
    setMenu(null);
    void setFinished(b, true).catch(saveFailed);
  };
  // Removes the entry and remembers its id, so a later import does not bring it back.
  const removeElsewhere = async (e: ReadElsewhere) => {
    if (!(await confirmAction('Remove from shelf?', `“${e.title}” leaves the Finished shelf on all your devices, with its date and rating.`, 'Remove'))) return;
    setElsewhereMenu(null);
    props.onReadElsewhere(await removeReadElsewhere(e.id));
    toast('Removed from shelf');
  };

  // Gone-from-TorBox finished books keep their metadata; rating writes the same meta record.
  const rateGone = async (hash: string, star: number) => {
    const next = ratingAfterTap(meta[hash]?.rating, star);
    props.onMeta(await saveMeta(hash, { rating: next }));
  };
  const removeGone = async (g: { hash: string; meta: BookMeta }) => {
    if (!(await confirmAction('Remove from shelf?', `“${g.meta.title ?? 'Untitled'}” leaves the Finished shelf on all your devices, with its date and rating.`, 'Remove'))) return;
    setGoneMenu(null);
    props.onMeta(await saveMeta(g.hash, { finishedAt: undefined, finished: undefined, rating: undefined }));
    toast('Removed from shelf');
  };

  const ready = useMemo(() => shelf.filter(isReady), [shelf]);
  const downloading = useMemo(() => shelf.filter((b) => !isReady(b) && !isStuck(b)), [shelf]);
  const stuck = useMemo(() => shelf.filter(isStuck), [shelf]);
  const m = useCallback((b: TBTorrent) => meta[b.hash?.toLowerCase()] ?? {}, [meta]);
  /** True while TorBox only knows the torrent by its hash and nobody has named it. */
  const nameless = (b: TBTorrent) => !m(b).title && isBareHash(b.name, b.hash);
  const titleOf = (b: TBTorrent) => (nameless(b) ? 'Fetching details…' : displayTitle(b.name, m(b)));
  const authorOf = (b: TBTorrent) => (nameless(b) ? undefined : displayAuthor(b.name, m(b)));

  const retry = async (b: TBTorrent) => {
    try { await reannounceTorrent(props.token, b.id); toast(`Asked ${debridName()} to look again`); }
    catch { toast(`${debridName()} could not retry this one`, 'err'); }
    refresh();
  };

  // Re-adds a torrent TorBox gave up on from its own hash, then drops the dead entry. TorBox may
  // refuse a hash it still lists; then the dead entry has to go first, which is asked about because
  // the book is off the list if the second add fails.
  const addAgain = async (b: TBTorrent) => {
    const name = nameless(b) ? undefined : isBareHash(b.name, b.hash) ? m(b).title : b.name;
    const add = () => addMagnet(props.token, magnetForHash(b.hash, name), name);
    try {
      let res: Awaited<ReturnType<typeof add>>;
      try { res = await add(); } catch (e: any) {
        if (!/exist|already|duplicate/i.test(e?.message ?? '')) throw e;
        if (!(await removable(b))) return;
        if (!(await confirmAction('Replace the old entry?', `${debridName()} still lists “${titleOf(b)}”, so the unavailable copy has to be deleted before it can be added again.`, 'Replace'))) return;
        await deleteTorrent(props.token, b.id);
        res = await add();
      }
      // TorBox can answer with the entry it already had: deleting that would undo the add.
      if ((res?.torrent_id && res.torrent_id !== b.id) || res?.queued_id) if (await mayRemove(b.hash).catch(() => false)) await deleteTorrent(props.token, b.id).catch(() => {});
      toast(`Added to ${debridName()} again`);
      props.onAdded(b.hash);
    } catch (e: any) {
      toast(e?.message ?? 'Could not add it again', 'err');
      refresh();
    }
  };

  const hero = useMemo(() => {
    const byRecent = ready
      .filter((b) => progress[b.id] && !progress[b.id].finished && !aside(b))
      .sort((a, b) => progress[b.id].updated - progress[a.id].updated);
    return ready.find((b) => b.id === props.lastBookId && !progress[b.id]?.finished && !aside(b)) ?? byRecent[0];
  }, [ready, progress, props.lastBookId, aside]);
  const heroSizes = hero ? chapterList(hero).map((f) => f.size) : [];
  const heroLeft = hero && progress[hero.id] && !progress[hero.id].finished
    ? remainingBookSeconds(heroSizes, progress[hero.id].chapterIndex, progress[hero.id].position, progress[hero.id].duration, progress[hero.id].chapterCount)
    : null;

  // The time left leads, as it says more than the chapter does. "Chapter 1 of 1" says nothing, so a one-file
  // book only gets the time left.
  const heroProgress = hero && progress[hero.id];
  const heroTime = !heroProgress ? 'Not started' : heroLeft != null ? `About ${fmtApprox(heroLeft)} left` : '';

  // The search narrows an open shelf, or every shelf at once; titles, authors and narrators all match.
  const q = query.trim();
  const shelves = useMemo(
    () => sortShelves(q ? ready.filter((b) => matchesLibrarySearch(b.name, meta[b.hash?.toLowerCase()], q)) : ready, progress, setAside),
    [ready, progress, meta, q, setAside],
  );
  const goneFinished = useMemo(
    () => finishedGoneBooks(meta, props.books.map((b) => b.hash ?? ''), hiddenHashes),
    [meta, props.books, hiddenHashes],
  );
  const series = useMemo(() => new Map(props.books.map((b) => [b.id, bookSeries(b, meta[b.hash?.toLowerCase() ?? ''])])), [props.books, meta]);
  /** Shelf entry id -> the download in the library that has this book. */
  const heroChapter = heroProgress && heroProgress.chapterCount > 1 ? `${hero && series.get(hero.id) ? 'Book' : 'Chapter'} ${heroProgress.chapterIndex + 1} of ${heroProgress.chapterCount}` : '';
  const seriesOf = useMemo(() => new Map([...series.values()].flatMap((s) => (s?.books ?? []).map((b) => [b.id, s!.title] as const))), [series]);
  // Saved books share a shelf with the ones not begun. One that is part of a series already here counts as here.
  const savedShown = useMemo(() => {
    const inSeries = [...series.values()].flatMap((s) => (s?.books ?? []).map((b) => ({ title: b.title, author: s!.author })));
    return savedNotStarted(saved, [...props.known, ...inSeries], q);
  }, [saved, props.known, series, q]);
  // The Finished shelf: finished library books, gone-from-TorBox books whose metadata
  // remains, and "read elsewhere" entries together, in the same year groups.
  const finishedGroups = useMemo(() => {
    // A series whose books are all here would only repeat them; it is left out.
    const onShelf = new Set(props.readElsewhere.map((e) => e.id));
    const bookItems: FinishedItem[] = shelves.done.filter((b) => !series.get(b.id)?.books.every((x) => onShelf.has(x.id))).map((book) => ({
      kind: 'book', book, finishedAt: bookFinishedAt(meta[book.hash?.toLowerCase() ?? ''], progress[book.id]),
    }));
    const goneItems: FinishedItem[] = goneFinished
      .filter(({ meta: gm }) => matchesLibrarySearch(gm.torrentName ?? '', gm, q))
      .map(({ hash, meta: gm }) => ({ kind: 'gone', hash, meta: gm, finishedAt: bookFinishedAt(gm) }));
    const entryItems: FinishedItem[] = props.readElsewhere
      .filter((e) => matchesLibrarySearch('', { title: e.title, author: e.author }, q))
      .map((entry) => ({ kind: 'elsewhere', entry, finishedAt: entryFinishedAt(entry) }));
    return shelfGroups([...bookItems, ...goneItems, ...entryItems]);
  }, [shelves, meta, progress, props.readElsewhere, q, goneFinished, series]);
  const finishedCount = finishedGroups.reduce((n, g) => n + g.books.length, 0);

  // Two covers across on a phone; on desktop as many ~190px covers as fit. Measure the list itself
  // instead of trusting contentWidth: the screen's own scrollbar takes a slice of the width it
  // reports, so an exact-fit row would otherwise wrap its last column and leave a gap on the right.
  const gap = wide ? 20 : 14;
  const [gridW, setGridW] = useState(0);
  const avail = wide && gridW ? gridW : contentWidth;
  // A TV is only 540 units tall, so its covers are smaller, and smaller again while the player bar
  // takes the bottom of the screen: otherwise barely one row of the grid is visible.
  const coverTarget = isTV ? (nowPlayingId !== undefined ? 112 : 132) : 190;
  const cols = wide ? Math.max(2, Math.floor((avail - 40 + gap) / (coverTarget + gap))) : 2;
  const col = Math.floor((avail - 20 * 2 - gap * (cols - 1)) / cols);
  // A shelf's covers: on a phone two and a half across, so it is plain that the row scrolls. A desktop window has no
  // easy way to scroll sideways, so there a shelf is one row of as many as fit and its name opens the rest.
  const fits = wide && !isTV;
  const shelfCols = Math.max(3, Math.floor((avail - 40 + gap) / (150 + gap)));
  const tile = isTV ? coverTarget : fits ? Math.floor((avail - 40 - gap * (shelfCols - 1)) / shelfCols) : Math.round((contentWidth - 20 - gap * 2) / 2.55);
  const hour = new Date().getHours();
  const greet = hour < 5 ? 'Late night listening' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  // The per-book numbers, computed once per change of the underlying data rather than per render, so
  // an unrelated state change (a sheet opening, say) does not redo this work. Unchanged books keep
  // their previous BookMetrics object (and the Map itself when nothing changed) so memoised cards
  // do not redraw when another book's download ticks.
  const metricsRef = useRef<BookMetricsState | null>(null);
  const metrics = useMemo(() => {
    const inputs = ready.map((b) => {
      const hash = b.hash?.toLowerCase() ?? '';
      return { book: b, progress: progress[b.id], meta: meta[hash], download: downloads[hash], nowPlayingId };
    });
    const next = updateBookMetrics(metricsRef.current, inputs);
    metricsRef.current = next;
    return next.map;
  }, [ready, progress, meta, downloads, nowPlayingId]);

  // Stable callbacks so a memoised card does not re-render when an unrelated piece of state changes. The details are
  // read when a cover is tapped: were they a dependency, changing one book's would redraw every cover.
  const metaNow = useRef(meta);
  metaNow.current = meta;
  const openBook = useCallback((b: TBTorrent) => {
    onOpen(b);
    player.open(b, metaNow.current[b.hash?.toLowerCase()] ?? {}, { autoplay: true });
  }, [onOpen, player]);
  const menuBook = useCallback((b: TBTorrent) => setMenu(b), []);
  const showGone = useCallback((hash: string) => setGoneMenu({ hash, meta: metaNow.current[hash] ?? {} }), []);
  const showElsewhere = useCallback((e: ReadElsewhere) => setElsewhereMenu(e), []);
  const { onOpenSaved } = props;
  const openSaved = useCallback((b: CatalogBook) => onOpenSaved(b), [onOpenSaved]);

  // One flat array of rows: the shelves, an open shelf as a grid or a list by year, or what a search found on each
  // shelf. A single FlatList with numColumns={1} then renders whatever the page needs.
  const heroId = hero?.id;
  const rows = useMemo<Row[]>(() => {
    const books = (l: TBTorrent[]): GridItem[] => l.map((book) => ({ kind: 'ready', id: String(book.id), book }));
    const grid: Record<'listening' | 'device' | 'new', GridItem[]> = {
      listening: books(shelves.listening),
      device: books(shelves.device),
      new: [...books(shelves.new), ...savedShown.map((book): GridItem => ({ kind: 'saved', id: `saved-${book.id}`, book }))],
    };
    const finished = finishedGroups.flatMap((g) => g.books);
    if (open === 'hidden') return [];
    if (open === 'done') return finishedRows(finishedGroups, finishedKey) as Row[];
    if (open) return cardRows(grid[open], cols) as Row[];
    if (q) {
      const found = (['listening', 'device', 'new'] as const).flatMap((k): Row[] => (grid[k].length
        ? [{ kind: 'heading', key: k, label: SHELF_NAMES[k] }, ...(cardRows(grid[k], cols) as Row[])] : []));
      return finished.length
        ? [...found, { kind: 'heading', key: 'done', label: SHELF_NAMES.done }, ...finished.map((item, index): Row => ({ kind: 'item', key: finishedKey(item), index, item }))]
        : found;
    }
    // The book on the Continue listening card is not repeated under it, but it counts: the open shelf lists it.
    const shelf = (key: ShelfKey, all: (GridItem | FinishedItem)[]): Row[] => {
      const items = all.filter((x) => x.kind !== 'ready' || x.book.id !== heroId);
      return items.length ? [{ kind: 'shelf', key: `shelf-${key}`, shelf: key, count: all.length, items: items.slice(0, fits ? shelfCols : SHELF_MAX) }] : [];
    };
    // Without an account the empty shelves show too: they say what the app does and how to begin.
    const orBlank = (key: ShelfKey, rows: Row[]): Row[] => (rows.length || props.token || !props.loaded ? rows : [{ kind: 'blank', key: `blank-${key}`, shelf: key }]);
    return [...shelf('listening', grid.listening), ...orBlank('device', shelf('device', grid.device)), ...orBlank('new', shelf('new', grid.new)), ...orBlank('done', shelf('done', finished))];
  }, [props.token, props.loaded, open, q, finishedGroups, shelves, savedShown, cols, heroId, fits, shelfCols]);

  const renderTile = (x: GridItem | FinishedItem) => {
    if (x.kind === 'saved') {
      return <ShelfCover key={x.id} title={x.book.title} uri={x.book.cover} size={tile} saved
        label={[x.book.title, x.book.author, `want to listen, ${notInLibrary()} yet`].filter(Boolean).join(', ')} item={x.book} onPress={openSaved} />;
    }
    if (x.kind === 'gone') {
      return <ShelfCover key={finishedKey(x)} title={x.meta.title ?? 'Untitled'} uri={x.meta.cover} size={tile}
        label={[x.meta.title ?? 'Untitled', x.meta.author, `finished, ${notInLibrary()}`, ratedText(x.meta.rating), ...spokenMarks(false, isPurchased(bought, x.hash))].filter(Boolean).join(', ')} rating={x.meta.rating} purchased={isPurchased(bought, x.hash)} item={x.hash} onPress={showGone} onMenu={showGone} />;
    }
    if (x.kind === 'elsewhere') {
      return <ShelfCover key={finishedKey(x)} title={x.entry.title} uri={x.entry.cover} size={tile}
        label={[x.entry.title, x.entry.author, 'finished', ratedText(x.entry.rating)].filter(Boolean).join(', ')} rating={x.entry.rating} item={x.entry} onPress={showElsewhere} onMenu={showElsewhere} />;
    }
    const metric = metrics.get(x.book.id);
    if (!metric) return null;
    const rating = metric.finished ? m(x.book).rating : undefined;
    return <ShelfCover key={x.book.id} title={metric.title} uri={metric.cover} size={tile} label={[metric.label, ratedText(rating), ...spokenMarks(x.book.local, isBought(x.book))].filter(Boolean).join(', ')} rating={rating} download={metric.download} local={x.book.local} purchased={isBought(x.book)}
      fraction={metric.hasProgress && !metric.finished ? metric.fraction : undefined} item={x.book} onPress={openBook} onMenu={menuBook} />;
  };

  const renderRow = ({ item: row }: { item: Row }) => {
    if (row.kind === 'shelf') {
      const name = SHELF_NAMES[row.shelf];
      return (
        <View style={{ marginBottom: 22 }}>
          <Tap {...(isTV && lastOpen.current === row.shelf ? { hasTVPreferredFocus: true } as any : null)} onPress={() => goTo(row.shelf)} scaleTo={0.99} accessibilityLabel={`${name}, ${row.count} ${row.count === 1 ? 'book' : 'books'}`} accessibilityHint="Opens the whole shelf"
            hoverStyle={{ backgroundColor: C.hover }}
            style={{ alignSelf: 'flex-start', marginLeft: 12, marginBottom: 6, paddingHorizontal: 8, paddingVertical: 6, borderRadius: R.sm, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={T.h2}>{name}</Text>
            <Text style={T.body}>{row.count}</Text>
            <Ionicons name="chevron-forward" size={16} color={C.faint} />
          </Tap>
          {fits ? (
            <View style={{ flexDirection: 'row', paddingHorizontal: 20, gap }}>{row.items.map(renderTile)}</View>
          ) : (
            <ShelfScroll step={tile + gap} contentContainerStyle={{ paddingHorizontal: 20, gap }}>
              {row.items.map(renderTile)}
              {row.items.length === SHELF_MAX && row.count > SHELF_MAX ? (
                <Tap onPress={() => goTo(row.shelf)} accessibilityLabel={`All ${row.count} books in ${name}`}
                  style={{ width: tile, height: tile, borderRadius: R.md, backgroundColor: C.surface, alignItems: 'center', justifyContent: 'center', gap: 6 }}>
                  <Ionicons name="arrow-forward" size={22} color={C.accent} />
                  <Text style={T.title}>All {row.count}</Text>
                </Tap>
              ) : null}
            </ShelfScroll>
          )}
        </View>
      );
    }
    if (row.kind === 'blank') return <BlankShelf shelf={row.shelf} onAdd={() => setAddOpen(true)} onDiscover={props.goDiscover} />;
    if (row.kind === 'heading') {
      return (
        <View style={{ paddingHorizontal: 20, maxWidth: wide ? 720 : undefined, marginTop: 6 }}>
          <Text style={[T.label, { marginBottom: 10 }]}>{row.label}</Text>
        </View>
      );
    }
    if (row.kind === 'item') {
      const e = row.item;
      return (
        <View style={{ paddingHorizontal: 20, maxWidth: wide ? 720 : undefined }}>
          {e.kind === 'book' ? (
            <FadeIn index={row.index}>
              <FinishedRow book={e.book} meta={m(e.book)} purchased={isBought(e.book)} finishedAt={e.finishedAt}
                onOpen={() => { onOpen(e.book); player.open(e.book, m(e.book), { autoplay: true }); }}
                onMenu={() => setMenu(e.book)}
                onRate={(star) => rate(e.book, star)} />
            </FadeIn>
          ) : e.kind === 'gone' ? (
            <FadeIn index={row.index}>
              <GoneRow meta={e.meta} purchased={isPurchased(bought, e.hash)} finishedAt={e.finishedAt}
                onMenu={() => setGoneMenu({ hash: e.hash, meta: e.meta })}
                onRate={(star) => rateGone(e.hash, star).catch(saveFailed)} />
            </FadeIn>
          ) : (
            <FadeIn index={row.index}>
              <ElsewhereRow entry={e.entry} inSeries={seriesOf.has(e.entry.id)} onMenu={() => setElsewhereMenu(e.entry)} onRate={(star) => rateElsewhere(e.entry, star)} />
            </FadeIn>
          )}
        </View>
      );
    }
    return (
      <View style={{ flexDirection: 'row', paddingHorizontal: 20, gap }}>
        {row.books.map((x, i) => {
          if (x.kind === 'saved') return <SavedCard key={x.id} book={x.book} col={col} index={i} tv={isTV} onPress={props.onOpenSaved} />;
          const metric = metrics.get(x.book.id);
          return metric ? (
            <LibraryCard key={x.id} book={x.book} metric={metric} purchased={isBought(x.book)} col={col} index={i} tv={isTV} onPress={openBook} onMenu={menuBook} />
          ) : null;
        })}
      </View>
    );
  };

  const loaded = props.loaded;
  const nothing = books.length === 0 && props.readElsewhere.length === 0 && goneFinished.length === 0 && savedShown.length === 0 && !q;

  const heroBar = hero && (
    <View style={{ gap: 7 }}>
      <Bar value={bookFraction(progress[hero.id], heroSizes)} />
      {heroTime || heroChapter ? (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
          <Text numberOfLines={1} style={[T.small, { color: C.text, fontWeight: '700', flexShrink: 0 }]}>{heroTime}</Text>
          <Text numberOfLines={1} style={[T.small, { color: onCover(), flexShrink: 1 }]}>{heroChapter}</Text>
        </View>
      ) : null}
    </View>
  );
  const heroMenu = hero && (
    <Tap onPress={(e) => { e.stopPropagation(); setMenu(hero); }} hitSlop={10} scaleTo={0.85} accessibilityLabel={`Options for ${titleOf(hero)}`} style={{ padding: 6 }}>
      <Ionicons name="ellipsis-horizontal" size={20} color={onCover()} />
    </Tap>
  );

  const searchBox = (searching || query) && !nothing && open !== 'hidden' ? (
    <View style={{ paddingHorizontal: 20, marginBottom: 18, maxWidth: 720 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.surface, borderRadius: R.lg, borderWidth: 1, borderColor: C.line, paddingHorizontal: 14, height: 54 }}>
        <Ionicons name="search" size={20} color={C.faint} />
        <Input value={query} onChangeText={setQuery} autoFocus={!isTV} returnKeyType="search" accessibilityLabel={open ? `Search ${SHELF_NAMES[open]}` : 'Search your library'}
          placeholder={open ? `Search ${SHELF_NAMES[open]}` : 'Title, author or narrator'} placeholderTextColor={C.faint}
          style={{ flex: 1, color: C.text, fontSize: 16, marginLeft: 10 }} />
      </View>
    </View>
  ) : null;
  const searchButton = (
    <IconButton label={searching ? 'Close search' : 'Search'} name={searching ? 'close' : 'search'} bg={C.elevated}
      onPress={() => { setQuery(''); setSearching((v) => !v); }} />
  );

  const torbox = torboxLine(downloading.map((b) => ({ title: titleOf(b), progress: b.progress })), stuck.length);

  const header = open ? (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 10, paddingRight: 20, marginBottom: 18 }}>
        <IconButton label="Back to the library" name="arrow-back" onPress={goHome} tvFocus />
        <Text numberOfLines={1} style={[T.hero, { flex: 1, fontSize: 26 }]}>{open === 'hidden' ? 'Hidden books' : SHELF_NAMES[open]}</Text>
        {open === 'hidden' ? null : searchButton}
      </View>
      {searchBox}
    </>
  ) : !loaded ? (
    <View style={{ paddingHorizontal: 20 }}>
      <Skeleton height={wide ? 148 : 230} radius={R.xl} style={{ marginBottom: 26 }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} width={col} height={col} style={{ marginBottom: 8 }} />)}
      </View>
    </View>
  ) : (
    <>
      <HeroHeader y={y} label={greet} title="Library" style={{ paddingHorizontal: 20, marginBottom: 18 }}
        right={
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {nothing ? null : searchButton}
            {/* The sidebar has its own. */}
            {wide ? null : <IconButton label="Add a book" name="add" bg={C.elevated} onPress={() => setAddOpen(true)} />}
            <IconButton label="More" name="ellipsis-horizontal" bg={C.elevated} onPress={() => setMoreOpen(true)} />
          </View>
        } />
      {searchBox}
      {props.problem && !props.problem.brief && !nothing ? (
        <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 20, marginBottom: 18, maxWidth: 640, paddingLeft: 14, paddingRight: 8, paddingVertical: 8, borderRadius: R.lg, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line }}>
          <Ionicons name="cloud-offline-outline" size={20} color={C.sub} />
          <View style={{ flex: 1 }}>
            <Text style={T.title}>Couldn’t reach {debridName()}</Text>
            <Text style={[T.small, { marginTop: 2 }]}>{problemText(props.problem.text, 'Showing what this device has saved.')}</Text>
          </View>
          <Tap onPress={refresh} disabled={refreshing} accessibilityLabel="Try loading the library again" style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 10 }}>
            <Text style={{ color: C.accent, fontWeight: '700' }}>{refreshing ? 'Trying…' : 'Try again'}</Text>
          </Tap>
        </View>
      ) : null}
      {hero && !q && (
        // The card's width is set here, not on the Tap: its button would otherwise be as wide as the page.
        <FadeIn style={{ marginHorizontal: 20, marginBottom: 26, maxWidth: 640 }}>
        <Tap haptic onPress={() => openBook(hero)} onMenu={() => setMenu(hero)} scaleTo={0.98}
          accessibilityLabel={[metrics.get(hero.id)?.label, ...spokenMarks(hero.local, isBought(hero))].filter(Boolean).join(', ')} accessibilityHint="Long press for options"
          style={{ borderRadius: R.xl, overflow: 'hidden' }}>
          <CoverBackdrop uri={m(hero).cover} top={0.46} bottom={0.62}
            fallback={<LinearGradient colors={[isDarkTheme() ? paletteFor(titleOf(hero))[1] : accentWash(0.22), C.surface]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />} />
          {/* On a phone the cover is large and the progress has a row of its own. A desktop window and a TV are
              short, so there the progress sits beside a smaller cover, under the title. */}
          <View style={{ padding: wide ? 18 : 16, gap: 14 }}>
            <View style={{ flexDirection: 'row', gap: 16 }}>
              <View>
                <Cover title={titleOf(hero)} uri={m(hero).cover} size={wide ? 112 : Math.min(160, Math.round((contentWidth - 72) * 0.47))} radius={R.md} marked={hero.local || isBought(hero)} style={{ shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 12, elevation: 10 }} />
                {/* Above the cover's own shadow, which Android would otherwise draw over it. */}
                <CoverMarks local={hero.local} purchased={isBought(hero)} download={metrics.get(hero.id)?.download} style={{ elevation: 11 }} />
              </View>
              <View style={{ flex: 1, justifyContent: 'space-between', gap: 8 }}>
                <View style={wide ? { paddingRight: 28 } : undefined}>
                  <Text numberOfLines={wide ? 2 : 3} style={[T.h2, bookFont(wide ? 20 : 19)]}>{titleOf(hero)}</Text>
                  {authorOf(hero) ? <Text numberOfLines={1} style={[T.body, { marginTop: 3, color: onCover() }]}>{authorOf(hero)}</Text> : null}
                  <AudioBadges name={hero.name} style={{ marginTop: 6 }} />
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
                  {wide ? <View style={{ flex: 1 }}>{heroBar}</View> : null}
                  <HeroPlayPill bookId={hero.id} />
                  {wide ? null : heroMenu}
                </View>
              </View>
            </View>
            {wide ? null : heroBar}
            {wide ? <View style={{ position: 'absolute', top: 6, right: 6 }}>{heroMenu}</View> : null}
          </View>
        </Tap>
        </FadeIn>
      )}

      {q ? null : <ClipMemoryCard books={books} metaOf={m} onPlay={onOpen} />}

      {torbox && !q ? (
        <View style={{ marginBottom: 22, maxWidth: wide ? 720 : undefined }}>
          <Tap onPress={() => setShowTorbox((v) => !v)} scaleTo={0.99} accessibilityState={{ expanded: showTorbox }}
            style={{ marginHorizontal: 20, padding: 12, borderRadius: R.md, backgroundColor: C.surface, flexDirection: 'row', gap: 10, alignItems: 'center' }}>
            <Ionicons name={downloading.length ? 'cloud-download-outline' : 'alert-circle-outline'} size={18} color={C.sub} />
            <Text numberOfLines={1} style={[T.body, { flex: 1 }]}>{torbox}</Text>
            <Ionicons name={showTorbox ? 'chevron-up' : 'chevron-down'} size={16} color={C.faint} />
          </Tap>
          {showTorbox && downloading.map((b) => {
            const st = prepStatus(b, Date.now());
            return (
              <Tap key={b.id} onPress={() => setMenu(b)} onMenu={() => setMenu(b)} accessibilityLabel={`${titleOf(b)}, ${st.text}`}
                style={{ marginHorizontal: 20, marginTop: 8, padding: 12, borderRadius: R.md, backgroundColor: C.surface, flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                <Cover title={titleOf(b)} uri={m(b).cover} size={44} radius={8} />
                <View style={{ flex: 1, gap: 6 }}>
                  <Text numberOfLines={1} style={[T.title, bookFont(16)]}>{titleOf(b)}</Text>
                  {/* Tells two unnamed ones apart. */}
                  {nameless(b) && b.hash ? <Text style={[T.small, { marginTop: -4 }]}>{b.hash.slice(0, 8)}</Text> : null}
                  <Bar value={b.progress ?? 0} height={3} />
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                    {st.notMoving ? <Ionicons name="alert-circle-outline" size={13} color={C.sub} /> : null}
                    <Text numberOfLines={1} style={[T.small, { flex: 1 }, st.notMoving && { color: C.sub }]}>{[...bookMarks(b.local, isBought(b)), b.progress ? `${Math.round(b.progress * 100)}%` : '', st.text].filter(Boolean).join(' · ')}</Text>
                  </View>
                </View>
              </Tap>
            );
          })}
          {showTorbox && stuck.map((b) => (
            <Tap key={b.id} onPress={() => setMenu(b)} onMenu={() => setMenu(b)} style={{ marginHorizontal: 20, marginTop: 8, padding: 12, borderRadius: R.md, backgroundColor: C.surface, flexDirection: 'row', gap: 12, alignItems: 'center', opacity: 0.75 }}>
              <Cover title={titleOf(b)} uri={m(b).cover} size={44} radius={8} />
              <View style={{ flex: 1, gap: 3 }}>
                <Text numberOfLines={1} style={[T.title, bookFont(16)]}>{titleOf(b)}</Text>
                <Text style={T.small}>{[...bookMarks(b.local, isBought(b)), b.download_state, 'tap for options'].join(' · ')}</Text>
              </View>
            </Tap>
          ))}
        </View>
      ) : null}
    </>
  );

  const empty = !loaded ? null : nothing && !open && props.problem ? (
    <Empty icon="cloud-offline-outline" title="Couldn’t load your library" body={problemText(props.problem.text, `${debridName()} couldn’t be reached. Check your connection.`)}
      action={<Button label="Try again" icon="refresh" loading={refreshing} onPress={refresh} />} />
  ) : nothing && !open ? (
    <Empty icon="headset-outline" title="Nothing on the shelf yet"
      body={`Find a book in Discover, or add a magnet link with the + button. Anything with audio files in your ${debridName()} shows up here.`}
      action={<Button label="Discover books" icon="search" onPress={props.goDiscover} />} />
  ) : q ? (
    <Text style={[T.body, { textAlign: 'center', marginTop: 30, paddingHorizontal: 32 }]}>Nothing matches “{q}”.</Text>
  ) : open && open !== 'hidden' ? (
    <Text style={[T.body, { textAlign: 'center', marginTop: 30, paddingHorizontal: 32 }]}>Nothing on this shelf at the moment.</Text>
  ) : null;

  const footer = open === 'hidden' ? (
    <View style={{ maxWidth: wide ? 720 : undefined }}>
      {hiddenBooks.length ? null : <Text style={[T.body, { textAlign: 'center', marginTop: 30 }]}>No hidden books.</Text>}
      {hiddenBooks.map((b) => {
        const under = [isReady(b) ? authorOf(b) : prepStatus(b, Date.now()).text, ...bookMarks(b.local, isBought(b))].filter(Boolean).join(' · ');
        return (
        <Tap key={b.id} onPress={() => setMenu(b)} onMenu={() => setMenu(b)} style={{ marginHorizontal: 20, marginTop: 8, padding: 12, borderRadius: R.md, backgroundColor: C.surface, flexDirection: 'row', gap: 12, alignItems: 'center' }}>
          <Cover title={titleOf(b)} uri={m(b).cover} size={44} radius={8} />
          <View style={{ flex: 1, gap: 3 }}>
            <Text numberOfLines={1} style={[T.title, bookFont(16)]}>{titleOf(b)}</Text>
            {under ? <Text numberOfLines={1} style={T.small}>{under}</Text> : null}
          </View>
          <Tap onPress={() => { setBookHidden(b, false); toast('Moved back to library'); }} hitSlop={8} scaleTo={0.85} accessibilityLabel={`Unhide ${titleOf(b)}`} style={{ padding: 6 }}>
            <Ionicons name="eye-outline" size={20} color={C.accent} />
          </Tap>
        </Tap>
        );
      })}
    </View>
  ) : null;

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      {/* numColumns is always 1: the rows themselves hold the N-card layout, so the list can carry
          headings and single-item finished rows without a column count fighting the grouping. */}
      <Animated.FlatList key={open ?? 'home'} onScroll={onScroll} scrollEventThrottle={16}
        numColumns={1}
        data={rows}
        // The rows only change with the shelves/layout; the per-book metrics change with progress,
        // downloads and metadata, so tell the list to re-render its cells when those do.
        extraData={metrics}
        keyExtractor={rowKey}
        renderItem={renderRow}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        ListFooterComponent={footer}
        onLayout={(e) => setGridW(e.nativeEvent.layout.width)}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingTop: insets.top + (wide ? 28 : 12), paddingBottom: props.bottomPad + 24 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { haptic(); void refresh(); }} tintColor={C.accent} colors={[C.accent]} progressBackgroundColor={C.elevated} />}
      />
      <StickyBar y={y} title={open === 'hidden' ? 'Hidden books' : open ? SHELF_NAMES[open] : 'Library'} />

      <Sheet visible={moreOpen} onClose={() => setMoreOpen(false)} title="Library">
        <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 10, paddingTop: 6 }}>
          <StatsButton onPress={() => { setMoreOpen(false); setStatsOpen(true); }} />
          <Button kind="ghost" icon="bookmarks-outline" label="Clips" onPress={() => { setMoreOpen(false); setClipsOpen(true); }} />
          {Platform.OS !== 'web' && <Button kind="ghost" icon="cloud-download-outline" label="Downloads" onPress={() => { setMoreOpen(false); setDownloadListOpen(true); }} />}
          {reviewSeason(Date.now()) ? <Button kind="ghost" icon="sparkles" label={`Your ${reviewYear(Date.now())} in review`} onPress={() => { setMoreOpen(false); setYearOpen(reviewYear(Date.now())); }} /> : null}
          {hiddenBooks.length ? <Button kind="ghost" icon="eye-off-outline" label={`Hidden books · ${hiddenBooks.length}`} onPress={() => { setMoreOpen(false); goTo('hidden'); }} /> : null}
          {/* There is no pulling down to refresh with a mouse. */}
          {wide ? <Button kind="ghost" icon="refresh" label="Refresh" onPress={() => { setMoreOpen(false); refresh(); }} /> : null}
        </ScrollView>
      </Sheet>

      <AddMagnetSheet visible={addOpen} onClose={() => setAddOpen(false)} token={props.token} onAdded={props.onAdded} onMeta={props.onMeta} onLocal={props.onLocal} onConnect={props.onConnect} />

      <Sheet visible={!!menu} onClose={() => setMenu(null)} title={menu ? titleOf(menu) : ''} book>
        {menu && (
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 10, paddingTop: 6 }}>
            <View style={{ gap: 2 }}>
              {authorOf(menu) || m(menu).narrator ? (
                <Text numberOfLines={2} style={T.body}>{[authorOf(menu), m(menu).narrator && `read by ${m(menu).narrator}`].filter(Boolean).join(' · ')}</Text>
              ) : null}
              <Text style={T.small}>{(isReady(menu)
                ? [chapterLabel(chapterList(menu).length), formatBytes(menu.size)]
                : [isStuck(menu) ? menu.download_state : prepStatus(menu, Date.now()).text, formatBytes(menu.size)]).filter(Boolean).join(' · ')}</Text>
              <AudioBadges name={menu.name} style={{ marginTop: 6 }} />
            </View>
            {/* What you do with the book first, then where it stands, its files, what it says about itself, and removing it last. */}
            <MenuGroup>
              {!isReady(menu) && !isStuck(menu) && (
                <Button kind="ghost" icon="refresh" label="Try again" onPress={() => { const b = menu; setMenu(null); void retry(b); }} />
              )}
              {isStuck(menu) && !!menu.hash && (
                <Button kind="ghost" icon="refresh" label="Add again" onPress={() => { const b = menu; setMenu(null); void addAgain(b); }} />
              )}
              {isReady(menu) && (
                <Button kind="ghost" icon="play-skip-back" label="Play from the beginning"
                  onPress={() => { const b = menu; setMenu(null); onOpen(b); player.open(b, m(b), { autoplay: true, chapter: 0 }); }} />
              )}
              {aiOn && isReady(menu) && (
                <Button kind="ghost" icon="school-outline" label="Quiz me" onPress={() => { const b = menu; setMenu(null); setQuizFor(b); }} />
              )}
            </MenuGroup>
            <MenuGroup title="Shelf">
              {isReady(menu) && !!menu.hash && progress[menu.id] && !progress[menu.id].finished && !aside(menu) && (
                <Button kind="ghost" icon="bookmark-outline" label="Move to Want to listen"
                  onPress={() => { const b = menu; setMenu(null); void putBack(b).catch(saveFailed); }} />
              )}
              {isReady(menu) && nowPlayingId !== menu.id && (
                progress[menu.id]?.finished ? (<>
                  {menu.hash ? <Button kind="ghost" icon="calendar-outline" label="Change finish date" onPress={() => { const b = menu; setMenu(null); void dateBook(b); }} /> : null}
                  <Button kind="ghost" icon="arrow-undo-outline" label="Mark as not finished"
                    onPress={() => { const b = menu; setMenu(null); void setFinished(b, false).catch(saveFailed); }} />
                </>) : (
                  <Button kind="ghost" icon="checkmark-done-outline" label="Mark as finished"
                    onPress={() => void finishFromMenu(menu)} />
                )
              )}
              {isHidden(menu) ? (
                <Button kind="ghost" icon="eye-outline" label="Move back to library"
                  onPress={() => { const b = menu; setMenu(null); setBookHidden(b, false); toast('Moved back to library'); }} />
              ) : (
                <Button kind="ghost" icon="eye-off-outline" label="Hide from library"
                  onPress={() => { const b = menu; setMenu(null); setBookHidden(b, true); toast('Moved to Hidden books, in the library’s ⋯ menu'); }} />
              )}
            </MenuGroup>
            <MenuGroup title="Files and devices">
              {hasDownloadControls(menu) && <DownloadControls book={menu} title={titleOf(menu)} onDone={() => setMenu(null)}>
                {!isTV && canSaveFiles(menu.hash) && (
                  <Button kind="ghost" icon="folder-open-outline" label="Save files to a folder"
                    onPress={() => { const b = menu; setMenu(null); void saveFiles(b); }} />
                )}
              </DownloadControls>}
              {kindleOn && isReady(menu) && !!menu.hash && (
                <Button kind="ghost" icon="tablet-portrait-outline" label="Send to Kindle" onPress={() => { const b = menu; setMenu(null); void toKindle(b); }} />
              )}
            </MenuGroup>
            <MenuGroup title="Details">
              <Button kind="ghost" icon="create-outline" label="Edit details and cover" onPress={() => { const b = menu; setMenu(null); setEditFor(b); }} />
              {!menu.local && !!props.token && !!menu.hash && (
                <Button kind="ghost" icon={isPurchased(bought, menu.hash) ? 'lock-open-outline' : 'lock-closed-outline'} label={isPurchased(bought, menu.hash) ? 'Not purchased after all' : 'I purchased this book'}
                  onPress={() => { const b = menu; setMenu(null); void markPurchased(b, !isPurchased(bought, b.hash)).catch(saveFailed); }} />
              )}
            </MenuGroup>
            <MenuGroup>
              {menu.local ? <Button kind="danger" icon="trash-outline" label="Remove from library"
                onPress={async () => {
                  const b = menu;
                  if (!(await confirmAction('Remove from library?', `“${titleOf(b)}” leaves Earmark. Its files stay on this device, and adding them again brings back your place.`, 'Remove'))) return;
                  setMenu(null);
                  if (nowPlayingId === b.id) player.stop();
                  await removeLocal(b.hash).then(() => toast('Removed. The files are still on this device'), saveFailed);
                }} /> : !props.token ? null : isPurchased(bought, menu.hash) ? (
                <Text style={[T.small, { textAlign: 'center', padding: 14 }]}>Purchased, so it can’t be removed from {debridName()} here.</Text>
              ) : <Button kind="danger" icon="trash-outline" label={`Remove from ${debridName()}`}
                onPress={async () => {
                  const b = menu;
                  if (!(await confirmAction(`Remove from ${debridName()}?`, `“${titleOf(b)}” will be deleted from your ${debridName()} account. You would have to add it again to listen to it.`, 'Remove'))) return;
                  setMenu(null); remove(b);
                }} />}
            </MenuGroup>
          </ScrollView>
        )}
      </Sheet>

      <Sheet visible={!!elsewhereMenu} onClose={() => setElsewhereMenu(null)} title={elsewhereMenu?.title ?? ''} book>
        {elsewhereMenu && (
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 10, paddingTop: 6 }}>
            <Text style={T.small}>{seriesOf.has(elsewhereMenu.id) ? `One of the books in ${seriesOf.get(elsewhereMenu.id)}. Play it from there.` : `Read elsewhere · ${hasAccount() ? `not in your ${debridName()} library` : notInLibrary()}, so there is nothing to play.`}</Text>
            <MenuGroup>
              {aiOn ? <Button kind="ghost" icon="school-outline" label="Quiz me" onPress={() => { const x = elsewhereMenu; setElsewhereMenu(null); setShelfQuizFor({ id: x.id, title: x.title, author: x.author }); }} /> : null}
            </MenuGroup>
            <MenuGroup title="Shelf">
              <Button kind="ghost" icon="calendar-outline" label="Change finish date" onPress={() => { const x = elsewhereMenu; setElsewhereMenu(null); dateElsewhere(x); }} />
            </MenuGroup>
            <MenuGroup title="Details">
              <Button kind="ghost" icon="image-outline" label="Change cover" onPress={() => { const x = elsewhereMenu; setElsewhereMenu(null); setShelfCoverFor(x); }} />
            </MenuGroup>
            <MenuGroup>
              <Button kind="danger" icon="trash-outline" label="Remove from shelf" onPress={() => void removeElsewhere(elsewhereMenu).catch(saveFailed)} />
            </MenuGroup>
          </ScrollView>
        )}
      </Sheet>

      <Sheet visible={!!goneMenu} onClose={() => setGoneMenu(null)} title={goneMenu?.meta.title ?? 'Untitled'} book>
        {goneMenu && (
          <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 10, paddingTop: 6 }}>
            <Text style={T.small}>Finished book · {hasAccount() ? `not in your ${debridName()} library` : notInLibrary()}, so there is nothing to play.</Text>
            <MenuGroup>
              {aiOn && goneMenu.meta.title ? (
                <Button kind="ghost" icon="school-outline" label="Quiz me" onPress={() => { const x = goneMenu; setGoneMenu(null); setShelfQuizFor({ id: x.hash, title: x.meta.title ?? '', author: x.meta.author }); }} />
              ) : null}
            </MenuGroup>
            <MenuGroup title="Shelf">
              <Button kind="ghost" icon="calendar-outline" label="Change finish date" onPress={() => { const x = goneMenu; setGoneMenu(null); dateGone(x); }} />
            </MenuGroup>
            <MenuGroup title="Details">
              <Button kind="ghost" icon="image-outline" label="Change cover" onPress={() => { const x = goneMenu; setGoneMenu(null); setShelfCoverFor(x); }} />
            </MenuGroup>
            <MenuGroup>
              <Button kind="danger" icon="trash-outline" label="Remove from shelf" onPress={() => void removeGone(goneMenu).catch(saveFailed)} />
            </MenuGroup>
          </ScrollView>
        )}
      </Sheet>

      <Lingering>{dateFor && <MarkReadSheet visible book={dateFor.book} edit={dateFor.edit} onClose={() => setDateFor(null)} />}</Lingering>
      <Lingering>{coverFor && <CoverPicker visible onClose={() => setCoverFor(null)} book={coverFor} meta={m(coverFor)} onSaved={props.onMeta} />}</Lingering>
      <Lingering>{shelfCoverFor && <CoverPicker visible onClose={() => setShelfCoverFor(null)} meta={'hash' in shelfCoverFor ? shelfCoverFor.meta : shelfCoverFor} onSave={saveShelfCover} />}</Lingering>
      <Lingering>{editFor && <DetailsEditor onClose={() => setEditFor(null)} onCover={() => { const b = editFor; setEditFor(null); setCoverFor(b); }} book={editFor} meta={m(editFor)} onSaved={props.onMeta} />}</Lingering>
      <Lingering>{shelfQuizFor && <QuizSheet onClose={() => setShelfQuizFor(null)} shelf={shelfQuizFor} />}</Lingering>
      <Lingering>{quizFor && <QuizSheet onClose={() => setQuizFor(null)} book={quizFor} meta={m(quizFor)} />}</Lingering>
      <Lingering>{yearOpen !== null && <YearReviewScreen year={yearOpen} books={props.books} onClose={() => setYearOpen(null)} />}</Lingering>
      <ClipsSheet visible={clipsOpen} onClose={() => setClipsOpen(false)} books={props.books} metaOf={m} onPlay={onOpen} />
      {Platform.OS !== 'web' && <DownloadsSheet visible={downloadListOpen} onClose={() => setDownloadListOpen(false)} books={props.books} metaOf={m} onPlay={onOpen} />}
      <ListeningStatsSheet visible={statsOpen} onClose={() => setStatsOpen(false)} books={props.books} meta={meta} />
    </View>
  );
}
/** Drawn again only when something it was given changes. */
export const LibraryScreen = React.memo(LibraryScreenView);

/** The Continue card's play/pause circle, isolated so play and pause never re-render the
 * whole Library screen. */
function HeroPlayPill({ bookId }: { bookId: number }) {
  const { book } = usePlayer();
  const { playing } = usePlayback();
  const active = book?.id === bookId && playing;
  return (
    <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: C.text, alignItems: 'center', justifyContent: 'center' }}>
      <Pop on={active} from={0.6}>
        <Ionicons name={active ? 'pause' : 'play'} size={22} color={C.bg} style={{ marginLeft: 2 }} />
      </Pop>
    </View>
  );
}

/** What went wrong, in the service's own words unless it is only the connection. */
const problemText = (error: string, plain: string) => (/network|fetch|time|abort|offline|connect/i.test(error) ? plain : error);

const ratedText = (rating?: number) => (rating != null ? `rated ${rating} out of 5` : '');

/**
 * One cover on a shelf. The title is left to the artwork; a long press or right-click opens the book's options.
 * Memoised: the callbacks are given `item`, so they can stay the same and a download redraws only its own cover.
 */
const ShelfCover = React.memo(function ShelfCover<T>({ title, uri, size, label, fraction, rating, saved, download, local, purchased, item, onPress: press, onMenu: menu }: {
  title: string; uri?: string; size: number; label: string; fraction?: number; rating?: number; saved?: boolean; download?: DownloadBook; local?: boolean; purchased?: boolean;
  item: T; onPress: (item: T) => void; onMenu?: (item: T) => void;
}) {
  const onPress = () => press(item);
  const onMenu = menu && (menu === press ? onPress : () => menu(item));
  const cover = isTV ? size - CARD_PAD * 2 : size;
  const under = fraction != null ? <Bar value={fraction} height={3} /> : rating != null ? <StarsShown rating={rating} /> : null;
  return (
    <Tap haptic onPress={onPress} onMenu={onMenu} accessibilityLabel={label} accessibilityHint={onMenu ? 'Long press for options' : undefined}
      hoverStyle={{ backgroundColor: C.hover, borderRadius: R.md }} style={{ width: size, padding: isTV ? CARD_PAD : 0 }}>
      <View>
        <Cover title={title} uri={uri} size={cover} radius={R.md} marked={local || purchased} />
        {saved ? (
          <View style={{ position: 'absolute', top: 6, right: 6, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.65)', alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="bookmark" size={12} color={onPill(C.accent)} />
          </View>
        ) : null}
        <CoverMarks local={local} purchased={purchased} download={download} />
      </View>
      {/* A remote gets a button to land on for what is a long press elsewhere. */}
      {isTV && onMenu && onMenu !== onPress ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 5 }}>
          <View style={{ flex: 1 }}>{under}</View>
          <Tap onPress={(e) => { e.stopPropagation(); onMenu(); }} hitSlop={10} scaleTo={0.85} accessibilityLabel={`Options for ${title}`} style={{ padding: 4 }}>
            <Ionicons name="ellipsis-horizontal" size={18} color={C.sub} />
          </Tap>
        </View>
      ) : under ? <View style={{ marginTop: 8 }}>{under}</View> : null}
    </Tap>
  );
}) as <T>(props: {
  title: string; uri?: string; size: number; label: string; fraction?: number; rating?: number; saved?: boolean; download?: DownloadBook; local?: boolean; purchased?: boolean;
  item: T; onPress: (item: T) => void; onMenu?: (item: T) => void;
}) => React.ReactElement;

/** A book saved in Discover but not in TorBox yet: there is nothing to play, so it opens its details. */
const SavedCard = React.memo(function SavedCard({ book, col, index, tv, onPress }: {
  book: CatalogBook; col: number; index: number; tv: boolean; onPress: (b: CatalogBook) => void;
}) {
  return (
    <FadeIn index={index} style={{ width: col, marginBottom: 18 }}>
      <Tap haptic onPress={() => onPress(book)} accessibilityLabel={[book.title, book.author, `want to listen, ${notInLibrary()} yet`].filter(Boolean).join(', ')}
        hoverStyle={{ backgroundColor: C.hover, borderRadius: R.md }} style={tv ? { padding: CARD_PAD } : undefined}>
        <View>
          <Cover title={book.title} uri={book.cover} size={tv ? col - CARD_PAD * 2 : col} radius={R.md} />
          <View style={{ position: 'absolute', top: 8, right: 8, backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: R.pill, paddingHorizontal: 8, paddingVertical: 4, flexDirection: 'row', gap: 4, alignItems: 'center' }}>
            <Ionicons name="bookmark" size={12} color={onPill(C.accent)} /><Text style={{ color: onPill(C.text), fontSize: 11, fontWeight: '700' }}>Want to listen</Text>
          </View>
        </View>
        <Text numberOfLines={2} style={[T.title, bookFont(14), { marginTop: 10 }]}>{book.title}</Text>
        {book.author ? <Text numberOfLines={1} style={[T.small, { marginTop: 3 }]}>{book.author}</Text> : null}
        <Text numberOfLines={1} style={[T.small, { marginTop: 4 }]}>{hasAccount() ? `Not in ${debridName()} yet` : 'Saved in Discover'}</Text>
      </Tap>
    </FadeIn>
  );
});

/**
 * One book in the grid. Memoised with stable props (the precomputed metrics object, stable callbacks)
 * so an unrelated Library state change does not re-render every card.
 */
const LibraryCard = React.memo(function LibraryCard({ book, metric, purchased, col, index, tv, onPress, onMenu }: {
  book: TBTorrent;
  metric: BookMetrics;
  purchased: boolean;
  col: number;
  index: number;
  tv: boolean;
  onPress: (b: TBTorrent) => void;
  onMenu: (b: TBTorrent) => void;
}) {
  const dl = metric.download;
  const dots = (
    <Tap onPress={(e) => { e.stopPropagation(); onMenu(book); }} hitSlop={10} scaleTo={0.85} accessibilityLabel={`Options for ${metric.title}`} style={{ padding: 4, marginVertical: -4 }}>
      <Ionicons name="ellipsis-horizontal" size={18} color={C.sub} />
    </Tap>
  );
  return (
    <FadeIn index={index} style={{ width: col, marginBottom: 18 }}>
      <Tap haptic onPress={() => onPress(book)} onMenu={() => onMenu(book)} accessibilityLabel={[metric.label, ...spokenMarks(book.local, purchased)].join(', ')} accessibilityHint="Long press for options" hoverStyle={{ backgroundColor: C.hover, borderRadius: R.md }} style={tv ? { padding: CARD_PAD } : undefined}>
        <View>
          <Cover title={metric.title} uri={metric.cover} size={tv ? col - CARD_PAD * 2 : col} radius={R.md} marked={book.local || purchased} />
          {metric.playing && (
            <View style={{ position: 'absolute', top: 8, left: 8, backgroundColor: C.accent, borderRadius: R.pill, paddingHorizontal: 8, paddingVertical: 4, flexDirection: 'row', gap: 4, alignItems: 'center' }}>
              <Ionicons name="volume-high" size={12} color={C.accentInk} /><Text style={{ color: C.accentInk, fontSize: 11, fontWeight: '800' }}>Now playing</Text>
            </View>
          )}
          <CoverMarks local={book.local} purchased={purchased} download={dl} />
        </View>
        <Text numberOfLines={2} style={[T.title, bookFont(14), { marginTop: 10 }]}>{metric.title}</Text>
        {/* Elsewhere a long press or right-click opens the options; a remote gets a button to land on. */}
        {tv ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 3 }}>
            <Text numberOfLines={1} style={[T.small, { flex: 1 }]}>{metric.author}</Text>
            {dots}
          </View>
        ) : metric.author ? <Text numberOfLines={1} style={[T.small, { marginTop: 3 }]}>{metric.author}</Text> : null}
        {metric.hasProgress && !metric.finished ? <View style={{ marginTop: 8 }}><Bar value={metric.fraction} height={3} /></View> : null}
      </Tap>
    </FadeIn>
  );
});

function AddMagnetSheet({ visible, onClose, token, onAdded, onMeta, onLocal, onConnect }: { visible: boolean; onClose: () => void; onLocal: () => void; onConnect: () => void; token: string; onAdded: (hash?: string) => void; onMeta: (all: Record<string, BookMeta>) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  // The link's own name shows at once; TorBox lists the bare hash until it has found the torrent.
  const saveName = async (hash?: string, name?: string) => {
    if (hash && name) onMeta(await fillMissingMeta({ [hash.toLowerCase()]: parsedDetails(name) }));
  };
  const add = async () => {
    const v = text.trim();
    if (!/^magnet:\?/i.test(v)) return toast('That doesn’t look like a magnet link', 'err');
    setBusy(true);
    try { const dn = magnetDisplayName(v); const res = await addMagnet(token, v, dn); await saveName(res?.hash, dn).catch(() => {}); toast(`Sent to ${debridName()}`); setText(''); onClose(); onAdded(res?.hash); }
    catch (e: any) { toast(e.message, 'err'); }
    finally { setBusy(false); }
  };
  const addHere = async (kind: 'folder' | 'files') => {
    setBusy(true);
    try {
      const res = await addLocal(kind);
      if (!res) return;
      if (!res.found) { toast('No audio files found there', 'err'); return; }
      toast(res.added ? `Added ${res.added === 1 ? '1 book' : `${res.added} books`}` : 'Already in your library');
      onClose(); onLocal();
    } catch (e: any) { toast(e?.message ?? 'Could not add those files', 'err'); }
    finally { setBusy(false); }
  };
  const here = canAddLocal() ? (
    <>
      <Button kind={token ? 'ghost' : 'primary'} label="Choose a folder on this device" icon="folder-open-outline" onPress={() => void addHere('folder')} loading={busy && !token} disabled={busy} />
      <Button kind="ghost" label="Choose audio files" icon="musical-notes-outline" onPress={() => void addHere('files')} disabled={busy} />
    </>
  ) : null;
  // A .torrent file is turned into its magnet link here, then added the same way.
  const addFile = async () => {
    const res = await DocumentPicker.getDocumentAsync({ type: ['application/x-bittorrent', '*/*'], copyToCacheDirectory: true });
    const file = res.canceled ? null : res.assets?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const bytes = new Uint8Array(await (await fetch(file.uri)).arrayBuffer());
      const t = torrentToMagnet(bytes);
      const res = await addMagnet(token, t.magnet, t.name);
      await saveName(res?.hash, t.name).catch(() => {});
      toast(`Sent “${t.name || file.name}” to ${debridName()}`); onClose(); onAdded(res?.hash);
    } catch (e: any) {
      toast(/bencode|torrent|unexpected|invalid/i.test(e?.message ?? '') ? 'That file isn’t a valid .torrent' : e?.message ?? 'Could not add that file', 'err');
    } finally { setBusy(false); }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Add a book">
      {!token ? (
        <View style={{ paddingHorizontal: 20, gap: 12, paddingTop: 4 }}>
          {here}
          <Text style={[T.small, { textAlign: 'center' }]}>{here ? 'Each folder with audio in it becomes a book. Your files stay where they are.' : 'This device has no way to pick files.'}</Text>
          <Button kind="ghost" label="Connect a debrid service" icon="cloud-outline" onPress={() => { onClose(); onConnect(); }} disabled={busy} />
        </View>
      ) : (
      <View style={{ paddingHorizontal: 20, gap: 12, paddingTop: 4 }}>
        <Input value={text} onChangeText={setText} placeholder="magnet:?xt=urn:btih:…" placeholderTextColor={C.faint} accessibilityLabel="Magnet link"
          autoCapitalize="none" autoCorrect={false} multiline
          style={{ backgroundColor: C.bg, color: C.text, borderRadius: R.md, padding: 14, minHeight: 90, maxHeight: 160, textAlignVertical: 'top', borderWidth: 1, borderColor: C.line }} />
        <Button label={`Add to ${debridName()}`} icon="cloud-download-outline" onPress={add} loading={busy} disabled={!text.trim()} />
        {!isTV && <Button kind="ghost" label="Choose a .torrent file" icon="document-attach-outline" onPress={addFile} disabled={busy} />}
        <Text style={[T.small, { textAlign: 'center' }]}>Or find one in Discover → My sources and send it straight to {debridName()}.</Text>
        {here ? <><Text style={T.label}>On this device</Text>{here}</> : null}
      </View>
      )}
    </Sheet>
  );
}

/** A shelf with nothing on it, on a device without an account: what goes there, and how to begin. */
function BlankShelf({ shelf, onAdd, onDiscover }: { shelf: ShelfKey; onAdd: () => void; onDiscover: () => void }) {
  const text = shelf === 'device' ? 'Add the audiobooks you have on this device. They wait here until you start one.'
    : shelf === 'new' ? 'Save a book in Discover to remember it for later.' : 'Books you finish are kept here, with the date and your rating.';
  return (
    <View style={{ marginBottom: 22, paddingHorizontal: 20, maxWidth: 680, gap: 10 }}>
      <Text style={T.h2}>{SHELF_NAMES[shelf]}</Text>
      <View style={{ padding: 16, gap: 14, borderRadius: R.lg, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, alignItems: 'flex-start' }}>
        <Text style={[T.body, { lineHeight: 21 }]}>{text}</Text>
        {shelf === 'device' ? <Button icon="add" label="Add audiobooks" onPress={onAdd} /> : shelf === 'new' ? <Button kind="ghost" icon="search" label="Discover books" onPress={onDiscover} /> : null}
      </View>
    </View>
  );
}

/** What a book is marked with, for where its cover is too small for a badge. */
const bookMarks = (local?: boolean, purchased?: boolean): string[] => [local && 'Local', purchased && 'Purchased'].filter((x): x is string => !!x);
const spokenMarks = (local?: boolean, purchased?: boolean) => bookMarks(local, purchased).map((x) => x.toLowerCase());

/**
 * The badges on a cover: the download in the top right corner, Local and Purchased in the bottom right, one above the other when
 * a book is both. A cover with one at the bottom gets `marked`.
 */
function CoverMarks({ local, purchased, download, style }: { local?: boolean; purchased?: boolean; download?: DownloadBook; style?: ViewStyle }) {
  const marks = bookMarks(local, purchased);
  const rec = Platform.OS !== 'web' ? download : undefined;
  return (
    <>
      {rec ? <View pointerEvents="none" style={[{ position: 'absolute', top: 8, left: 8, right: 8, alignItems: 'flex-end' }, style]}><DownloadMark rec={rec} /></View> : null}
      {marks.length ? (
        <View pointerEvents="none" style={[{ position: 'absolute', bottom: 8, left: 8, right: 8, alignItems: 'flex-end', gap: 4 }, style]}>
          {marks.map((mark) => (
            <View key={mark} style={{ backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: R.pill, paddingHorizontal: 8, paddingVertical: 4 }}>
              <Text numberOfLines={1} style={{ color: onPill(C.accent), fontSize: 11, fontWeight: '700' }}>{mark}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
}

/** Progress while downloading, only a green icon when done. */
function DownloadMark({ rec }: { rec: DownloadBook }) {
  const { text, icon, color: plain } = downloadStatus(rec);
  const color = onPill(plain);
  if (isComplete(rec)) {
    return (
      <View style={{ backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: R.pill, padding: 4 }}>
        <Ionicons name={icon} size={15} color={color} />
      </View>
    );
  }
  return (
    <View style={{ maxWidth: '100%', backgroundColor: 'rgba(0,0,0,0.65)', borderRadius: R.pill, paddingHorizontal: 8, paddingVertical: 4, flexDirection: 'row', gap: 4, alignItems: 'center' }}>
      <Ionicons name={icon} size={12} color={color} />
      <Text numberOfLines={1} style={{ flexShrink: 1, color, fontSize: 11, fontWeight: '700' }}>{text}</Text>
    </View>
  );
}

/** One book on the finished shelf: cover, title, author, finish date and a tappable star rating. */
function FinishedRow({ book, meta, purchased, finishedAt, onOpen, onMenu, onRate }: {
  book: TBTorrent;
  meta: BookMeta;
  purchased: boolean;
  finishedAt?: number;
  onOpen: () => void;
  onMenu: () => void;
  onRate: (star: number) => void;
}) {
  const title = displayTitle(book.name, meta);
  const author = displayAuthor(book.name, meta);
  const bits = [title];
  if (author) bits.push(author);
  if (finishedAt) bits.push(`finished ${formatFinishedDate(finishedAt)}`);
  if (meta.rating != null) bits.push(`rated ${meta.rating} out of 5`);
  const marks = bookMarks(book.local, purchased);
  bits.push(...spokenMarks(book.local, purchased));
  return (
    <Tap haptic onPress={onOpen} onMenu={onMenu} accessibilityLabel={bits.join(', ')} accessibilityHint="Long press for options"
      hoverStyle={{ backgroundColor: C.hover, borderRadius: R.lg }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 10, borderRadius: R.lg, backgroundColor: C.surface, marginBottom: 8 }}>
      <Cover title={title} uri={meta.cover} size={56} radius={R.sm} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text numberOfLines={1} style={[T.title, bookFont(15)]}>{title}</Text>
        {author || finishedAt || marks.length ? (
          <Text numberOfLines={marks.length ? 2 : 1} style={T.small}>
            {[author, ...marks, finishedAt ? `Finished ${formatFinishedDate(finishedAt)}` : ''].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
        {/* Each star is wider than its glyph, for the finger; pull the row left so the first lines up with the text. */}
        <View style={{ marginLeft: -8, marginTop: -4, marginBottom: -6 }}>
          <Stars rating={meta.rating} onRate={onRate} />
        </View>
      </View>
      <Tap onPress={(e) => { e.stopPropagation(); onMenu(); }} hitSlop={8} scaleTo={0.85} accessibilityLabel={`Options for ${title}`} style={{ padding: 6 }}>
        <Ionicons name="ellipsis-horizontal" size={18} color={C.sub} />
      </Tap>
    </Tap>
  );
}

/**
 * A finished book whose torrent has left TorBox: cover, title, author, finish date and stars remain
 * from its synced metadata. Tapping does nothing (not playable); the stars and options still work.
 */
function GoneRow({ meta, purchased, finishedAt, onMenu, onRate }: {
  meta: BookMeta;
  purchased: boolean;
  finishedAt?: number;
  onMenu: () => void;
  onRate: (star: number) => void;
}) {
  const title = meta.title ?? 'Untitled';
  const bits = [title];
  if (meta.author) bits.push(meta.author);
  if (finishedAt) bits.push(`finished ${formatFinishedDate(finishedAt)}`);
  if (meta.rating != null) bits.push(`rated ${meta.rating} out of 5`);
  const away = hasAccount() ? `Not in ${debridName()}` : 'Not here';
  bits.push(away);
  const marks = bookMarks(false, purchased);
  bits.push(...spokenMarks(false, purchased));
  return (
    <Tap onMenu={onMenu} accessibilityLabel={bits.join(', ')} accessibilityHint="Long press for options"
      hoverStyle={{ backgroundColor: C.hover, borderRadius: R.lg }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 10, borderRadius: R.lg, backgroundColor: C.surface, marginBottom: 8 }}>
      <Cover title={title} uri={meta.cover} size={56} radius={R.sm} />
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text numberOfLines={1} style={[T.title, bookFont(15), { flex: 1 }]}>{title}</Text>
          <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: R.pill, backgroundColor: C.elevated, borderWidth: 1, borderColor: C.line }}>
            <Text style={{ color: C.sub, fontSize: 10, fontWeight: '700' }}>{away}</Text>
          </View>
        </View>
        {meta.author || finishedAt || marks.length ? (
          <Text numberOfLines={marks.length ? 2 : 1} style={T.small}>
            {[meta.author, ...marks, finishedAt ? `Finished ${formatFinishedDate(finishedAt)}` : ''].filter(Boolean).join(' · ')}
          </Text>
        ) : null}
        <View style={{ marginLeft: -8, marginTop: -4, marginBottom: -6 }}>
          <Stars rating={meta.rating} onRate={onRate} />
        </View>
      </View>
      <Tap onPress={(e) => { e.stopPropagation(); onMenu(); }} hitSlop={8} scaleTo={0.85} accessibilityLabel={`Options for ${title}`} style={{ padding: 6 }}>
        <Ionicons name="ellipsis-horizontal" size={18} color={C.sub} />
      </Tap>
    </Tap>
  );
}

/**
 * One "read elsewhere" book on the finished shelf: the same shape as a library row, plus a small
 * "Read elsewhere" label. Tapping the row does nothing (there is nothing to play); the stars and the
 * options button still work.
 */
function ElsewhereRow({ entry, inSeries, onMenu, onRate }: {
  entry: ReadElsewhere;
  /** It is one of the books in a download in the library. */
  inSeries: boolean;
  onMenu: () => void;
  onRate: (star: number) => void;
}) {
  const bits = [entry.title];
  if (entry.author) bits.push(entry.author);
  if (entry.finishedAt) bits.push(`finished ${formatFinishedDate(entry.finishedAt)}`);
  if (entry.rating != null) bits.push(`rated ${entry.rating} out of 5`);
  return (
    <Tap onMenu={onMenu} accessibilityLabel={bits.join(', ')} accessibilityHint="Long press for options"
      hoverStyle={{ backgroundColor: C.hover, borderRadius: R.lg }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 14, padding: 10, borderRadius: R.lg, backgroundColor: C.surface, marginBottom: 8 }}>
      <Cover title={entry.title} uri={entry.cover} size={56} radius={R.sm} />
      <View style={{ flex: 1, gap: 3 }}>
        <Text numberOfLines={1} style={[T.title, bookFont(15)]}>{entry.title}</Text>
        {/* The label shares the author line: beside the stars there is no room on a phone. */}
        <Text numberOfLines={1} style={T.small}>
          {[entry.author, [inSeries ? 'Finished' : 'Read elsewhere', formatFinishedDate(entry.finishedAt)].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}
        </Text>
        <View style={{ marginLeft: -8, marginTop: -4, marginBottom: -6 }}>
          <Stars rating={entry.rating} onRate={onRate} />
        </View>
      </View>
      <Tap onPress={(e) => { e.stopPropagation(); onMenu(); }} hitSlop={8} scaleTo={0.85} accessibilityLabel={`Options for ${entry.title}`} style={{ padding: 6 }}>
        <Ionicons name="ellipsis-horizontal" size={18} color={C.sub} />
      </Tap>
    </Tap>
  );
}

