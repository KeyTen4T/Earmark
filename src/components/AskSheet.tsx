import React, { useEffect, useRef, useState } from 'react';
import { Platform, View, Text, ScrollView, ActivityIndicator, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, R, T, accentWash } from '../theme';
import { Tap, Sheet, Button, Empty, Input, type IconName } from './ui';
import { usePlayer } from '../player/PlayerContext';
import { useReturnSpotNow } from './ClipsSheet';
import { answerPlace, askBook, loadAsk, type AskBook } from '../ask-book-source';
import { MAX_QUESTION, type Answer } from '../ask-book';
import { storyPlace } from '../story';

export type AskMore = 'previously' | 'story' | 'quiz';
const MORE: { to: AskMore; icon: IconName; title: string; about: string }[] = [
  { to: 'previously', icon: 'play-back-circle-outline', title: 'Previously on…', about: 'The last part you heard, in a few lines' },
  { to: 'story', icon: 'git-commit-outline', title: 'The story so far', about: 'Every chapter you’ve finished, and who you met in it' },
  { to: 'quiz', icon: 'school-outline', title: 'Quiz me', about: 'A few questions, with a recap when you miss one' },
];

type Asked = { question: string; answer?: Answer; error?: string };

/**
 * The one place for what the AI can tell about the book: a question, answered from the part heard so far (the latest one
 * is on top), and the ready-made recaps and quiz, which open as pages of their own.
 */
export function AskSheet({ onClose, onMore }: { onClose: () => void; onMore: (to: AskMore) => void }) {
  const p = usePlayer();
  const { height } = useWindowDimensions();
  const clipReturn = useReturnSpotNow();
  // Where the listener really is: after a jump ahead or while a clip plays, the place they came from.
  const place = useRef((() => {
    const { index, position } = storyPlace({ index: p.index, position: p.positionNow() }, p.jump?.offer ? p.jump : null, clipReturn);
    return { fileId: p.chapters[index]?.id ?? -1, position };
  })());
  const [book, setBook] = useState<AskBook | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [question, setQuestion] = useState('');
  const [asked, setAsked] = useState<Asked[]>([]);
  const [busy, setBusy] = useState(false);
  const closed = useRef(false);

  useEffect(() => {
    closed.current = false;
    loadAsk(p.book!, p.meta, place.current)
      .then((b) => { if (!closed.current) setBook(b); })
      .catch((e: any) => { if (!closed.current) { setBook(null); setError(e?.message ?? 'The book couldn’t be loaded.'); } });
    return () => { closed.current = true; };
  }, []);

  const ask = async (q = question.trim()) => {
    if (!book || !q || busy) return;
    setBusy(true);
    setQuestion('');
    setAsked((a) => [{ question: q }, ...a.filter((x) => x.question !== q)]);
    let done: Asked;
    try { done = { question: q, answer: await askBook(book, q) }; } catch (e: any) {
      done = { question: q, error: e?.message ?? 'The question couldn’t be answered.' };
    }
    if (closed.current) return;
    setAsked((a) => a.map((x) => (x.question === q ? done : x)));
    setBusy(false);
  };

  const hear = (para: number) => {
    const at = book && answerPlace(book, para);
    if (!at) return;
    const index = p.chapters.findIndex((c) => c.id === at.fileId);
    if (index < 0) return;
    if (index === p.index) p.seek(at.at); else p.goChapter(index, at.at);
    onClose();
  };

  const nothing = book === null && !error ? {
    icon: 'book-outline' as const, title: 'It needs a read-along',
    body: 'Answers come from the book’s own text, so they never go past your spot. This part of the book has no read-along yet.',
  } : book && !book.hasKey ? { icon: 'key-outline' as const, title: 'It needs an AI key', body: 'Add a free key in Settings → AI features.' }
    : book && !book.range ? { icon: 'time-outline' as const, title: 'Listen a little first', body: 'Questions are answered from what you’ve heard, and there isn’t enough of it yet.' }
      : null;

  return (
    <Sheet visible onClose={onClose} title="Ask the book">
      <ScrollView style={{ maxHeight: height * 0.7 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 6, gap: 14 }}>
        {book === undefined ? (
          <View style={{ alignItems: 'center', paddingVertical: 40 }}><ActivityIndicator color={C.accent} /></View>
        ) : nothing ? <Empty {...nothing} />
          : error ? <Text accessibilityLiveRegion="polite" style={{ color: C.danger, fontSize: 14, lineHeight: 20 }}>{error}</Text>
            : (
              <>
                <View style={{ gap: 10 }}>
                  <Input value={question} onChangeText={setQuestion} onSubmitEditing={() => { void ask(); }} returnKeyType="send"
                    autoFocus={Platform.OS === 'web'} maxLength={MAX_QUESTION} placeholder="Who was that again? Why did they leave?"
                    placeholderTextColor={C.faint} accessibilityLabel="Your question"
                    style={{ color: C.text, fontSize: 16, backgroundColor: C.elevated, borderRadius: R.md, padding: 12 }} />
                  <Button label={busy ? 'Reading the book…' : 'Ask'} icon="chatbubble-ellipses-outline" onPress={() => { void ask(); }} disabled={busy || !question.trim()} />
                </View>

                {asked.map((x) => (
                  <View key={x.question} style={{ gap: 6, padding: 14, borderRadius: R.md, backgroundColor: accentWash(0.08) }}>
                    <Text style={{ color: C.text, fontSize: 15, fontWeight: '600' }}>{x.question}</Text>
                    {!x.answer && !x.error ? (
                      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                        <ActivityIndicator color={C.accent} size="small" />
                        <Text style={T.small}>Looking through what you’ve heard…</Text>
                      </View>
                    ) : x.error ? (
                      <View style={{ gap: 6 }}>
                        <Text accessibilityLiveRegion="polite" style={{ color: C.danger, fontSize: 14, lineHeight: 20 }}>{x.error}</Text>
                        <Button kind="ghost" icon="refresh" label="Try again" onPress={() => { void ask(x.question); }} disabled={busy} />
                      </View>
                    ) : x.answer?.kind === 'unknown' ? (
                      <Text accessibilityLiveRegion="polite" style={{ color: C.sub, fontSize: 15, lineHeight: 22 }}>
                        The part you’ve heard doesn’t settle that yet.
                      </Text>
                    ) : x.answer ? (
                      <>
                        <Text accessibilityLiveRegion="polite" style={{ color: C.sub, fontSize: 15, lineHeight: 23 }}>{x.answer.text}</Text>
                        {!x.answer.checked ? <Text style={T.small}>This one couldn’t be checked a second time.</Text> : null}
                        {x.answer.para != null && answerPlace(book!, x.answer.para) ? (
                          <Button kind="ghost" icon="play-outline" label="Hear where the book says it" onPress={() => hear((x.answer as Extract<Answer, { kind: 'answer' }>).para!)} />
                        ) : null}
                      </>
                    ) : null}
                  </View>
                ))}

                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <Ionicons name="lock-closed-outline" size={14} color={C.faint} />
                  <Text style={[T.small, { flex: 1 }]}>Answered by AI from the part you’ve heard only, and checked against the text. What lies ahead stays hidden.</Text>
                </View>
              </>
            )}
        {book !== undefined ? (
          <View style={{ gap: 8 }}>
            {/* Without enough of the book's text only a quiz can still be made, about a finished book. */}
            {MORE.filter((x) => book?.range || x.to === 'quiz').map((x) => (
              <Tap key={x.to} onPress={() => onMore(x.to)} scaleTo={0.99} accessibilityLabel={`${x.title}. ${x.about}`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: R.md, backgroundColor: C.elevated }}>
                <Ionicons name={x.icon} size={20} color={C.accent} />
                <View style={{ flex: 1 }}>
                  <Text style={T.title}>{x.title}</Text>
                  <Text style={[T.small, { marginTop: 2 }]}>{x.about}</Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={C.faint} />
              </Tap>
            ))}
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
