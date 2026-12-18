// FAA NAS status (https://nasstatus.faa.gov/api/airport-status-information) to plain rows. The feed is a
// small fixed XML document; this reads it with a bounded scanner (no DOM, no entity expansion beyond the
// five XML entities and numeric references) and keeps text only. Reasons are shown as published.

export const NAS_LIMITS = Object.freeze({bytes: 512 * 1024, nodes: 20000, depth: 16, items: 400, text: 600});

const LIST_TYPES = Object.freeze({
  Ground_Delay_List: 'ground-delay',
  Ground_Stop_List: 'ground-stop',
  Arrival_Departure_Delay_List: 'delay',
  Airport_Closure_List: 'closure',
  Airspace_Flow_List: 'airspace-flow',
});
export const NAS_TYPE_WORDS = Object.freeze({
  'ground-delay': 'Ground delay program',
  'ground-stop': 'Ground stop',
  'delay': 'Arrival or departure delay',
  'closure': 'Closure notice (may be partial; read the notice)',
  'airspace-flow': 'Airspace flow program',
  'other': 'Other FAA status',
});

const NAMED = Object.freeze({amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"});

function decode(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const amp = text.indexOf('&', i);
    if (amp < 0) { out += text.slice(i); break; }
    out += text.slice(i, amp);
    const semi = text.indexOf(';', amp);
    const name = semi > amp && semi - amp <= 10 ? text.slice(amp + 1, semi) : '';
    let ch = null;
    if (NAMED[name]) ch = NAMED[name];
    else if (/^#\d{1,7}$/.test(name)) ch = String.fromCodePoint(Math.min(Number(name.slice(1)), 0x10ffff));
    else if (/^#x[0-9a-f]{1,6}$/i.test(name)) ch = String.fromCodePoint(Math.min(parseInt(name.slice(2), 16), 0x10ffff));
    if (ch == null) { out += '&'; i = amp + 1; } else { out += ch; i = semi + 1; }
  }
  return out;
}

// Keeps printable text, folds whitespace and drops anything that could open markup when shown.
function clean(text, max = NAS_LIMITS.text) {
  let out = '';
  for (const ch of String(text)) {
    const code = ch.codePointAt(0);
    if (ch === '<' || ch === '>') continue;
    out += code < 32 || code === 127 ? ' ' : ch;
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, max);
}

function attributes(source) {
  const attrs = {};
  const re = /([A-Za-z_][\w.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = re.exec(source))) attrs[match[1]] = clean(decode(match[3] ?? match[4] ?? ''), 120);
  return attrs;
}

/** Element tree of {name, attrs, children, text}. Throws on malformed or oversized input. */
export function parseXml(xml) {
  const source = String(xml ?? '');
  if (source.length > NAS_LIMITS.bytes) throw new Error('nas-too-large');
  const root = {name: '#root', attrs: {}, children: [], text: ''};
  const stack = [root];
  let nodes = 0;
  let i = 0;
  while (i < source.length) {
    const lt = source.indexOf('<', i);
    if (lt < 0) { stack.at(-1).text += decode(source.slice(i)); break; }
    if (lt > i) stack.at(-1).text += decode(source.slice(i, lt));
    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4);
      if (end < 0) throw new Error('nas-malformed');
      i = end + 3;
      continue;
    }
    if (source.startsWith('<![CDATA[', lt)) {
      const end = source.indexOf(']]>', lt + 9);
      if (end < 0) throw new Error('nas-malformed');
      stack.at(-1).text += source.slice(lt + 9, end);
      i = end + 3;
      continue;
    }
    if (source.startsWith('<?', lt) || source.startsWith('<!', lt)) {
      // Declarations and doctypes carry no data here, and internal entity definitions are never expanded.
      const end = source.indexOf('>', lt);
      if (end < 0) throw new Error('nas-malformed');
      i = end + 1;
      continue;
    }
    const gt = source.indexOf('>', lt);
    if (gt < 0) throw new Error('nas-malformed');
    const body = source.slice(lt + 1, gt);
    if (body.startsWith('/')) {
      const name = body.slice(1).trim();
      const open = stack.pop();
      if (!open || open.name !== name || !stack.length) throw new Error('nas-malformed');
    } else {
      const selfClosing = body.endsWith('/');
      const inner = selfClosing ? body.slice(0, -1) : body;
      const name = inner.match(/^[A-Za-z_][\w.-]*/)?.[0];
      if (!name) throw new Error('nas-malformed');
      if (++nodes > NAS_LIMITS.nodes) throw new Error('nas-too-large');
      const node = {name, attrs: attributes(inner.slice(name.length)), children: [], text: ''};
      stack.at(-1).children.push(node);
      if (!selfClosing) {
        stack.push(node);
        if (stack.length > NAS_LIMITS.depth) throw new Error('nas-too-deep');
      }
    }
    i = gt + 1;
  }
  if (stack.length !== 1) throw new Error('nas-malformed');
  return root;
}

const child = (node, name) => node.children.find((c) => c.name === name);

// Flattens one entry: leaf elements become fields; a nested block's Type attribute becomes `direction`.
function entryFields(node, fields = {}) {
  for (const c of node.children) {
    if (c.children.length) {
      if (c.attrs.Type) fields.direction = c.attrs.Type;
      entryFields(c, fields);
    } else if (!(c.name in fields)) {
      fields[c.name] = clean(c.text);
    }
  }
  return fields;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Thu Dec 17 08:39:34 2026 GMT" to ISO, or null. */
export function nasTime(text) {
  const m = String(text || '').trim().match(/^\w{3} (\w{3}) +(\d{1,2}) (\d{2}):(\d{2}):(\d{2}) (\d{4}) (GMT|UTC)$/);
  if (!m || !MONTHS.includes(m[1])) return null;
  const ms = Date.UTC(Number(m[6]), MONTHS.indexOf(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5]));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

const PROTECTED_ITEM_KEYS = new Set(['type', 'typeName', 'airport', 'reason', '__proto__', 'constructor', 'prototype']);

/** {updatedAt, updatedText, items: [{type, typeName, airport, reason, ...fields}]} */
export function parseNasStatus(xml) {
  const tree = parseXml(xml);
  const root = child(tree, 'AIRPORT_STATUS_INFORMATION');
  if (!root) throw new Error('nas-unexpected');
  const updatedText = clean(child(root, 'Update_Time')?.text || '', 60);
  const items = [];
  for (const group of root.children.filter((c) => c.name === 'Delay_type')) {
    const typeName = clean(child(group, 'Name')?.text || '', 80);
    for (const list of group.children.filter((c) => c.name.endsWith('_List'))) {
      const type = LIST_TYPES[list.name] || 'other';
      for (const entry of list.children) {
        if (items.length >= NAS_LIMITS.items) break;
        const fields = entryFields(entry);
        const airport = (fields.ARPT || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) || null;
        const item = {type, typeName: typeName || NAS_TYPE_WORDS[type], airport, reason: fields.Reason || null};
        for (const [key, value] of Object.entries(fields)) {
          if (key === 'ARPT' || key === 'Reason' || !value) continue;
          const cleanKey = key.replace(/[^\w]/g, '').slice(0, 40);
          if (!cleanKey || PROTECTED_ITEM_KEYS.has(cleanKey)) continue;
          item[cleanKey] = value;
        }
        items.push(item);
      }
    }
  }
  return {updatedAt: nasTime(updatedText), updatedText, items};
}

/** Plain-word lines for one item. */
export function nasItemWords(item) {
  const parts = [];
  if (item.reason) parts.push(`Reason as published: ${item.reason}`);
  if (item.direction) parts.push(`${item.direction}`);
  if (item.Avg) parts.push(`average delay ${item.Avg}`);
  if (item.Min) parts.push(`delays ${item.Min} to ${item.Max || 'not stated'}`);
  else if (item.Max) parts.push(`maximum delay ${item.Max}`);
  if (item.Trend) parts.push(`trend ${item.Trend.toLowerCase()}`);
  if (item.End_Time) parts.push(`expected to end ${item.End_Time}`);
  if (item.Start) parts.push(`from ${item.Start}`);
  if (item.Reopen) parts.push(`reopens ${item.Reopen}`);
  return parts.join(' · ');
}
