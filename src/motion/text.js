// Plain text for names, labels and notes: control characters and angle
// brackets are dropped, whitespace trimmed, length capped. Newlines and tabs
// survive only when keepLines is set (notes).
export function plainText(value, max, {keepLines = false} = {}) {
  let out = '';
  for (const ch of String(value ?? '')) {
    const code = ch.codePointAt(0);
    if (ch === '<' || ch === '>') continue;
    if (code < 32 || code === 127) {
      if (keepLines && (ch === '\n' || ch === '\t')) out += ch;
      continue;
    }
    out += ch;
  }
  return out.trim().slice(0, max);
}
