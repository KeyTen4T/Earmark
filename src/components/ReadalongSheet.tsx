// The read-along creation sheet: pick an EPUB, confirm it, and watch the build. On the desktop
// with the local GPU tool it builds locally (job.ts tracks that job); otherwise, when a read-along
// server is configured, it uploads the paragraphs and polls the server. Both paths share the same
// search, scope choice and TorBox confirmation.
//
// The local job lives in src/readalong/job.ts so its progress survives closing the sheet. The
// server job is tracked here and remembered in storage (background.ts reconciles it across app
// launches), so reopening the sheet shows its progress.

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, FlatList, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, R, T, bookFont, accentWash, accentOnWash } from '../theme';
import { displayTitle } from '../book-name';
import { Bar, Button, Sheet, Tap, confirmAction, toast, Input } from './ui';
import { readalongBridge, type ReadalongStatus } from '../readalong/desktop';
import { chapterTitle, type TBTorrent, type TBFile } from '../torbox';
import type { BookMeta } from '../storage';
import { loadReadalong, deleteReadalong, loadPendingJobs, changePendingJobs, clearReadalongPartial, saveReadalong, saveReadalongPartial, loadActiveEbookServers } from '../storage';
import { onSyncApplied } from '../sync';
import { isDenseRecord, type ReadalongRecord } from '../readalong/anchors';
import { siteOf, type EbookCandidate } from '../readalong/ebookSearch';
import { findEpubCandidates, searchEpubCandidates, searchTerms, runReadalong, cancelBuild, submitServerBuild, type EpubFinds } from '../readalong/create';
import { defaultScope } from '../readalong/scope';
import { getJob, getJobBook, getJobTitle, subscribeJob, jobActive, resetJob, type ReadalongJobState } from '../readalong/job';
import {
  ServerError, serverConfig, getJob as fetchServerJob, getJobPartial, cancelJob, jobRunning, chooseBuildPath,
  type ServerConfig, type ServerJob,
} from '../readalong/server';
import { clearPending, pendingFor, pendingOutcome } from '../readalong/pending';
import { pendingError, clearPendingError, titleBuildingNow } from '../readalong/background';
import { serverState } from '../readalong/build-progress';
import { debridId, debridName, hasAccount } from '../debrid';

/** Subscribes to the shared build job (in ReadalongSheet.tsx so job.ts stays React-free). */
const NO_JOB: ReadalongJobState = { status: 'idle' };
export function useReadalongJob(): ReadalongJobState {
  return useSyncExternalStore(subscribeJob, getJob, getJob);
}

const MB = 1024 * 1024;
const mb = (n: number) => Math.round(n / MB);
const downloadLabel = (bytes: number, total: number) =>
  total > 0 ? `Downloading audio… ${mb(bytes)} / ${mb(total)} MB` : `Downloading audio… ${mb(bytes)} MB`;

/** What to say under a server build: when the text can be read, or why it can't be yet. */
function serverHint(job: ServerJob): string {
  if (job.status === 'queued' && job.position > 1) return 'The server builds one book at a time, and starts this one by itself when its turn comes. You can close this.';
  if (job.partialDone > 0) return 'The first part is ready to read. The rest keeps arriving while the server works.';
  if (job.sendsPartials === false) {
    return 'This server runs an older version, so the text only arrives when the whole book is done. Update it to read along sooner.';
  }
  return 'Building on the server. You can start reading once the first 20 minutes or so of audio are transcribed; the whole book can take hours. You can close this.';
}

export function ReadalongSheet({ visible, onClose, book, meta, chapters, index, startAt, onRead }: {
  visible: boolean;
  onClose: () => void;
  book: TBTorrent;
  meta: BookMeta;
  chapters: TBFile[];
  index: number;
  /** Build from the listener's position (the current chapter's true audio seconds). */
  /** Where to start a new build: asked when one is started, so the sheet need not follow the playhead. */
  startAt: () => { fileId: number; seconds: number } | undefined;
  /** Open the text with the part of a running build that is ready. */
  onRead: (partial: ReadalongRecord) => void;
}) {
  const bridge = readalongBridge();
  // One build at a time is shared by all books; another book's is not this sheet's to show as its own, or to cancel.
  const anyJob = useReadalongJob();
  const mine = getJobBook() === book.hash.toLowerCase();
  const jobState = mine ? anyJob : NO_JOB;
  const title = displayTitle(book.name, meta);
  const currentFile = chapters[index];

  const [status, setStatus] = useState<ReadalongStatus | null>(null);
  const [record, setRecord] = useState<ReadalongRecord | null>(null);
  const [server, setServer] = useState<ServerConfig | null | undefined>(undefined);
  const [canSearch, setCanSearch] = useState<boolean | undefined>(undefined); // an EPUB server is switched on
  const [serverJob, setServerJob] = useState<ServerJob | null>(null);
  const [nowBuilding, setNowBuilding] = useState<string | null>(null); // the book this one waits for on the server
  const [serverError, setServerError] = useState('');
  const [view, setView] = useState<'home' | 'browse' | 'progress'>('home');
  const [scope, setScope] = useState<'all' | 'current'>('all');
  const [query, setQuery] = useState(title);
  const [candidates, setCandidates] = useState<EbookCandidate[] | null>(null);
  const [unanswered, setUnanswered] = useState<string[]>([]); // servers that failed while others answered
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [confirming, setConfirming] = useState<EbookCandidate | null>(null);
  const [lastRun, setLastRun] = useState<EbookCandidate | null>(null);
  const doneRef = useRef(false);
  const searchRun = useRef(0);
  const finishedJobs = useRef(new Set<string>());

  // The files a build will cover. "Only this file" is for series torrents, where each file is a book.
  const fileIds = scope === 'current' && currentFile ? [currentFile.id] : chapters.map((f) => f.id);

  // Which builder to use: the local tool when it is here, else a configured server, else none.
  const path = chooseBuildPath(!!status?.available, !!server);
  const loading = status === null || server === undefined || canSearch === undefined;

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    setStatus(null);
    setCandidates(null);
    setConfirming(null);
    setSearchError('');
    setQuery(title);
    setScope(defaultScope(chapters, book.name));
    setServer(undefined);
    setCanSearch(undefined);
    setServerJob(null);
    setNowBuilding(null);
    setServerError('');
    setView(jobActive(getJob()) && getJobBook() === book.hash.toLowerCase() ? 'progress' : 'home');
    setReadError('');
    loadReadalong(book.hash).then((r) => { if (alive) setRecord(r); }, () => {});

    if (bridge) {
      bridge.status()
        .then((s) => { if (alive) setStatus(s); })
        .catch((e: any) => { if (alive) setStatus({ available: false, reason: e?.message ?? 'Could not check the tool', python: '', script: '' }); });
    } else {
      setStatus({ available: false, reason: '', python: '', script: '' });
    }

    serverConfig().then((c) => { if (alive) setServer(c); }, () => { if (alive) setServer(null); });
    loadActiveEbookServers().then((s) => { if (alive) setCanSearch(s.length > 0); }, () => { if (alive) setCanSearch(false); });

    // A failed server build leaves its message here; show it once, then let the user rebuild.
    const lastError = pendingError(book.hash);
    if (lastError) { setServerError(lastError); clearPendingError(book.hash); }

    // A remembered job for this book reopens on its progress.
    (async () => {
      const pending = pendingFor(await loadPendingJobs(), book.hash);
      if (!pending || !alive) return;
      try {
        const j = await fetchServerJob(pending.jobId);
        if (!alive) return;
        setServerJob(j);
        setView('progress');
        const now = await titleBuildingNow(j);
        if (alive) setNowBuilding(now);
      } catch { /* offline for now; the next check will find it */ }
    })();

    return () => { alive = false; };
  }, [visible, book.hash]);

  // A sync from another device can bring a server while this sheet is open; take it without a restart.
  useEffect(() => onSyncApplied(() => {
    loadActiveEbookServers().then((s) => setCanSearch(s.length > 0), () => setCanSearch(false));
  }), []);

  // A finished local job refreshes the saved record and announces itself once.
  useEffect(() => {
    if (jobState.status !== 'done') { doneRef.current = false; return; }
    loadReadalong(book.hash).then(setRecord, () => {});
    if (!doneRef.current) {
      doneRef.current = true;
      toast(`Read-along ready: ${jobState.matched} of ${jobState.total} clips matched`);
    }
  }, [jobState, book.hash]);

  // Fold a finished server job into local storage: save the record, clear the pending entry, toast.
  const finishServerJob = useCallback(async (job: ServerJob) => {
    const outcome = pendingOutcome(job);
    if (outcome.kind === 'pending') return;
    if (finishedJobs.current.has(job.id)) return;
    finishedJobs.current.add(job.id);
    if (outcome.kind === 'done') {
      await saveReadalong(book.hash, outcome.record);
      await changePendingJobs((all) => clearPending(all, book.hash, job.id));
      setRecord(outcome.record);
      toast(`Read-along ready: ${job.matched} of ${job.total} clips matched`);
    } else if (outcome.kind === 'failed') {
      await clearReadalongPartial(book.hash);
      await changePendingJobs((all) => clearPending(all, book.hash, job.id));
      setServerError(outcome.message);
    } else if (outcome.kind === 'cancelled') {
      await clearReadalongPartial(book.hash);
      await changePendingJobs((all) => clearPending(all, book.hash, job.id));
      setServerError('');
    }
  }, [book.hash]);

  // Poll the server job every 5 s while the sheet is open and the job is still running, scheduling
  // the next poll only after the previous request finishes.
  useEffect(() => {
    if (!visible || !serverJob || !jobRunning(serverJob.status)) return;
    const id = serverJob.id;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const j = await fetchServerJob(id);
        if (!alive) return;
        setServerJob(j);
        await finishServerJob(j);
        if (!alive || !jobRunning(j.status)) return;
        const now = await titleBuildingNow(j);
        if (alive) setNowBuilding(now);
      } catch { /* keep the last state and try again next tick */ }
      if (alive) timer = setTimeout(poll, 5000);
    };
    timer = setTimeout(poll, serverJob.createdAt === null ? 0 : 5000); // one just sent: its place in the queue is still to be asked
    return () => { alive = false; if (timer) clearTimeout(timer); };
  }, [visible, serverJob?.id, serverJob?.status, finishServerJob]);

  const runSearch = useCallback(async (next: 'all' | 'current', text?: string) => {
    const my = ++searchRun.current;
    setConfirming(null);
    setSearchError('');
    setSearching(true);
    setCandidates(null);
    setUnanswered([]);
    const show = (r: EpubFinds) => { if (my === searchRun.current) { setCandidates(r.candidates); setUnanswered(r.failed); } };
    const file = next === 'current' ? currentFile : undefined;
    try {
      if (text != null) {
        show(await searchEpubCandidates(text, searchTerms(book, meta, file).author));
      } else {
        // Show the cleaned title the search really uses, so the box can be edited from there.
        setQuery(searchTerms(book, meta, file).title);
        show(await findEpubCandidates(book, meta, file));
      }
    } catch (e: any) {
      if (my === searchRun.current) {
        setSearchError(e?.message ?? 'Could not search for an EPUB.');
        setCandidates([]);
      }
    } finally {
      if (my === searchRun.current) setSearching(false);
    }
  }, [book, meta, currentFile]);

  const browse = useCallback(async () => {
    setView('browse');
    await runSearch(scope);
  }, [runSearch, scope]);

  const research = useCallback(() => runSearch(scope, query), [runSearch, scope, query]);

  // The search terms depend on the scope, so switching it while browsing searches again.
  const pickScope = useCallback((next: 'all' | 'current') => {
    if (next === scope) return;
    setScope(next);
    if (view === 'browse') runSearch(next);
  }, [scope, view, runSearch]);

  const start = useCallback(async (candidate: EbookCandidate) => {
    setConfirming(null);
    setLastRun(candidate);
    setView('progress');
    setServerError('');
    try {
      if (path === 'server') {
        const id = await submitServerBuild(book, fileIds, candidate, title, startAt());
        resetJob();
        setServerJob({
          id, status: 'queued', position: 0, done: 0, total: 0, matched: 0,
          bytes: 0, bytesTotal: 0, error: null, record: null, partialDone: 0,
          createdAt: null, updatedAt: null,
        });
      } else {
        await runReadalong(book, fileIds, candidate, title, startAt());
      }
    } catch {
      // The local path records the failure in the shared job; the server path sets its own message.
      if (path === 'server') setServerJob(null);
    }
  }, [book, fileIds, path, startAt, title]);

  // Fetch what the running build has so far and open the text with it.
  const [opening, setOpening] = useState(false);
  const [readError, setReadError] = useState('');
  const readNow = useCallback(async () => {
    if (!serverJob || opening) return;
    setOpening(true);
    setReadError('');
    try {
      const partial = await getJobPartial(serverJob.id);
      if (!partial) { setReadError('That part isn’t available right now. Try again in a moment.'); return; }
      if (!await saveReadalongPartial(book.hash, partial, serverJob.id)) { setReadError('That build has just ended.'); return; }
      onRead(partial);
    } catch (e: any) {
      setReadError(e?.message ?? 'Could not get the text from the server.');
    } finally {
      setOpening(false);
    }
  }, [serverJob, opening, book.hash, onRead]);

  const cancelServer = useCallback(async () => {
    if (serverJob && jobRunning(serverJob.status)) {
      try { await cancelJob(serverJob.id); } catch (e: any) {
        // Gone already, or its server was removed from Settings: forget it. Anything else, and it is still building there.
        if (server && !(e instanceof ServerError && e.status === 404)) {
          setReadError(`Not cancelled: ${e?.message ?? 'the server could not be reached.'}`);
          return;
        }
      }
      setReadError('');
      await changePendingJobs((all) => clearPending(all, book.hash, serverJob.id));
      await clearReadalongPartial(book.hash);
      setServerJob({ ...serverJob, status: 'cancelled' });
      toast('Cancelled');
    } else {
      // Nothing is on the server yet: the app is still waiting for TorBox or reading the EPUB.
      await cancelBuild();
      resetJob();
      setView('home');
    }
  }, [serverJob, server, book.hash]);

  const remove = useCallback(async () => {
    const ok = await confirmAction('Remove read-along?', 'This deletes the saved anchors for this book on every synced device.', 'Remove');
    if (!ok) return;
    await deleteReadalong(book.hash);
    setRecord(null);
    toast('Read-along removed');
  }, [book.hash]);

  // Retry a failed build. If it was picked up from a previous session there is no candidate to
  // re-submit, so fall back to the home view instead.
  const retry = useCallback(() => {
    if (lastRun) void start(lastRun);
    else { setServerJob(null); setView('home'); }
  }, [lastRun, start]);

  return (
    <Sheet visible={visible} onClose={onClose} title="Read-along">
      {serverJob ? (
        <ProgressView state={serverState(serverJob, nowBuilding)} hint={readError || serverHint(serverJob)} onCancel={cancelServer}
          onRead={jobRunning(serverJob.status) && serverJob.partialDone > 0 ? readNow : undefined} opening={opening}
          onRetry={retry} onClose={onClose} />
      ) : loading ? (
        <View style={{ padding: 32, alignItems: 'center', gap: 12 }}>
          <ActivityIndicator color={C.accent} />
          <Text style={T.body}>Checking what can build this…</Text>
        </View>
      ) : book.local || !hasAccount() ? (
        <View style={{ paddingHorizontal: 20 }}>
          <Notice icon="cloud-offline-outline" title="Not for books on this device yet"
            body="The read-along builder can only fetch audio from a TorBox account so far." />
        </View>
      ) : debridId() !== 'torbox' ? (
        <View style={{ paddingHorizontal: 20 }}>
          <Notice icon="cloud-offline-outline" title="Building needs TorBox"
            body={`The read-along builder can only fetch audio from TorBox so far, and this device uses ${debridName()}.`} />
        </View>
      ) : path === 'none' ? (
        bridge ? (
          <Notice icon="construct-outline" title="The read-along tool isn’t set up"
            body={`${status?.reason ?? 'Some pieces are missing.'} Install them, then reopen this sheet.`}>
            <View style={{ backgroundColor: C.bg, borderRadius: R.md, borderWidth: 1, borderColor: C.line, padding: 12, marginTop: 4 }}>
              <Text selectable style={{ color: C.text, fontFamily: 'monospace', fontSize: 13 }}>Run tools/readalong/setup.sh</Text>
            </View>
          </Notice>
        ) : (
          <Notice icon="desktop-outline" title="Read-along is a desktop feature"
            body="The read-along tool runs on your computer, or add a read-along server in Settings. Open this book in the Earmark desktop app to build it." />
        )
      ) : jobActive(anyJob) && !mine ? (
        <Notice icon="hourglass-outline" title="Another book is being built"
          body={`${getJobTitle() ? `“${getJobTitle()}” is being built now. ` : ''}Read-alongs are built one at a time. This book can have its turn when that one is done.`} />
      ) : view === 'progress' || jobActive(jobState) ? (
        <ProgressView state={jobState}
          hint={path === 'server' ? 'Uploading to the read-along server…' : undefined}
          onCancel={path === 'server' ? cancelServer : cancelBuild}
          onRetry={retry} onClose={onClose} />
      ) : view === 'browse' && !canSearch ? (
        <Notice icon="book-outline" title="No EPUB server is on"
          body="Add one, or switch one on, under EPUB servers in Settings → Advanced." />
      ) : view === 'browse' ? (
        <View style={{ paddingHorizontal: 20 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.bg, borderRadius: R.md, borderWidth: 1, borderColor: C.line, paddingHorizontal: 12, height: 48 }}>
            <Ionicons name="search" size={18} color={C.faint} />
            <Input value={query} onChangeText={setQuery} onSubmitEditing={research} returnKeyType="search" accessibilityLabel="Book title"
              placeholder="Book title" placeholderTextColor={C.faint}
              style={{ flex: 1, color: C.text, marginLeft: 8 }} />
            {searching ? <ActivityIndicator color={C.accent} /> : null}
          </View>
          {chapters.length > 1 ? (
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 5, marginBottom: -5, height: 44, alignItems: 'center' }}>
              <Seg active={scope === 'all'} label={`All ${chapters.length}`} onPress={() => pickScope('all')} />
              <Seg active={scope === 'current'} label="This file" onPress={() => pickScope('current')} />
            </View>
          ) : null}
          <Text numberOfLines={1} style={[T.small, { marginTop: 8 }]}>
            {scope === 'current' && currentFile ? `Only “${chapterTitle(currentFile)}”` : `All ${chapters.length} files`}
          </Text>

          {confirming ? (
            <Confirm candidate={confirming} count={fileIds.length} onCancel={() => setConfirming(null)} onConfirm={() => start(confirming)} />
          ) : searching ? (
            <View style={{ padding: 32, alignItems: 'center', gap: 12 }}>
              <ActivityIndicator color={C.accent} />
              <Text style={T.body}>Searching for the EPUB…</Text>
            </View>
          ) : searchError ? (
            <View style={{ padding: 24, alignItems: 'center', gap: 12 }}>
              <Text style={[T.body, { textAlign: 'center' }]}>{searchError}</Text>
              <Button kind="ghost" icon="refresh" label="Try again" onPress={research} />
            </View>
          ) : candidates && candidates.length === 0 ? (
            <Text style={[T.body, { textAlign: 'center', padding: 32 }]}>No EPUB results. Try a different title.</Text>
          ) : (
            <FlatList
              data={candidates ?? []}
              keyExtractor={(c, i) => `${c.infoHash ?? c.magnet ?? c.title}:${i}`}
              style={{ maxHeight: 380, marginTop: 8 }}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => <CandidateRow candidate={item} onPress={() => setConfirming(item)} />}
            />
          )}

          {unanswered.length && !confirming && !searching ? <Text style={[T.small, { color: C.danger, marginTop: 8 }]}>No answer from {unanswered.join(', ')}.</Text> : null}
          <View style={{ marginTop: 12 }}>
            <Button kind="ghost" icon="chevron-back" label="Back" onPress={() => { setConfirming(null); setView('home'); }} />
          </View>
        </View>
      ) : (
        <View style={{ paddingHorizontal: 20, gap: 14 }}>
          {serverError ? (
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', padding: 12, borderRadius: R.md, backgroundColor: 'rgba(255,107,107,0.12)' }}>
              <Ionicons name="alert-circle" size={18} color={C.danger} />
              <Text style={{ color: C.text, flex: 1, fontSize: 13 }}>{serverError}</Text>
            </View>
          ) : null}

          {record ? (
            <View style={{ backgroundColor: C.elevated, borderRadius: R.md, borderWidth: 1, borderColor: C.line, padding: 14, gap: 4 }}>
              <Text numberOfLines={1} style={[T.title, bookFont(16)]}>{record.epub.title || 'EPUB'}</Text>
              <Text style={T.small}>
                {anchorCount(record)} anchor{anchorCount(record) === 1 ? '' : 's'} · created {new Date(record.created).toLocaleDateString()}
              </Text>
            </View>
          ) : null}

          {record && !isDenseRecord(record) ? (
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', padding: 10, borderRadius: R.md, backgroundColor: accentWash(0.12), borderWidth: 1, borderColor: accentWash(0.35) }}>
              <Ionicons name="information-circle-outline" size={16} color={C.accent} />
              <Text style={{ color: C.text, flex: 1, fontSize: 12 }}>
                This read-along was made with the older timing. Rebuild it for exact highlights.
              </Text>
            </View>
          ) : null}

          {chapters.length > 1 ? (
            <View style={{ gap: 8 }}>
              <Text style={T.label}>Which files?</Text>
              <View style={{ gap: 8 }}>
                <Choice selected={scope === 'all'} onPress={() => pickScope('all')}
                  title={`All ${chapters.length} files`} sub="Build one read-along across the whole torrent" />
                <Choice selected={scope === 'current'} onPress={() => pickScope('current')}
                  title={`Only this file (${currentFile ? chapterTitle(currentFile) : 'current chapter'})`}
                  sub="Better for series torrents, where each file is a whole book" />
              </View>
            </View>
          ) : null}

          {canSearch ? (
            <Button icon="book-outline" label={record ? 'Rebuild read-along' : 'Build read-along'} onPress={browse} />
          ) : (
            <Notice icon="book-outline" title="No EPUB server is on"
              body="Add one, or switch one on, under EPUB servers in Settings → Advanced." />
          )}
          {record ? <Button kind="danger" icon="trash-outline" label="Remove" onPress={remove} /> : null}
          <Text style={[T.small, { textAlign: 'center', paddingBottom: 4 }]}>
            {path === 'server'
              ? `Searches your EPUB servers for the book, then builds it on your read-along server. Nothing is added to ${debridName()} until you confirm.`
              : `Searches your EPUB servers for the book. Nothing is added to ${debridName()} until you confirm.`}
          </Text>
        </View>
      )}
    </Sheet>
  );
}

function anchorCount(record: ReadalongRecord): number {
  return record.files.reduce((n, f) => n + f.anchors.length, 0);
}

function Choice({ title, sub, selected, onPress }: { title: string; sub: string; selected: boolean; onPress: () => void }) {
  return (
    <Tap onPress={onPress} haptic scaleTo={0.99} style={{
      flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: R.md, borderWidth: 1,
      borderColor: selected ? C.accent : C.line, backgroundColor: selected ? accentWash(0.1) : C.elevated,
    }}>
      <Ionicons name={selected ? 'radio-button-on' : 'radio-button-off'} size={20} color={selected ? accentOnWash() : C.faint} />
      <View style={{ flex: 1 }}>
        <Text numberOfLines={1} style={{ color: selected ? accentOnWash() : C.text, fontWeight: '700', fontSize: 14 }}>{title}</Text>
        <Text style={T.small}>{sub}</Text>
      </View>
    </Tap>
  );
}

function Seg({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Tap onPress={onPress} haptic hitSlop={5} scaleTo={0.97} style={{
      flex: 1, height: 34, borderRadius: R.pill, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
      backgroundColor: active ? C.accent : C.elevated, borderColor: active ? C.accent : C.line,
    }}>
      <Text numberOfLines={1} style={{ color: active ? C.accentInk : C.sub, fontWeight: '700', fontSize: 13 }}>{label}</Text>
    </Tap>
  );
}

function CandidateRow({ candidate, onPress }: { candidate: EbookCandidate; onPress: () => void }) {
  const meta = [candidate.format ? candidate.format.toUpperCase() : '', candidate.sizeLabel, candidate.source].filter(Boolean).join(' · ');
  return (
    <Tap onPress={onPress} scaleTo={0.99} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}>
      <View style={{ flex: 1 }}>
        <Text numberOfLines={2} style={[T.title, bookFont(16)]}>{candidate.title}</Text>
        {meta ? <Text numberOfLines={1} style={T.small}>{meta}</Text> : null}
        {candidate.direct ? <Text numberOfLines={1} style={T.small}>Direct download from {siteOf(candidate.direct)}</Text> : null}
        {candidate.seeders != null ? <Text style={T.small}>{candidate.seeders} seeder{candidate.seeders === 1 ? '' : 's'}</Text> : null}
      </View>
      {candidate.cached ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, height: 22, borderRadius: R.pill, backgroundColor: 'rgba(74,222,128,0.15)' }}>
          <Ionicons name="flash" size={11} color={C.good} />
          <Text style={{ color: C.good, fontSize: 11, fontWeight: '700' }}>Cached</Text>
        </View>
      ) : candidate.direct ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, height: 22, borderRadius: R.pill, backgroundColor: accentWash(0.12) }}>
          <Ionicons name="link" size={11} color={accentOnWash()} />
          <Text style={{ color: accentOnWash(), fontSize: 11, fontWeight: '700' }}>Direct</Text>
        </View>
      ) : <Ionicons name="chevron-forward" size={18} color={C.faint} />}
    </Tap>
  );
}

function Confirm({ candidate, count, onCancel, onConfirm }: { candidate: EbookCandidate; count: number; onCancel: () => void; onConfirm: () => void }) {
  return (
    <View style={{ marginTop: 12, gap: 12, padding: 14, borderRadius: R.md, borderWidth: 1, borderColor: C.line, backgroundColor: C.elevated }}>
      <Text style={{ color: C.text, fontSize: 15, fontWeight: '600' }}>
        {candidate.inAccount ? `Use “${candidate.title}”, already in your ${debridName()}` : `Add “${candidate.title}” to your ${debridName()}?`}
      </Text>
      {candidate.direct ? (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', padding: 10, borderRadius: R.md, backgroundColor: accentWash(0.12), borderWidth: 1, borderColor: accentWash(0.35) }}>
          <Ionicons name="link" size={16} color={accentOnWash()} />
          <Text style={{ color: C.text, flex: 1, fontSize: 13 }}>
            This is a direct download, not a torrent. {debridName()} will download the file from {siteOf(candidate.direct)}.
          </Text>
        </View>
      ) : null}
      <Text style={T.small}>{candidate.inAccount ? `Nothing new is added to ${debridName()}.` : candidate.cached ? `${debridName()} has it cached, so it is ready at once.` : `${debridName()} will fetch it, which can take a few minutes.`} {count === 1 ? 'Building one file.' : `Building all ${count} files.`}</Text>
      <Button icon="download-outline" label={candidate.inAccount ? 'Build' : 'Add & build'} onPress={onConfirm} />
      <Button kind="ghost" label="Keep browsing" onPress={onCancel} />
    </View>
  );
}

function ProgressView({ state, hint, onCancel, onRetry, onClose, onRead, opening }: {
  state: ReadalongJobState; hint?: string; onCancel: () => void; onRetry: () => void; onClose: () => void;
  onRead?: () => void; opening?: boolean;
}) {
  let body: React.ReactNode;
  if (state.status === 'preparing') {
    body = <Text style={[T.body, { textAlign: 'center' }]}>{state.message}</Text>;
  } else if (state.status === 'downloading') {
    body = (
      <>
        <Text style={[T.body, { textAlign: 'center' }]}>{downloadLabel(state.bytes, state.total)}</Text>
        <Bar value={state.total > 0 ? state.bytes / state.total : 0} height={8} />
      </>
    );
  } else if (state.status === 'building') {
    body = (
      <>
        <Text style={[T.body, { textAlign: 'center' }]}>Matching clips… {state.done} / {state.total}</Text>
        <Bar value={state.total > 0 ? state.done / state.total : 0} height={8} />
      </>
    );
  } else if (state.status === 'done') {
    body = (
      <>
        <Ionicons name="checkmark-circle" size={40} color={C.good} />
        <Text style={[T.title, { textAlign: 'center' }]}>Read-along ready: {state.matched} of {state.total} clips matched</Text>
      </>
    );
  } else if (state.status === 'error') {
    body = (
      <>
        <Ionicons name="alert-circle" size={36} color={C.danger} />
        <Text style={[T.body, { textAlign: 'center' }]}>{state.message}</Text>
      </>
    );
  } else if (state.status === 'cancelled') {
    body = <Text style={[T.body, { textAlign: 'center' }]}>Cancelled.</Text>;
  } else {
    body = <Text style={[T.body, { textAlign: 'center' }]}>Starting…</Text>;
  }

  const busy = jobActive(state);
  return (
    <View style={{ paddingHorizontal: 20, paddingVertical: 16, gap: 16 }}>
      <View style={{ alignItems: 'center', gap: 12 }}>
        {busy ? <ActivityIndicator color={C.accent} /> : null}
        {body}
      </View>
      {busy && hint ? <Text style={[T.small, { textAlign: 'center' }]}>{hint}</Text> : null}
      {onRead ? <Button icon="book-outline" label={opening ? 'Opening…' : 'Read now'} onPress={onRead} /> : null}
      {busy ? <Button kind="ghost" icon="close" label="Cancel" onPress={onCancel} /> : null}
      {state.status === 'error' ? <Button icon="refresh" label="Retry" onPress={onRetry} /> : null}
      {state.status === 'done' || state.status === 'cancelled' ? <Button kind="ghost" icon="checkmark" label="Done" onPress={onClose} /> : null}
    </View>
  );
}

function Notice({ icon, title, body, children }: {
  icon: React.ComponentProps<typeof Ionicons>['name']; title: string; body: string; children?: React.ReactNode;
}) {
  return (
    <View style={{ alignItems: 'center', paddingHorizontal: 24, paddingVertical: 24, gap: 10 }}>
      <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: C.elevated, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={30} color={C.accent} />
      </View>
      <Text style={[T.h2, { textAlign: 'center', fontSize: 18 }]}>{title}</Text>
      <Text style={[T.body, { textAlign: 'center', lineHeight: 20 }]}>{body}</Text>
      {children}
    </View>
  );
}
