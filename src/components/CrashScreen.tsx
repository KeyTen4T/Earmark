import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import { C, T } from '../theme';
import { crashText } from '../crash-text';
import { Button } from './ui';

/** A whole page saying what is wrong, with a way on. Uses no context, so it works above every provider. */
export function ProblemPage({ title, body, detail, children }: { title: string; body: string; detail?: string; children: React.ReactNode }) {
  return (
    <ScrollView style={{ flex: 1, backgroundColor: C.bg }} contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 32 }}>
      <View style={{ width: '100%', maxWidth: 440, gap: 14 }}>
        <Text accessibilityRole="header" style={[T.h2, { textAlign: 'center' }]}>{title}</Text>
        <Text style={[T.body, { textAlign: 'center', lineHeight: 21 }]}>{body}</Text>
        {detail ? <Text selectable style={[T.small, { textAlign: 'center' }]}>{detail}</Text> : null}
        <View style={{ gap: 10, marginTop: 10 }}>{children}</View>
      </View>
    </ScrollView>
  );
}

/**
 * Shows a page in place of what is inside when drawing it fails; without one, a single mistake anywhere leaves a blank
 * app. "Try again" builds the inside afresh. App has one below the player, so a book keeps playing through it, and
 * index.js one around everything.
 */
export class CrashGuard extends React.Component<{ children: React.ReactNode }, { failed: boolean; detail: string }> {
  state = { failed: false, detail: '' };
  static getDerivedStateFromError(error: unknown) { return { failed: true, detail: crashText(error) }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <ProblemPage title="Something went wrong" body="Earmark ran into a problem showing this page. Your books and saved places have not been touched." detail={this.state.detail}>
        <Button label="Try again" icon="refresh" onPress={() => this.setState({ failed: false, detail: '' })} />
      </ProblemPage>
    );
  }
}
