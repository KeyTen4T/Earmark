import React, { useEffect, useState } from 'react';
import { AppState, View, Text } from 'react-native';
import { C, R, T } from '../theme';
import { dayTime, monthOf, monthWeeks, shiftMonth } from '../calendar';
import { IconButton, Tap } from './ui';

const DAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/** A month to pick a past day from. With `clearable`, tapping the picked day takes it off again. */
export function DayPicker({ value, onChange, clearable }: { value: number | null; onChange: (at: number | null) => void; clearable?: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const d = new Date();
      const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
      timer = setTimeout(() => { setNow(Date.now()); schedule(); }, Math.max(1_000, next - Date.now()));
    };
    const refresh = () => { setNow(Date.now()); clearTimeout(timer); schedule(); };
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') refresh(); });
    schedule();
    return () => { sub.remove(); clearTimeout(timer); };
  }, []);
  const [shown, setShown] = useState(() => monthOf(value ?? now));
  const last = monthOf(now);
  const atEnd = shown.year === last.year && shown.month === last.month;
  const picked = value === null ? null : new Date(value);
  const inMonth = !!picked && picked.getFullYear() === shown.year && picked.getMonth() === shown.month;
  const name = new Date(shown.year, shown.month, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const go = (by: number) => setShown((m) => shiftMonth(m, by, now));
  return (
    <View style={{ backgroundColor: C.bg, borderRadius: R.md, borderWidth: 1, borderColor: C.line, padding: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <IconButton label="Previous year" name="play-back" size={16} color={C.sub} onPress={() => go(-12)} />
        <IconButton label="Previous month" name="chevron-back" size={20} onPress={() => go(-1)} />
        <Text accessibilityLiveRegion="polite" style={[T.title, { flex: 1, textAlign: 'center' }]}>{name}</Text>
        <IconButton label="Next month" name="chevron-forward" size={20} disabled={atEnd} color={atEnd ? C.faint : C.text} onPress={() => go(1)} />
        <IconButton label="Next year" name="play-forward" size={16} disabled={atEnd} color={atEnd ? C.faint : C.sub} onPress={() => go(12)} />
      </View>
      <View style={{ flexDirection: 'row' }}>{DAYS.map((d, i) => <Text key={i} style={[T.small, { flex: 1, textAlign: 'center', paddingVertical: 4 }]}>{d}</Text>)}</View>
      {monthWeeks(shown).map((week, w) => (
        <View key={w} style={{ flexDirection: 'row' }}>
          {week.map((day, i) => {
            const at = day === null ? null : dayTime(shown, day, now);
            if (day === null || at === null) return <View key={i} style={{ flex: 1, height: 44, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: C.faint, fontSize: 14 }}>{day ?? ''}</Text></View>;
            const on = inMonth && picked!.getDate() === day;
            return (
              <Tap key={i} onPress={() => onChange(on && clearable ? null : at)} accessibilityLabel={`${day} ${name}`} accessibilityState={{ selected: on }}
                style={{ flex: 1, height: 44, borderRadius: R.sm, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? C.accent : 'transparent' }}>
                <Text style={{ color: on ? C.accentInk : C.text, fontSize: 14, fontWeight: on ? '700' : '500' }}>{day}</Text>
              </Tap>
            );
          })}
        </View>
      ))}
    </View>
  );
}
