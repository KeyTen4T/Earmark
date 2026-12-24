import React from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C } from '../theme';
import { Tap, type IconName } from './ui';
import { PopLater } from './motion';

const starName = (rating: number | undefined, n: number): IconName =>
  rating != null && rating >= n ? 'star' : rating != null && rating >= n - 0.5 ? 'star-half' : 'star-outline';

/** The same stars, small and only to look at: the control around them says the rating aloud. */
export function StarsShown({ rating, size = 14 }: { rating: number; size?: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 1 }}>
      {[1, 2, 3, 4, 5].map((n) => {
        const name = starName(rating, n);
        return <Ionicons key={n} name={name} size={size} color={name === 'star-outline' ? C.faint : C.accent} />;
      })}
    </View>
  );
}

/** Five stars showing a 0.5–5 rating; a tap on one sets the rating through the shelf rule. */
export function Stars({ rating, onRate }: { rating?: number; onRate: (star: number) => void }) {
  return (
    <View style={{ flexDirection: 'row' }}>
      {[1, 2, 3, 4, 5].map((n) => {
        const name = starName(rating, n);
        return (
          <Tap key={n} onPress={(e) => { e.stopPropagation(); onRate(n); }} hitSlop={4} scaleTo={0.82}
            accessibilityLabel={`Rate ${n} star${n === 1 ? '' : 's'}`}
            style={{ width: 36, height: 40, alignItems: 'center', justifyContent: 'center' }}>
            {/* A new rating lights its stars one after another, left to right. */}
            <PopLater trigger={name === 'star-outline' ? undefined : rating} delay={(n - 1) * 70}>
              <Ionicons name={name} size={20} color={name === 'star-outline' ? C.faint : C.accent} />
            </PopLater>
          </Tap>
        );
      })}
    </View>
  );
}
