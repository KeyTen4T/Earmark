// The weekly listening goal: the card at the top of Listening stats, and the Library chip that opens
// the stats and carries the week's progress once a goal is set.
import React, { useEffect, useState } from 'react';
import { View, Text } from 'react-native';
import { C, R, T } from '../theme';
import { Bar, Button, Chip, IconButton } from './ui';
import { loadListeningGoal, loadListeningLog, saveListeningGoal } from '../storage';
import { onListeningChange, onSyncApplied } from '../sync/events';
import { DEFAULT_GOAL_HOURS, MAX_GOAL_HOURS, goalProgress } from '../listening-goal';
import type { ListeningLog } from '../listening-log';

/** The goal and the log, kept current while listening and after a sync. Null until loaded. */
function useGoal() {
  const [data, setData] = useState<{ hours: number; log: ListeningLog } | null>(null);
  useEffect(() => {
    let alive = true;
    let latest = 0;
    const load = () => {
      const mine = ++latest;
      Promise.all([loadListeningGoal(), loadListeningLog()]).then(
        ([goal, log]) => { if (alive && mine === latest) setData({ hours: goal.value, log }); },
        () => {},
      );
    };
    load();
    const offChange = onListeningChange(load);
    const offSync = onSyncApplied(load);
    return () => { alive = false; offChange(); offSync(); };
  }, []);
  const set = (hours: number) => {
    setData((d) => (d ? { ...d, hours } : d)); // at once, so quick presses add up
    void saveListeningGoal(hours).catch(() => {});
  };
  return { data, set };
}

export function GoalCard() {
  const { data, set } = useGoal();
  if (!data) return null;
  const p = goalProgress(data.log, data.hours, Date.now());
  const box = { backgroundColor: C.elevated, borderRadius: R.lg, padding: 16, gap: 10 };
  if (!p) {
    return (
      <View style={box}>
        <Text style={T.label}>Weekly goal</Text>
        <Text style={T.body}>Pick how many hours you’d like to listen each week. It starts fresh every Monday.</Text>
        <Button kind="ghost" icon="flag-outline" label="Set a weekly goal" onPress={() => set(DEFAULT_GOAL_HOURS)} />
      </View>
    );
  }
  return (
    <View style={box}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={[T.label, { flex: 1 }]}>Weekly goal</Text>
        <IconButton name="remove" label="One hour less" size={20} bg={C.surface} onPress={() => set(Math.max(1, p.hours - 1))} />
        <Text accessibilityLabel={`${p.hours} hours a week`} style={{ color: C.text, fontSize: 16, fontWeight: '700', minWidth: 42, textAlign: 'center' }}>{p.hours} h</Text>
        <IconButton name="add" label="One hour more" size={20} bg={C.surface} onPress={() => set(Math.min(MAX_GOAL_HOURS, p.hours + 1))} />
      </View>
      <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: p.met ? C.good : C.text, fontSize: 24, fontWeight: '800', letterSpacing: -0.5 }}>{p.text}</Text>
      <Bar value={p.fraction} height={8} color={p.met ? C.good : C.accent} />
      <Text style={T.small}>{p.detail}</Text>
      <Text style={T.small}>Counts real time spent listening, whatever the playback speed.</Text>
      <Button kind="ghost" label="Remove goal" onPress={() => set(0)} />
    </View>
  );
}

/** The Library's way into the stats. It has its own state so progress redraws only this chip. */
export function StatsChip({ onPress }: { onPress: () => void }) {
  const { data } = useGoal();
  const p = data && goalProgress(data.log, data.hours, Date.now());
  if (!p) return <Chip label="Listening stats" icon="stats-chart" onPress={onPress} />;
  return (
    <Chip label={p.met ? `${p.hours} h goal reached` : p.text} icon={p.met ? 'checkmark-circle' : 'flag'}
      accessibilityLabel={`Listening stats. Weekly goal: ${p.text}`} onPress={onPress} />
  );
}
