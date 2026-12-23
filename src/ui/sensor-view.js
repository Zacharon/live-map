// Dark sensor theme and map view modes. The modes recolour only the basemap tiles, never the
// report markers, so a mode can't change what a report looks like or hide one.
// The modes borrow the idea of God's Eye View's sensor looks (MIT, see vendor/gods-eye-view); no upstream code is copied.
export const SENSOR_MODES = Object.freeze([
  { id: 'normal', label: 'Normal' },
  { id: 'night', label: 'Night vision' },
  { id: 'thermal', label: 'Thermal' },
  { id: 'crt', label: 'Scanlines' },
]);
const THEME_KEY = 'liveMap.theme';
const MODE_KEY = 'liveMap.sensorMode';

function read(key) { try { return window.localStorage.getItem(key); } catch { return null; } }
function write(key, value) { try { window.localStorage.setItem(key, value); } catch { /* storage blocked: the choice lasts for this page only */ } }

export function normalizeSensorMode(value) { return SENSOR_MODES.some((mode) => mode.id === value) ? value : 'normal'; }
export function normalizeTheme(value) { return value === 'light' ? 'light' : 'sensor'; }

export function applyTheme(theme, root = document.documentElement) {
  const value = normalizeTheme(theme);
  root.classList.toggle('light', value === 'light');
  root.dataset.theme = value;
  // The header button (desktop) and the Tools menu item (phones and tablets) name the theme they switch to.
  document.querySelectorAll('#themeToggle, [data-theme-toggle]').forEach((toggle) => {
    const word = value === 'light' ? 'Dark' : 'Light';
    toggle.textContent = toggle.id === 'themeToggle' ? word : `${word} theme`;
    toggle.setAttribute('aria-label', value === 'light' ? 'Switch to the dark sensor theme' : 'Switch to the light chart theme');
  });
  document.dispatchEvent?.(new CustomEvent('livemap:theme', { detail: value }));
  return value;
}

export function toggleTheme() {
  const next = document.documentElement.classList.contains('light') ? 'sensor' : 'light';
  write(THEME_KEY, next);
  return applyTheme(next);
}

export function applySensorMode(mode, stage = document.querySelector('.map-stage')) {
  const value = normalizeSensorMode(mode);
  if (stage) stage.dataset.sensor = value;
  document.querySelectorAll('[data-sensor-mode]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.sensorMode === value)));
  return value;
}

export function initSensorView() {
  applyTheme(read(THEME_KEY));
  applySensorMode(read(MODE_KEY));
  document.querySelectorAll('[data-sensor-mode]').forEach((button) => {
    button.addEventListener('click', () => write(MODE_KEY, applySensorMode(button.dataset.sensorMode)));
  });
  document.querySelectorAll('[data-theme-toggle]').forEach((button) => button.addEventListener('click', () => toggleTheme()));
}
