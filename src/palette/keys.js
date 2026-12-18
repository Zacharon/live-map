// Keyboard rules for the palette, kept apart from the DOM so they can be tested.

/** Alt+P. Ctrl/Cmd+Shift+P is taken by the browser (private window in Firefox and Edge, print in Chrome). */
export function isOpenShortcut(event) {
  return Boolean(event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === 'KeyP');
}

/** The next active option for a list key, or null when the key is not a list key. Wraps at the ends. */
export function nextIndex(key, current, count) {
  if (!count) return null;
  const at = current < 0 ? -1 : current;
  switch (key) {
    case 'ArrowDown': return (at + 1) % count;
    case 'ArrowUp': return at <= 0 ? count - 1 : at - 1;
    case 'Home': return 0;
    case 'End': return count - 1;
    case 'PageDown': return Math.min(count - 1, at + 5);
    case 'PageUp': return Math.max(0, at - 5);
    default: return null;
  }
}

/** Where Tab should land to keep focus inside the dialog: an index into the focusable list, or null to let it move. */
export function trapTab(shiftKey, activeIndex, count) {
  if (count <= 0) return 0;
  if (activeIndex < 0) return shiftKey ? count - 1 : 0;
  if (!shiftKey && activeIndex === count - 1) return 0;
  if (shiftKey && activeIndex === 0) return count - 1;
  return null;
}

export const SHORTCUTS = Object.freeze([
  { keys: 'Alt+P', text: 'Open the command palette' },
  { keys: 'Ctrl+K or Cmd+K, or /', text: 'Search places and reports' },
  { keys: 'Alt+A', text: 'Open the map agent' },
  { keys: 'Up, Down, Home, End', text: 'Move through palette results' },
  { keys: 'Page Up, Page Down', text: 'Jump five results' },
  { keys: 'Enter', text: 'Run or open the highlighted result' },
  { keys: 'Escape', text: 'Go back, then close the palette' },
  { keys: 'Tab', text: 'Move between controls; focus stays inside the palette' },
  { keys: '?', text: 'Show this list (type it into an empty palette)' },
]);
