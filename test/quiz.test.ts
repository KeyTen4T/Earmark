import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCheck, around, checkPrompt, fileTitle, heardRange, makeQuiz, pickEpub, pickedEpub, pickPassages, plain, severalBooks, storyRange, quizPrompt, quizTargets, readQuiz, TEXT_BUDGET, type QuizTarget } from '../src/quiz';
import { buildWordIndex, type ReadalongRecord } from '../src/readalong/anchors';
import { askJson, pickModel, recommend } from '../src/recommend';

// 400 paragraphs of 20 words; one word a second; file 1 = paragraphs 10-199, file 2 = 200-399.
const paragraphs = Array.from({ length: 400 }, (_, i) =>
  `para${i} then the old man told Stilgar and Chani about the desert while evening fell slowly over hall number${i} again`);
const wordToPara = buildWordIndex(paragraphs);
const W = wordToPara.length / 400;
const anchors = (a: number, b: number) => Array.from({ length: b - a }, (_, k) => [k * W, a + k, (a + k) * W] as [number, number, number]);
const record: ReadalongRecord = {
  epub: { hash: 'x', fileId: 0, title: 'T', paragraphs: 400, paragraphsSha1: '' }, timing: 2, created: 0,
  files: [{ id: 1, duration: 190 * W, anchors: anchors(10, 200) }, { id: 2, duration: 200 * W, anchors: anchors(200, 400) }],
};
const files = [{ id: 1, name: '01 - Dune' }, { id: 2, name: '02 - Dune Messiah' }, { id: 3, name: '03 - Children of Dune' }];
const zero = () => 0;
const good = (n: number, quote: string, passage = 1) => ({ question: `Q${n}?`, right: 'c', wrong: ['a', 'b', 'd'], recap: 'Because.', passage, quote });

test('targets: a series offers the current book up to here and every earlier one, never a later one', () => {
  const t = quizTargets({ title: 'Saga', author: 'Frank Herbert', files, series: true, at: { fileId: 2, position: 900 }, record });
  assert.deepEqual(t.map((x) => [x.kind, x.title, x.kind === 'text' ? x.until : '']), [['text', 'Dune Messiah', 900], ['text', 'Dune', null]]);
  const none = quizTargets({ title: 'Saga', files, series: true, at: { fileId: 2, position: 900 }, record: null });
  assert.deepEqual(none.map((x) => [x.kind, x.title]), [['memory', 'Dune']]); // the unfinished book is never quizzed from memory
});

test('targets: one book needs a read-along until it is finished', () => {
  const b = { title: 'Dune', files, series: false, at: { fileId: 3, position: 50 } };
  assert.deepEqual(quizTargets({ ...b, record: null }), []);
  assert.equal(quizTargets({ ...b, record: null, finished: true })[0].kind, 'memory');
  // File 3 has no timing, so the quiz covers the timed files before it.
  assert.deepEqual(quizTargets({ ...b, record }).map((t) => t.kind === 'text' && [t.fromFile, t.toFile, t.until]), [[1, 2, null]]);
  assert.deepEqual(quizTargets({ title: 'Dune', files, series: false, record }), []); // never started
});

test('heardRange stops before the listener’s spot and starts after the front matter', () => {
  const t = (fromFile: number, toFile: number, until: number | null) => heardRange({ kind: 'text', key: '', label: '', title: '', fromFile, toFile, until }, record, wordToPara);
  assert.deepEqual(t(1, 1, null), { from: 10, to: 200 });
  const r = t(1, 2, 100 * W)!;
  assert.equal(r.from, 10);
  assert.ok(r.to <= 300 - 2 && r.to >= 300 - 5, `stops short of paragraph 300: ${r.to}`);
  assert.deepEqual(t(1, 2, 10), { from: 10, to: 200 });
  assert.equal(t(2, 2, 10), null);
  const partial: ReadalongRecord = { ...record, partial: true, files: [{ ...record.files[0], covered: [[0, 100]] }] };
  assert.equal(heardRange({ kind: 'text', key: '', label: '', title: '', fromFile: 1, toFile: 1, until: 1000 }, partial, wordToPara), null);
});

test('passages stay inside the range and the budget, spread out, and vary', () => {
  const range = { from: 10, to: 300 };
  for (const r of [0, 0.5, 0.99]) {
    const got = pickPassages(paragraphs, range, () => r);
    const nums = got.join('\n').match(/para(\d+)/g)!.map((s) => +s.slice(4));
    assert.ok(nums.every((n) => n >= 10 && n < 300));
    assert.ok(got.join('').length <= TEXT_BUDGET);
    assert.ok(got.length >= 7 && nums[0] < 70 && nums[nums.length - 1] > 220);
  }
  assert.deepEqual(pickPassages(paragraphs, { from: 10, to: 20 }), []); // too little heard
});

test('readQuiz keeps only questions whose quote is in the passage they name', () => {
  const passages = ['“Fear is the mind-killer,” he said, and walked on.', 'Nothing here at all to see today.'];
  const out = { questions: [
    good(1, 'fear is the mind killer he said'),
    good(2, 'fear is the mind killer he said', 2),
    good(3, 'words the book never had at all'),
    good(4, 'he said'),
    good(1, 'fear is the mind killer he said'),
    { ...good(5, 'fear is the mind killer he said'), wrong: ['a', 'A', 'd'] },
    { ...good(6, 'fear is the mind killer he said'), wrong: ['a', 'b'] },
    { ...good(7, 'fear is the mind killer he said'), recap: '' },
  ] };
  const q = readQuiz(out, passages, zero);
  assert.deepEqual(q.map((x) => x.question), ['Q1?']);
  assert.equal(q[0].options[q[0].answer], 'c'); // still right after the shuffle
  assert.equal(readQuiz(out, null, zero).length, 4); // from memory there is no quote to check
  assert.deepEqual(readQuiz('nonsense', null), []);
});

test('makeQuiz never sends text from beyond the listener’s spot', async () => {
  const target = quizTargets({ title: 'Dune', files: files.slice(0, 2), series: false, at: { fileId: 2, position: 100 * W }, record })[0];
  let sent = '';
  const quiz = await makeQuiz(target, { record, paragraphs, wordToPara }, async (p, check) => {
    if (check) throw new Error('usage limit');
    sent = p;
    const first = p.split('PASSAGE 1\n')[1].split(' ').slice(0, 8).join(' ');
    return { questions: [1, 2, 3].map((n) => good(n, first)) };
  }, zero);
  assert.equal(quiz.questions.length, 3);
  assert.ok(quiz.fromText);
  assert.equal(quiz.checked, false); // the fake check gave no answers
  assert.ok(Math.max(...sent.match(/para(\d+)/g)!.map((s) => +s.slice(4))) < 300);
  assert.ok(sent.length < 22_000);
  await assert.rejects(makeQuiz(target, { record, paragraphs, wordToPara }, async () => ({ questions: [] })), /Too few/);
  const memory: QuizTarget = { kind: 'memory', key: 'm', label: '', title: 'Dune', author: 'Frank Herbert' };
  await assert.rejects(makeQuiz(memory, null, async () => null), /know this book/);
  assert.match(quizPrompt(memory, []), /"Dune" by Frank Herbert[\s\S]*Never mention or hint at anything from later books/);
});

test('Groq: skips speech models and prefers a current chat model', async () => {
  const reply = (ids: string[]) => (async () => ({ ok: true, status: 200, json: async () => ({ data: ids.map((id) => ({ id })) }) })) as unknown as typeof fetch;
  assert.equal((await pickModel('gsk_a', reply(['canopylabs/orpheus-v1-english', 'openai/gpt-oss-safeguard-20b', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b']))).model, 'openai/gpt-oss-120b');
  assert.equal((await pickModel('gsk_b', reply(['canopylabs/orpheus-v1-english', 'qwen/qwen3.8-27b']))).model, 'qwen/qwen3.8-27b');
  assert.equal(typeof recommend, 'function');
});

test('Gemini: thinks little, checks with the light model, and copes when a level is refused', async () => {
  const run = (ids: string[], answer: (body: any) => { status: number; json: any }) => {
    const calls: { url: string; body: any }[] = [];
    const f = (async (url: string, init: any) => {
      if (url.includes('/models?')) return { ok: true, status: 200, json: async () => ({ models: ids.map((id) => ({ name: `models/${id}`, supportedGenerationMethods: ['generateContent'] })) }) };
      const body = JSON.parse(init.body);
      calls.push({ url, body });
      const { status, json } = answer(body);
      return { ok: status === 200, status, json: async () => json };
    }) as unknown as typeof fetch;
    return { calls, f };
  };
  const fine = { status: 200, json: { candidates: [{ content: { parts: [{ text: '{"a":1}' }] } }] } };

  const a = run(['gemini-2.5-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-flash-latest'], () => fine);
  assert.deepEqual((await askJson('AIza_a', 'x', a.f)).out, { a: 1 });
  await askJson('AIza_a', 'x', a.f, 0, 'medium', true);
  assert.match(a.calls[0].url, /\/gemini-flash-latest:/);
  assert.deepEqual(a.calls[0].body.generationConfig, { responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'LOW' } });
  assert.match(a.calls[1].url, /\/gemini-3\.5-flash-lite:/);
  assert.equal(a.calls[1].body.generationConfig.thinkingConfig.thinkingLevel, 'MEDIUM');
  assert.equal((await pickModel('AIza_l', run(['gemini-9-flash-lite', 'gemini-flash-lite-latest', 'gemini-flash-latest'], () => fine).f)).light, 'gemini-flash-lite-latest');

  // Refused once: sent again without a level, and not tried again for that model.
  const b = run(['gemini-1-flash'], (body) => body.generationConfig.thinkingConfig ? { status: 400, json: { error: { message: 'Thinking level is not supported for this model.' } } } : fine);
  assert.deepEqual((await askJson('AIza_b', 'x', b.f)).out, { a: 1 });
  await askJson('AIza_b', 'x', b.f);
  assert.equal(b.calls.length, 3);

  // Other failures are not repeated.
  const c = run(['gemini-8-flash'], () => ({ status: 429, json: {} }));
  await assert.rejects(askJson('AIza_c', 'x', c.f), /usage limit/);
  assert.equal(c.calls.length, 1);
});

test('fileTitle drops the numbering of a series download', () => {
  assert.equal(fileTitle('02 - Dune Messiah'), 'Dune Messiah');
  assert.equal(fileTitle('02 Dune Messiah'), 'Dune Messiah');
  assert.equal(fileTitle('Book 2 - Dune Messiah'), 'Dune Messiah');
  assert.equal(fileTitle('Frank Herbert - Dune Messiah', 'Frank Herbert'), 'Dune Messiah');
  assert.equal(fileTitle('Dune 02 - Dune Messiah'), 'Dune Messiah');
  assert.equal(fileTitle('Frank Herbert - Dune 2 - Dune Messiah', 'Frank Herbert'), 'Dune Messiah');
  assert.equal(fileTitle('1984'), '1984');
  assert.equal(fileTitle('1969 - Dune Messiah', 'Frank Herbert'), 'Dune Messiah');
  assert.equal(fileTitle('Frank Herbert - 1969 - Dune Messiah', 'Frank Herbert'), 'Dune Messiah');
  assert.equal(fileTitle('1984 - George Orwell', 'George Orwell'), '1984');
  assert.equal(fileTitle('1984 - George Orwell'), '1984');
});

test('pickEpub finds exactly this book, never a neighbour or a box set', () => {
  const t = (name: string, ...files: string[]) => ({ hash: 'AB', name, files: files.map((n, i) => ({ id: i, name: n })) });
  const pick = (x: ReturnType<typeof t>) => pickEpub(x, 'Dune', 'Frank Herbert');
  assert.deepEqual(pick(t('x', 'x/Frank Herbert - Dune Messiah.epub', 'x/Dune - Frank Herbert.epub')), { hash: 'ab', fileId: 1 });
  assert.deepEqual(pick(t('Frank Herbert - Dune [EPUB]', 'book.epub')), { hash: 'ab', fileId: 0 });
  assert.equal(pick(t('Dune Messiah', 'Dune Messiah.epub')), null);
  for (const n of ['Frank Herbert - [Dune Chronicles 01] - Dune (retail) (epub)', 'Dune by Frank Herbert', 'Dune (1965) - Frank Herbert', 'Dune_ Deluxe Edition - Frank Herbert']) assert.ok(pick(t('x', `${n}.epub`)), n);
  for (const n of ['Dune (Books 1-3)', 'Dune [Omnibus]', 'Dune (Children of Dune) - Dune Messiah', 'Dune 02 - Dune Messiah', 'Dune - Dune Messiah', 'Dune Messiah - Dune', 'Dune 2']) assert.equal(pick(t('x', `${n}.epub`)), null, n);
  assert.equal(pick(t('Dune Saga Books 1-6', 'Dune Saga Books 1-6.epub')), null);
  assert.equal(pick(t('Frank Herbert - Dune', 'Dune.mp3')), null);
  assert.equal(pickedEpub(t('retail', 'fh_01.epub'), 'Dune')?.fileId, 0);
  assert.equal(pickedEpub(t('retail', 'fh_01.epub', 'fh_02.epub'), 'Dune'), null);
});

test('severalBooks tells a box set from one book of a series', () => {
  for (const t of ['Dune Omnibus', 'Dune Chronicles Books 1-6', 'The Complete Dune Series']) assert.ok(severalBooks(t, 'Dune'), t);
  for (const t of ['Dune', 'Dune (Dune Chronicles #1)', 'Dune (40th Anniversary Edition)']) assert.ok(!severalBooks(t, 'Dune'), t);
});

test('storyRange stops at the back matter and refuses several books', () => {
  const p = [...paragraphs.slice(0, 380), 'Excerpt from Dune Messiah', ...paragraphs.slice(380)];
  assert.deepEqual(storyRange('Dune (Dune Chronicles, Book 1)', p, 'Dune'), { from: 8, to: 380 });
  assert.deepEqual(storyRange('Dune', paragraphs, 'Dune'), { from: 8, to: 384 });
  for (const t of ['Dune Chronicles', 'The Great Dune Trilogy', 'Dune: Books 1-3', 'Dune Omnibus']) assert.throws(() => storyRange(t, p, 'Dune'), /several books/, t);
  assert.ok(storyRange('The Martian Chronicles', paragraphs, 'The Martian Chronicles'));
  assert.throws(() => storyRange('Dune', Array(40).fill('x'.repeat(100_000)), 'Dune'), /several books/);
});

test('a finished book with its ebook is quizzed from the text, never from the next book’s excerpt', async () => {
  const p = [...paragraphs.slice(0, 380), 'Excerpt from Dune Messiah', ...paragraphs.slice(380).map((x) => `SPOILER ${x}`)];
  let sent = '';
  const ask = async (prompt: string, check: boolean) => { if (check) return null; sent = prompt; const first = prompt.split('PASSAGE 1\n')[1].split(' ').slice(0, 8).join(' '); return { questions: [1, 2, 3].map((n) => good(n, first)) }; };
  const quiz = await makeQuiz({ kind: 'memory', key: 'm', label: '', title: 'Dune' }, null, ask, zero, { title: 'Dune', paragraphs: p });
  assert.ok(quiz.fromText && !/SPOILER/.test(sent) && /which the listener has finished/.test(sent));
});

test('around finds the shortest run of paragraphs holding the quote, and keeps the quote under the cut', () => {
  const passage = ['First para.', 'The old man', 'told Stilgar about the desert', 'Last para.'].join('\n');
  const got = around(passage, 'old man told stilgar about the desert');
  assert.ok(got.includes('First para.') && got.includes('Last para.'));
  assert.ok(got.includes('The old man') && got.includes('told Stilgar'));

  // Prefer the shorter of two runs that hold it.
  const shorter = around(['a', 'b', 'c d', 'mid', 'a b', 'c d'].join('\n'), 'a b c d');
  assert.ok(shorter.includes('mid') && !shorter.includes('\na\n'));

  // Long neighbours cannot push the quote past the 1200-character cut.
  const long = 'filler '.repeat(300);
  const quote = 'the quote words are right here';
  const cut = around([long, quote, 'end'].join('\n'), quote);
  assert.ok(cut.length <= 1200 && plain(cut).includes(quote));

  assert.equal(around('one\ntwo', 'not here at all'), 'one\ntwo');
});

test('the second look drops questions it answers differently', async () => {
  const quote = 'fear is the mind killer he said';
  const passages = ['An earlier line.\n“Fear is the mind-killer,” he said, and walked on.\nA later line.'];
  const drafts = readQuiz({ questions: [1, 2, 3, 4, 5].map((n) => good(n, quote)) }, passages, () => 0.5);
  assert.match(drafts[0].source, /earlier line[\s\S]*mind-killer[\s\S]*later line/);
  const right = 'ABCD'[drafts[0].answer], other = 'ABCD'[(drafts[0].answer + 1) % 4];
  const out = { answers: [{ n: 1, answer: right }, { n: 2, answer: other }, { n: 3, answer: 'none' }, { n: 4, answer: 'unsure' }] };
  assert.deepEqual(applyCheck(drafts, out)!.map((d) => d.question), ['Q1?', 'Q4?']); // 5 was not answered at all
  const memory = drafts.map((d) => ({ ...d, source: '' }));
  assert.deepEqual(applyCheck(memory, out)!.map((d) => d.question), ['Q1?']);
  assert.equal(applyCheck(drafts, null), null);
  const t: QuizTarget = { kind: 'memory', key: 'm', label: '', title: 'Dune' };
  assert.doesNotMatch(checkPrompt(t, drafts), /right answer is|answer": ?\d/);
  // End to end: the model marks the wrong option on question 2, and the check catches it.
  const quiz = await makeQuiz(t, null, async (_p, check) => check
    ? { answers: [1, 2, 3, 4].map((n) => ({ n, answer: n === 2 ? 'B' : 'A' })) }
    : { questions: [1, 2, 3, 4].map((n) => good(n, quote)) }, () => 0.999);
  assert.deepEqual([quiz.checked, quiz.questions.map((q) => q.question)], [true, ['Q1?', 'Q3?', 'Q4?']]);
});
