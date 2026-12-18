import test from 'node:test';
import assert from 'node:assert/strict';
import { createInbox, INBOX_KEY, INBOX_LIMIT, normalizeAlert } from '../src/alerts/inbox.js';

const memory = () => { const data = new Map(); return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); return true; }, data }; };
const alert = (id, extra = {}) => ({ id, title: `Alert ${id}`, at: 1000 + Number(id.replace(/\D/g, '') || 0), ...extra });

test('pushAlert input is cleaned: text, link, position and enums', () => {
  const item = normalizeAlert({ id: ' a1 ', title: 'Hello\u202E\u0000 world', body: 'x'.repeat(900), sourceUrl: 'javascript:alert(1)', lat: 10, lon: 'oops', kind: '', severity: 'extreme' }, 5);
  assert.equal(item.id, 'a1');
  assert.equal(item.title, 'Hello world');
  assert.ok(item.body.length <= 400);
  assert.equal(item.sourceUrl, null);
  assert.equal(item.lat, null, 'a position needs both numbers');
  assert.equal(item.lon, null);
  assert.equal(item.kind, 'other');
  assert.equal(item.severity, 'unknown');
  assert.equal(normalizeAlert({ title: 'no id' }), null);
  assert.equal(normalizeAlert({ id: 'x' }), null);
  assert.equal(normalizeAlert('text'), null);
  assert.equal(normalizeAlert({ id: 'p', title: 't', lat: 95, lon: 0 }).lat, null, 'out of range');
  assert.equal(normalizeAlert({ id: 'p', title: 't', sourceUrl: 'https://user:pw@example.org/' }).sourceUrl, null);
  assert.equal(normalizeAlert({ id: 'p', title: 't', at: '2026-12-17T10:00:00Z' }).at, Date.UTC(2026, 11, 17, 10));
  assert.equal(item.at, null, 'missing timestamp stays null');
  assert.equal(item.receivedAt, 5);
  assert.equal(normalizeAlert({ id: 'p', title: 't', at: 1e20 }, 5).at, null, 'out-of-range timestamp stays null');
  assert.equal(normalizeAlert({ id: 'p', title: 't', at: -1e20 }, 5).at, null);
});

test('the same id is added once', () => {
  const inbox = createInbox({ storage: memory() });
  assert.ok(inbox.add(alert('a1')));
  assert.equal(inbox.add(alert('a1', { title: 'Changed' })), null);
  assert.equal(inbox.list().length, 1);
  assert.equal(inbox.list()[0].title, 'Alert a1');
});

test('unread count follows read, unread, all-read and remove', () => {
  const inbox = createInbox({ storage: memory() });
  inbox.add(alert('a1'));
  inbox.add(alert('a2'));
  assert.equal(inbox.unread(), 2);
  assert.equal(inbox.markRead('a1'), true);
  assert.equal(inbox.markRead('a1'), false, 'no change');
  assert.equal(inbox.unread(), 1);
  inbox.markRead('a1', false);
  inbox.markAllRead();
  assert.equal(inbox.unread(), 0);
  inbox.remove('a2');
  assert.equal(inbox.list().length, 1);
});

test('a removed or cleared alert does not come back when pushed again', () => {
  const inbox = createInbox({ storage: memory() });
  inbox.add(alert('a1'));
  inbox.remove('a1');
  assert.equal(inbox.add(alert('a1')), null);
  inbox.add(alert('a2'));
  inbox.clear();
  assert.equal(inbox.add(alert('a2')), null);
});

test('the inbox is capped and newest first', () => {
  const inbox = createInbox({ storage: memory() });
  for (let i = 1; i <= INBOX_LIMIT + 20; i += 1) inbox.add(alert(`a${i}`));
  assert.equal(inbox.list().length, INBOX_LIMIT);
  assert.equal(inbox.list()[0].id, `a${INBOX_LIMIT + 20}`);
  assert.equal(inbox.add(alert('a1')), null, 'the dropped oldest alert does not return');
});

test('alerts survive a reload; damaged storage is ignored', () => {
  const storage = memory();
  const inbox = createInbox({ storage });
  inbox.add(alert('a1'));
  inbox.markRead('a1');
  const again = createInbox({ storage });
  assert.equal(again.list().length, 1);
  assert.equal(again.list()[0].read, true);
  assert.equal(again.add(alert('a1')), null);
  storage.setItem(INBOX_KEY, '{not json');
  assert.deepEqual(createInbox({ storage }).list(), []);
  storage.setItem(INBOX_KEY, JSON.stringify({ items: [{ id: '', title: '' }, alert('ok')] }));
  assert.deepEqual(createInbox({ storage }).list().map((item) => item.id), ['ok']);
});

test('listeners hear about changes', () => {
  const inbox = createInbox({ storage: memory() });
  let calls = 0;
  const stop = inbox.subscribe(() => { calls += 1; });
  inbox.add(alert('a1'));
  inbox.markRead('a1');
  stop();
  inbox.add(alert('a2'));
  assert.equal(calls, 2);
});
