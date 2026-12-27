import React, { useRef } from 'react';
import { NativeScrollEvent, NativeSyntheticEvent, Platform, ScrollView, ScrollViewProps } from 'react-native';
import { isTV } from '../layout';
import { scrollTicks } from '../scroll-ticks';
import { brush } from '../touch';

type Scroll = NativeSyntheticEvent<NativeScrollEvent>;
const TICKS = Platform.OS === 'android' && !isTV;

/** Handlers that give a very faint tick for each cover that goes by under the finger. `step` is one cover plus the gap after it. Null off a phone. */
export function useShelfTicks(step: number) {
  const ticks = useRef<ReturnType<typeof scrollTicks> | null>(null);
  if (!TICKS) return null;
  const t = ticks.current ??= scrollTicks();
  return {
    onScrollBeginDrag: (e: Scroll) => t.hold(e.nativeEvent.contentOffset.x, step),
    onScrollEndDrag: () => t.letGo(),
    onScroll: (e: Scroll) => { if (t.move(e.nativeEvent.contentOffset.x, step, Date.now())) void brush(); },
  };
}

/** A shelf of covers that scrolls sideways, with those ticks. */
export function ShelfScroll({ step, ...props }: ScrollViewProps & { step: number }) {
  const ticks = useShelfTicks(step);
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} {...(ticks ? { ...ticks, scrollEventThrottle: 16 } : null)} {...props} />;
}
