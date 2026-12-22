import React, { useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, R, T } from '../theme';
import { Tap, Sheet, Button, Empty, Bar } from './ui';
import { TBTorrent } from '../torbox';
import { BookMeta } from '../storage';
import { loadQuizTargets, createQuiz } from '../quiz-source';
import type { Quiz, QuizTarget } from '../quiz';

type Phase = 'loading' | 'choose' | 'making' | 'question' | 'done' | 'recaps';

export function QuizSheet({ book, meta, live, onClose }: {
  book: TBTorrent; meta: BookMeta; live?: { fileId: number; position: number }; onClose: () => void;
}) {
  const { height } = useWindowDimensions();
  const [phase, setPhase] = useState<Phase>('loading');
  const [targets, setTargets] = useState<QuizTarget[]>([]);
  const [hasKey, setHasKey] = useState(false);
  const [target, setTarget] = useState<QuizTarget | null>(null);
  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [error, setError] = useState('');
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [showRecap, setShowRecap] = useState(false);
  const run = useRef(0);

  const loadTargets = async () => {
    const my = ++run.current;
    setPhase('loading');
    setError('');
    try {
      const res = await loadQuizTargets(book, meta, live);
      if (my !== run.current) return;
      setTargets(res.targets);
      setHasKey(res.hasKey);
      setPhase('choose');
    } catch (e: any) {
      if (my !== run.current) return;
      setError(e?.message ?? 'Could not check what you have heard. Try again.');
      setPhase('choose');
    }
  };

  useEffect(() => {
    void loadTargets();
    return () => { run.current++; };
  }, []);

  const startQuiz = async (t: QuizTarget) => {
    const my = ++run.current;
    setTarget(t);
    setError('');
    setPhase('making');
    try {
      const q = await createQuiz(book, t);
      if (my !== run.current) return;
      setQuiz(q);
      setAnswers(Array(q.questions.length).fill(null));
      setIndex(0);
      setShowRecap(false);
      setPhase('question');
    } catch (e: any) {
      if (my !== run.current) return;
      setError(e?.message ?? 'Could not make a quiz. Try again.');
      setPhase('making');
    }
  };

  const answer = (choice: number) => {
    if (!quiz) return;
    const q = quiz.questions[index];
    if (!q || answers[index] != null) return;
    setAnswers((prev) => prev.map((a, i) => (i === index ? choice : a)));
    setShowRecap(choice !== q.answer);
  };

  const next = () => {
    if (!quiz) return;
    if (index >= quiz.questions.length - 1) setPhase('done');
    else { setIndex(index + 1); setShowRecap(false); }
  };

  const body = () => {
    if (phase === 'loading') {
      return (
        <View style={{ alignItems: 'center', paddingVertical: 40 }}>
          <ActivityIndicator color={C.accent} />
        </View>
      );
    }

    if (phase === 'choose') {
      if (error) {
        return (
          <>
            <Text style={T.body}>{error}</Text>
            <Button kind="ghost" icon="refresh" label="Try again" onPress={() => void loadTargets()} />
          </>
        );
      }
      if (!targets.length) {
        return (
          <Empty icon="school-outline" title="Nothing to quiz yet"
            body="Build a read-along to be quizzed on what you've heard so far, or finish the book first." />
        );
      }
      if (!hasKey) {
        return (
          <Empty icon="key-outline" title="Needs a free AI key"
            body="Add a Gemini or Groq key in Settings → Recommendations → Personal picks. Both have a free plan." />
        );
      }
      return (
        <>
          <Text style={T.body}>A few questions on the story so far. Miss one and you get a quick recap.</Text>
          {targets.map((t) => (
            <View key={t.key} style={{ gap: 4 }}>
              <Button kind="ghost" label={t.label} onPress={() => void startQuiz(t)} />
              <Text style={T.small}>
                {t.kind === 'memory' ? "From the AI's memory, so it can be wrong." : "From the book's text, only what you've heard."}
              </Text>
            </View>
          ))}
          <Text style={[T.small, { marginTop: 6 }]}>Making a quiz sends short parts of the book, or just its title, to your AI service.</Text>
        </>
      );
    }

    if (phase === 'making') {
      if (error) {
        return (
          <>
            <Text style={T.body}>{error}</Text>
            <Button icon="refresh" label="Try again" onPress={() => { if (target) void startQuiz(target); }} />
            {targets.length > 1 ? (
              <Button kind="ghost" label="Choose another" onPress={() => { run.current++; setError(''); setPhase('choose'); }} />
            ) : null}
          </>
        );
      }
      return (
        <View style={{ alignItems: 'center', paddingVertical: 32, gap: 12 }}>
          <ActivityIndicator color={C.accent} />
          <Text style={T.body}>Writing your questions…</Text>
        </View>
      );
    }

    if (phase === 'question') {
      if (!quiz) return null;
      const q = quiz.questions[index];
      if (!q) return null;
      const picked = answers[index] ?? null;
      const answered = picked !== null;
      const right = answered && picked === q.answer;
      const last = index === quiz.questions.length - 1;
      return (
        <>
          <Text style={T.label}>Question {index + 1} of {quiz.questions.length}</Text>
          <Bar value={(index + 1) / quiz.questions.length} />
          <Text style={T.title}>{q.question}</Text>
          <View style={{ gap: 8 }}>
            {q.options.map((o, i) => {
              const isRight = answered && i === q.answer;
              const isWrongPick = answered && i === picked && i !== q.answer;
              return (
                <Tap key={i} disabled={answered} onPress={() => answer(i)}
                  accessibilityLabel={answered ? `${o}${isRight ? ', right answer' : isWrongPick ? ', your answer, wrong' : ''}` : o}
                  accessibilityState={{ disabled: answered, selected: picked === i }}
                  style={{
                    minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10,
                    paddingHorizontal: 14, paddingVertical: 10, borderRadius: R.md, borderWidth: 1,
                    backgroundColor: C.bg, borderColor: isRight ? C.good : isWrongPick ? C.danger : C.line,
                  }}>
                  <Text style={[T.title, { flex: 1, fontSize: 15, fontWeight: '500' }]}>{o}</Text>
                  {isRight ? <Ionicons name="checkmark-circle" size={20} color={C.good} /> : null}
                  {isWrongPick ? <Ionicons name="close-circle" size={20} color={C.danger} /> : null}
                </Tap>
              );
            })}
          </View>
          {!answered ? (
            <>
              <Button kind="ghost" label="I don't know" onPress={() => answer(-1)} />
              {index === 0 ? <Button kind="ghost" label="Just show me the recaps" onPress={() => setPhase('recaps')} /> : null}
            </>
          ) : (
            <>
              {right ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Ionicons name="checkmark-circle" size={20} color={C.good} />
                  <Text style={[T.title, { color: C.good }]}>Right!</Text>
                </View>
              ) : null}
              {right && !showRecap ? <Button kind="ghost" label="Show recap" onPress={() => setShowRecap(true)} /> : null}
              {!right || showRecap ? <RecapBox label="Quick recap" recap={q.recap} /> : null}
              <Button label={last ? 'See results' : 'Next'} onPress={next} />
            </>
          )}
        </>
      );
    }

    if (phase === 'recaps') {
      if (!quiz) return null;
      return (
        <>
          <RecapList title="The story so far" items={quiz.questions} />
          <Button label="Done" onPress={onClose} />
        </>
      );
    }

    if (!quiz) return null;
    const score = quiz.questions.reduce((n, q, i) => n + (answers[i] === q.answer ? 1 : 0), 0);
    const missed = quiz.questions.filter((q, i) => answers[i] !== q.answer);
    return (
      <>
        <Text style={T.h2}>You got {score} of {quiz.questions.length}</Text>
        {missed.length ? (
          <>
            <Text style={T.title}>Worth remembering</Text>
            {missed.map((q, i) => <RecapBox key={i} question={q.question} recap={q.recap} />)}
          </>
        ) : (
          <Text style={T.body}>You're all caught up.</Text>
        )}
        <Button kind="ghost" label="New quiz" onPress={() => { if (target) void startQuiz(target); }} />
        <Button label="Done" onPress={onClose} />
      </>
    );
  };

  return (
    <Sheet visible onClose={onClose} title="Catch me up">
      <ScrollView style={{ maxHeight: height * 0.68 }} contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 12, gap: 12 }}>
        {body()}
      </ScrollView>
    </Sheet>
  );
}

function RecapBox({ label, question, recap }: { label?: string; question?: string; recap: string }) {
  return (
    <View style={{ backgroundColor: C.bg, borderRadius: R.md, borderWidth: 1, borderColor: C.line, padding: 12, gap: 6 }}>
      {label ? <Text style={T.label}>{label}</Text> : null}
      {question ? <Text style={[T.title, { fontWeight: '700' }]}>{question}</Text> : null}
      <Text style={T.body}>{recap}</Text>
    </View>
  );
}

function RecapList({ title, items }: { title: string; items: { question: string; recap: string }[] }) {
  return (
    <>
      <Text style={T.h2}>{title}</Text>
      {items.map((q, i) => <RecapBox key={i} question={q.question} recap={q.recap} />)}
    </>
  );
}
