// The page around the phone's player that a finger can pull down: on Android the finger moves it without JavaScript
// (`PullPage.kt` in modules/earmark-surround). Anywhere else it is null, and `usePullDown` moves the page itself.
import React from 'react';
import { Platform, type ViewProps } from 'react-native';
import { requireNativeView } from 'expo';
import { isTV } from '../layout';

type Props = ViewProps & {
  /** `nativeID`s of the parts a pull may begin on. */ zones: string[];
  /** `nativeID` of the page behind, hidden during a pull. */ behind: string;
  /** Let go this far down or further, it closes. */ closeAt: number;
  onPullStart: () => void; onPullEnd: (e: { nativeEvent: { pulled: number; close: boolean } }) => void;
};
export const PullPage: React.ComponentType<Props> | null = Platform.OS === 'android' && !isTV ? requireNativeView<Props>('EarmarkSurround') : null;
