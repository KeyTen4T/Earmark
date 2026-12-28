import React, { useEffect, useRef, useState } from 'react';
import { BackHandler, View, Text, KeyboardAvoidingView, ScrollView, Platform, Linking } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, R, T, setupBackdrop } from '../theme';
import { useEscape } from '../escape';
import { Button, IconButton, Input, Tap } from '../components/ui';
import { joinKey, SERVICES, verifyKey, type ServiceId } from '../debrid';
import { setApiKey } from '../storage';

/** Connects a debrid service. Optional: without one the app plays what is on the device. */
export function SetupScreen({ onDone, onCancel }: { onDone: (key: string) => void; onCancel: () => void }) {
  const insets = useSafeAreaInsets();
  const [service, setService] = useState<ServiceId>('torbox');
  const info = SERVICES.find((s) => s.id === service)!;
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // Checking a key can take a while. Backing out meanwhile means no.
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);

  useEscape(onCancel, true);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onCancel(); return true; });
    return () => sub.remove();
  }, [onCancel]);

  const save = async () => {
    if (!key.trim() || busy) return;
    const k = joinKey(service, key);
    setBusy(true); setErr('');
    try {
      await verifyKey(k);
      if (!here.current) return;
      await setApiKey(k);
      onDone(k);
    } catch (e: any) {
      setErr(e.message ?? 'That key did not work');
    } finally { setBusy(false); }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: C.bg }}>
      <LinearGradient colors={setupBackdrop()} locations={[0, 0.45, 1]} style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 520 }} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1, gap: 28, paddingHorizontal: 24, paddingTop: insets.top + 48, paddingBottom: insets.bottom + 24, justifyContent: 'space-between' }}>
        <View>
          <View style={{ alignSelf: 'flex-start', marginLeft: -10, marginTop: -28, marginBottom: 16 }}><IconButton label="Back" name="arrow-back" onPress={onCancel} tvFocus /></View>
          <LinearGradient colors={[C.accent, C.accentDeep]} style={{ width: 84, height: 84, borderRadius: 26, alignItems: 'center', justifyContent: 'center', marginBottom: 28 }}>
            <Ionicons name="headset" size={44} color={C.accentInk} />
          </LinearGradient>
          <Text style={[T.hero, { fontSize: 44 }]}>Earmark</Text>
          <Text style={[T.body, { fontSize: 17, lineHeight: 25, marginTop: 10, color: C.sub }]}>
            Connect a debrid service to stream the audiobooks in your own account, next to the ones on this device.
          </Text>
        </View>

        <View style={{ gap: 14 }}>
          <Text style={T.label}>Your service</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {SERVICES.map((s) => (
              <Tap key={s.id} haptic scaleTo={0.97} onPress={() => { setService(s.id); setErr(''); }} accessibilityLabel={s.name} accessibilityState={{ selected: s.id === service }}
                style={{ minHeight: 40, paddingHorizontal: 14, borderRadius: R.pill, borderWidth: 1, justifyContent: 'center', backgroundColor: s.id === service ? C.accent : C.surface, borderColor: s.id === service ? C.accent : C.line }}>
                <Text style={{ color: s.id === service ? C.accentInk : C.sub, fontWeight: '700', fontSize: 13 }}>{s.name}</Text>
              </Tap>
            ))}
          </View>
          <Text style={T.label}>{info.name} API key</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: C.surface, borderRadius: R.md, borderWidth: 1, borderColor: err ? C.danger : C.line, paddingHorizontal: 14 }}>
            <Ionicons name="key-outline" size={18} color={C.faint} />
            <Input
              value={key} onChangeText={setKey} placeholder="Paste your key" placeholderTextColor={C.faint} accessibilityLabel={`${info.name} API key`}
              autoCapitalize="none" autoCorrect={false} secureTextEntry onSubmitEditing={save}
              style={{ flex: 1, color: C.text, height: 54, marginLeft: 10, fontSize: 15 }}
            />
          </View>
          {err ? <Text style={{ color: C.danger }}>{err}</Text> : null}
          <Button label="Continue" icon="arrow-forward" onPress={save} loading={busy} disabled={!key.trim()} />
          <Tap onPress={() => Linking.openURL(info.keyUrl)} accessibilityRole="link" style={{ marginTop: 4 }}>
            <Text style={[T.small, { textAlign: 'center' }]}>Find it at {info.keyHint}. It stays on this device.</Text>
          </Tap>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
