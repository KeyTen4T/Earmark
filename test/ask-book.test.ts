import test from 'node:test';
import assert from 'node:assert/strict';
import {
  answerCheckPrompt, askPrompt, makeAnswer, pickPassages, quotePara, readAnswer, weighWords, ASK_CHARS, MAX_QUESTION,
} from '../src/ask-book';

const t = { title: 'The Gate', author: 'A. Writer' };
const filler = (i: number) => `Rain fell on the long road, and mile ${i} looked like every other mile they had walked since the thaw came.`;
const paragraphs = [
  ...Array.from({ length: 40 }, (_, i) => filler(i)),
  'Tobin Hale was the smith’s son, and he carried the brass key on a cord round his neck.', // 40
  ...Array.from({ length: 200 }, (_, i) => filler(i + 40)),
  'At the ford Tobin dropped the key, and the river took it.', // 241
  ...Array.from({ length: 50 }, (_, i) => filler(i + 240)),
  // Past the listener's spot from here on.
  'SPOILER: Zeno the ferryman had stolen the key all along.', // 291
];
const heard = { from: 0, to: 291 };
const fake = (...outs: any[]) => {
  const sent: { prompt: string; check: boolean }[] = [];
  return { sent, ask: async (prompt: string, check: boolean) => { sent.push({ prompt, check }); const o = outs.shift(); if (o instanceof Error) throw o; return o; } };
};

test('passages never go past what was heard, and stay within one request', () => {
  for (const q of ['What happened to the key?', 'Who is Zeno?', 'ferryman', 'mile road rain']) {
    const ps = pickPassages(paragraphs, heard, q);
    assert.ok(ps.length);
    assert.ok(ps.every((p) => p.from >= heard.from && p.to <= heard.to && !p.text.includes('SPOILER')));
    assert.ok(ps.reduce((n, p) => n + p.text.length, 0) <= ASK_CHARS + 2_000);
    assert.equal(ps[ps.length - 1].to, heard.to, 'the latest stretch is always last');
    for (let i = 1; i < ps.length; i++) assert.ok(ps[i].from >= ps[i - 1].to, 'in order, without overlap');
  }
  assert.deepEqual(pickPassages(paragraphs, { from: 10, to: 10 }, 'key'), []);
});

test('the rare words of a question find where they are, from where they first come up', () => {
  const ps = pickPassages(paragraphs, heard, 'What happened to the keys?');
  assert.ok(ps.some((p) => p.text.includes('brass key')), 'where the key first comes up');
  assert.ok(ps.some((p) => p.text.includes('the river took it')));
  const words = weighWords(paragraphs, heard, 'Where did the key go, and who is Tobin?');
  assert.deepEqual(words.map((w) => w.term).sort(), ['key', 'tobin']); // "go", "who", "where" carry nothing
  assert.deepEqual(weighWords(paragraphs, heard, 'Who is Zeno?'), [], 'a name not heard yet is not looked for');
});

test('an answer counts only with quotes that are really in the passage they name', () => {
  const ps = pickPassages(paragraphs, heard, 'What happened to the key?');
  const at = ps.findIndex((p) => p.text.includes('the river took it')) + 1;
  const good = { found: true, answer: 'Tobin dropped it at the ford.', quotes: [{ passage: at, text: 'At the ford Tobin dropped the key' }] };
  assert.deepEqual(readAnswer(good, ps), { text: good.answer, quotes: [{ passage: at - 1, text: 'At the ford Tobin dropped the key' }] });
  assert.equal(readAnswer({ ...good, quotes: [{ passage: at, text: 'Zeno the ferryman had stolen the key' }] }, ps), null);
  assert.equal(readAnswer({ ...good, quotes: [{ passage: at + 1, text: 'At the ford Tobin dropped the key' }] }, ps), null, 'wrong passage');
  assert.equal(readAnswer({ ...good, quotes: [] }, ps), null);
  assert.equal(readAnswer({ found: false, answer: '' }, ps), 'unknown');
  assert.equal(readAnswer('nonsense', ps), null);
});

test('prompts hold the question and the passages, never the text past the spot', () => {
  const ps = pickPassages(paragraphs, heard, 'Who stole the key?');
  const long = 'x'.repeat(MAX_QUESTION + 50);
  for (const prompt of [askPrompt(t, 'Who stole the key?', ps), askPrompt(t, long, ps)]) {
    assert.ok(!prompt.includes('SPOILER') && !prompt.includes('Zeno'));
    assert.ok(prompt.includes('PASSAGE 1') && prompt.includes('ONLY'));
  }
  assert.ok(!askPrompt(t, long, ps).includes('x'.repeat(MAX_QUESTION + 1)));
  const check = answerCheckPrompt('Who stole it?', { text: 'Nobody yet.', quotes: [{ passage: 0, text: 'x' }] }, ps);
  assert.ok(check.includes('PASSAGE 1') && !check.includes('PASSAGE 2') && check.includes('ANSWER: Nobody yet.'));
});

test('the paragraph to play from is the one the first quote comes from', () => {
  const p = { from: 239, to: 245, text: '' };
  assert.equal(quotePara(paragraphs, p, 'Tobin dropped the key, and the river'), 241);
  assert.equal(quotePara(paragraphs, p, 'nothing like this'), 239);
});

test('making an answer: checked, refused by the check, unknown, or unchecked', async () => {
  const q = 'What happened to the key?';
  const ps = pickPassages(paragraphs, heard, q);
  const at = ps.findIndex((p) => p.text.includes('the river took it')) + 1;
  const out = { found: true, answer: 'Tobin dropped it at the ford.', quotes: [{ passage: at, text: 'At the ford Tobin dropped the key' }] };

  let f = fake(out, { ok: true });
  assert.deepEqual(await makeAnswer(t, paragraphs, heard, q, f.ask), { kind: 'answer', text: out.answer, para: 241, checked: true });
  assert.deepEqual(f.sent.map((s) => s.check), [false, true]);
  assert.ok(f.sent.every((s) => !s.prompt.includes('SPOILER')));

  f = fake(out, { ok: false });
  assert.deepEqual(await makeAnswer(t, paragraphs, heard, q, f.ask), { kind: 'unknown' });
  f = fake(out, new Error('429'));
  assert.equal(((await makeAnswer(t, paragraphs, heard, q, f.ask)) as any).checked, false, 'a failed check still answers, marked');
  f = fake({ found: false, answer: '' });
  assert.deepEqual(await makeAnswer(t, paragraphs, heard, q, f.ask), { kind: 'unknown' });
  assert.equal(f.sent.length, 1, 'nothing to check');

  await assert.rejects(makeAnswer(t, paragraphs, heard, q, fake({ found: true, answer: 'Zeno.', quotes: [{ passage: 1, text: 'Zeno the ferryman had stolen the key' }] }).ask), /couldn’t be proved/);
  await assert.rejects(makeAnswer(t, paragraphs, heard, '?', fake().ask), /Ask a little more/);
  await assert.rejects(makeAnswer(t, paragraphs, { from: 5, to: 5 }, q, fake().ask), /heard enough/);
});
