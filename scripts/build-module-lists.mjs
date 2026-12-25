#!/usr/bin/env node
// Writes the <link rel="modulepreload"> lists in the pages.
// Without them a browser learns of each script only from the file that imports it,
// one round trip per level. With them it asks for every file at once.
// The full map has no list: its 190 files then delay its first paint by about 2 s on a slow phone.
// Run `node scripts/build-module-lists.mjs` after adding or removing an import that
// loads with a page. A list that is behind is harmless: a missing file loads as before.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildGlobePage } from "./build-globe-page.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** `base` is how the page already names its files. `after` lets the styles go first, for a page that shows its frame before its scripts run. */
export const LISTS = [
  { page: "index.html", list: "near", entry: "src/ui/near-page.js", base: "" },
  { page: "profile.html", list: "page", entry: "src/ui/profile-page.js", base: "/", after: true },
  { page: "source-explorer.html", list: "page", entry: "src/source-explorer-app.js", base: "", after: true },
];

const STATIC_IMPORT = /^[ \t]*(?:import|export)\s*(?:[\w*{][^;"']*?\sfrom\s*)?["'](\.[^"']+)["']/gm;

/** Every file that loads before `entry` runs, nearest first. Imports made later with import() are left out. */
export function staticModules(entry, read = (file) => readFileSync(path.join(root, file), "utf8")) {
  const found = new Set([entry]);
  for (const file of found) {
    for (const [, specifier] of read(file).matchAll(STATIC_IMPORT)) {
      if (!specifier.includes("?")) found.add(path.posix.join(path.posix.dirname(file), specifier));
    }
  }
  return [...found];
}

const block = (list) => new RegExp(`(<!-- modules:${list}\\b[^>]*-->)[\\s\\S]*?([ \\t]*<!-- /modules:${list} -->)`);

export function listedModules(html, list) {
  const match = block(list).exec(html);
  if (!match) throw new Error(`no modules:${list} block`);
  return [...match[0].matchAll(/rel="modulepreload" href="\/?([^"]+)"/g)].map(([, file]) => file);
}

export function withModuleList(html, { list, entry, base, after }) {
  if (!block(list).test(html)) throw new Error(`no modules:${list} block`);
  const eol = html.includes("\r\n") ? "\r\n" : "\n";
  const links = staticModules(entry).map((file) => `<link rel="modulepreload" href="${base}${file}"${after ? ' fetchpriority="low"' : ""} />`).join(eol);
  return html.replace(block(list), (_all, open, close) => `${open}${eol}${links}${eol}${close}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const target of LISTS) {
    const file = path.join(root, target.page);
    writeFileSync(file, withModuleList(readFileSync(file, "utf8"), target));
    console.log(`${target.page} ${target.list}: ${staticModules(target.entry).length} files`);
  }
  writeFileSync(path.join(root, "globe.html"), buildGlobePage(readFileSync(path.join(root, "index.html"), "utf8")));
}
