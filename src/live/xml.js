// A small reader for the flat XML files some agencies publish. The desk has no XML dependency and these
// files are one list of records with one level of child tags, so plain patterns are enough. Nothing here
// builds markup or runs a parser that can fetch an entity: anything with a DOCTYPE or an ENTITY is refused.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

export function decodeXml(text) {
  return String(text ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
      if (name[0] === '#') {
        const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
        return Number.isInteger(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : ' ';
      }
      return ENTITIES[name.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

// One pass over the tags of `text`. Each tag, comment and CDATA block is consumed whole, so hostile input cannot make the
// scan back up: the work stays linear. Comments are dropped and CDATA is text. Yields { text } between tags and
// { name, closing, selfClosing, rest } for tags.
function* tokens(text) {
  const open = /<(\/?)([A-Za-z_][\w.-]*)(?=[\s/>])/y;
  const mark = /[>"']/g;
  let quotes = true; // Off after the first unclosed quote, so one bad tag costs one scan and not one per tag.
  const tagEnd = (start) => {
    if (!quotes) return text.indexOf('>', start);
    mark.lastIndex = start;
    for (let hit = mark.exec(text); hit; hit = mark.exec(text)) {
      if (hit[0] === '>') return hit.index;
      const close = text.indexOf(hit[0], hit.index + 1);
      if (close === -1) break;
      mark.lastIndex = close + 1;
    }
    quotes = false;
    return text.indexOf('>', start);
  };
  let from = 0;
  let i = 0;
  while ((i = text.indexOf('<', i)) !== -1) {
    const comment = text.startsWith('<!--', i);
    if (comment || text.startsWith('<![CDATA[', i)) {
      const close = text.indexOf(comment ? '-->' : ']]>', i + 4);
      if (close === -1) {
        if (comment) {
          if (i > from) yield { text: text.slice(from, i) };
          from = text.length;
        }
        break;
      }
      if (comment && i > from) yield { text: text.slice(from, i) };
      i = close + 3;
      if (comment) from = i;
      continue;
    }
    open.lastIndex = i;
    const match = open.exec(text);
    if (!match) { i += 1; continue; }
    const end = tagEnd(open.lastIndex);
    if (end === -1) break;
    if (i > from) yield { text: text.slice(from, i) };
    const rest = text.slice(open.lastIndex, end);
    yield { name: match[2], closing: match[1] === '/', selfClosing: !match[1] && rest.endsWith('/'), rest };
    from = i = end + 1;
  }
  if (from < text.length) yield { text: text.slice(from) };
}

// readXmlRecords(xml, 'event', { maxRecords }) -> [{ _attrs: {...}, child: 'text', ... }]
// Only direct child elements that hold text, and the attributes of the record tag, are read. Deeper elements are
// skipped on purpose, so a field that appears later cannot widen what is kept. A self-closing record tag is a record
// with attributes only; it never takes the next record's content.
export function readXmlRecords(xml, tag, { maxRecords = 2000 } = {}) {
  const text = String(xml || '');
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) return [];
  const records = [];
  let record = null;
  let depth = 0;
  let nested = 0; // Open tags inside the record that share its name.
  let name = '';
  let value = '';
  const finish = () => { records.push(record); record = null; return records.length >= maxRecords; };
  for (const token of tokens(text)) {
    if (!record) {
      if (token.name !== tag || token.closing) continue;
      record = { _attrs: {} };
      for (const attr of token.rest.matchAll(/([A-Za-z_][\w.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) record._attrs[attr[1]] = decodeXml(attr[2] ?? attr[3]);
      depth = 0;
      nested = 0;
      name = '';
      value = '';
      if (token.selfClosing && finish()) break;
      continue;
    }
    if (token.text !== undefined) { if (depth === 1) value += token.text; continue; }
    if (token.selfClosing) continue; // <empty/>
    if (token.name === tag) {
      if (token.closing && nested === 0) { if (finish()) break; continue; }
      nested += token.closing ? -1 : 1;
    }
    if (token.closing) {
      depth -= 1;
      if (depth === 0 && name === token.name && !(name in record)) record[name] = decodeXml(value);
      continue;
    }
    depth += 1;
    if (depth === 1) { name = token.name; value = ''; } else name = '';
  }
  return records;
}
