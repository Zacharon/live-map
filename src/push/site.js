// Where alerts live. One Cloudflare Worker holds the database and the timer, under exactly this host.
// Preview builds share that database but run under other hosts, so they neither take nor send alerts.
// This computer counts too: there the database is a local copy.
const HOST = 'live-map.zacharyfavaron.workers.dev';
const NETLIFY = 'liveworldmap.netlify.app';

/** The other copy of the site, whose pages may call the alert service. */
export const PARTNER_ORIGIN = `https://${NETLIFY}`;
export const servesAlerts = (hostname) => [HOST, 'localhost', '127.0.0.1'].includes(hostname);
/**
 * The address a page asks. The Netlify copy calls the Worker itself: passed on by Netlify, every visitor
 * would arrive from Netlify's address and share one limit.
 */
export const alertsUrl = (hostname) => (hostname === NETLIFY ? `https://${HOST}/api/push` : '/api/push');
