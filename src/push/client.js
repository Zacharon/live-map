// The page's side of alerts while it is closed: asks the browser for permission and an address, and tells
// the server which searches to watch. Nothing here runs until somebody presses "Alert me".
import { getJson } from '../feeds/load.js';
import { alertsUrl } from './site.js';
import { fromBase64Url } from './web-push.js';

const VISIT_KEY = 'liveMap.alertVisit';
const DAY = 86400000;

export const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const appleTablet = () => /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;

/** Why alerts cannot work in this browser, or '' when they can. */
export function whyNot() {
  if (canPush()) return Notification.permission === 'denied' ? 'Notifications for this site are blocked. Allow them in your browser’s site settings, then try again.' : '';
  if (/iPhone|iPad/.test(navigator.userAgent) || appleTablet()) return 'On an iPhone or iPad, first add this page to your Home Screen (Share, then Add to Home Screen) and open it from there.';
  return 'This browser cannot receive alerts while the page is closed.';
}

async function tell(subscription, searches) {
  const response = await fetch(alertsUrl(location.hostname), { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20000), body: JSON.stringify({ subscription: subscription.toJSON(), searches }) });
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.message || 'The alert service did not answer.');
}

/** Makes the server's list the same as `searches`. An empty list ends the subscription here and there. */
export async function setAlerts(searches, storage) {
  const registration = await navigator.serviceWorker.register('/sw.js');
  let subscription = await registration.pushManager.getSubscription();
  if (!searches.length) {
    if (!subscription) return;
    try { await tell(subscription, []); } finally { await subscription.unsubscribe(); }
    return;
  }
  if (!subscription) {
    const service = await getJson(alertsUrl(location.hostname)).catch(() => null);
    if (!service?.available) throw new Error('Alerts are not set up on this site yet.');
    await navigator.serviceWorker.ready;
    subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64Url(service.key) });
  }
  try { await tell(subscription, searches); } catch (error) {
    // Do not leave an address behind that nobody uses. An old one is kept: the server still knows it.
    if (!storage.getItem(VISIT_KEY)) await subscription.unsubscribe();
    throw error;
  }
  storage.setItem(VISIT_KEY, String(Date.now()));
}

/** Once a day, says that this browser is still in use. The server forgets it after 90 days without a visit. */
export async function keepAlerts(searches, storage) {
  if (!searches.length || !canPush() || Notification.permission !== 'granted') return;
  if (Date.now() - Number(storage.getItem(VISIT_KEY)) < DAY) return;
  await setAlerts(searches, storage);
}
