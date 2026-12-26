import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { backupDue, backupsStopped, dayOf, keptDays, OFF, parseAutoBackup } from '../src/auto-backup';

const DAY = 86_400_000;

test('a backup is due once a day, and only while it is on', () => {
  const now = new Date(2026, 11, 26, 9).getTime();
  const s = { on: true, since: now, files: [{ day: '2026-12-26', uri: 'x' }] };
  assert.equal(backupDue(s, now), false);
  assert.equal(backupDue(s, new Date(2026, 11, 27, 0, 1).getTime()), true);
  assert.equal(backupDue(OFF, now), false);
});

test('a week of backups and one for each of three months are kept, whatever gaps there are', () => {
  let days: string[] = [];
  for (let i = 0; i < 400; i++) { // a year of use, thinned out every day as the app does
    days.push(dayOf(new Date(2026, 0, 1 + i, 12).getTime()));
    const kept = keptDays(days);
    days = days.filter((d) => kept.has(d));
    assert.ok(days.length <= 10);
  }
  assert.equal(days.length, 10);
  assert.deepEqual(days.slice(-7), Array.from({ length: 7 }, (_, i) => dayOf(new Date(2026, 0, 394 + i, 12).getTime())));
  assert.equal(new Set(days.slice(0, 3).map((d) => d.slice(0, 7))).size, 3);
  assert.deepEqual([...keptDays(['2026-01-01', '2020-05-05'])].sort(), ['2020-05-05', '2026-01-01']);
});

test('failing backups are only spoken of after days without a good one', () => {
  const s = { on: true, since: 0, at: 10 * DAY, files: [], error: 'gone' };
  assert.equal(backupsStopped(s, 11 * DAY), false);
  assert.equal(backupsStopped(s, 14 * DAY), true);
  assert.equal(backupsStopped({ ...s, error: undefined }, 99 * DAY), false);
});

test('a damaged record never claims that backups are on', () => {
  for (const v of [null, 'x', 5, [], {}, { on: 'yes' }]) assert.deepEqual(parseAutoBackup(v), OFF);
  assert.deepEqual(parseAutoBackup({ on: true, files: [{ day: '../x', uri: 'a' }, { day: '2026-12-26', uri: 'b' }] }).files, [{ day: '2026-12-26', uri: 'b' }]);
});

test('the desktop writes whole files into its one folder and removes only its own', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'earmark-'));
  const folder = path.join(dir, 'Earmark backups');
  const b = createRequire(import.meta.url)('../desktop/backups.js')(() => folder);
  await b.save('2026-12-25', '{"a":1}');
  await b.save('2026-12-25', '{"a":2}');
  await b.save('2026-12-26', '{}');
  writeFileSync(path.join(folder, 'mine.json'), 'keep');
  assert.equal(readFileSync(path.join(folder, 'earmark-auto-2026-12-25.json'), 'utf8'), '{"a":2}');
  await b.remove('2026-12-25');
  await b.remove('2026-12-25');
  assert.deepEqual(readdirSync(folder).sort(), ['earmark-auto-2026-12-26.json', 'mine.json']);
  for (const bad of ['../../x', '2026-12-26/../x', '', null]) await assert.rejects(async () => b.save(bad, '{}'), /Not a day/);
  await assert.rejects(async () => b.save('2026-12-26', ''), /Not a backup/);
});

test('a Flatpak without a Documents folder refuses, instead of saving where it is lost', () => {
  const { documentsFolder } = createRequire(import.meta.url)('../desktop/backups.js');
  const at = { documents: '/home/me/Documents', home: '/home/me', flatpak: true, exists: () => true };
  assert.equal(documentsFolder(at), at.documents);
  assert.equal(documentsFolder({ ...at, flatpak: false, exists: () => false }), at.documents);
  assert.throws(() => documentsFolder({ ...at, exists: () => false }), /no Documents folder/);
  assert.throws(() => documentsFolder({ ...at, documents: '/home/me/' }), /no Documents folder/);
});
