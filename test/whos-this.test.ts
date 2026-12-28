import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applySceneCheck, firstAndLatest, heardAround, likelyNames, makeReminder, makeScene, mentions, passagesAbout, readScene,
  reminderPrompt, sceneCheckPrompt, scenePrompt, settleSpot, stretch, NEAR, REMINDER_CHARS, WIDE, type Heard, type Person,
} from '../src/whos-this';

const t = { title: 'The Gate', author: 'A. Writer' };
const filler = (i: number) => `Rain fell on the long road, and mile ${i} looked like every other mile they had walked since the thaw came to the valley.`;
// A talk whose names are only given at its start: the paragraph asked about (index 104) says neither.
const talk = [
  '“You came back,” said Marta Voss, and Tobin Hale shut the door behind him.',
  '“I had to,” he said.',
  '“And the key?”',
  '“Gone. The river has it.”',
  '“Then we have nothing.”',
  '“We have the hooded man,” Tobin said, and SPOILER was the word he used.',
];
const paragraphs = [...Array.from({ length: 100 }, (_, i) => filler(i)), ...talk, ...Array.from({ length: 50 }, (_, i) => `Later${i} Zeno betrays Marta.`)];
const heard = (at: number, to = at + 1, from = 0): Heard => ({ paragraphs, from, at, to });
const people = [
  { name: 'Marta Voss', also: ['Marta', 'Queen'], note: 'asks about the key' },
  { name: 'Tobin Hale', also: ['Tobin'], note: 'lost the key' },
];
const answer = (over = {}) => ({ speaker: 'Marta Voss', to: 'Tobin Hale', quote: 'You came back said Marta Voss', people, ...over });
/** Answers in turn; notes each prompt. */
const fake = (...outs: any[]) => {
  const sent: { prompt: string; check: boolean }[] = [];
  return { sent, ask: async (prompt: string, check: boolean) => { sent.push({ prompt, check }); const o = outs.shift(); if (o instanceof Error) throw o; return o; } };
};

test('nothing past the paragraph being read can be asked about or sent', async () => {
  const record: any = { files: [{ id: 1, anchors: [[0, 10, 50]] }] };
  assert.equal(heardAround({ fromFile: 1 }, record, paragraphs, 105, 104), 'ahead');
  assert.equal(heardAround({ fromFile: 1 }, record, paragraphs, 9, 104), 'outside'); // before this book of a series
  assert.equal(heardAround({ fromFile: 2 }, record, paragraphs, 50, 104), 'outside');
  assert.deepEqual(heardAround({ fromFile: 1 }, record, paragraphs, 100, 104), { paragraphs, from: 10, at: 100, to: 105 });

  for (const size of [NEAR, WIDE]) {
    const s = stretch(heard(104), size);
    assert.ok(!s.text.includes('SPOILER') && !s.text.includes('Zeno'));
    assert.equal(s.usedTo, 105);
  }
  // Going back a little, what was heard after the paragraph helps, and no more than that.
  const s = stretch(heard(102, 105), NEAR);
  assert.deepEqual(s.after, talk.slice(3, 5));
  const f = fake(answer(), { speaker: 'A', to: 'B' });
  await makeScene(t, heard(104), f.ask);
  assert.ok(f.sent.every((x) => !/SPOILER|Zeno/.test(x.prompt)));
  assert.ok(!passagesAbout(heard(104), ['Marta']).join().includes('Zeno'));
  assert.ok(!stretch(heard(12, 105, 10), WIDE).text.includes(filler(9)));
});

test('the small rewind after a pause does not make the same paragraph a spoiler', () => {
  assert.equal(settleSpot(98, 100), 100);
  assert.equal(settleSpot(100, undefined), 100);
  assert.equal(settleSpot(101, 100), 101);
  assert.equal(settleSpot(80, 100), 80); // really gone back
});

test('the paragraph is sent with the talk before it, within the size limit', () => {
  const s = stretch(heard(104), NEAR);
  assert.ok(s.text.includes('said Marta Voss') && s.before.join('\n').length <= NEAR.before && !s.whole);
  assert.ok(scenePrompt(t, s).includes(`>>> ${talk[4]} <<<`));
  assert.equal(stretch(heard(3), NEAR).whole, true);
});

test('a speaker the text never tags is named when both looks agree', async () => {
  const f = fake(answer(), { speaker: 'A', to: 'b', wrong: [] });
  const got = await makeScene(t, heard(104), f.ask);
  assert.deepEqual(got.speaker, { kind: 'person', name: 'Marta Voss', to: 'Tobin Hale' });
  assert.equal(got.checked, true);
  assert.deepEqual(got.people[0].also, ['Marta']); // "Queen" is not in the text
  assert.deepEqual(f.sent.map((x) => x.check), [false, true]);
  assert.match(f.sent[1].prompt, /A\) Marta Voss/);
  assert.doesNotMatch(f.sent[1].prompt, /first answer|came back said Marta/); // the first answer is not given away
});

test('when the looks differ more text is tried once, then it is unclear', async () => {
  const f = fake(answer(), { speaker: 'B' }, answer(), { speaker: 'unclear' });
  const got = await makeScene(t, heard(104), f.ask);
  assert.deepEqual(got.speaker, { kind: 'unclear' });
  assert.equal(got.people.length, 2);
  assert.equal(f.sent.length, 4);
  assert.ok(f.sent[2].prompt.length > f.sent[0].prompt.length + 3000);

  const settled = fake(answer({ speaker: 'unclear' }), answer({ speaker: 'Tobin', to: '' }), { speaker: 'B' });
  assert.deepEqual((await makeScene(t, heard(104), settled.ask)).speaker, { kind: 'person', name: 'Tobin Hale' });
  assert.deepEqual(settled.sent.map((x) => x.check), [false, false, true]);
  // At the start of a book there is no more text, so nothing is asked twice.
  const start = fake(answer({ speaker: 'unclear' }), { speaker: 'unclear' });
  await makeScene(t, { paragraphs: talk, from: 0, at: 4, to: 5 }, start.ask);
  assert.equal(start.sent.length, 2);
});

test('a wider look that settles the speaker is kept even without people', async () => {
  const f = fake(
    { speaker: 'unclear', quote: '', people: [people[0]] },
    { speaker: 'none', quote: '', people: [] },
  );
  const got = await makeScene(t, heard(104), f.ask);
  assert.deepEqual(got.speaker, { kind: 'none' });
  assert.deepEqual(got.people, []);
  assert.equal(got.checked, true);
  assert.equal(f.sent.length, 2);
});

test('names the AI knows but the text does not hold are never shown', () => {
  const text = talk.join('\n');
  const got = readScene(answer({ speaker: 'Zeno', people: [...people, { name: 'Zeno', note: 'the hooded man' }, { name: 'the hooded man', also: ['Zeno', 'he'], note: '' }, { name: 'he' }] }), text)!;
  assert.deepEqual(got.speaker, { kind: 'unclear' });
  assert.deepEqual(got.people.map((p) => p.name), ['Marta Voss', 'Tobin Hale', 'the hooded man']);
  assert.deepEqual(got.people[2].also, []);
  assert.deepEqual(readScene(answer({ quote: 'words that are not there' }), text)!.speaker, { kind: 'unclear' });
  assert.deepEqual(readScene(answer({ speaker: 'none' }), text)!.speaker, { kind: 'none' });
  assert.equal(readScene(answer({ speaker: 'narrator', people: [{ name: 'the narrator', note: '' }] }), text)!.speaker.kind, 'person');
  assert.equal(readScene(null, text), null);
  assert.deepEqual(readScene({}, text), { speaker: { kind: 'unclear' }, people: [] });
});

test('the second look can drop who is spoken to and wrong descriptions', () => {
  const d = readScene(answer(), talk.join('\n'))!;
  assert.deepEqual(applySceneCheck(d, { speaker: 'A', to: 'unclear', wrong: ['B'] }), {
    speaker: { kind: 'person', name: 'Marta Voss' }, people: [d.people[0], { name: 'Tobin Hale', also: [], note: '' }],
  });
  assert.equal(applySceneCheck(d, { speaker: 'other' })!.speaker.kind, 'unclear');
  assert.equal(applySceneCheck(d, { speaker: 'none' })!.speaker.kind, 'unclear');
  assert.equal(applySceneCheck(d, null), null);
  assert.match(sceneCheckPrompt(d, stretch(heard(104), NEAR)), /Use "none"/);
});

test('a usage limit during a later step keeps what is known, and says it is unchecked', async () => {
  const one = await makeScene(t, heard(104), fake(answer(), new Error('limit')).ask);
  assert.deepEqual([one.speaker.kind, one.checked], ['person', false]);
  const two = await makeScene(t, heard(104), fake(answer({ speaker: 'unclear' }), new Error('limit')).ask);
  assert.deepEqual([two.speaker.kind, two.people.length, two.checked], ['unclear', 2, false]);
  await assert.rejects(makeScene(t, heard(104), fake(new Error('limit')).ask), /limit/);
  await assert.rejects(makeScene(t, heard(104), fake(null).ask), /couldn’t be read/);
});

test('names are matched as names', () => {
  const h: Heard = { paragraphs: ['Will said no.', 'They will go.', 'Goodwill to all.', 'She saw Will’s hat.', 'The hooded man left.', 'José ate.'], from: 0, at: 5, to: 6 };
  assert.deepEqual(mentions(h, ['Will']), [0, 3]);
  assert.deepEqual(mentions(h, ['the hooded man']), [4]);
  assert.deepEqual(mentions(h, ['Jose\u0301']), [5]);
  assert.deepEqual(mentions(h, ['']), []);
});

test('a reminder is made from whole stretches across the book, however long it is', () => {
  const book = Array.from({ length: 4000 }, (_, i) => (i % 20 === 7 ? `Marta spoke at gate ${i}.` : `“Answer ${i},” he said, and nobody in the room moved for a long while after that.`));
  const h: Heard = { paragraphs: book, from: 0, at: 3990, to: 3991 };
  const got = passagesAbout(h, ['Marta']);
  const all = got.join('\n');
  assert.ok(all.length <= REMINDER_CHARS && all.length > 6000);
  assert.ok(got[0].includes('gate 7.') && got[0].includes('“Answer 6,”') && got[0].includes('“Answer 12,”')); // the talk around it, not only the sentence
  assert.ok(all.includes('gate 3987.'));
  const gates = [...all.matchAll(/gate (\d+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(gates, [...gates].sort((a, b) => a - b));
  assert.equal(new Set(gates).size, gates.length);
  assert.ok(gates.some((g) => g > 1000 && g < 3000));
  assert.deepEqual(passagesAbout(h, ['Nobody']), []);
  const giant: Heard = { paragraphs: Array.from({ length: 12 }, () => 'Marta '.repeat(5000)), from: 0, at: 11, to: 12 };
  assert.ok(passagesAbout(giant, ['Marta']).join('').length <= REMINDER_CHARS);
});

test('reminder lines need a real quote and the second look', async () => {
  const who: Person = { name: 'Marta Voss', also: ['Marta'], note: '' };
  const line = (text: string, quote = 'You came back said Marta Voss', passage = 1) => ({ text, quote, passage });
  const f = fake({ lines: [line('Marta knows Tobin.'), line('Marta is a queen.'), line('Made up.', 'this is not in there'), line('Wrong place.', undefined, 9)] }, { lines: [{ n: 1, ok: true }, { n: 2, ok: false }] });
  assert.deepEqual(await makeReminder(t, heard(104), who, f.ask), { lines: ['Marta knows Tobin.'], checked: true });
  assert.ok(f.sent[1].prompt.includes('“And the key?”')); // the whole stretch, not one paragraph either side
  assert.doesNotMatch(f.sent[1].prompt, /Made up|Wrong place/);
  assert.match(reminderPrompt(t, who, ['x']), /same surname/);
  await assert.rejects(makeReminder(t, heard(104), who, fake({ lines: [line('A.')] }, { lines: [{ n: 1, ok: false }] }).ask), /enough about them/);
  assert.equal((await makeReminder(t, heard(104), who, fake({ lines: [line('A.')] }, new Error('limit')).ask)).checked, false);
  const none = fake();
  await assert.rejects(makeReminder(t, heard(50), who, none.ask), /nothing about them/);
  assert.equal(none.sent.length, 0);
});

test('without an AI key the text itself still shows where a name came up', () => {
  const h: Heard = {
    paragraphs: ['At noon the clerk met Marta Voss. It rained.', 'Then nothing.', 'Later on Monday, old Marta Voss laughed.', 'They asked Marta Voss again.', 'But Marta Voss dies.'],
    from: 0, at: 3, to: 4,
  };
  assert.deepEqual(likelyNames(h), ['Marta Voss']);
  assert.deepEqual(firstAndLatest(h, 'Marta Voss'), { first: 'At noon the clerk met Marta Voss.', latest: 'Later on Monday, old Marta Voss laughed.' });
  assert.equal(firstAndLatest(h, 'Zeno'), null);
});
