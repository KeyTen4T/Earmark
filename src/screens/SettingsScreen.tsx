import React, { useRef, useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, Linking, useWindowDimensions, Animated, Platform, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, R, T, THEMES, THEME_ORDER, badgeColor } from '../theme';
import { ReadStylePicker } from '../components/ReadStylePicker';
import { chooseTheme, setFollowPhone, themePrefs } from '../use-theme';
import app from '../../app.json';
import { Tap, Sheet, Lingering, Button, Chip, toast, saveFailed, IconName, IconButton, useKeyboardHeight, HeroHeader, StickyBar, useScrollY, FadeIn, confirmAction, Input, FocusSwitch, Bar } from '../components/ui';
import type { ScraperDef } from '../scrapers/engine';
import { pickScraperFiles, pickEbookServerFiles, fetchScrapers, parseScrapers, EXAMPLE_SCRAPER } from '../scrapers/importer';
import { makeBackupFile, requireLibrary, makeSetupFile, pickImportFile, applyBackupFile, applySetupFile, exportBackupFile } from '../backup-io';
import { backupSummary, homeServersIn, setupSummary, type ImportFile } from '../backup';
import { usePlayerActions, usePlayerPrefs } from '../player/PlayerContext';
import { homePermit, homeServer, permittedHome, setHomePermits } from '../scrapers/home-network';
import { SourceEditor } from '../components/SourceEditor';
import { AiProvider, providerFor, providerName, pickModel, cleanKey } from '../recommend';
import {
  getAiKey, setAiKey,
  loadReadalongServerUrl, saveReadalongServerUrl, getReadalongServerToken,
  setReadalongServerToken, clearReadalongServer,
  loadEbookServers, putEbookServer, removeEbookServer,
  saveDismissedUpdate, loadReadElsewhere, loadRemovedReadElsewhere, saveHomePermit, loadKindleGist } from '../storage';
import { checkForUpdate, startUpdate, updatesInApp, restartToUpdate, cancelUpdate, currentVersion, knownUpdate, setKnownUpdate, subscribeUpdate, getInstallState, subscribeInstall } from '../update';
import { summary, type Release } from '../update-check';
import { progressFraction, progressLabel, type InstallState } from '../update-install';
import { testServer, normalizeServerUrl, insecureServerUrl, sameServer } from '../readalong/server';
import { askServer, isHttpUrl, looksLikeEpub, presetLink, serverFromFile, siteOf } from '../readalong/ebookSearch';
import { replacedBy, serverId, type EbookServer } from '../readalong/ebook-servers';
import { readRemoteFile } from '../scrapers/remote-file';
import { fetchMe, setHcToken, getHcToken, cachedMe, fetchHardcoverHistory, HcUser } from '../hardcover';
import { pickGoodreadsExport, applyReadingPlan } from '../reading-import';
import { planReadingImport, type ImportPlan, type LibraryBook, type ReadElsewhere } from '../reading-history';
import { getSyncStatus, subscribeSyncStatus, onSyncApplied, connectSync, disconnectSync, getSyncToken, syncNow, type SyncStatus } from '../sync';
import { connectReader, disconnectReader } from '../kindle';
import { getDownloads, subscribeDownloads, totalBytesUsed, removeAllDownloads, toMove, moveDownloads, usesSharedFolder, isWifiOnly, setWifiOnly } from '../downloads';
import { formatBytes } from '../scrapers/template';
import type { Downloads } from '../downloads/state';
import { toggleNarrator } from '../narrators';
import { isTV, useLayout } from '../layout';
import { ShelfScroll } from '../components/ShelfScroll';
import type { TBTorrent } from '../torbox';
import type { BookMeta } from '../storage';
import { ListeningStatsSheet } from './ListeningStats';
import { DownloadsSheet } from '../components/DownloadsSheet';
import { debridName, hasAccount } from '../debrid';

/** A section to show, for a link from another screen. A new object each time, so the same one can be asked for again. */
import { canAutoBackup, getAutoBackup, onAutoBackup, startAutoBackup, stopAutoBackup } from '../auto-backup-io';

export type SettingsJump = { to: 'Sources' | 'Connections' };

function SettingsScreenView({ jump, builtins, userScrapers, disabled, narrators, library, books, meta, readElsewhere, onScrapers, onDisabled, onNarrators, onReadElsewhere, onImported, onSignOut, onConnect, onPlay, bottomPad }: {
  jump?: SettingsJump | null;
  builtins: ScraperDef[];
  userScrapers: ScraperDef[];
  disabled: string[];
  narrators: string[];
  library: LibraryBook[];
  books: TBTorrent[];
  meta: Record<string, BookMeta>;
  readElsewhere: ReadElsewhere[];
  onScrapers: (s: ScraperDef[]) => void;
  onDisabled: (ids: string[]) => void;
  onNarrators: (list: string[]) => void;
  onReadElsewhere: (list: ReadElsewhere[]) => void;
  onImported: () => void;
  onSignOut: () => void;
  onConnect: () => void; // no account yet: opens the page that asks for one
  onPlay: (b: TBTorrent) => void;
  bottomPad: number;
}) {
  const insets = useSafeAreaInsets();
  const player = usePlayerActions();
  const prefs = usePlayerPrefs();
  const { y, onScroll } = useScrollY();
  const [editing, setEditing] = useState<{ source: ScraperDef; isNew?: boolean } | null>(null);
  const [importMode, setImportMode] = useState<null | 'url' | 'paste'>(null);
  const [importText, setImportText] = useState('');
  const [busy, setBusy] = useState(false);
  const [formatOpen, setFormatOpen] = useState(false);
  const [hcUser, setHcUser] = useState<HcUser | null>(null);
  const [hcOpen, setHcOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const page = useRef<ScrollView>(null);
  const tops = useRef<Partial<Record<SettingsJump['to'], number>>>({});
  const wanted = useRef<SettingsJump['to'] | null>(null);
  const goThere = () => {
    const at = wanted.current && tops.current[wanted.current];
    if (at == null) return; // not laid out yet: onTop comes back here
    wanted.current = null;
    page.current?.scrollTo({ y: Math.max(0, Number(at) - insets.top - 60), animated: true });
  };
  const onTop = (section: SettingsJump['to']) => (at: number) => { tops.current[section] = at; if (wanted.current === section) setTimeout(goThere, 50); };
  useEffect(() => {
    if (!jump) return;
    if (jump.to === 'Sources') setAdvanced(true); // they are in there
    wanted.current = jump.to;
    const id = setTimeout(goThere, 300); // once the page is on screen again
    return () => clearTimeout(id);
  }, [jump]);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiProvider, setAiProvider] = useState<AiProvider | null>(null);
  const [syncOpen, setSyncOpen] = useState(false);
  const [kindleOpen, setKindleOpen] = useState(false);
  const [kindleOn, setKindleOn] = useState(false);
  const reloadKindle = useCallback(() => { void loadKindleGist().then((id) => setKindleOn(!!id)); }, []);
  useEffect(reloadKindle, [reloadKindle]);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(() => getSyncStatus());
  useEffect(() => subscribeSyncStatus(setSyncStatus), []);
  const [importData, setImportData] = useState<ImportFile | null>(null);
  const [backupBusy, setBackupBusy] = useState<null | 'export' | 'setup' | 'merge' | 'replace' | 'auto'>(null);
  const [auto, setAuto] = useState(getAutoBackup);
  useEffect(() => onAutoBackup(setAuto), []);
  const [downloads, setDownloads] = useState<Downloads>(() => getDownloads());
  useEffect(() => subscribeDownloads(setDownloads), []);
  const [downloadListOpen, setDownloadListOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [known, setKnown] = useState<Release | null>(() => knownUpdate());
  useEffect(() => subscribeUpdate(() => setKnown(knownUpdate())), []);
  const [installState, setInstallState] = useState<InstallState>(() => getInstallState());
  useEffect(() => subscribeInstall(setInstallState), []);
  useEffect(() => { getAiKey().then((k) => setAiProvider(k ? providerFor(k) : null)); }, []);
  const [raOpen, setRaOpen] = useState(false);
  const [raServer, setRaServer] = useState<{ url: string; token: boolean } | null>(null);
  const reloadRaServer = useCallback(() => {
    Promise.all([loadReadalongServerUrl(), getReadalongServerToken()])
      .then(([u, t]) => setRaServer({ url: u, token: !!t }), () => setRaServer({ url: '', token: false }));
  }, []);
  useEffect(() => { reloadRaServer(); }, [reloadRaServer]);
  const [ebookEditing, setEbookEditing] = useState<EbookServer | 'new' | null>(null);
  const [statsOpen, setStatsOpen] = useState(false);
  const [narratorsOpen, setNarratorsOpen] = useState(false);
  const [ebookServers, setEbookServers] = useState<EbookServer[]>([]);
  const reloadEbookServers = useCallback(() => { loadEbookServers().then(setEbookServers, () => {}); }, []);
  useEffect(() => { reloadEbookServers(); }, [reloadEbookServers]);
  // A sync can bring a server from another device; refresh the list without a restart.
  useEffect(() => onSyncApplied(reloadEbookServers), [reloadEbookServers]);

  useEffect(() => { getHcToken().then((t) => (t ? cachedMe().then(setHcUser) : null)); }, []);

  // Long pasted JSON scrolls inside the box, so the Import button under it always stays on screen.
  const { height } = useWindowDimensions();
  const kb = useKeyboardHeight();
  const pasteMax = Math.max(90, (kb ? height - kb - insets.top : height * 0.8) - 210);

  const all = [...builtins, ...userScrapers];
  const builtinIds = new Set(builtins.map((s) => s.id));

  const install = (defs: ScraperDef[], errors: string[] = []) => {
    if (errors.length) toast(errors[0], 'err');
    if (!defs.length) return;
    const next = [...userScrapers];
    let added = 0, updated = 0;
    for (const d of defs) {
      if (builtinIds.has(d.id)) { toast(`"${d.id}" clashes with a built-in source; change its id`, 'err'); continue; }
      const i = next.findIndex((s) => s.id === d.id);
      if (i >= 0) { next[i] = d; updated++; } else { next.push(d); added++; }
    }
    onScrapers(next);
    if (added + updated) toast([added && `${added} added`, updated && `${updated} updated`].filter(Boolean).join(', '));
  };

  const importFile = async () => {
    try { const r = await pickScraperFiles(); if (r) install(r.defs, r.errors); }
    catch (e: any) { toast(e.message, 'err'); }
  };

  const importOther = async () => {
    setBusy(true);
    try {
      const defs = importMode === 'url' ? await fetchScrapers(importText.trim()) : parseScrapers(importText);
      install(defs);
      setImportMode(null); setImportText('');
    } catch (e: any) { toast(e.message, 'err'); }
    finally { setBusy(false); }
  };

  // Lets a source use its own server at home, or stops it. Only ever from the switch, for the definition on screen.
  const [homePermits, setPermits] = useState(0); // bumped so the editor reads the new permission
  const allowHome = async (def: ScraperDef, allow: boolean) => {
    const server = homeServer(def);
    if (allow && !(await confirmAction('Allow this source on your home network?',
      `“${def.name}” will be able to send requests to ${server}. Earmark can’t check what those requests do there.\n\n`
      + 'Only allow a source you host or wrote yourself. A harmful one could change settings or read data on that server.\n\n'
      + 'The rest of your home network stays blocked, and this turns off if an import changes the source.', 'Allow'))) return;
    setHomePermits(await saveHomePermit(def.id, allow ? homePermit(def) : null));
    setPermits((n) => n + 1);
  };

  // Saving replaces the source that was opened (even if its id was edited); a new one is appended.
  const saveSource = (def: ScraperDef) => {
    if (!editing) return;
    // The user's own edit keeps the permission while the source stays on the same server.
    const home = editing.isNew ? null : permittedHome(editing.source);
    if (home) {
      const keep = def.id === editing.source.id && homeServer(def) === home;
      void saveHomePermit(editing.source.id, keep ? homePermit(def) : null).then((all) => { setHomePermits(all); setPermits((n) => n + 1); }, saveFailed);
    }
    const i = editing.isNew ? -1 : userScrapers.findIndex((s) => s.id === editing.source.id);
    onScrapers(i >= 0 ? userScrapers.map((s, j) => (j === i ? def : s)) : [...userScrapers, def]);
    if (!editing.isNew && def.id !== editing.source.id) onDisabled(disabled.map((d) => (d === editing.source.id ? def.id : d)));
    setEditing({ source: def });
    toast('Source saved');
  };

  // Opens an unsaved copy with a free id, so the original stays untouched.
  const duplicateSource = (def: ScraperDef) => {
    const ids = new Set(all.map((s) => s.id));
    let id = `${def.id}-copy`;
    for (let n = 2; ids.has(id); n++) id = `${def.id}-copy${n}`;
    setEditing({ source: { ...def, id, name: `${def.name} (copy)` }, isNew: true });
  };

  const newSource = () => {
    const ids = new Set(all.map((s) => s.id));
    const def = JSON.parse(EXAMPLE_SCRAPER) as ScraperDef;
    for (let n = 2; ids.has(def.id); n++) def.id = `my-source-${n}`;
    setEditing({ source: def, isNew: true });
  };

  const toggle = (id: string, on: boolean) => onDisabled(on ? disabled.filter((d) => d !== id) : [...disabled, id]);

  const removeAll = async () => {
    if (!(await confirmAction('Remove all downloads?', 'Every downloaded book is deleted from this device. You can download them again later.', 'Remove all'))) return;
    await removeAllDownloads();
    toast('Downloads removed');
  };

  const [moving, setMoving] = useState('');
  const movable = moving ? null : toMove(downloads);
  const moveBooks = async () => {
    if (!movable || !(await confirmAction('Move your downloaded books?',
      `${formatBytes(movable.bytes)} goes to a folder on this device that other apps can open too. Earmark keeps playing the books, also offline. Keep it open until this is done.\n\nUninstalling Earmark deletes that folder and every book in it.`,
      'Move'))) return;
    setMoving('Moving your books…');
    try {
      await moveDownloads((m) => setMoving(`Moving your books: ${m.left} ${m.left === 1 ? 'file' : 'files'} to go…`));
      toast('Your books are in Earmark’s folder');
    } catch (e: any) { toast(`Couldn’t move every book: ${e?.message ?? 'unknown error'}`, 'err'); } finally { setMoving(''); }
  };

  const signOut = async () => {
    if (!(await confirmAction(`Sign out of ${debridName()}?`, `This removes your API key from this device. Your books stay in ${debridName()}.`, 'Sign out'))) return;
    onSignOut();
  };

  const setAutoOn = async (on: boolean) => {
    if (backupBusy) return;
    setBackupBusy('auto');
    try {
      if (!on) await stopAutoBackup();
      else if (await startAutoBackup()) toast('First backup saved');
    } catch (e: any) { toast(e?.message ?? 'Could not save a backup there', 'err'); }
    finally { setBackupBusy(null); }
  };

  const exportData = async () => {
    if (backupBusy) return;
    setBackupBusy('export');
    try {
      const r = await exportBackupFile(await makeBackupFile());
      if (r === 'saved') toast('Backup saved');
    } catch (e: any) { toast(e?.message ?? 'Could not export data', 'err'); }
    finally { setBackupBusy(null); }
  };

  // The setup file is a copy of the source definitions, so a source's address may carry personal ids.
  const shareSetup = async () => {
    if (backupBusy) return;
    if (!(await confirmAction('Share my setup?',
      'The file contains your source definitions exactly as they are on this device. A source’s address can include personal IDs, so only send it to people you trust.',
      'Share'))) return;
    setBackupBusy('setup');
    try {
      const r = await exportBackupFile(await makeSetupFile());
      if (r === 'saved') toast('Setup saved');
    } catch (e: any) { toast(e?.message ?? 'Could not share your setup', 'err'); }
    finally { setBackupBusy(null); }
  };

  const pickImport = async () => {
    try {
      const f = await pickImportFile();
      if (f?.kind === 'backup') requireLibrary(); // said here: a message would be hidden behind the open sheet
      if (f) setImportData(f);
    } catch (e: any) { toast(e?.message ?? 'Could not read that file', 'err'); }
  };

  /** A file can come from anyone, and an EPUB server on the home network is asked by this device. Your own backup may well have one. */
  const homeServersOk = async (file: ImportFile): Promise<boolean> => {
    const home = homeServersIn(file, ebookServers.map((s) => s.url));
    return !home.length || confirmAction(home.length === 1 ? 'Add a server on your home network?' : 'Add servers on your home network?',
      `This file adds ${home.length === 1 ? 'an EPUB server' : 'EPUB servers'} at ${home.join(', ')}. Earmark would search there from this device. Only go on if you know ${home.length === 1 ? 'it' : 'them'}.`,
      'Import');
  };

  const applyImport = async (mode: 'merge' | 'replace') => {
    if (!importData || importData.kind !== 'backup') return;
    if (mode === 'replace' && !(await confirmAction('Replace all data on this device?',
      `This overwrites progress, ratings and the rest on this device${syncStatus.connected ? ', and — with sync on — on your other devices' : ''}.`,
      'Replace'))) return;
    if (!(await homeServersOk(importData))) return;
    setBackupBusy(mode);
    try {
      const s = backupSummary(importData);
      const next = await applyBackupFile(importData, mode);
      onScrapers(next.sources);
      onDisabled(next.disabled);
      onNarrators(next.narrators);
      onReadElsewhere(next.readElsewhere);
      reloadEbookServers();
      reloadRaServer();
      setImportData(null);
      toast(`${mode === 'replace' ? 'Replaced' : 'Merged'}: ${s.withProgress} books with progress, ${s.sources} sources`);
    } catch (e: any) { toast(e?.message ?? 'Could not import the backup', 'err'); }
    finally { setBackupBusy(null); }
  };

  // A setup file only adds: the sources and EPUB servers it carries that are not here.
  const addSetup = async () => {
    if (!importData || importData.kind !== 'setup' || backupBusy) return;
    if (!(await homeServersOk(importData))) return;
    setBackupBusy('setup');
    try {
      const have = new Set(userScrapers.map((s) => s.id));
      const added = importData.data.sources.filter((s) => !have.has(s.id)).length;
      const next = await applySetupFile(importData);
      const servers = next.ebookServers.length - ebookServers.length;
      onScrapers(next.sources);
      reloadEbookServers();
      setImportData(null);
      const what = [added && `${added} source${added === 1 ? '' : 's'}`, servers > 0 && `${servers} EPUB server${servers === 1 ? '' : 's'}`].filter(Boolean);
      toast(what.length ? `Added ${what.join(' and ')}` : 'Nothing new to add');
    } catch (e: any) { toast(e?.message ?? 'Could not add the setup', 'err'); }
    finally { setBackupBusy(null); }
  };

  // A changed address stays switched off; a removed one leaves nothing behind.
  const serverDisabled = (ids: string[], was: string | null, now: string | null) =>
    was && was !== now && ids.includes(serverId(was)) ? ids.flatMap((d) => (d !== serverId(was) ? [d] : now ? [serverId(now)] : [])) : ids;
  const ebookServersChanged = (list: EbookServer[], was: string | null, now: string | null) => {
    setEbookServers(list);
    const next = serverDisabled(disabled, was, now);
    if (next !== disabled) onDisabled(next);
  };
  const importEbookServers = async () => {
    try {
      const picked = await pickEbookServerFiles();
      if (!picked) return;
      let list = ebookServers;
      let off = disabled;
      for (const s of picked.servers) {
        const was = replacedBy(list, s)?.url ?? null;
        list = await putEbookServer(s, was);
        const next = serverDisabled(off, was, s.url);
        setEbookServers(list);
        if (next !== off) { off = next; onDisabled(off); }
      }
      const n = picked.servers.length;
      if (picked.errors.length) toast(picked.errors.join('\n'), 'err');
      else toast(n === 1 ? `${picked.servers[0].name} added` : `${n} EPUB servers added`);
    } catch (e: any) { toast(e?.message ?? 'Could not import that', 'err'); }
  };

  // The manual check ignores both the 24 h throttle and the version the user dismissed.
  const checkUpdates = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const { release, newer } = await checkForUpdate();
      if (!newer) { toast(`Earmark ${currentVersion()} is the latest version`); return; }
      setKnownUpdate(release);
      const body = `${summary(release.notes, 6)}\nYou have ${currentVersion()}.`;
      if (await confirmAction(`Earmark ${release.version} is available`, body, updatesInApp() ? 'Update' : 'Download')) startUpdate(release);
      else await saveDismissedUpdate(release.version);
    } catch (e: any) {
      toast(e.message ?? 'Could not check for updates', 'err');
    } finally {
      setChecking(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <Animated.ScrollView ref={page} onScroll={onScroll} scrollEventThrottle={16} contentContainerStyle={{ paddingTop: insets.top + 12, paddingBottom: bottomPad + 24, paddingHorizontal: 20, maxWidth: 720 }}>
        <HeroHeader y={y} label="Make it yours" title="Settings" style={{ marginBottom: 22 }} />

        <Section title="Playback">
          <View style={{ padding: 14, gap: 10 }}>
            <Text style={T.body}>Skip back</Text>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {[5, 10, 15, 30, 45].map((n) => <Chip key={n} label={`${n}s`} active={prefs.skipBack === n} onPress={() => player.setSkips(n, prefs.skipForward)} />)}
            </View>
            <Text style={[T.body, { marginTop: 6 }]}>Skip forward</Text>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              {[10, 15, 30, 45, 60].map((n) => <Chip key={n} label={`${n}s`} active={prefs.skipForward === n} onPress={() => player.setSkips(prefs.skipBack, n)} />)}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 6 }}>
              <View style={{ flex: 1 }}>
                <Text style={T.body}>Rewind after a pause</Text>
                <Text style={[T.small, { marginTop: 2 }]}>Goes back 2–20 s, longer for longer pauses</Text>
              </View>
              <FocusSwitch value={prefs.rewindAfterPause} onValueChange={player.setRewindAfterPause}
                accessibilityLabel="Rewind after a pause"
                trackColor={{ false: C.line, true: C.accent }} thumbColor={C.thumb}
                {...({ activeThumbColor: C.thumb, activeTrackColor: C.accent } as any)} />
            </View>
            {isTV ? (
              <>
                <Text style={[T.body, { marginTop: 6 }]}>Seek bar step</Text>
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                  {[5, 10, 15, 30, 60].map((n) => <Chip key={n} label={`${n}s`} active={prefs.seekStep === n} onPress={() => player.setSeekStep(n)} />)}
                </View>
                <Text style={T.small}>How far Left and Right move the seek bar in the player.</Text>
                <Text style={[T.body, { marginTop: 6 }]}>Surround sound</Text>
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                  <Chip label="Auto (Dolby Digital 5.1)" active={prefs.surround === 'auto'} onPress={() => player.setSurround('auto')} />
                  <Chip label="Stereo" active={prefs.surround === 'stereo'} onPress={() => player.setSurround('stereo')} />
                </View>
                <Text style={T.small}>Sends 5.1 books as Dolby Digital when the TV or soundbar takes it. Plays at 1× only; other speeds are stereo.</Text>
              </>
            ) : null}
          </View>
        </Section>

        <Section title="Look">
          <ThemePicker />
          <View style={{ height: 1, backgroundColor: C.line }} />
          <ReadStylePicker />
        </Section>

        {Platform.OS !== 'web' && (
          <Section title="Downloads">
            <View style={{ padding: 14, gap: 12 }}>
              <Text style={T.body}>
                {totalBytesUsed() > 0
                  ? `${formatBytes(totalBytesUsed())} of books stored on this device for offline listening.`
                  : 'No books downloaded for offline listening yet.'}
              </Text>
              {Object.keys(downloads).length > 0 && (
                <Button kind="ghost" icon="cloud-download-outline" label="Show downloaded books" onPress={() => setDownloadListOpen(true)} />
              )}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ flex: 1 }}>
                  <Text style={T.body}>Download on Wi-Fi only</Text>
                  <Text style={[T.small, { marginTop: 2 }]}>Away from Wi-Fi, downloads wait. You can still start one on mobile data from its menu or under Downloads.</Text>
                </View>
                <FocusSwitch value={isWifiOnly()} onValueChange={setWifiOnly} accessibilityLabel="Download on Wi-Fi only"
                  trackColor={{ false: C.line, true: C.accent }} thumbColor={C.thumb}
                  {...({ activeThumbColor: C.thumb, activeTrackColor: C.accent } as any)} />
              </View>
              {usesSharedFolder() && (
                <View style={{ gap: 4 }}>
                  <Text style={T.small}>New downloads go to Android/media/app.earmark.audiobooks, which a file manager, a computer or another player can open too.</Text>
                  <Text style={[T.small, { color: C.danger }]}>Uninstalling Earmark deletes that folder and every book in it. Moving, renaming or deleting files there breaks the book in Earmark until you download it again.</Text>
                </View>
              )}
              {moving ? <Text style={T.body}>{moving}</Text> : movable && (
                <Button kind="ghost" icon="folder-open-outline" label={`Move older downloads there · ${formatBytes(movable.bytes)}`} onPress={() => void moveBooks()} />
              )}
              <Button kind="danger" icon="trash-outline" label="Remove all downloads"
                disabled={Object.keys(downloads).length === 0} onPress={removeAll} />
            </View>
          </Section>
        )}

        <Section title="Listening">
          <Row onPress={() => setStatsOpen(true)}
            left={<Badge icon="stats-chart" color={C.accent} />}
            title="Listening stats"
            sub="Time listened this week and this year, streaks and top books"
            right={<Ionicons name="chevron-forward" size={18} color={C.faint} />} />
          <Row last onPress={() => setNarratorsOpen(true)}
            left={<Badge icon="heart" color="#FF6B6B" />}
            title="Narrators you follow"
            sub={narrators.length ? `${narrators.length} followed` : 'Follow narrators from a search result'}
            right={<Ionicons name="chevron-forward" size={18} color={C.faint} />} />
        </Section>

        <Section title="Connections" onTop={onTop('Connections')}>
          {hasAccount() ? null : (
            <Row onPress={onConnect} left={<Badge icon="cloud-outline" color={C.accent} />} title="Connect a debrid service" sub="Optional: stream books from your own account" right={<Ionicons name="chevron-forward" size={18} color={C.faint} />} />
          )}
          <Row onPress={() => setSyncOpen(true)}
            left={<Badge icon="sync-outline" color="#3D7BFF" />}
            title="Sync between devices"
            sub={!syncStatus.connected ? syncStatus.error || 'Sync progress across your devices'
              : syncStatus.versionTooNew ? 'Update the app to sync'
              : syncStatus.error ? syncStatus.error
              : syncStatus.lastSyncAt ? `Synced ${relativeTime(syncStatus.lastSyncAt)}` : 'Connected'}
            right={<Ionicons name="chevron-forward" size={18} color={C.faint} />} />
          <Row onPress={() => setHcOpen(true)}
            left={<Badge icon="bookmarks" color={C.hc} />}
            title="Hardcover"
            sub={hcUser ? `Connected as @${hcUser.username}` : 'Sync progress and finished books'}
            right={<Ionicons name="chevron-forward" size={18} color={C.faint} />} />
          <Row last={!hasAccount()} onPress={() => setAiOpen(true)}
            left={<Badge icon="sparkles" color="#2BB673" />}
            title="AI features"
            sub={aiProvider ? `On, with ${providerName(aiProvider)}` : 'Recaps, answers and quizzes, with a free key of your own'}
            right={<Ionicons name="chevron-forward" size={18} color={C.faint} />} />
          {hasAccount() ? <Row last onPress={signOut} left={<Badge icon="log-out-outline" color={C.danger} />} title={`Sign out of ${debridName()}`} sub="Removes your API key from this device" /> : null}
        </Section>

        <Section title="Backup">
          {isTV ? (
            <Text style={[T.body, { padding: 14 }]}>Backups are made from the phone or desktop app.</Text>
          ) : (
            <>
              {canAutoBackup() ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderBottomWidth: 1, borderBottomColor: C.line }}>
                  <Badge icon="shield-checkmark-outline" color="#4ADE80" />
                  <View style={{ flex: 1 }}>
                    <Text style={T.title}>Back up every day</Text>
                    <Text style={[T.small, { marginTop: 2 }, auto.error ? { color: C.danger } : null]}>
                      {auto.error ? `The last one failed: ${auto.error}`
                        : auto.on && auto.at ? `Saved ${relativeTime(auto.at)} · ${auto.files.length} kept`
                          : `Keeps a week, and one for each of three months, in ${Platform.OS === 'web' ? 'Documents/Earmark backups' : 'a folder you pick'}`}
                    </Text>
                  </View>
                  {backupBusy === 'auto' ? <ActivityIndicator color={C.accent} /> : (
                    <FocusSwitch value={auto.on} onValueChange={(v) => { void setAutoOn(v); }} accessibilityLabel="Back up every day"
                      trackColor={{ false: C.line, true: C.accent }} thumbColor={C.thumb}
                      {...({ activeThumbColor: C.thumb, activeTrackColor: C.accent } as any)} />
                  )}
                </View>
              ) : null}
              <Row onPress={exportData}
                left={<Badge icon="download-outline" color="#4ADE80" />}
                title="Export data"
                sub="Save progress, ratings, sources and settings to a file"
                right={backupBusy === 'export' ? <ActivityIndicator color={C.accent} /> : <Ionicons name="chevron-forward" size={18} color={C.faint} />} />
              <Row last onPress={pickImport}
                left={<Badge icon="cloud-upload-outline" color="#4ADE80" />}
                title="Restore or import"
                sub="From a backup or a setup file"
                right={<Ionicons name="chevron-forward" size={18} color={C.faint} />} />
            </>
          )}
        </Section>
        {!isTV && <Text style={[T.small, { marginTop: -12, marginBottom: 22 }]}>Keys and tokens are never included in a backup or setup file.</Text>}

        <Section title="App">
          <Row last={installState.phase === 'idle'} onPress={checkUpdates}
            left={<Badge icon="cloud-download-outline" color={C.accent} />}
            title="Check for updates"
            sub={checking ? 'Checking…' : known ? `${known.version} available` : `Earmark ${app.expo.version}`}
            right={checking ? <ActivityIndicator color={C.accent} /> : <Ionicons name="chevron-forward" size={18} color={C.faint} />} />
          {installState.phase !== 'idle' && (
            <UpdateStatus install={installState} release={known}
              onRetry={() => { if (known) startUpdate(known); }}
              onCancel={cancelUpdate}
              onRestart={() => {
                if (player.isPlaying()) player.toggle(); // pausing saves the spot
                setTimeout(restartToUpdate, 500);
              }}
              onOpenPage={() => { if (known) void Linking.openURL(known.pageUrl); }} />
          )}
        </Section>

        <Section title="Advanced">
          <Row last onPress={() => setAdvanced((v) => !v)}
            left={<Badge icon="construct-outline" color={C.sub} />}
            title={advanced ? 'Hide advanced settings' : 'Show advanced settings'}
            sub="Sources, EPUB servers, read-along, Kindle, importing and sharing"
            right={<Ionicons name={advanced ? 'chevron-up' : 'chevron-down'} size={18} color={C.faint} />} />
        </Section>
        {advanced ? (<>
        <Section title="Sources" onTop={onTop('Sources')} action={<Tap onPress={() => setFormatOpen(true)}><Text style={{ color: C.accent, fontWeight: '700' }}>Format guide</Text></Tap>}>
          {all.map((s, i) => {
            const on = !disabled.includes(s.id);
            return (
              <Row key={s.id} last={i === all.length - 1} onPress={() => setEditing({ source: s })}
                left={<View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: C.elevated, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ fontSize: 18 }}>{s.icon ?? '🔎'}</Text></View>}
                title={s.name}
                sub={`${builtinIds.has(s.id) ? 'Built-in' : 'Imported'} · ${s.type.toUpperCase()}${s.version ? ` · v${s.version}` : ''}`}
                right={<FocusSwitch value={on} onValueChange={(v) => toggle(s.id, v)} accessibilityLabel={`Enable ${s.name}`}
                  trackColor={{ false: C.line, true: C.accent }} thumbColor={C.thumb}
                  {...({ activeThumbColor: C.thumb, activeTrackColor: C.accent } as any)} />} />
            );
          })}
        </Section>
        <Text style={[T.small, { marginTop: -12, marginBottom: 12 }]}>Tap a source to edit it and test searches.</Text>
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
          {!isTV && <Button kind="ghost" label="Import file" icon="document-attach-outline" onPress={importFile} style={{ flex: 1 }} />}
          <Button kind="ghost" label="New" icon="add" onPress={newSource} style={{ flex: 1 }} />
        </View>
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 26 }}>
          <Button kind="ghost" label="From URL" icon="link-outline" onPress={() => setImportMode('url')} style={{ flex: 1 }} />
          <Button kind="ghost" label="Paste" icon="clipboard-outline" onPress={() => setImportMode('paste')} style={{ flex: 1 }} />
        </View>

        <Section title="EPUB servers">
          {ebookServers.length ? ebookServers.map((s, i) => (
            <Row key={s.url} last={i === ebookServers.length - 1} onPress={() => setEbookEditing(s)}
              left={<Badge icon="search" color="#E08D3C" />}
              title={s.name} sub={siteOf(s.url)}
              right={<FocusSwitch value={!disabled.includes(serverId(s.url))} onValueChange={(v) => toggle(serverId(s.url), v)} accessibilityLabel={`Enable ${s.name}`}
                trackColor={{ false: C.line, true: C.accent }} thumbColor={C.thumb}
                {...({ activeThumbColor: C.thumb, activeTrackColor: C.accent } as any)} />} />
          )) : (
            <Row last left={<Badge icon="search" color={C.faint} />} title="None yet" sub="Read-alongs need one to find a book’s EPUB" />
          )}
        </Section>
        <Text style={[T.small, { marginTop: -12, marginBottom: 12 }]}>Where read-alongs and quizzes look for a book’s EPUB. All that are on are searched at once.</Text>
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 26 }}>
          <Button kind="ghost" label="Import file" icon="document-attach-outline" onPress={importEbookServers} style={{ flex: 1 }} />
          <Button kind="ghost" label="Add EPUB server" icon="add" onPress={() => setEbookEditing('new')} style={{ flex: 1 }} />
        </View>

        <Section title="Read-along and Kindle">
          <Row onPress={() => setRaOpen(true)}
            left={<Badge icon="book-outline" color="#E08D3C" />}
            title="Read-along server"
            sub={raServer?.url && raServer.token ? 'Connected — books build on the server'
              : raServer?.url ? 'Add the token to finish setup'
              : 'Not set — books build on the computer'}
            right={<Ionicons name="chevron-forward" size={18} color={C.faint} />} />
          <Row last onPress={() => setKindleOpen(true)}
            left={<Badge icon="tablet-portrait-outline" color="#E08D3C" />}
            title="Kindle with KOReader"
            sub={kindleOn ? 'On — reading and listening share one place' : 'Off — read on from where you stopped listening'}
            right={<Ionicons name="chevron-forward" size={18} color={C.faint} />} />
        </Section>

        <Section title="Import and share">
          <Row last={isTV} onPress={() => setHistoryOpen(true)}
            left={<Badge icon="time-outline" color={C.hc} />}
            title="Import reading history"
            sub="Books you finished elsewhere, for the Finished shelf"
            right={<Ionicons name="chevron-forward" size={18} color={C.faint} />} />
          {!isTV ? (
            <Row last onPress={shareSetup}
              left={<Badge icon="share-social-outline" color="#4ADE80" />}
              title="Share my setup"
              sub="A file with your sources and EPUB servers, for another person"
              right={backupBusy === 'setup' ? <ActivityIndicator color={C.accent} /> : <Ionicons name="chevron-forward" size={18} color={C.faint} />} />
          ) : null}
        </Section>

        </>) : null}

        <Text style={[T.small, { textAlign: 'center', marginTop: 8 }]}>Earmark {app.expo.version} · {hasAccount() ? `streams from your own ${debridName()} account` : 'plays the audiobooks on this device'}</Text>
      </Animated.ScrollView>
      <StickyBar y={y} title="Settings" />

      <Lingering>{editing && (
        <SourceEditor source={editing.source} isNew={editing.isNew} readOnly={builtinIds.has(editing.source.id) && !editing.isNew}
          takenIds={all.map((x) => x.id).filter((id) => editing.isNew || id !== editing.source.id)}
          onClose={() => setEditing(null)} onSave={saveSource} homeAllowed={homePermits >= 0 && !!permittedHome(editing.source)} onAllowHome={allowHome} onDuplicate={duplicateSource}
          onRemove={editing.isNew || builtinIds.has(editing.source.id) ? undefined : async () => {
            const source = editing.source;
            if (!(await confirmAction(`Remove ${source.name}?`, 'This removes the source from this device. Books already in your library stay.', 'Remove'))) return;
            onScrapers(userScrapers.filter((x) => x.id !== source.id)); void saveHomePermit(source.id, null).then(setHomePermits); setEditing(null); toast('Source removed');
          }} />
      )}</Lingering>

      <Sheet visible={!!importMode} onClose={() => setImportMode(null)} title={importMode === 'url' ? 'Import from URL' : 'Paste scraper JSON'}>
        <View style={{ paddingHorizontal: 20, gap: 12 }}>
          <Input value={importText} onChangeText={setImportText} autoCapitalize="none" autoCorrect={false} accessibilityLabel={importMode === 'url' ? 'Scraper URL' : 'Scraper JSON'}
            multiline={importMode === 'paste'} placeholder={importMode === 'url' ? 'https://…/scraper.json' : '{ "id": "…", … }'} placeholderTextColor={C.faint}
            style={{ backgroundColor: C.bg, color: C.text, borderRadius: R.md, padding: 14, borderWidth: 1, borderColor: C.line, minHeight: importMode === 'paste' ? Math.min(180, pasteMax) : 52, maxHeight: importMode === 'paste' ? pasteMax : 120, textAlignVertical: 'top', fontFamily: importMode === 'paste' ? 'monospace' : undefined, fontSize: 13 }} />
          <Button label="Import" icon="download-outline" onPress={importOther} loading={busy} disabled={!importText.trim()} />
        </View>
      </Sheet>

      <Sheet visible={formatOpen} onClose={() => setFormatOpen(false)} title="Scraper format">
        <ScrollView style={{ paddingHorizontal: 20 }} contentContainerStyle={{ gap: 10, paddingBottom: 12 }}>
          <Text style={T.body}>A scraper is a .json file that tells Earmark how to search a site and read its results. Each result needs a magnet, an infoHash, a torrentUrl, or a detailUrl plus a "detail" block.</Text>
          <Text style={T.body}>Templates: {'{field}'} reads a value (dot paths work), filters chain with | such as urlencode, clean, bytes, first, abs, regex:…, and {'{a||b}'} falls back to b. HTML sources use "itemRegex"; capture groups become {'{1}'}, {'{2}'} or named groups.</Text>
          <View style={{ backgroundColor: C.bg, borderRadius: R.md, padding: 12, borderWidth: 1, borderColor: C.line }}>
            <Text selectable style={{ color: C.sub, fontFamily: 'monospace', fontSize: 11 }}>{EXAMPLE_SCRAPER}</Text>
          </View>
          <Text style={T.small}>Full reference: SCRAPERS.md in the project.</Text>
        </ScrollView>
      </Sheet>

      <AiKeySheet visible={aiOpen} onClose={() => setAiOpen(false)} provider={aiProvider} onProvider={setAiProvider} />
      <HardcoverSheet visible={hcOpen} onClose={() => setHcOpen(false)} user={hcUser} onUser={setHcUser} />
      <ReadingHistorySheet visible={historyOpen} onClose={() => setHistoryOpen(false)}
        library={library} onReadElsewhere={onReadElsewhere} onImported={onImported} />
      <KindleSheet visible={kindleOpen} onClose={() => setKindleOpen(false)} on={kindleOn} syncing={syncStatus.connected} onChanged={reloadKindle} />
      <SyncSheet visible={syncOpen} onClose={() => setSyncOpen(false)} status={syncStatus} />
      <ReadalongServerSheet visible={raOpen} onClose={() => setRaOpen(false)} onChanged={reloadRaServer} />
      <EbookServerSheet editing={ebookEditing} servers={ebookServers} onClose={() => setEbookEditing(null)}
        onChanged={ebookServersChanged} />
      <NarratorsSheet visible={narratorsOpen} onClose={() => setNarratorsOpen(false)} narrators={narrators} onNarrators={onNarrators} />
      <ListeningStatsSheet visible={statsOpen} onClose={() => setStatsOpen(false)} books={books} meta={meta} />
      <ImportBackupSheet visible={!!importData} file={importData} busy={backupBusy === 'auto' ? null : backupBusy} onClose={() => setImportData(null)} onMerge={() => applyImport('merge')} onReplace={() => applyImport('replace')} onAdd={addSetup} />
      {Platform.OS !== 'web' && (
        <DownloadsSheet visible={downloadListOpen} onClose={() => setDownloadListOpen(false)} books={books}
          metaOf={(b) => meta[b.hash?.toLowerCase() ?? ''] ?? {}} onPlay={onPlay} />
      )}
    </View>
  );
}
/** Drawn again only when something it was given changes. */
export const SettingsScreen = React.memo(SettingsScreenView);

/** The live state of an in-app update, shown under the Updates row. */
function UpdateStatus({ install, release, onRetry, onCancel, onRestart, onOpenPage }: {
  install: InstallState; release: Release | null;
  onRetry: () => void; onCancel: () => void; onRestart: () => void; onOpenPage: () => void;
}) {
  if (install.phase === 'failed') {
    return (
      <View style={{ padding: 14, gap: 10 }}>
        <Text style={[T.body, { color: C.danger }]}>{install.message}</Text>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Button kind="ghost" label="Try again" icon="refresh" onPress={onRetry} disabled={!release} style={{ flex: 1 }} />
          <Button kind="ghost" label="Open release page" icon="open-outline" onPress={onOpenPage} disabled={!release} style={{ flex: 1 }} />
        </View>
      </View>
    );
  }
  if (install.phase === 'ready') {
    return (
      <View style={{ padding: 14, gap: 10 }}>
        <Text style={T.body}>{`Earmark ${install.version} is installed.`}</Text>
        <Button label="Restart Earmark" icon="refresh" onPress={onRestart} />
      </View>
    );
  }
  const name = release ? `Earmark ${release.version}` : 'the update';
  if (install.phase === 'downloading') {
    const percent = progressLabel(install.received, install.total);
    return (
      <View style={{ padding: 14, gap: 10 }}>
        <Text style={T.body}>{`Downloading ${name}…${percent ? ` ${percent}` : ''}`}</Text>
        <Bar value={progressFraction(install.received, install.total)} />
        <Button kind="ghost" label="Cancel" icon="close" onPress={onCancel} />
      </View>
    );
  }
  return (
    <View style={{ padding: 14, gap: 10 }}>
      <Text style={T.body}>{install.phase === 'verifying' ? `Verifying ${name}…` : Platform.OS === 'web' ? `Installing ${name}… Your computer may ask for your password.` : `Opening the installer for ${name}…`}</Text>
      <ActivityIndicator color={C.accent} />
      {install.phase === 'verifying' && <Button kind="ghost" label="Cancel" icon="close" onPress={onCancel} />}
    </View>
  );
}

function AiKeySheet({ visible, onClose, provider, onProvider }: { visible: boolean; onClose: () => void; provider: AiProvider | null; onProvider: (p: AiProvider | null) => void }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const connect = async () => {
    setBusy(true);
    try {
      const clean = cleanKey(key);
      const { provider: p, model } = await pickModel(clean); // also proves the key works
      await setAiKey(clean);
      onProvider(p); setKey(''); toast(`${providerName(p)} connected (${model})`); onClose();
    } catch (e: any) { toast(e.message ?? 'Could not connect', 'err'); }
    finally { setBusy(false); }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="AI features">
      <View style={{ paddingHorizontal: 20, gap: 12 }}>
        {provider ? (
          <>
            <Text style={T.body}>Using <Text style={{ color: C.text, fontWeight: '700' }}>{providerName(provider)}</Text> for Ask the book (in the player’s ⋯ menu), recaps, quizzes and Surprise me.</Text>
            <Text style={T.small}>When you use one, {providerName(provider)} is sent short parts of the book, up to your spot. Surprise me sends the titles, authors and progress of your library and Want to listen list.</Text>
            <Button kind="danger" icon="unlink-outline" label="Remove key" onPress={async () => { await setAiKey(null); onProvider(null); toast('Key removed. The AI features are off.'); onClose(); }} />
          </>
        ) : (
          <>
            <Text style={T.body}>With a free key of your own you can ask the book questions, get recaps and quizzes that never go past your spot, and have Surprise me choose from what you’ve listened to.</Text>
            <Text style={T.small}>The key is stored only on this device. Using these sends short parts of the book you’re in, or for Surprise me the titles, authors and progress of your library, to that service.</Text>
            <Input value={key} onChangeText={setKey} placeholder="Gemini, Groq (gsk_…) or Grok (xai-…) key" placeholderTextColor={C.faint} autoCapitalize="none" autoCorrect={false} secureTextEntry accessibilityLabel="AI API key"
              style={{ backgroundColor: C.bg, color: C.text, borderRadius: R.md, padding: 14, borderWidth: 1, borderColor: C.line }} />
            <Button label="Connect" icon="link" onPress={connect} loading={busy} disabled={!key.trim()} />
            <Tap onPress={() => Linking.openURL('https://aistudio.google.com/apikey')} accessibilityRole="link">
              <Text style={[T.small, { textAlign: 'center', color: C.accent }]}>Get a free Gemini key</Text>
            </Tap>
            <Tap onPress={() => Linking.openURL('https://console.groq.com/keys')} accessibilityRole="link">
              <Text style={[T.small, { textAlign: 'center', color: C.accent }]}>Get a free Groq key</Text>
            </Tap>
          </>
        )}
      </View>
    </Sheet>
  );
}

function HardcoverSheet({ visible, onClose, user, onUser }: { visible: boolean; onClose: () => void; user: HcUser | null; onUser: (u: HcUser | null) => void }) {
  const [tok, setTok] = useState('');
  const [busy, setBusy] = useState(false);
  const connect = async () => {
    setBusy(true);
    try {
      const clean = tok.trim().replace(/^bearer\s+/i, '');
      const me = await fetchMe(clean);
      await setHcToken(clean);
      onUser(me); setTok(''); toast(`Connected as @${me.username}`); onClose();
    } catch (e: any) { toast(e.message ?? 'Could not connect', 'err'); }
    finally { setBusy(false); }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Hardcover">
      <View style={{ paddingHorizontal: 20, gap: 12 }}>
        {user ? (
          <>
            <Text style={T.body}>Connected as <Text style={{ color: C.text, fontWeight: '700' }}>@{user.username}</Text>. Link a book from the player to mark it Currently Reading; progress syncs every couple of minutes and the book is marked Read when you finish.</Text>
            <Button kind="danger" icon="unlink-outline" label="Disconnect" onPress={async () => { await setHcToken(null); onUser(null); toast('Hardcover disconnected'); onClose(); }} />
          </>
        ) : (
          <>
            <Text style={T.body}>Paste your API token from hardcover.app → Settings → API. It is stored only on this device.</Text>
            <Input value={tok} onChangeText={setTok} placeholder="Token" placeholderTextColor={C.faint} autoCapitalize="none" autoCorrect={false} secureTextEntry accessibilityLabel="Hardcover API token"
              style={{ backgroundColor: C.bg, color: C.text, borderRadius: R.md, padding: 14, borderWidth: 1, borderColor: C.line }} />
            <Button label="Connect" icon="link" onPress={connect} loading={busy} disabled={!tok.trim()} />
            <Tap onPress={() => Linking.openURL('https://hardcover.app/account/api')} accessibilityRole="link">
              <Text style={[T.small, { textAlign: 'center', color: C.accent }]}>Open hardcover.app/account/api</Text>
            </Tap>
          </>
        )}
      </View>
    </Sheet>
  );
}

function ReadingHistorySheet({ visible, onClose, library, onReadElsewhere, onImported }: {
  visible: boolean; onClose: () => void;
  library: LibraryBook[];
  onReadElsewhere: (list: ReadElsewhere[]) => void; onImported: () => void;
}) {
  const [hasToken, setHasToken] = useState<boolean | null>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const run = useRef(0);
  const latest = useRef(library); latest.current = library; // the fetch can take a while
  const [busy, setBusy] = useState<null | 'hardcover' | 'goodreads' | 'import'>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    run.current++; // a fetch from before the sheet was closed no longer counts
    if (!visible) return;
    setPlan(null); setError(null); setBusy(null);
    getHcToken().then((t) => setHasToken(!!t), () => setHasToken(false));
  }, [visible]);

  // Fetches or parses first, then shows a summary; nothing is written until Import.
  const load = async (source: 'hardcover' | 'goodreads') => {
    const my = ++run.current;
    setError(null); setPlan(null); setBusy(source);
    try {
      const books = source === 'hardcover' ? await fetchHardcoverHistory() : await pickGoodreadsExport();
      if (!books) return; // the picker was cancelled
      const [shelf, removed] = await Promise.all([loadReadElsewhere(), loadRemovedReadElsewhere()]);
      if (my === run.current) setPlan(planReadingImport(books, latest.current, shelf, removed));
    } catch (e: any) {
      if (my === run.current) setError(e?.message ?? 'Could not read your reading history');
    } finally { if (my === run.current) setBusy(null); }
  };

  const runImport = async () => {
    if (!plan) return;
    setBusy('import');
    try {
      onReadElsewhere(await applyReadingPlan(plan));
      onImported();
      toast(`${plan.added} added, ${plan.updated} updated, ${plan.matchedFinished} already in your library, ${plan.skippedUnfinished} skipped`);
      onClose();
    } catch (e: any) {
      setError(e?.message ?? 'Could not import your reading history');
    } finally { setBusy(null); }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Import reading history">
      <View style={{ paddingHorizontal: 20, gap: 12 }}>
        {plan ? (
          <>
            <Text style={T.body}>
              {plan.found} read book{plan.found === 1 ? '' : 's'} found. {plan.matchedFinished} match finished books in your library
              {plan.gainRating || plan.gainDate ? ` (${plan.gainRating} gain a rating, ${plan.gainDate} a finish date)` : ''}.
              {' '}{plan.skippedUnfinished} match unfinished books and will be skipped. {plan.added} will be added to the Finished shelf, {plan.updated} already there will be updated.
            </Text>
            <Button label="Import" icon="download-outline" onPress={runImport} loading={busy === 'import'} disabled={busy !== null && busy !== 'import'} />
            <Button kind="ghost" label="Cancel" onPress={onClose} />
          </>
        ) : (
          <>
            <Text style={T.body}>Finished these books on another service? Import them and they join the Finished shelf. Nothing is written until you confirm.</Text>
            <Button label="From Hardcover" icon="bookmarks-outline" onPress={() => load('hardcover')} loading={busy === 'hardcover'} disabled={hasToken !== true || busy !== null} />
            {hasToken === false ? <Text style={T.small}>Connect Hardcover above first.</Text> : null}
            {!isTV && (
              <>
                <Button kind="ghost" label="From a Goodreads export" icon="document-attach-outline" onPress={() => load('goodreads')} loading={busy === 'goodreads'} disabled={busy !== null} />
                <Text style={T.small}>Goodreads: Account → My Books → Import/Export → Export Library.</Text>
              </>
            )}
          </>
        )}
        {error ? <Text style={[T.small, { color: C.danger }]}>{error}</Text> : null}
      </View>
    </Sheet>
  );
}

function KindleSheet({ visible, onClose, on, syncing, onChanged }: { visible: boolean; onClose: () => void; on: boolean; syncing: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const turn = async () => {
    const token = getSyncToken();
    if (!on && !token) return;
    setBusy(true);
    try {
      if (on) await disconnectReader(); else await connectReader(token!);
      onChanged();
      toast(on ? 'Turned off on this device' : 'Turned on');
      if (!on) void syncNow();
    } catch (e: any) { toast(e?.message ?? 'Could not reach GitHub', 'err'); }
    finally { setBusy(false); }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Kindle with KOReader">
      <View style={{ paddingHorizontal: 20, gap: 12 }}>
        <Text style={T.body}>Stop listening, open the book on a jailbroken Kindle, and it is at the same paragraph. Read on, and the audiobook continues from there.</Text>
        <Text style={T.small}>It works for books with a finished read-along, and the Kindle needs the same EPUB. Install Earmark’s plugin in KOReader first: the steps are in KINDLE.md on Earmark’s GitHub page. Turn this on on every device you listen on.</Text>
        <Text style={T.small}>With a read-along server set up, “Send to Kindle” in a book’s menu puts the right EPUB on it.</Text>
        {!on && !syncing ? <Text style={[T.body, { color: C.danger }]}>Connect Sync first, under Connections.</Text> : null}
        <Button kind={on ? 'danger' : undefined} icon={on ? 'unlink-outline' : 'link'} label={on ? 'Turn off on this device' : 'Turn on'} loading={busy} disabled={!on && !syncing} onPress={turn} />
      </View>
    </Sheet>
  );
}

function SyncSheet({ visible, onClose, status }: { visible: boolean; onClose: () => void; status: SyncStatus }) {
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!visible) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, [visible]);
  const connect = async () => {
    setBusy(true);
    try { await connectSync(token); setToken(''); toast('Sync connected'); onClose(); }
    catch (e: any) { toast(e.message ?? 'Could not connect', 'err'); }
    finally { setBusy(false); }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Sync">
      <View style={{ paddingHorizontal: 20, gap: 12 }}>
        {status.connected ? (
          <>
            <Text style={T.body}>
              {status.versionTooNew ? 'This sync was written by a newer version of Earmark. Update the app.'
                : status.error ? status.error
                : status.lastSyncAt ? `Synced ${relativeTime(status.lastSyncAt, now)}. Progress, covers, hidden books and settings are up to date.`
                : 'Connected. Waiting for the first sync.'}
            </Text>
            <Button icon="sync-outline" label={status.busy ? 'Syncing…' : 'Sync now'} loading={status.busy} onPress={() => { void syncNow(); }} />
            <Button kind="danger" icon="unlink-outline" label="Disconnect" onPress={async () => { await disconnectSync(); toast('Sync disconnected'); onClose(); }} />
          </>
        ) : (
          <>
            {status.error ? <Text style={[T.body, { color: C.danger }]}>{status.error}</Text> : null}
            <Text style={T.body}>Sync listening progress, covers, hidden books, your Want to listen list and playback settings between your devices.</Text>
            <Input value={token} onChangeText={setToken} placeholder="GitHub token (gist scope)" placeholderTextColor={C.faint} autoCapitalize="none" autoCorrect={false} secureTextEntry accessibilityLabel="GitHub token"
              style={{ backgroundColor: C.bg, color: C.text, borderRadius: R.md, padding: 14, borderWidth: 1, borderColor: C.line }} />
            <Button icon="link" label="Connect" onPress={connect} loading={busy} disabled={!token.trim()} />
            <Text style={T.small}>Create a token at github.com/settings/tokens with only the “gist” scope, then use the same token on your other device.</Text>
          </>
        )}
      </View>
    </Sheet>
  );
}

function ReadalongServerSheet({ visible, onClose, onChanged }: {
  visible: boolean; onClose: () => void; onChanged: () => void;
}) {
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [savedUrl, setSavedUrl] = useState(''); // the saved token is for this address only
  const [hasToken, setHasToken] = useState(false);
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);
  const [result, setResult] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    (async () => {
      const [u, t] = await Promise.all([loadReadalongServerUrl(), getReadalongServerToken()]);
      if (!alive) return;
      setUrl(u); setSavedUrl(u); setHasToken(!!t); setToken(''); setResult(null);
    })();
    return () => { alive = false; };
  }, [visible]);

  const save = async () => {
    if (!url.trim()) { setResult({ kind: 'err', text: 'Enter the server URL first.' }); return; }
    const insecure = insecureServerUrl(url);
    if (insecure) { setResult({ kind: 'err', text: insecure }); return; }
    setBusy('save');
    try {
      await saveReadalongServerUrl(normalizeServerUrl(url));
      setSavedUrl(url);
      const has = !!token.trim() || !!(await getReadalongServerToken());
      if (token.trim()) { await setReadalongServerToken(token); setToken(''); }
      setHasToken(has);
      setResult(has ? { kind: 'ok', text: 'Saved.' } : { kind: 'err', text: 'Saved. Now enter the token for this server.' });
      onChanged();
    } catch (e: any) { setResult({ kind: 'err', text: e?.message ?? 'Could not save.' }); }
    finally { setBusy(null); }
  };

  const test = async () => {
    const base = normalizeServerUrl(url);
    const tok = token.trim() || (hasToken && sameServer(savedUrl, url) ? (await getReadalongServerToken()) ?? '' : '');
    if (!base || !tok) { setResult({ kind: 'err', text: 'Enter both the URL and the token to test.' }); return; }
    const insecure = insecureServerUrl(base);
    if (insecure) { setResult({ kind: 'err', text: insecure }); return; }
    setBusy('test');
    setResult(null);
    try {
      const probe = await testServer({ url: base, token: tok });
      setResult(probe === 'reachable' ? { kind: 'ok', text: 'Reachable — the server accepted the token.' }
        : probe === 'token-rejected' ? { kind: 'err', text: 'Reachable, but the server rejected the token.' }
        : { kind: 'err', text: 'Could not reach the server.' });
    } catch (e: any) { setResult({ kind: 'err', text: e?.message ?? 'Could not reach the server.' }); }
    finally { setBusy(null); }
  };

  const remove = async () => {
    if (!(await confirmAction('Remove read-along server?', 'The app will stop building read-alongs on the server.', 'Remove'))) return;
    await clearReadalongServer();
    setUrl(''); setToken(''); setHasToken(false); setResult(null);
    onChanged(); toast('Read-along server removed');
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Read-along server">
      <View style={{ paddingHorizontal: 20, gap: 12 }}>
        <Text style={T.body}>Build read-alongs on an always-on computer instead of this device. The URL and token come from the server’s setup; nothing else changes while it is unset.</Text>
        <Input value={url} onChangeText={setUrl} placeholder="https://readalong.example.org/readalong" placeholderTextColor={C.faint} autoCapitalize="none" autoCorrect={false} keyboardType="url" accessibilityLabel="Read-along server URL"
          style={{ backgroundColor: C.bg, color: C.text, borderRadius: R.md, padding: 14, borderWidth: 1, borderColor: C.line }} />
        <Input value={token} onChangeText={setToken} placeholder={hasToken ? 'Token saved — type to replace' : 'API token'} placeholderTextColor={C.faint} autoCapitalize="none" autoCorrect={false} secureTextEntry accessibilityLabel="Read-along server token"
          style={{ backgroundColor: C.bg, color: C.text, borderRadius: R.md, padding: 14, borderWidth: 1, borderColor: C.line }} />
        {result ? <Text style={[T.small, { color: result.kind === 'ok' ? C.good : C.danger }]}>{result.text}</Text> : null}
        <Button label="Save" icon="save-outline" onPress={save} loading={busy === 'save'} disabled={!url.trim()} />
        <Button kind="ghost" label="Test" icon="pulse-outline" onPress={test} loading={busy === 'test'} disabled={!url.trim()} />
        {hasToken ? <Button kind="danger" icon="trash-outline" label="Remove" onPress={remove} /> : null}
      </View>
    </Sheet>
  );
}

/** Adds, changes, tries out and removes one EPUB server. */
function EbookServerSheet({ editing, servers, onClose, onChanged }: {
  editing: EbookServer | 'new' | null; servers: EbookServer[]; onClose: () => void;
  onChanged: (list: EbookServer[], was: string | null, now: string | null) => void;
}) {
  const old = editing === 'new' ? null : editing;
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState<'save' | 'test' | null>(null);
  const [result, setResult] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const run = useRef(0);

  useEffect(() => {
    run.current++; // what was still being asked for another server no longer counts
    if (!editing) return;
    setUrl(old?.url ?? '');
    setName(old && old.name !== siteOf(old.url) ? old.name : '');
    setBusy(null);
    setResult(null);
  }, [editing]);

  /** What is typed in, as a server: a link to a preset file is read first. */
  const read = async (): Promise<EbookServer> => {
    if (old?.source) return { ...old, name: name.trim() || old.source.name };
    const typed = url.trim();
    if (!isHttpUrl(typed)) throw new Error('Enter an http(s) address, e.g. https://…/ebook/search.');
    const file = presetLink(typed);
    if (!file) return { url: typed, name: name.trim() };
    const s = serverFromFile(await readRemoteFile(file));
    return { ...s, name: name.trim() || s.name };
  };

  const act = async (what: 'save' | 'test', job: (s: EbookServer, mine: () => boolean) => Promise<void>) => {
    if (busy) return;
    const my = ++run.current;
    const mine = () => my === run.current;
    setBusy(what);
    setResult(null);
    try {
      const s = await read();
      if (mine()) await job(s, mine);
    } catch (e: any) {
      if (mine()) setResult({ kind: 'err', text: e?.message ?? 'That didn’t work.' });
    } finally { if (mine()) setBusy(null); }
  };

  const save = () => act('save', async (s) => {
    // A newer copy of a source file takes the place of the one that is here.
    const same = replacedBy(servers, s);
    if (same && same.url !== old?.url && (old || !s.source)) throw new Error('That server is already in your list.');
    const was = old?.url ?? same?.url ?? null;
    onChanged(await putEbookServer(s, was), was, s.url);
    toast(old ? 'EPUB server saved' : 'EPUB server added');
    onClose();
  });

  const test = () => act('test', async (s, mine) => {
    const n = (await askServer(s, 'Frankenstein', 'Mary Shelley')).filter(looksLikeEpub).length;
    if (mine()) setResult({ kind: 'ok', text: n ? `It works: ${n} EPUB${n === 1 ? '' : 's'} of Frankenstein.` : 'It answered, but has no EPUB of Frankenstein.' });
  });

  const remove = async () => {
    if (!old || !(await confirmAction(`Remove ${old.name}?`, 'Earmark stops searching it, on your other devices too if you sync. Read-alongs you have made stay.', 'Remove'))) return;
    try { onChanged(await removeEbookServer(old.url), old.url, null); } catch { setResult({ kind: 'err', text: 'Couldn’t remove the server.' }); return; }
    toast('EPUB server removed');
    onClose();
  };

  const box = { backgroundColor: C.bg, color: C.text, borderRadius: R.md, padding: 14, borderWidth: 1, borderColor: C.line };
  return (
    <Sheet visible={!!editing} onClose={onClose} title={old ? 'EPUB server' : 'Add an EPUB server'}>
      <View style={{ paddingHorizontal: 20, gap: 12 }}>
        <Text style={T.body}>{old?.source
          ? `Searches ${siteOf(old.url)} directly, the way its source file says. That site sees the titles you search for.`
          : 'Paste a search address, or a link to a source or preset file (.json). It sees the titles you search for. Servers sync to your other devices; each device has its own switches.'}</Text>
        {old?.source ? null : <Input value={url} onChangeText={setUrl} placeholder="https://…/ebook/search" placeholderTextColor={C.faint} autoCapitalize="none" autoCorrect={false} keyboardType="url" accessibilityLabel="EPUB server address" style={box} />}
        <Input value={name} onChangeText={setName} placeholder="Name (optional)" placeholderTextColor={C.faint} autoCorrect={false} accessibilityLabel="EPUB server name" style={box} />
        {result ? <Text style={[T.small, { color: result.kind === 'ok' ? C.good : C.danger }]}>{result.text}</Text> : null}
        <Button label={old ? 'Save' : 'Add'} icon="save-outline" onPress={save} loading={busy === 'save'} disabled={!url.trim()} />
        <Button kind="ghost" label="Test" icon="pulse-outline" onPress={test} loading={busy === 'test'} disabled={!url.trim()} />
        {old ? <Button kind="danger" icon="trash-outline" label="Remove" onPress={remove} /> : null}
      </View>
    </Sheet>
  );
}

function NarratorsSheet({ visible, onClose, narrators, onNarrators }: {
  visible: boolean; onClose: () => void; narrators: string[]; onNarrators: (list: string[]) => void;
}) {
  return (
    <Sheet visible={visible} onClose={onClose} title="Narrators you follow">
      <View style={{ paddingHorizontal: 20, gap: 12 }}>
        {narrators.length ? (
          <View style={{ backgroundColor: C.bg, borderRadius: R.md, borderWidth: 1, borderColor: C.line, overflow: 'hidden' }}>
            {narrators.map((n, i) => (
              <Row key={n} last={i === narrators.length - 1} title={n}
                right={<IconButton name="close" label={`Stop following ${n}`} size={18} color={C.danger}
                  onPress={() => { onNarrators(toggleNarrator(n, narrators)); toast(`Stopped following ${n}`); }} />} />
            ))}
          </View>
        ) : (
          <Text style={T.body}>You don’t follow any narrators yet. Open a search result in Discover and tap the heart beside a narrator’s name to follow them.</Text>
        )}
      </View>
    </Sheet>
  );
}

function ImportBackupSheet({ visible, file, busy, onClose, onMerge, onReplace, onAdd }: {
  visible: boolean; file: ImportFile | null; busy: null | 'export' | 'setup' | 'merge' | 'replace';
  onClose: () => void; onMerge: () => void; onReplace: () => void; onAdd: () => void;
}) {
  const info = file?.kind === 'backup' ? backupSummary(file) : null;
  const setup = file?.kind === 'setup' ? setupSummary(file) : null;
  return (
    <Sheet visible={visible} onClose={onClose} title="Import data">
      <View style={{ paddingHorizontal: 20, gap: 12 }}>
        {info ? (
          <>
            <Text style={T.body}>
              Exported {info.exportedAt ? new Date(info.exportedAt).toLocaleString() : 'at an unknown date'}{info.appVersion ? ` by Earmark ${info.appVersion}` : ''}.
            </Text>
            <Text style={T.body}>
              {info.withProgress} books with progress · {info.finished} finished · {info.ratings} ratings · {info.wishlist} want to listen · {info.readalongs} read-alongs · {info.readElsewhere} read elsewhere · {info.sources} sources
            </Text>
            <Button label="Merge" icon="git-merge-outline" onPress={onMerge} loading={busy === 'merge'} disabled={busy !== null && busy !== 'merge'} />
            <Button kind="ghost" label="Replace" icon="swap-horizontal-outline" onPress={onReplace} loading={busy === 'replace'} disabled={busy !== null && busy !== 'replace'} />
            <Text style={T.small}>Merge keeps what is on this device and takes newer records from the file. Replace makes the file the only truth on this device. Keys and tokens are not included.</Text>
          </>
        ) : setup ? (
          <>
            <Text style={T.body}>
              A setup file with {setup.sources} source{setup.sources === 1 ? '' : 's'}{setup.servers ? ` and ${setup.servers} EPUB server${setup.servers === 1 ? '' : 's'}` : ''}.
            </Text>
            <Button label="Add to this device" icon="add-circle-outline" onPress={onAdd} loading={busy === 'setup'} />
            <Text style={T.small}>Adds sources and EPUB servers that are not already here. Your own, and which of them are off, stay as they are. Keys and tokens are not included.</Text>
          </>
        ) : null}
      </View>
    </Sheet>
  );
}

function relativeTime(ms: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

const THEME_CARD = 104, CARD_GAP = 10;
/** The theme cards: one row that scrolls sideways on a phone, with a shelf's ticks, so they don't fill the page, and all of them at once where there is room. */
function CardRow({ wrap, children }: { wrap: boolean; children: React.ReactNode }) {
  if (wrap) return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: CARD_GAP }}>{children}</View>;
  return (
    <ShelfScroll step={THEME_CARD + CARD_GAP} style={{ marginHorizontal: -14 }} contentContainerStyle={{ gap: CARD_GAP, paddingHorizontal: 14 }}>
      {children}
    </ShelfScroll>
  );
}

/**
 * The looks, dark ones and then light ones, each card drawn in its own colours, and "Match the phone's dark mode". A choice applies at once and
 * is kept on this device only. With matching on, a dark card picked shows while the phone is dark and Paper while it is light; a light one the other way round, with Ember.
 */
function ThemePicker() {
  const { wide } = useLayout();
  const [prefs, setPrefs] = useState(themePrefs());
  const device = isTV ? 'TV' : Platform.OS === 'web' ? 'computer' : 'phone';
  const matchTitle = `Match the ${device}'s dark mode`;
  const { chosen } = prefs;
  const light = !THEMES[chosen].dark;
  const dayPick = light ? chosen : 'paper';
  const nightPick = light ? 'ember' : chosen;
  return (
    <View>
      <View style={{ padding: 14, gap: 10 }}>
        <View accessibilityRole="radiogroup" style={{ gap: 10 }}>
          {[true, false].map((dark) => (
            <View key={String(dark)} style={{ gap: 8 }}>
              <Text style={T.small}>{dark ? 'Dark' : 'Light'}</Text>
              <CardRow wrap={wide}>
              {THEME_ORDER.filter((n) => THEMES[n].dark === dark).map((n) => {
                const t = THEMES[n];
                const active = n === chosen;
                return (
                  <Tap key={n} scaleTo={0.97} accessibilityRole="radio" accessibilityState={{ selected: active }} accessibilityLabel={`${t.name}: ${t.note}`}
                    onPress={() => { if (!active) { chooseTheme(n); setPrefs(themePrefs()); } }}
                    style={{ width: THEME_CARD, minHeight: 58, padding: 10, gap: 8, borderRadius: R.md, backgroundColor: t.colors.bg, borderWidth: 2, borderColor: active ? C.accent : t.colors.line }}>
                    <View style={{ flexDirection: 'row', gap: 5 }}>
                      {[t.colors.surface, t.colors.accent, t.colors.text].map((c, i) => (
                        <View key={i} style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: c, borderWidth: 1, borderColor: t.colors.line }} />
                      ))}
                    </View>
                    <Text numberOfLines={2} style={{ color: t.colors.text, fontWeight: '700', fontSize: 13 }}>{t.name}</Text>
                  </Tap>
                );
              })}
              </CardRow>
            </View>
          ))}
        </View>
        <Text style={T.small}>{THEMES[chosen].name}: {THEMES[chosen].note}. Kept on this device only.</Text>
      </View>
      <View style={{ height: 1, backgroundColor: C.line }} />
      <Row last title={matchTitle}
        sub={prefs.follow ? `${THEMES[dayPick].name} while the ${device} is light, ${THEMES[nightPick].name} while it is dark` : 'Off: always the look picked above'}
        right={<FocusSwitch value={prefs.follow} onValueChange={(v) => { setFollowPhone(v); setPrefs(themePrefs()); }} accessibilityLabel={matchTitle}
          trackColor={{ false: C.line, true: C.accent }} thumbColor={C.thumb}
          {...({ activeThumbColor: C.thumb, activeTrackColor: C.accent } as any)} />} />
    </View>
  );
}

function Section({ title, action, onTop, children }: { title: string; action?: React.ReactNode; onTop?: (y: number) => void; children: React.ReactNode }) {
  return (
    <View onLayout={onTop ? (e) => { const l = e.nativeEvent.layout; if (l.height) onTop(l.y); /* a hidden page is laid out as nothing */ } : undefined} style={{ marginBottom: 22 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <Text style={T.label}>{title}</Text>{action}
      </View>
      <View style={{ backgroundColor: C.surface, borderRadius: R.lg, borderWidth: 1, borderColor: C.line, overflow: 'hidden' }}>{children}</View>
    </View>
  );
}

function Row({ left, title, sub, right, onPress, last }: { left?: React.ReactNode; title: string; sub?: string; right?: React.ReactNode; onPress?: () => void; last?: boolean }) {
  return (
    <Tap onPress={onPress} scaleTo={0.99} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderBottomWidth: last ? 0 : 1, borderBottomColor: C.line }}>
      {left}
      <View style={{ flex: 1 }}>
        <Text style={T.title}>{title}</Text>
        {sub ? <Text style={[T.small, { marginTop: 2 }]}>{sub}</Text> : null}
      </View>
      {right}
    </Tap>
  );
}

function Badge({ icon, color }: { icon: IconName; color: string }) {
  const ink = badgeColor(color);
  return (
    <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: ink + '26', alignItems: 'center', justifyContent: 'center' }}>
      <Ionicons name={icon} size={19} color={ink} />
    </View>
  );
}
