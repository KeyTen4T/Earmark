// The open pages of the Book style on an Android phone: their leaves bend like paper and follow the finger without
// JavaScript (`PageCurl.kt` in modules/earmark-surround). Anywhere else it is null: a browser has PageBend, and on a TV
// or with less motion the pages just change.
import React from 'react';
import { Platform, type ViewProps } from 'react-native';
import { requireNativeView } from 'expo';
import { isTV } from '../layout';

type Props = ViewProps & {
  /** `nativeID` of the child to show: its other children are the openings before and after it. */ page: string;
  before?: string; after?: string;
  /** Which way the leaf turns when `page` changes: 1 on, -1 back, 0 not at all. */ dir: number;
  /** Only one of the two pages is in sight, `side`: 0 the left one, 1 the right one. */ folded: boolean; side: number;
  /** The right-hand page has something on it. */ right: boolean; /** The leaves can be turned. */ turns: boolean;
  /** A finger has taken a leaf, or the book itself to glide to its other page. */ onGrab: () => void;
  /** It let go and the book goes to the next page, or the one before: over a leaf or across (it is still moving). */ onFlip: (e: { nativeEvent: { on: boolean } }) => void;
  /** It let go and the leaf falls back. */ onDrop: () => void;
  /** A turn is over and `page` lies open. */ onTurned: (e: { nativeEvent: { page: string } }) => void;
};
export const PageCurl: React.ComponentType<Props> | null = Platform.OS === 'android' && !isTV ? requireNativeView<Props>('EarmarkSurround', 'PageCurl') : null;
