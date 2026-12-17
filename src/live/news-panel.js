// The Video tab: official broadcaster streams. Nothing loads until a person presses Play on a tile, and
// only one player exists at a time, so there is only ever one audio source. Leaving the tab or closing the
// desk removes the player. The embed is YouTube's privacy-enhanced domain, using the channel's own live embed.
import { h, externalLink } from './dom.js';
import { NEWS_CHANNELS, embedUrl, watchUrl } from './feeds.js';

export const PLAYER_TIMEOUT_MS = 15000;

export function createNewsPanel({ announce = () => {}, timers = globalThis } = {}) {
  let current = null; // { channel, tile, frame, timer }
  const tiles = new Map();
  const root = h('div', { class: 'ld-panel ld-video', role: 'tabpanel', id: 'ld-panel-video', 'aria-labelledby': 'ld-tab-video' });

  const labels = [...new Set(NEWS_CHANNELS.map((channel) => channel.ownership.label))];
  const filter = h('select', { id: 'ld-video-filter', 'aria-label': 'Filter channels by ownership label', onchange: () => apply() },
    h('option', { value: '', text: 'All channels' }), labels.map((label) => h('option', { value: label, text: label })));
  const status = h('p', { class: 'ld-status', role: 'status', 'aria-live': 'polite', text: 'Nothing is loaded. Press Play on a channel to start it.' });

  const grid = h('div', { class: 'ld-tiles' });
  root.append(
    h('p', { class: 'ld-note', text: 'Official live streams, opened from each broadcaster\u2019s own channel. Nothing loads until you press Play, and one channel plays at a time. Labels say who owns or funds the broadcaster and why. A label is context, not a verdict on accuracy.' }),
    h('div', { class: 'ld-toolbar' }, h('label', { for: 'ld-video-filter', text: 'Show ' }), filter),
    status, grid,
    h('p', { class: 'ld-fine', text: 'If a player stays blank, the broadcaster may be offline or may not allow embedding. Every tile links to the broadcaster.' }));

  function stop(reason) {
    if (!current) return;
    const { channel, tile, frame, timer } = current;
    timers.clearTimeout(timer);
    frame?.remove();
    tile.classList.remove('is-playing', 'is-loading', 'is-unavailable');
    tile.querySelector('.ld-play')?.setAttribute('aria-pressed', 'false');
    const label = tile.querySelector('.ld-play');
    if (label) label.textContent = 'Play';
    tile.querySelector('.ld-state')?.replaceChildren();
    current = null;
    status.textContent = reason || 'Nothing is loaded. Press Play on a channel to start it.';
    announce(`${channel.name} stopped.`);
  }

  function markUnavailable(entry) {
    entry.frame?.remove();
    entry.frame = null;
    entry.tile.classList.remove('is-loading', 'is-playing');
    entry.tile.classList.add('is-unavailable');
    const slot = entry.tile.querySelector('.ld-state');
    slot.replaceChildren(
      h('strong', { text: 'Stream unavailable here. ' }),
      'It may be offline, or the broadcaster may block embedding. ',
      externalLink(watchUrl(entry.channel), 'Open the live stream on YouTube'), ' ', externalLink(entry.channel.homepage, 'Broadcaster site'));
    status.textContent = `${entry.channel.name} did not start.`;
    announce(`${entry.channel.name} is unavailable here. A link to the broadcaster is shown.`);
  }

  function play(channel) {
    const tile = tiles.get(channel.id);
    if (current?.channel.id === channel.id) { stop(); return; }
    stop();
    const frame = h('iframe', {
      class: 'ld-frame', src: embedUrl(channel), title: `${channel.name} live stream`,
      allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin',
      sandbox: 'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox',
    });
    const entry = { channel, tile, frame, timer: null };
    current = entry;
    tile.classList.add('is-loading');
    tile.querySelector('.ld-media').append(frame);
    const button = tile.querySelector('.ld-play');
    button.textContent = 'Stop';
    button.setAttribute('aria-pressed', 'true');
    status.textContent = `Loading ${channel.name}. This is the only channel playing.`;
    frame.addEventListener('load', () => {
      if (current !== entry) return;
      timers.clearTimeout(entry.timer);
      tile.classList.remove('is-loading');
      tile.classList.add('is-playing');
      status.textContent = `${channel.name} player loaded (${channel.ownership.label}). This page cannot see inside the player: if it shows an error or a sign-in prompt, YouTube is not serving it here, so use the YouTube link on the tile.`;
      announce(`${channel.name} player loaded. If it shows an error, use the YouTube link.`);
    });
    entry.timer = timers.setTimeout(() => { if (current === entry && tile.classList.contains('is-loading')) markUnavailable(entry); }, PLAYER_TIMEOUT_MS);
  }

  for (const channel of NEWS_CHANNELS) {
    const play$ = h('button', { type: 'button', class: 'ld-play', 'aria-pressed': 'false', 'aria-label': `Play ${channel.name}`, onclick: () => play(channel), text: 'Play' });
    const tile = h('article', { class: 'ld-tile', 'data-channel': channel.id, 'data-label': channel.ownership.label },
      h('div', { class: 'ld-media' }, h('div', { class: 'ld-poster' }, h('strong', { text: channel.name }), h('span', { text: `${channel.country} \u00b7 ${channel.language}` }))),
      h('div', { class: 'ld-tile-head' }, h('h4', { text: channel.name }), h('span', { class: `ld-chip ld-own ld-own-${channel.ownership.label.toLowerCase().replace(/[^a-z]+/g, '-')}`, text: channel.ownership.label })),
      h('p', { class: 'ld-basis' }, channel.ownership.basis, channel.ownership.source ? [' ', externalLink(channel.ownership.source, 'Ownership source', 'ld-source')] : null),
      h('div', { class: 'ld-actions' }, play$, externalLink(watchUrl(channel), 'YouTube'), externalLink(channel.homepage, 'Site')),
      h('div', { class: 'ld-state', role: 'status', 'aria-live': 'polite' }));
    tiles.set(channel.id, tile);
    grid.append(tile);
  }

  function apply() {
    const want = filter.value;
    for (const tile of tiles.values()) tile.hidden = Boolean(want) && tile.dataset.label !== want;
    if (current && current.tile.hidden) stop();
  }

  return { root, stop: () => stop('Stopped. Nothing is loaded.'), isPlaying: () => Boolean(current), playing: () => current?.channel.id || null, play: (id) => { const c = NEWS_CHANNELS.find((x) => x.id === id); if (c) play(c); } };
}
