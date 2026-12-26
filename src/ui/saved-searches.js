// The list of saved searches on the first screen: how much is new in each, and whether it may alert.
// They live in this browser. Only a search somebody switches alerts on for is sent to the server.
import { MAX_ALERTS, MAX_SEARCHES, markSeen, readSaved, readSearch, sameSearch, searchName, unseen } from '../searches/search.js';
import { keepAlerts, setAlerts, whyNot } from '../push/client.js';
import { make } from './report-list.js';
import { workspaceStorage } from './workspace-storage.js';

const KEY = 'liveMap.searches';
// The times are explained in docs/ALERTS_WHEN_CLOSED.md.
const ALERTS_ON = 'Alerts are on, also when this page is closed, until 90 days pass without a visit. Earthquakes and disasters usually come within half an hour of being published and news within three hours. When many people are alerted at once it can take hours longer, and some alerts never come: do not rely on them for your safety.';
const newId = () => [...crypto.getRandomValues(new Uint8Array(8))].map((byte) => byte.toString(36).padStart(2, '0')).join('');

/**
 * @param {{box:HTMLElement, list:HTMLElement, note:HTMLElement}} parts
 * @param {{rows:()=>object[]|null, onOpen:(search:object, fresh:string[])=>void}} page
 *   `rows` gives every report of the week, or null before it has loaded or while a past week shows
 */
export function createSavedSearches({ box, list, note }, { rows, onOpen }) {
  let saved = readSaved(workspaceStorage.getItem(KEY));
  let busy = false;
  const say = (text) => { note.textContent = text; };

  function keep(next) {
    saved = next;
    return workspaceStorage.setItem(KEY, JSON.stringify(saved));
  }
  const change = (id, edit) => keep(saved.map((one) => (one.id === id ? edit(one) : one)));
  const alerting = (from) => from.filter((one) => one.alert).map(readSearch);

  async function toggleAlert(one) {
    const on = !one.alert;
    if (on) {
      const reason = whyNot();
      if (reason) { say(reason); return; }
      if (one.kinds.length === 1 && one.kinds[0] === 'warning') { say('US weather warnings are not sent. Your phone’s own emergency alerts are faster and do not depend on us.'); return; }
      if (alerting(saved).length >= MAX_ALERTS) { say(`Up to ${MAX_ALERTS} searches can send alerts.`); return; }
    }
    busy = true;
    say(on ? 'Asking your browser.' : 'Switching off.');
    render();
    try {
      if (on && await Notification.requestPermission() !== 'granted') { say('Your browser did not allow notifications, so nothing was switched on.'); return; }
      await setAlerts(alerting(saved.map((entry) => (entry.id === one.id ? { ...entry, alert: on } : entry))), workspaceStorage);
      change(one.id, (entry) => ({ ...entry, alert: on }));
      say(on ? `${ALERTS_ON}${!one.kinds.length || one.kinds.includes('warning') ? ' US weather warnings are never sent.' : ''}` : 'Alerts for this search are off.');
    } catch (error) {
      say(on ? `Alerts were not switched on. ${error.message}` : `The alert service did not answer, so alerts may still come. ${error.message}`);
    } finally {
      busy = false;
      render();
    }
  }

  async function remove(one) {
    keep(saved.filter((entry) => entry.id !== one.id));
    say('');
    render();
    (list.querySelector('button') || box).focus();
    if (!one.alert) return;
    try { await setAlerts(alerting(saved), workspaceStorage); } catch { say('Removed here, but the alert service did not answer, so an alert may still come. Block notifications for this site to stop them.'); }
  }

  function item(one) {
    const all = rows();
    const fresh = all ? unseen(one, all) : [];
    const name = searchName(one);
    const open = make('button', { type: 'button', className: 'saved-open', text: name });
    open.addEventListener('click', () => {
      if (all) change(one.id, (entry) => markSeen(entry, all));
      say('');
      onOpen(readSearch(one), fresh.map((row) => row.id));
      render();
    });
    const alert = make('button', { type: 'button', 'aria-pressed': String(one.alert), 'aria-label': `Alert me about ${name}`, text: one.alert ? 'Alerts on' : 'Alert me' });
    alert.disabled = busy;
    alert.addEventListener('click', () => toggleAlert(one));
    const drop = make('button', { type: 'button', 'aria-label': `Remove ${name}`, text: 'Remove' });
    drop.disabled = busy;
    drop.addEventListener('click', () => remove(one));
    return make('li', {}, open, make('span', { className: fresh.length ? 'saved-new' : 'saved-none', text: !all ? '' : fresh.length ? `${fresh.length} new` : 'Nothing new' }), make('span', { className: 'saved-actions' }, alert, drop));
  }

  function render() {
    box.hidden = !saved.length && !note.textContent;
    list.replaceChildren(...saved.map(item));
  }

  keepAlerts(alerting(saved), workspaceStorage).catch(() => { /* tried again on the next visit */ });
  return {
    render,
    /** Saves what the page shows now. Everything it finds already counts as seen. */
    add(raw) {
      const search = readSearch(raw);
      if (saved.some((one) => sameSearch(one, search))) say('You already saved this search.');
      else if (saved.length >= MAX_SEARCHES) say(`Up to ${MAX_SEARCHES} searches can be saved. Remove one first.`);
      else if (!keep([...saved, markSeen({ ...search, id: newId(), alert: false, seen: [] }, rows() || [])])) say('This browser did not let us save it, so it is here only until you close the page.');
      else say('Saved in this browser. Come back to see what is new, or switch on alerts.');
      render();
      box.scrollIntoView({ block: 'nearest' });
    },
  };
}
