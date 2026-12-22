import React, { useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, R, T } from '../theme';
import { Tap, Sheet, Button } from './ui';
import { usePlayer } from '../player/PlayerContext';
import { findReminder, findScene, whoContext, type WhoContext, type WhoSpot } from '../whos-this-source';
import { firstAndLatest, likelyNames, NARRATOR, type Person, type Reminder, type Scene } from '../whos-this';

type Known = { loading?: boolean; error?: string; reminder?: Reminder };

/**
 * Who speaks in a paragraph of the read-along and who is there; tapping a person fetches a reminder.
 * The book pauses while it is read and goes on when the sheet closes, if it was playing.
 */
export function WhoSheet({ spot, onClose }: { spot: WhoSpot; onClose: () => void }) {
  const p = usePlayer();
  const { height } = useWindowDimensions();
  const [context, setContext] = useState<WhoContext | null>(null);
  const [scene, setScene] = useState<Scene | null>(null);
  const [error, setError] = useState('');
  const [known, setKnown] = useState<Record<string, Known>>({});
  const [open, setOpen] = useState<string | null>(null);
  const paused = useRef(false);
  const run = useRef(0);

  const load = async () => {
    const my = ++run.current;
    setError('');
    try {
      const c = context ?? await whoContext(p.book!, p.meta, spot);
      if (my !== run.current) return;
      setContext(c);
      if (!c.hasKey) return;
      const made = await findScene(c);
      if (my === run.current) setScene(made);
    } catch (e: any) {
      if (my === run.current) setError(e?.message ?? 'That didn’t work.');
    }
  };
  useEffect(() => {
    if (p.isPlaying()) { paused.current = true; p.toggle(); }
    void load();
    return () => { run.current++; };
  }, []);

  const close = () => {
    if (paused.current && !p.isPlaying()) p.toggle();
    paused.current = false;
    onClose();
  };

  const pick = async (who: Person) => {
    const { name } = who;
    if (open === name) { setOpen(null); return; }
    setOpen(name);
    if (!context || known[name]?.loading || known[name]?.reminder) return;
    const my = run.current;
    const put = (k: Known) => { if (my === run.current) setKnown((all) => ({ ...all, [name]: k })); };
    put({ loading: true });
    try { put({ reminder: await findReminder(context, who) }); } catch (e: any) { put({ error: e?.message ?? 'That didn’t work.' }); }
  };

  const speaker = scene?.speaker;
  return (
    <Sheet visible onClose={close} title="Who’s this again?">
      <ScrollView style={{ maxHeight: height * 0.65 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 12, paddingBottom: 6 }}>
        {context ? <Text numberOfLines={3} style={{ color: C.sub, fontSize: 14, lineHeight: 21, fontStyle: 'italic' }}>{context.heard.paragraphs[context.heard.at].trim()}</Text> : null}
        {error ? (
          <>
            <Text accessibilityLiveRegion="polite" style={{ color: C.danger, fontSize: 14, lineHeight: 20 }}>{error}</Text>
            {context ? <Button kind="ghost" icon="refresh" label="Try again" onPress={() => { void load(); }} /> : null}
          </>
        ) : null}
        {context && (!context.hasKey || error) ? <Mentions context={context} /> : null}
        {!error && !scene && context?.hasKey !== false ? (
          <View style={{ alignItems: 'center', gap: 12, paddingVertical: 30 }}>
            <ActivityIndicator color={C.accent} />
            <Text style={T.body}>Reading the scene…</Text>
          </View>
        ) : null}
        {!error && scene && speaker ? (
          <>
            {speaker.kind === 'none' ? null : (
              <View accessibilityLiveRegion="polite" style={{ gap: 4 }}>
                <Text style={T.label}>Who’s speaking</Text>
                <Text style={{ color: C.text, fontSize: 17, lineHeight: 24 }}>
                  {speaker.kind === 'unclear' ? 'The text doesn’t make this clear.' : (
                    <><Text style={{ fontWeight: '700' }}>{capital(speaker.name)}</Text>{speaker.to ? `, talking to ${speaker.to === NARRATOR ? 'the narrator' : speaker.to}` : ''}</>
                  )}
                </Text>
              </View>
            )}
            <Text style={T.label}>Who’s here</Text>
            {scene.people.length ? scene.people.map((x) => {
              const k = known[x.name];
              const on = open === x.name;
              // An "I" without a name cannot be looked up in the rest of the book.
              const fixed = x.name === NARRATOR && !x.also.length;
              return (
                <Tap key={x.name} disabled={fixed} onPress={() => { void pick(x); }} scaleTo={0.98} hoverStyle={{ backgroundColor: C.hover }}
                  accessibilityLabel={`${x.name}. ${x.note}`} accessibilityState={{ expanded: on, disabled: fixed }}
                  style={{ backgroundColor: C.elevated, borderRadius: R.md, padding: 12, gap: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: C.text, fontSize: 15, fontWeight: '700' }}>{capital(x.name)}</Text>
                      {x.note ? <Text style={{ color: C.sub, fontSize: 13, lineHeight: 19 }}>{x.note}</Text> : null}
                    </View>
                    {fixed ? null : <Ionicons name={on ? 'chevron-up' : 'chevron-down'} size={16} color={C.sub} />}
                  </View>
                  {on && k?.loading ? <ActivityIndicator color={C.accent} /> : null}
                  {on && k?.error ? <Text style={{ color: C.danger, fontSize: 14, lineHeight: 20 }}>{k.error}</Text> : null}
                  {on && k?.reminder ? (
                    <Text accessibilityLiveRegion="polite" style={{ color: C.text, fontSize: 15, lineHeight: 23 }}>
                      {k.reminder.lines.join(' ')}{k.reminder.checked ? '' : <Text style={T.small}>  (Couldn’t be double-checked.)</Text>}
                    </Text>
                  ) : null}
                </Tap>
              );
            }) : <Text style={T.body}>Nobody in particular.</Text>}
            <Text style={T.small}>{`Written by AI from the book’s text up to your spot.${scene.checked ? '' : ' It couldn’t be double-checked this time.'}`}</Text>
          </>
        ) : null}
        <Button icon="play" label="Back to the book" onPress={close} />
      </ScrollView>
    </Sheet>
  );
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Without the AI: where the names around the paragraph came up before, straight from the text. */
function Mentions({ context }: { context: WhoContext }) {
  const found = React.useMemo(() => likelyNames(context.heard).map((name) => ({ name, at: firstAndLatest(context.heard, name) })), [context]);
  return (
    <>
      {found.map(({ name, at }) => at && (
        <View key={name} style={{ backgroundColor: C.elevated, borderRadius: R.md, padding: 12, gap: 6 }}>
          <Text style={{ color: C.text, fontSize: 15, fontWeight: '700' }}>{name}</Text>
          <Text style={{ color: C.sub, fontSize: 13, lineHeight: 19 }}>First: {at.first}</Text>
          {at.latest ? <Text style={{ color: C.sub, fontSize: 13, lineHeight: 19 }}>Latest: {at.latest}</Text> : null}
        </View>
      ))}
      {!context.hasKey ? (
        <Text style={T.small}>{found.length ? '' : 'No names were found around here. '}To see who is speaking, and proper reminders, add a free AI key in Settings → Recommendations → Personal picks.</Text>
      ) : null}
    </>
  );
}
