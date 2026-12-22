// Saves or shares a picture of a view. Phone version: a snapshot handed to Android's share sheet,
// which also offers saving. The desktop version is in share-image.web.ts.
import type { RefObject } from 'react';
import type { View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import * as Sharing from 'expo-sharing';
import { isTV } from './layout';

/** The button's label, or null where there is nothing to share with. */
export const shareImageLabel: string | null = isTV ? null : 'Share';

export async function shareImage(view: RefObject<View | null>, name: string): Promise<void> {
  const uri = await captureRef(view, { format: 'png', quality: 1, fileName: name, result: 'tmpfile' });
  await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share your year' });
}
