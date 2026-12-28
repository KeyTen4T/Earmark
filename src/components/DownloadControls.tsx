import React, { useEffect, useState } from 'react';
import { Platform, Text } from 'react-native';
import { C, T } from '../theme';
import { Button, confirmAction, toast, type IconName } from './ui';
import { getDownloads, subscribeDownloads, downloadAnyway, queueBook, pauseDownload, resumeDownload, removeDownload, waitsForWifi, waitsForConnection } from '../downloads';
import { isComplete, progressFraction, type DownloadBook, type Downloads } from '../downloads/state';
import { isReady, chapterList, type TBTorrent } from '../torbox';
import { askToNotify } from '../background';
import { formatBytes } from '../scrapers/template';

export function downloadStatus(rec: DownloadBook): { text: string; icon: IconName; color: string } {
  const complete = isComplete(rec);
  if (complete) return { text: 'Downloaded', icon: 'arrow-down-circle', color: C.good };
  if (rec.status === 'failed') return { text: 'Failed', icon: 'alert-circle', color: C.danger };
  if (waitsForWifi(rec)) return { text: 'Waiting for Wi-Fi', icon: 'wifi-outline', color: C.text };
  if (waitsForConnection(rec)) return { text: 'Waiting for a connection', icon: 'cloud-offline-outline', color: C.text };
  if (rec.status === 'queued') return { text: 'Queued', icon: 'time-outline', color: C.text };
  if (rec.status === 'paused') return { text: 'Paused', icon: 'pause-outline', color: C.text };
  return { text: `${Math.round(progressFraction(rec) * 100)}%`, icon: 'arrow-down-circle', color: C.text };
}

export function goMobile(hash: string | undefined): void {
  if (!hash) return;
  downloadAnyway(hash);
  if (waitsForConnection(getDownloads()[hash.toLowerCase()])) toast('Will download once there is a connection');
  else toast('Download started');
}

export function sayStarted(hash: string | undefined, started: string): void {
  const rec = getDownloads()[hash?.toLowerCase() ?? ''];
  if (waitsForWifi(rec)) toast('Will download on Wi-Fi', 'ok', () => goMobile(hash), 'Use mobile data');
  else if (waitsForConnection(rec)) toast('Will download once there is a connection');
  else toast(started);
}

export async function startDownload(book: TBTorrent): Promise<void> {
  try {
    await queueBook(book);
    await askToNotify();
    sayStarted(book.hash, 'Download started');
  } catch (e: any) {
    toast(e?.message ?? 'Could not download', 'err');
  }
}

export async function removeWithQuestion(hash: string, title: string, onConfirmed?: () => void): Promise<boolean> {
  if (!(await confirmAction('Remove download?', `“${title}” is deleted from this device. You can still stream it, or download it again.`, 'Remove'))) return false;
  onConfirmed?.();
  try {
    await removeDownload(hash);
    toast('Download removed');
    return true;
  } catch (e: any) {
    toast(e?.message ?? 'Could not remove', 'err');
    return false;
  }
}

/** Whether DownloadControls has anything to show for this book. */
export const hasDownloadControls = (book: TBTorrent): boolean =>
  Platform.OS !== 'web' && !book.local && (!!(book.hash && getDownloads()[book.hash.toLowerCase()]) || isReady(book));

export function DownloadControls({ book, title, onDone, children }: {
  book: TBTorrent; title: string; onDone: () => void; children?: React.ReactNode;
}) {
  const [downloads, setDownloads] = useState<Downloads>(() => getDownloads());
  useEffect(() => {
    if (Platform.OS === 'web') return;
    return subscribeDownloads(setDownloads);
  }, []);
  if (Platform.OS === 'web' || book.local) return null;
  const rec = book.hash ? downloads[book.hash.toLowerCase()] : undefined;
  if (rec) {
    return (
      <>
        {waitsForWifi(rec) && (
          <Button kind="ghost" icon="cellular-outline" label="Download now, on mobile data"
            onPress={() => { onDone(); goMobile(rec.hash); }} />
        )}
        {(rec.status === 'downloading' || rec.status === 'queued') && (
          <Button kind="ghost" icon="pause-outline" label="Pause download"
            onPress={() => { onDone(); pauseDownload(rec.hash); toast('Download paused'); }} />
        )}
        {(rec.status === 'paused' || rec.status === 'failed') && (
          <Button kind="ghost" icon="cloud-download-outline" label="Resume download"
            onPress={() => { onDone(); resumeDownload(rec.hash); sayStarted(rec.hash, 'Resuming download'); }} />
        )}
        {rec.status === 'failed' && rec.error ? (
          <Text numberOfLines={3} style={[T.small, { color: C.danger, paddingHorizontal: 16, paddingBottom: 10 }]}>{rec.error}</Text>
        ) : null}
        {children}
        <Button kind="danger" icon="trash-outline" label="Remove download"
          onPress={() => { void removeWithQuestion(rec.hash, title, onDone); }} />
      </>
    );
  }
  if (!isReady(book)) return null;
  const bytes = chapterList(book).reduce((n, f) => n + f.size, 0);
  return (
    <Button kind="ghost" icon="cloud-download-outline" label={`Download · ${formatBytes(bytes)}`}
      onPress={() => { onDone(); void startDownload(book); }} />
  );
}
