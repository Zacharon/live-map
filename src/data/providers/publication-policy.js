export const DEFAULT_PUBLICATION_POLICY = {
  recordText: "metadata-and-short-excerpt",
  maxDescriptionChars: 420,
  allowFullText: false,
  allowImages: false,
  requireCanonicalSourceUrl: true,
  displayOriginalPublisher: true,
  copyrightNotice: "Metadata and short excerpts only. Follow source links for full publisher content.",
};

export const DISCOVERY_PUBLICATION_POLICY = {
  ...DEFAULT_PUBLICATION_POLICY,
  recordText: "metadata-only-with-short-snippet",
  maxDescriptionChars: 260,
};

export function publicationPolicy(overrides = {}) {
  return { ...DEFAULT_PUBLICATION_POLICY, ...(overrides || {}) };
}

// Elements whose content is code or styling, never prose.
const RAW_TEXT_ELEMENTS = ["script", "style"];
const HTML_SPACE = " \t\n\f\r";

// In HTML a "<" opens markup only when one of these follows it. Any other "<" is text.
function opensMarkup(char) {
  return char === "/" || char === "!" || char === "?" || (char >= "a" && char <= "z") || (char >= "A" && char <= "Z");
}

// True when `name` (lower case) is the tag name at `index`, in any letter case, and the name ends there.
function hasTagName(text, index, name) {
  for (let offset = 0; offset < name.length; offset += 1) {
    const code = text.charCodeAt(index + offset);
    const lower = code >= 65 && code <= 90 ? code + 32 : code;
    if (lower !== name.charCodeAt(offset)) return false;
  }
  const after = text[index + name.length];
  return after === undefined || after === ">" || after === "/" || HTML_SPACE.includes(after);
}

// Index just past the ">" that closes the tag opened at `start`, or -1 when it never closes.
// A ">" inside a quoted attribute value does not close the tag.
function tagEnd(text, start) {
  let quote = "";
  let valueNext = false;
  for (let index = start + 1; index < text.length; index += 1) {
    const char = text[index];
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === ">") {
      return index + 1;
    } else if (valueNext && (char === '"' || char === "'")) {
      quote = char;
      valueNext = false;
    } else if (char === "=") {
      valueNext = true;
    } else if (!HTML_SPACE.includes(char)) {
      valueNext = false;
    }
  }
  return -1;
}

// Start of the closing tag for a script or style element, or -1 when there is none.
function rawTextClose(text, from, name) {
  for (let index = text.indexOf("</", from); index !== -1; index = text.indexOf("</", index + 2)) {
    if (hasTagName(text, index + 2, name)) return index;
  }
  return -1;
}

// Returns the text of a fragment that may contain HTML. The result is plain text
// for a metadata excerpt, never markup: whoever renders it must still escape it.
//
// It reads the fragment once, the way a browser would, instead of matching tag
// shapes with patterns: tags and comments become a space, script and style
// elements go with their content, and anything left open is dropped to the end.
// The result never contains "<" followed by a character that could open markup,
// and never ends with "<".
export function stripMarkup(value = "") {
  const text = String(value);
  let output = "";
  let index = 0;
  while (index < text.length) {
    const open = text.indexOf("<", index);
    if (open === -1) {
      output += text.slice(index);
      break;
    }
    output += text.slice(index, open);
    const next = text[open + 1];
    if (next === undefined) break;
    if (!opensMarkup(next)) {
      // "a < b": a bare less-than sign is text.
      output += "<";
      index = open + 1;
      continue;
    }
    output += " ";
    if (text.startsWith("<!--", open)) {
      const commentEnd = text.indexOf("-->", open + 4);
      if (commentEnd === -1) break;
      index = commentEnd + 3;
      continue;
    }
    const end = tagEnd(text, open);
    if (end === -1) break;
    index = end;
    const rawName = RAW_TEXT_ELEMENTS.find((name) => hasTagName(text, open + 1, name));
    if (!rawName) continue;
    const close = rawTextClose(text, index, rawName);
    if (close === -1) break;
    const closeEnd = tagEnd(text, close);
    if (closeEnd === -1) break;
    index = closeEnd;
  }
  return trimTail(output.replace(/\s+/g, " ").trim());
}

// Drops trailing spaces and bare "<" signs, so the text cannot open markup with whatever follows it.
function trimTail(text) {
  let end = text.length;
  while (end > 0 && (text[end - 1] === "<" || text[end - 1] === " ")) end -= 1;
  return text.slice(0, end);
}

export function applyPublicationPolicy(value = "", policy = DEFAULT_PUBLICATION_POLICY) {
  const effective = publicationPolicy(policy);
  const cleaned = stripMarkup(value);
  if (!cleaned) return "";
  if (effective.allowFullText) return cleaned;
  return trimTail(cleaned.slice(0, effective.maxDescriptionChars).trim());
}

