// The page around the phone's player that a finger can pull down: on Android the finger moves it without JavaScript
// (`PullPage.kt` in modules/earmark-surround). Anywhere else it is null, and `usePullDown` moves the page itself.
import React from 'react';
import { Animated, Platform, type ViewProps } from 'react-native';
import { requireNativeView } from 'expo';
import { isTV } from '../layout';

type Props = ViewProps & {
  /** `nativeID`s of the parts a pull may begin on. */ zones: string[];
  /** `nativeID` of the page behind, hidden during a pull. */ behind: string;
  /** Let go this far down or further, it closes. */ closeAt: number;
  /** `nativeID`s of the page's cover and of the one it lands on. */ cover: string; landing: string;
  /** How large the cover is drawn. */ coverScale: number; /** Closes without motion. */ calm: boolean;
  onPullStart: () => void; onPullEnd: (e: { nativeEvent: { pulled: number; close: boolean } }) => void;
  /** Each frame of the way to the landing: a native `Animated.event`. */ onFly: unknown;
  /** It has landed: time to close. */ onFlown: () => void;
};
export const PullPage: React.ComponentType<Props> | null = Platform.OS === 'android' && !isTV ? (Animated.createAnimatedComponent(requireNativeView<Props>('EarmarkSurround')) as unknown as React.ComponentType<Props>) : null;
