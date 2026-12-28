import React, { useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { C, R, T } from '../theme';
import { Tap, Sheet, Button, Empty, Bar, confirmAction, haptic } from './ui';
import { TBTorrent } from '../torbox';
import { BookMeta } from '../storage';
import { loadQuizTargets, loadShelfTargets, createQuiz, type ShelfBook, useEbook as takeEbook, type FinishedTarget } from '../quiz-source';
import { searchEpubCandidates } from '../readalong/create';
import { siteOf, type EbookCandidate } from '../readalong/ebookSearch';
import { severalBooks, type Quiz, type QuizTarget } from '../quiz';
import { debridName } from '../debrid';

type Phase = 'loading' | 'choose' | 'ebooks' | 'making' | 'question' | 'done' | 'recaps';

/** Quizzes a TorBox book, or a finished one that is only on the shelf (`shelf`). */
export function QuizSheet(props: { onClose: () => void } & (
  | { book: TBTorrent; meta: BookMeta; live?: { fileId: number; position: number }; shelf?: undefined }
  | { shelf: ShelfBook }
)) {
  const { onClose } = props;
  const book = props.shelf ?? props.book;
  const { height } = useWindowDimensions();
  const [phase, setPhase] = useState<Phase>('loading');
  const [targets, setTargets] = useState<QuizTarget[]>([]);
  const [hasKey, setHasKey] = useState(false);
  const [target, setTarget] = useState<QuizTarget | null>(null);
  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [error, setError] = useState('');
  const [unanswered, setUnanswered] = useState<string[]>([]); // EPUB servers that failed
  const [found, setFound] = useState<EbookCandidate[] | null>(null); // ebook search results
  const [status, setStatus] = useState('');
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<(number | null)[]>([]);
  const [showRecap, setShowRecap] = useState(false);
  const run = useRef(0);

  const loadTargets = async () => {
    const my = ++run.current;
    setPhase('loading');
    setError('');
    try {
      const res = await (props.shelf ? loadShelfTargets(props.shelf) : loadQuizTargets(props.book, props.meta, props.live));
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
    setStatus('Writing and checking your questions…');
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

  const findEbook = async (t: FinishedTarget) => {
    const my = ++run.current;
    setTarget(t);
    setFound(null);
    setError('');
    setPhase('ebooks');
    try {
      const { candidates, failed } = await searchEpubCandidates(t.title, t.author ?? '');
      if (my !== run.current) return;
      setUnanswered(failed);
      setFound(candidates.filter((c) => !severalBooks(c.title, t.title)));
    } catch (e: any) {
      if (my === run.current) setError(e?.message ?? 'Could not search for the ebook.');
    }
  };

  const pickEbook = async (t: FinishedTarget, c: EbookCandidate) => {
    const how = c.direct ? ` This is a direct download, not a torrent: ${debridName()} will download the file from ${siteOf(c.direct)}.` : '';
    if (!c.inAccount && !(await confirmAction(`Add to ${debridName()}?`, `“${c.title}” will be added to your ${debridName()} account, to make better questions from.${how}`, 'Add'))) return;
    const my = ++run.current;
    const check = () => { if (my !== run.current) throw new Error('cancelled'); };
    setStatus('Getting the ebook…');
    setPhase('making');
    try {
      const ready = await takeEbook(book, t, c, (text) => { if (my === run.current) setStatus(text); }, check);
      check();
      setTargets((prev) => prev.map((x) => (x.key === ready.key ? ready : x)));
      void startQuiz(ready);
    } catch (e: any) {
      if (my !== run.current) return;
      setError(e?.message ?? 'Could not get the ebook.');
      setPhase('ebooks');
    }
  };

  const answer = (choice: number) => {
    if (!quiz) return;
    const q = quiz.questions[index];
    if (!q || answers[index] != null) return;
    setAnswers((prev) => prev.map((a, i) => (i === index ? choice : a)));
    setShowRecap(choice !== q.answer);
    haptic(choice === q.answer ? 'bump' : 'tick'); // a right answer feels a little firmer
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
            body="Add a Gemini or Groq key in Settings → AI features. Both have a free plan." />
        );
      }
      return (
        <>
          <Text style={T.body}>A few questions on {props.shelf ? 'the story' : 'the story so far'}. Miss one and you get a quick recap.</Text>
          {targets.map((t) => (
            <View key={t.key} style={{ gap: 4 }}>
              <Button kind="ghost" label={t.label} onPress={() => void startQuiz(t)} />
              <Text style={T.small}>
                {t.kind === 'text' ? "From the book's text, only what you've heard." : t.ebook ? `From the ebook in your ${debridName()}.` : "From the AI's memory, so it can be wrong or shallow."}
              </Text>
              {t.kind === 'memory' && !t.ebook ? (
                <Button kind="ghost" icon="search" label="Find the ebook for better questions" onPress={() => void findEbook(t)} />
              ) : null}
            </View>
          ))}
          <Text style={[T.small, { marginTop: 6 }]}>Making a quiz sends short parts of the book, or just its title, to your AI service.</Text>
        </>
      );
    }

    if (phase === 'ebooks' && target?.kind === 'memory') {
      return (
        <>
          {error ? <Text style={[T.body, { color: C.danger }]}>{error}</Text> : null}
          {!found && !error ? <ActivityIndicator color={C.accent} style={{ marginVertical: 24 }} /> : null}
          {found ? (
            <Text style={T.body}>
              {found.length ? `Pick an ebook with only “${target.title}” in it. A collection would spoil the later books.` : `No ebook found for “${target.title}”.`}
            </Text>
          ) : null}
          {found && unanswered.length ? <Text style={[T.small, { color: C.danger }]}>No answer from {unanswered.join(', ')}.</Text> : null}
          {found?.map((c, i) => {
            const about = [c.inAccount ? `In your ${debridName()}` : c.cached ? `Ready in ${debridName()}` : c.direct ? `Direct download from ${siteOf(c.direct)}` : c.seeders != null ? `${c.seeders} sharing` : '', c.sizeLabel, c.source].filter(Boolean).join(' · ');
            return (
              <Tap key={c.infoHash ?? i} onPress={() => void pickEbook(target, c)} accessibilityLabel={`${c.title}, ${about}`}
                style={{ backgroundColor: C.bg, borderRadius: R.md, borderWidth: 1, borderColor: C.line, padding: 12, gap: 3 }}>
                <Text style={[T.title, { fontSize: 15 }]}>{c.title}</Text>
                <Text style={T.small}>{about}</Text>
              </Tap>
            );
          })}
          <Button kind="ghost" icon="arrow-back" label="Back" onPress={() => { run.current++; setError(''); setPhase('choose'); }} />
        </>
      );
    }

    if (phase === 'making') {
      if (error) {
        return (
          <>
            <Text style={T.body}>{error}</Text>
            <Button icon="refresh" label="Try again" onPress={() => { if (target) void startQuiz(target); }} />
            {target?.kind === 'memory' && target.ebook ? (
              <Button kind="ghost" label="Use the AI’s memory instead" onPress={() => void startQuiz({ ...target, ebook: undefined })} />
            ) : null}
            {targets.length > 1 ? (
              <Button kind="ghost" label="Choose another" onPress={() => { run.current++; setError(''); setPhase('choose'); }} />
            ) : null}
          </>
        );
      }
      return (
        <View style={{ alignItems: 'center', paddingVertical: 32, gap: 12 }}>
          <ActivityIndicator color={C.accent} />
          <Text style={T.body}>{status}</Text>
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
          {index === 0 && !quiz.checked ? <Text style={T.small}>These answers couldn’t be double-checked, so one may be marked wrong.</Text> : null}
          <Text style={T.title}>{q.question}</Text>
          <View style={{ gap: 8 }}>
            {q.options.map((o, i) => {
              const isRight = answered && i === q.answer;
              const isWrongPick = answered && i === picked && i !== q.answer;
              return (
                <Tap key={i} haptic={false} disabled={answered} onPress={() => answer(i)}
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
          <RecapList title={props.shelf ? 'The story' : 'The story so far'} items={quiz.questions} />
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
    <Sheet visible onClose={onClose} title="Quiz me">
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
