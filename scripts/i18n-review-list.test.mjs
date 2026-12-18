import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { flatten, screenOf, toCsv, buildRows, loadSources, HEADER } from './i18n-review-list.mjs';

test('flatten returns dotted keys in file order', () => {
  const obj = { b: { z: '1', a: '2' }, a: '3' };
  assert.deepEqual(flatten(obj), [
    ['b.z', '1'],
    ['b.a', '2'],
    ['a', '3'],
  ]);
});

test('flatten handles deep nesting', () => {
  assert.deepEqual(flatten({ a: { b: { c: 'x' } } }), [['a.b.c', 'x']]);
});

test('screenOf uses the longest matching prefix', () => {
  assert.match(screenOf('chat.list.title'), /^S-04 /);
  assert.match(screenOf('chat.groupInfo.title'), /^S-09 /);
  assert.match(screenOf('chat.group.title'), /^S-07 /);
  assert.match(screenOf('auth.changePassword.title'), /^S-03 パスワード変更/);
  assert.match(screenOf('admin.org.title'), /^A-02 /);
  assert.match(screenOf('admin.other.title'), /^A 共通/);
  assert.match(screenOf('permissions.actions.x'), /^A-06 /);
  assert.match(screenOf('pc.sidebar'), /^S-20 /);
});

test('screenOf does not match a prefix inside a longer word', () => {
  assert.match(screenOf('chat.listing.x'), /^共通/);
});

test('screenOf falls back to common', () => {
  assert.equal(screenOf('app.name'), '共通 / Chung');
  assert.equal(screenOf('errors.network'), '共通 / Chung');
  assert.equal(screenOf('unknown.key'), '共通 / Chung');
});

test('toCsv quotes commas, quotes and newlines', () => {
  const csv = toCsv([['a,b', 'say "hi"', 'line1\nline2', 'plain']]);
  assert.ok(csv.includes('"a,b","say ""hi""","line1\nline2",plain'));
});

test('toCsv starts with BOM and uses CRLF', () => {
  const csv = toCsv([['x', 'y']]);
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.equal(csv, '﻿x,y\r\n');
  assert.ok(!/[^\r]\n$/.test(csv.replace(/"[^"]*"/g, '')));
});

test('buildRows throws naming a key missing in vi', () => {
  assert.throws(
    () => buildRows({ app: { name: 'a', extra: 'b' } }, { app: { name: 'a' } }),
    /app\.extra/,
  );
});

test('buildRows throws naming a key missing in ja', () => {
  assert.throws(
    () => buildRows({ app: { name: 'a' } }, { app: { name: 'a', more: 'b' } }),
    /app\.more/,
  );
});

test('buildRows sorts by screen order then file order, and numbers rows', () => {
  const ja = {
    admin: { dashboard: { t: 'a1' }, other: { t: 'ac' } },
    chat: { list: { z: 's4z', a: 's4a' } },
    auth: { login: { t: 's1' } },
    app: { name: 'common' },
  };
  const vi = JSON.parse(JSON.stringify(ja));
  const rows = buildRows(ja, vi);
  assert.deepEqual(
    rows.map((r) => r[2]),
    [
      'app.name',
      'auth.login.t',
      'chat.list.z',
      'chat.list.a',
      'admin.other.t',
      'admin.dashboard.t',
    ],
  );
  assert.deepEqual(
    rows.map((r) => r[0]),
    [1, 2, 3, 4, 5, 6],
  );
});

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('screenOf puts email texts on their own screen', () => {
  assert.equal(screenOf('email.mfaCode.subject'), 'メール / Email');
  assert.match(screenOf('emailing.x'), /^共通/);
});

test('loadSources adds the server email texts under email.*', () => {
  const { ja, vi } = loadSources(ROOT);
  const emails = JSON.parse(
    readFileSync(resolve(ROOT, 'shared/src/i18n/email-texts.json'), 'utf8'),
  );
  assert.deepEqual(ja.email, emails.ja);
  assert.deepEqual(vi.email, emails.vi);
  assert.equal(typeof ja.auth.login.title, 'string');
  const keys = buildRows(ja, vi).map((r) => r[2]);
  assert.ok(keys.includes('email.mfaCode.subject'));
  assert.ok(keys.includes('email.mfaCode.body'));
  assert.ok(keys.includes('email.passwordReset.subject'));
  assert.ok(keys.includes('email.passwordReset.body'));
  assert.equal(keys.at(-1), 'email.passwordReset.body');
});

test('committed review CSV matches the current locale files', () => {
  const root = ROOT;
  const { ja, vi } = loadSources(root);
  const expected = toCsv([HEADER, ...buildRows(ja, vi)]);
  const actual = readFileSync(resolve(root, 'docs/i18n/text-review-list.csv'));
  assert.ok(
    Buffer.from(expected, 'utf8').equals(actual),
    'docs/i18n/text-review-list.csv is stale: run npm run i18n:list',
  );
});

test('buildRows puts Vietnamese before Japanese and leaves review columns empty', () => {
  const rows = buildRows({ app: { name: '施設' } }, { app: { name: 'Cơ sở' } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].length, HEADER.length);
  assert.equal(rows[0][3], 'Cơ sở');
  assert.equal(rows[0][4], '施設');
  assert.equal(rows[0][5], '');
  assert.equal(rows[0][6], '');
});
