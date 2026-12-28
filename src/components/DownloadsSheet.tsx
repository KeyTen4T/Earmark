import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, Platform, AppState, Linking, useWindowDimensions } from 'react-native';
import { C, R, T, bookFont } from '../theme';
import { Sheet, Cover, Tap, Bar, Chip, IconButton, Empty, toast } from './ui';
import { getDownloads, subscribeDownloads, bookOf, pauseDownload, resumeDownload, waitsForWifi } from '../downloads';
import { usedBytes, progressFraction, type DownloadBook, type Downloads } from '../downloads/state';
import { downloadRows } from '../downloads/rows';
import { downloadStatus, goMobile, sayStarted, removeWithQuestion } from './DownloadControls';
import { formatBytes } from '../scrapers/template';
import { displayAuthor, displayTitle } from '../book-name';
import type { TBTorrent } from '../torbox';
import type { BookMeta } from '../storage';
import { usePlayerActions } from '../player/PlayerContext';
import { canNotify } from '../background';
import { isTV } from '../layout';

const bytes = (n: number) => formatBytes(n) || '0 B';

export function DownloadsSheet({ visible, onClose, books, metaOf, onPlay }: {
  visible: boolean; onClose: () => void; books: TBTorrent[];
  metaOf: (b: TBTorrent) => BookMeta; onPlay: (b: TBTorrent) => void;
}) {
  const { height } = useWindowDimensions();
  const player = usePlayerActions();
  const [downloads, setDownloads] = useState<Downloads>(() => getDownloads());
  const [notify, setNotify] = useState(() => canNotify());

  useEffect(() => {
    if (!visible) return;
    setNotify(canNotify());
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') setNotify(canNotify()); });
    return () => sub.remove();
  }, [visible]);
  useEffect(() => {
    if (!visible) return;
    return subscribeDownloads(setDownloads);
  }, [visible]);

  const records = Object.values(downloads);
  const rows = downloadRows(downloads);
  const count = records.filter((b) => b.files.some((f) => f.status === 'done')).length;
  const used = records.reduce((n, b) => n + usedBytes(b), 0);
  const byHash = new Map(books.map((b) => [(b.hash ?? '').toLowerCase(), b]));
  const play = (book: TBTorrent, meta: BookMeta) => {
    onClose();
    onPlay(book);
    void player.open(book, meta, { autoplay: true });
  };

  const row = (rec: DownloadBook) => {
    const listed = byHash.get(rec.hash);
    const book = listed ?? bookOf(rec);
    const meta = metaOf(book);
    const name = listed?.name ?? rec.name;
    const title = displayTitle(name, meta);
    const author = displayAuthor(name, meta);
    const playable = listed ?? (rec.files.some((f) => f.status === 'done') ? book : undefined);
    const complete = rec.status === 'complete';
    const total = rec.files.reduce((n, f) => n + f.size, 0);
    const got = rec.files.reduce((n, f) => n + (f.status === 'done' ? f.size : Math.min(Math.max(f.received, 0), f.size)), 0);
    return (
      <View key={rec.hash} style={{ backgroundColor: C.elevated, borderRadius: R.md, padding: 12, gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
          <Tap style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12 }} accessibilityLabel={`Play ${title}`}
            onPress={playable ? () => play(playable, meta) : undefined}>
            <Cover title={title} uri={meta.cover} size={52} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text numberOfLines={2} style={[bookFont(16), { color: C.text }]}>{title}</Text>
              {complete ? (
                <Text style={T.small}>{[author, bytes(usedBytes(rec))].filter(Boolean).join(' · ')}</Text>
              ) : (
                <>
                  <Text style={T.small}>{downloadStatus(rec).text} · {bytes(got)} of {bytes(total)}</Text>
                  <Bar value={progressFraction(rec)} />
                  {rec.status === 'failed' && rec.error ? <Text numberOfLines={3} style={[T.small, { color: C.danger }]}>{rec.error}</Text> : null}
                </>
              )}
            </View>
          </Tap>
          <IconButton name="trash-outline" label={`Remove the download of ${title}`} size={20} color={C.sub}
            onPress={() => { void removeWithQuestion(rec.hash, title); }} />
        </View>
        {!complete && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {(rec.status === 'downloading' || rec.status === 'queued') && (
              <Chip label="Pause" onPress={() => { pauseDownload(rec.hash); toast('Download paused'); }} />
            )}
            {(rec.status === 'paused' || rec.status === 'failed') && (
              <Chip label="Resume" onPress={() => { resumeDownload(rec.hash); sayStarted(rec.hash, 'Resuming download'); }} />
            )}
            {waitsForWifi(rec) && (
              <Chip label="Use mobile data" onPress={() => goMobile(rec.hash)} />
            )}
          </View>
        )}
      </View>
    );
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Downloads">
      <ScrollView style={{ maxHeight: height * 0.65 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 10, paddingBottom: 6 }}>
        {rows.length ? (
          <Text style={T.small}>{count} book{count === 1 ? '' : 's'} · {bytes(used)} on this device</Text>
        ) : null}
        {Platform.OS === 'android' && !isTV && !notify ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Text style={[T.small, { flex: 1 }]}>Notifications are off, so Earmark can’t tell you when a download is done.</Text>
            <Chip label="Turn on" onPress={() => { void Linking.openSettings(); }} />
          </View>
        ) : null}
        {rows.length ? rows.map(row) : (
          <Empty icon="cloud-download-outline" title="No downloads yet" body="Download a book from its menu or from the player, and it plays without a connection." />
        )}
      </ScrollView>
    </Sheet>
  );
}
