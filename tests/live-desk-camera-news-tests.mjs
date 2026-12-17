import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { normaliseCameras } from '../src/live/camera-adapters.js';
import { CAMERA_SOURCES, NEWS_CHANNELS, embedUrl, watchUrl } from '../src/live/feeds.js';
import { buildNewsList } from '../src/live/news-list.js';

const json = (name) => JSON.parse(readFileSync(new URL(`./fixtures/live-desk/${name}`, import.meta.url), 'utf8'));

test('each camera source normalises its captured sample', () => {
  for (const source of CAMERA_SOURCES) {
    const raw = source.url ? json(`${source.id}-cameras.json`) : null;
    const result = normaliseCameras(source.id, raw);
    assert.ok(result.count > 0, source.id);
    for (const camera of result.items) {
      assert.ok(camera.id.startsWith(`${source.id}:`));
      assert.ok(Number.isFinite(camera.lat) && Number.isFinite(camera.lon));
      assert.ok(String(camera.lat).split('.')[1]?.length <= 3, 'rounded');
      const url = new URL(camera.imageUrl);
      assert.equal(url.protocol, 'https:');
      assert.ok(source.imageHosts.includes(url.hostname), `${camera.imageUrl} is on the operator host`);
    }
  }
});

test('cameras off the operator host, offline cameras and insecure images are refused', () => {
  const rows = [
    { id: 'a', name: 'Offline', latitude: 40.7, longitude: -74, isOnline: 'false', imageUrl: 'https://webcams.nyctmc.org/api/cameras/a/image' },
    { id: 'b', name: 'Elsewhere', latitude: 40.7, longitude: -74, isOnline: 'true', imageUrl: 'https://evil.example/cam.jpg' },
    { id: 'c', name: 'Plain http', latitude: 40.7, longitude: -74, isOnline: 'true', imageUrl: 'http://webcams.nyctmc.org/api/cameras/c/image' },
    { id: 'd', name: 'Credentials', latitude: 40.7, longitude: -74, isOnline: 'true', imageUrl: 'https://user:pw@webcams.nyctmc.org/x' },
    { id: 'e', name: 'No place', latitude: null, longitude: null, isOnline: 'true', imageUrl: 'https://webcams.nyctmc.org/api/cameras/e/image' },
    { id: 'f', name: 'Good', latitude: 40.7, longitude: -74, isOnline: 'true', imageUrl: 'https://webcams.nyctmc.org/api/cameras/f/image' },
  ];
  const result = normaliseCameras('nyc-dot', rows);
  assert.deepEqual(result.items.map((camera) => camera.id), ['nyc-dot:f']);
  const seattle = normaliseCameras('seattle-sdot', { Features: [{ PointCoordinate: [47.6, -122.3], Cameras: [{ Id: 'X', Description: 'x', ImageUrl: '../../etc/passwd' }, { Id: 'Y', Description: 'y', ImageUrl: 'ok.jpg' }] }] });
  assert.deepEqual(seattle.items.map((camera) => camera.id), ['seattle-sdot:Y']);
  assert.throws(() => normaliseCameras('nope', []), /Unknown camera source/);
});

test('camera descriptions carry no recognition features', () => {
  const text = JSON.stringify(CAMERA_SOURCES);
  assert.ok(!/face|plate|recogni/i.test(text.replace(/Nothing here reads faces or plates/g, '')));
});

test('news channels: unique ids, a label with its basis, nocookie embed from the channel id', () => {
  const ids = new Set();
  const channelIds = new Set();
  for (const channel of NEWS_CHANNELS) {
    assert.ok(!ids.has(channel.id) && !channelIds.has(channel.channelId));
    ids.add(channel.id); channelIds.add(channel.channelId);
    assert.match(channel.channelId, /^UC[\w-]{22}$/);
    assert.ok(channel.ownership.label && channel.ownership.basis.length > 20, `${channel.name} has a basis`);
    const { label, source, checked } = channel.ownership;
    if (label === 'Not verified') assert.ok(!source, `${channel.name} has no source when not verified`);
    else {
      assert.equal(new URL(source).protocol, 'https:', `${channel.name} has an https ownership source`);
      assert.match(checked, /^\d{4}-\d{2}-\d{2}$/, `${channel.name} records when the source was checked`);
    }
    assert.ok(channel.country && channel.homepage.startsWith('https://'));
    const embed = new URL(embedUrl(channel));
    assert.equal(embed.hostname, 'www.youtube-nocookie.com');
    assert.equal(embed.pathname, '/embed/live_stream');
    assert.equal(embed.searchParams.get('channel'), channel.channelId);
    assert.equal(new URL(watchUrl(channel)).hostname, 'www.youtube.com');
  }
  const labels = new Set(NEWS_CHANNELS.map((channel) => channel.ownership.label));
  for (const label of ['State-run', 'State-funded', 'State-owned', 'Public broadcaster', 'Commercial']) assert.ok(labels.has(label), label);
  assert.ok(new Set(NEWS_CHANNELS.map((channel) => channel.country)).size >= 10, 'a range of countries');
});

test('news list is time-ordered, safe, and reads only supplied events', () => {
  const now = Date.parse('2026-12-16T20:00:00Z');
  const events = [
    { id: 'a', title: 'Older headline', provider: 'gdelt', recordKind: 'discovery-lead', sourceName: 'Wire A', sourceUrl: 'https://a.example/1', updatedAt: '2026-12-16T10:00:00Z', place: 'Kent' },
    { id: 'b', title: 'Newer headline', domain: 'major-news', sourceName: 'Wire B', sourceUrl: 'javascript:alert(1)', updatedAt: '2026-12-16T19:30:00Z' },
    { id: 'c', title: 'Not news', domain: 'seismic', updatedAt: '2026-12-16T19:59:00Z' },
    { id: 'd', title: '', domain: 'major-news' },
    null,
  ];
  const { rows, total } = buildNewsList(events, { now });
  assert.deepEqual(rows.map((row) => row.id), ['b', 'a']);
  assert.equal(total, 2);
  assert.equal(rows[0].url, null, 'unsafe link dropped');
  assert.equal(rows[0].ageMinutes, 30);
  assert.equal(rows[1].lead, true);
  assert.equal(rows[1].place, 'Kent');
  assert.equal(buildNewsList(events, { now, scope: 'all' }).total, 3);
  assert.equal(buildNewsList(undefined, { now }).total, 0);
  assert.equal(buildNewsList(events, { now, limit: 1 }).rows.length, 1);
});
