// Phone shell. At 700px wide and below, and on landscape phones, the map fills the screen between one top bar and
// one bottom tab bar (Map / Reports / Filters / More), and at most one sheet is open at a time. Reports and Filters
// are the existing drawers shown as sheets; More receives the section tabs, scope controls, map title box, map key
// and map buttons, moved (not copied) from their desktop places and moved back when the window widens.
// The pattern follows God's Eye View's phone shell (MIT, see vendor/gods-eye-view); no upstream code is copied.
export const PHONE_QUERY = '(max-width:700px), (max-width:900px) and (max-height:600px)';
const MOVED = ['#dashboardNav', '.workspace-presets', '.workspace-scope', '.map-context', '.map-legend-disclosure', '.map-toolbar', '.floating-controls', '#timeDock', '#rateRail'];
const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), summary';

export function initPhoneShell(doc = document, view = window) {
  const body = doc.body;
  const sheet = doc.getElementById('moreSheet');
  const content = sheet?.querySelector('.more-sheet-body');
  const moreTab = doc.querySelector('[data-phone-sheet=more]');
  const filtersTab = doc.querySelector('[data-phone-sheet=filters]');
  if (!content || !moreTab || !filtersTab) return;
  const homes = MOVED.map((selector) => doc.querySelector(selector)).filter(Boolean).map((node) => {
    const mark = doc.createComment('phone shell: home of the next element');
    node.before(mark);
    return { node, mark };
  });
  const phone = view.matchMedia(PHONE_QUERY);
  const desktop = view.matchMedia('(min-width:901px)');
  const rail = doc.querySelector('.workspace-presets');
  const key = doc.querySelector('.map-legend-disclosure');
  const keyButton = doc.getElementById('phoneMapKey');
  let returnTo = moreTab;
  const tab = (pane) => doc.querySelector(`.mobile-views [data-mobile-pane=${pane}]`);
  const filtersOpen = () => body.classList.contains('left-drawer-open');
  const closeFilters = () => doc.querySelector('#filterDrawer [data-close-drawer=left]')?.click();
  const showMap = () => { if (body.dataset.mobileView !== 'map') tab('map')?.click(); };

  function setMore(open, opener = moreTab) {
    const wasOpen = body.dataset.phoneSheet === 'more';
    if (open) body.dataset.phoneSheet = 'more'; else delete body.dataset.phoneSheet;
    moreTab.setAttribute('aria-expanded', String(open));
    keyButton?.setAttribute('aria-expanded', String(open));
    if (open && !wasOpen) {
      returnTo = opener;
      view.requestAnimationFrame(() => {
        if (body.dataset.phoneSheet !== 'more') return;
        const focus = opener === keyButton ? key?.querySelector('summary') : content.querySelector(FOCUSABLE);
        focus?.focus({ preventScroll: true });
        focus?.scrollIntoView({ block: 'start' });
      });
    }
    if (!open && wasOpen && sheet.contains(doc.activeElement)) returnTo?.focus({ preventScroll: true });
  }

  function place() {
    for (const { node, mark } of homes) {
      if (phone.matches) content.append(node);
      else mark.after(node);
    }
    // On a wide screen the key shares the tool rail, so an open key never covers a marker.
    if (key && rail) {
      if (desktop.matches) rail.append(key);
      key.open = desktop.matches;
    }
    if (!phone.matches) setMore(false);
  }

  // The app owns the drawers; this keeps the Filters tab state and focus in step with them.
  new MutationObserver(() => {
    const open = filtersOpen();
    if (filtersTab.getAttribute('aria-expanded') === String(open)) return;
    filtersTab.setAttribute('aria-expanded', String(open));
    if (open) setMore(false);
    else if (phone.matches && (doc.activeElement === body || doc.getElementById('filterDrawer')?.contains(doc.activeElement))) filtersTab.focus({ preventScroll: true });
  }).observe(body, { attributes: true, attributeFilter: ['class'] });

  doc.addEventListener('click', (event) => {
    if (!phone.matches) return;
    const target = event.target.closest?.('button, a, summary, .phone-backdrop');
    if (!target) return;
    if (target === keyButton && key) {
      if (filtersOpen()) closeFilters();
      showMap();
      key.open = true;
      setMore(true, keyButton);
      return;
    }
    if (target === moreTab) {
      const open = body.dataset.phoneSheet !== 'more';
      if (open) { if (filtersOpen()) closeFilters(); showMap(); }
      setMore(open);
      return;
    }
    if (target.matches('.phone-backdrop')) {
      const opener = body.dataset.phoneSheet ? returnTo : filtersOpen() ? filtersTab : tab('feed');
      if (body.dataset.phoneSheet) setMore(false);
      else if (filtersOpen()) closeFilters();
      else showMap();
      opener?.focus({ preventScroll: true });
      return;
    }
    if (target === filtersTab && filtersOpen()) { closeFilters(); event.stopPropagation(); return; }
    if (target === tab('feed') && body.dataset.mobileView === 'feed') { showMap(); event.stopPropagation(); return; }
    if (target.matches('[data-open-drawer=left]')) { setMore(false); showMap(); return; }
    if (target.matches('[data-mobile-pane], [data-open-drawer=right]')) { setMore(false); if (filtersOpen()) closeFilters(); return; }
    // An action in More (a section tab, World, Locate, Reset) closes the sheet so its result shows on the map.
    if (target.closest('[data-map-tool], [data-overlay], #timeDock')) return;
    if (target.matches('button[data-tool][aria-controls=toolDesk], [data-agent-open]')) showMap();
    if (sheet.contains(target) && target.matches('button')) setMore(false);
  }, true);

  doc.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !phone.matches || doc.querySelector('dialog[open]')) return;
    if (body.dataset.phoneSheet) { setMore(false); event.stopPropagation(); return; }
    if (body.dataset.mobileView === 'feed' && !filtersOpen() && body.dataset.liveMapWorkbench !== '1') {
      showMap();
      tab('feed')?.focus({ preventScroll: true });
      event.stopPropagation();
    }
  }, true);

  phone.addEventListener('change', place);
  desktop.addEventListener('change', place);
  place();
  return { setMore, place };
}
