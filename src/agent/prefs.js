// Agent preferences. Stored through the page's storage wrapper. Never a key or a token:
// every field is checked against a fixed list or shape before it is saved or used.
import { checkLocalEndpoint, checkModelName, DEFAULT_LOCAL_URL } from './providers.js';
import { ROLE_IDS } from './roles.js';
import { boundedLimits } from './loop.js';

export const PREFS_KEY = 'live-map-agent-prefs-v1';
export const MODES = ['builtin', 'local', 'server'];
export const APPROVALS = ['ask-writes', 'ask-all', 'never-write'];

export const DEFAULT_PREFS = Object.freeze({
  mode: 'builtin', role: 'analyst', approval: 'ask-writes', maxSteps: 8,
  localUrl: DEFAULT_LOCAL_URL, localFormat: 'ollama', localModel: '',
});

export function cleanPrefs(input = {}) {
  const out = { ...DEFAULT_PREFS };
  if (MODES.includes(input.mode)) out.mode = input.mode;
  if (ROLE_IDS.includes(input.role)) out.role = input.role;
  if (APPROVALS.includes(input.approval)) out.approval = input.approval;
  out.maxSteps = boundedLimits({ maxSteps: input.maxSteps }).maxSteps;
  if (['ollama', 'openai'].includes(input.localFormat)) out.localFormat = input.localFormat;
  try { out.localUrl = checkLocalEndpoint(input.localUrl || DEFAULT_LOCAL_URL); } catch { out.localUrl = DEFAULT_LOCAL_URL; }
  try { out.localModel = input.localModel ? checkModelName(input.localModel) : ''; } catch { out.localModel = ''; }
  return out;
}

export function loadPrefs(storage) {
  try { return cleanPrefs(JSON.parse(storage?.getItem?.(PREFS_KEY) || '{}')); } catch { return { ...DEFAULT_PREFS }; }
}

export function savePrefs(storage, prefs) {
  const clean = cleanPrefs(prefs);
  try { storage?.setItem?.(PREFS_KEY, JSON.stringify(clean)); } catch { /* storage blocked: the choice lasts for this page only */ }
  return clean;
}
