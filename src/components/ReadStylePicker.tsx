import React from 'react';
import { Platform, Text, View } from 'react-native';
import { C, R, SERIF, T, accentWash, textWash } from '../theme';
import { READ_SIZE, READ_STYLES, READ_STYLE_ORDER, readText, type ReadStyle } from '../read-style';
import { chooseReadSize, chooseReadStyle, useReadSize, useReadStyle } from '../use-read-style';
import { isTV } from '../layout';
import { Tap } from './ui';

/** Lines of text, the one being read in the accent. */
function Lines({ widths, read }: { widths: number[]; read: number }) {
  return (
    <View style={{ gap: 5 }}>
      {widths.map((w, i) => <View key={i} style={{ width: `${w}%`, height: 3, borderRadius: 2, backgroundColor: i === read ? C.accent : textWash(0.35) }} />)}
    </View>
  );
}

/** The style in miniature. */
function Sketch({ style }: { style: ReadStyle }) {
  if (style === 'scroll') return <View style={{ height: 52, justifyContent: 'center', paddingHorizontal: 12 }}><Lines widths={[100, 92, 60, 100, 78]} read={2} /></View>;
  const page = { flex: 1, height: 46, padding: 6, justifyContent: 'center' as const, backgroundColor: C.elevated, borderWidth: 1, borderColor: C.line };
  return (
    <View style={{ height: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6 }}>
      <View style={[page, { borderTopLeftRadius: 4, borderBottomLeftRadius: 4 }]}><Lines widths={[100, 85, 100, 70]} read={-1} /></View>
      <View style={[page, { borderTopRightRadius: 4, borderBottomRightRadius: 4 }]}><Lines widths={[90, 100, 75, 100]} read={1} /></View>
      <View style={{ position: 'absolute', right: 8, width: 22, height: 46, backgroundColor: accentWash(0.3), borderTopRightRadius: 4, borderBottomRightRadius: 4, borderLeftWidth: 1, borderLeftColor: C.accent, transform: [{ skewY: '-9deg' }] }} />
    </View>
  );
}

function Step({ label, sign, small, off, onPress }: { label: string; sign: string; small?: boolean; off: boolean; onPress: () => void }) {
  return (
    <Tap accessibilityLabel={label} disabled={off} onPress={onPress} hitSlop={6} style={{ width: 44, height: 36, borderRadius: R.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg, borderWidth: 1, borderColor: C.line, opacity: off ? 0.4 : 1 }}>
      <Text style={{ fontFamily: SERIF, color: C.text, fontSize: small ? 13 : 20 }}>{sign}</Text>
    </Tap>
  );
}

/** How the read-along shows the text: cards like the themes', in the colours of the theme in use. */
export function ReadStylePicker() {
  const chosen = useReadStyle();
  const size = useReadSize();
  return (
    <View style={{ padding: 14, gap: 10 }}>
      <Text style={T.body}>Read-along</Text>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
        {READ_STYLE_ORDER.map((s) => {
          const active = s === chosen;
          return (
            <Tap key={s} scaleTo={0.97} accessibilityRole="radio" accessibilityState={{ selected: active }} accessibilityLabel={`${READ_STYLES[s].name}: ${READ_STYLES[s].note}`}
              onPress={() => { if (!active) chooseReadStyle(s); }}
              style={{ width: 132, padding: 10, gap: 8, borderRadius: R.md, backgroundColor: C.bg, borderWidth: 2, borderColor: active ? C.accent : C.line }}>
              <Sketch style={s} />
              <Text style={{ color: C.text, fontWeight: '700', fontSize: 13 }}>{READ_STYLES[s].name}</Text>
            </Tap>
          );
        })}
      </View>
      <Text style={T.small}>{READ_STYLES[chosen].name}: {READ_STYLES[chosen].note}. Kept on this device only.</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Text style={[T.body, { flex: 1 }]}>Text size</Text>
        <Step label="Smaller text" sign="A" small off={size <= READ_SIZE.least} onPress={() => chooseReadSize(size - 0.1)} />
        <Text style={{ width: 48, textAlign: 'center', color: C.text, fontWeight: '700', fontSize: 13, fontVariant: ['tabular-nums'] }}>{`${Math.round(size * 100)}%`}</Text>
        <Step label="Larger text" sign="A" off={size >= READ_SIZE.most} onPress={() => chooseReadSize(size + 0.1)} />
      </View>
      <View style={{ height: 66, borderRadius: R.md, paddingHorizontal: 12, justifyContent: 'center', overflow: 'hidden', backgroundColor: C.bg, borderWidth: 1, borderColor: C.line }}>
        <Text numberOfLines={1} style={{ fontFamily: SERIF, color: C.text, ...readText(size) }}>Once upon a time, in a quiet town</Text>
      </View>
      {isTV ? null : <Text style={T.small}>{Platform.OS === 'web' ? 'Or pinch the text on a trackpad, or turn the wheel with Ctrl held.' : 'Or pinch the text while reading along, in any style.'}</Text>}
    </View>
  );
}
