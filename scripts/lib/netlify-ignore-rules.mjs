// Rules for the Netlify `ignore` command. scripts/netlify-ignore.mjs runs them.
//
// A build is skipped only when every changed file is on the short list below of
// paths no page or function loads, or a change of development packages only.
// Anything unknown, missing or failing builds.
import { execFileSync } from "node:child_process";

// Files under docs/ that the site links to. Changing one still builds.
// tests/netlify-ignore-tests.mjs fails if a page links to a doc missing here.
export const PUBLIC_DOCS = Object.freeze([
  "docs/CII_V2_METHODOLOGY.md", // countries page, Methodology link
  "docs/DATA_SOURCES.md", // fixture market cards, source link
  "docs/MASTER_SOURCE_REGISTRY.md", // Source Explorer, Registry docs link
  "docs/PROVIDER_SETUP.md", // Source Explorer, Setup guide link
  "docs/SOURCE_ACCESS_CLASSIFICATIONS.md", // Source Explorer, Access classes link
  "docs/floorplan.html", // README, Standalone HTML file link
]);

// Whole folders at the repository root that no page or function loads.
export const NON_SITE_FOLDERS = Object.freeze([
  ".agents/",
  ".claude/",
  ".codex/",
  ".github/",
  "artifacts/",
  "docs/",
  "golden/",
  "outputs/",
  "scripts/",
  "tests/",
]);

// Single root files that no page or function loads.
export const NON_SITE_FILES = Object.freeze([".assetsignore", ".env.example", ".gitignore", ".oxlintrc.json"]);

const PACKAGE_FILES = Object.freeze(["package.json", "package-lock.json"]);
// npm runs these by itself during an install or a build, so a change to one can change the site.
const INSTALL_SCRIPTS = Object.freeze(["preinstall", "install", "postinstall", "dependencies", "prepublish", "preprepare", "prepare", "postprepare", "prebuild", "build", "postbuild"]);

// Inside the folders above, these still build.
const ALWAYS_BUILD = new Set([...PUBLIC_DOCS, "scripts/netlify-ignore.mjs", "scripts/lib/netlify-ignore-rules.mjs"]);

export function isNonSitePath(file) {
  if (typeof file !== "string") return false;
  const path = file.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!path || path.startsWith("/") || path.split("/").includes("..")) return false;
  if (ALWAYS_BUILD.has(path)) return false;
  if (NON_SITE_FILES.includes(path)) return true;
  if (NON_SITE_FOLDERS.some((folder) => path.startsWith(folder))) return true;
  // Markdown at the repository root: README.md, AGENTS.md and the like.
  return !path.includes("/") && path.toLowerCase().endsWith(".md");
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function sitePackage(manifest) {
  const kept = { ...manifest, scripts: INSTALL_SCRIPTS.map((name) => manifest.scripts?.[name] ?? null) };
  delete kept.devDependencies;
  return kept;
}

/**
 * True when two versions of package.json and package-lock.json install the same packages for the site:
 * only `devDependencies`, scripts nobody runs during an install, and lock entries marked `dev` differ.
 * tests/netlify-ignore-tests.mjs fails if the site ever imports a development package.
 */
export function onlyDevToolsChanged(before, after) {
  if (!before?.lock?.packages || !after?.lock?.packages) return false;
  if (!same(sitePackage(before.manifest), sitePackage(after.manifest))) return false;
  const { packages: old, ...oldRest } = before.lock;
  const { packages: now, ...nowRest } = after.lock;
  if (!same(oldRest, nowRest)) return false;
  return [...new Set([...Object.keys(old), ...Object.keys(now)])].every((name) => {
    if (same(old[name], now[name])) return true;
    // The entry without a name describes this project itself.
    if (name === "") return Boolean(old[name] && now[name]) && same(sitePackage(old[name]), sitePackage(now[name]));
    return [old[name], now[name]].every((entry) => entry === undefined || entry.dev === true);
  });
}

// Why the two commits cannot be compared, or null when they can.
export function refProblem(cachedRef, commitRef) {
  const isSha = (value) => typeof value === "string" && /^[0-9a-f]{7,64}$/i.test(value);
  if (!isSha(cachedRef) || !isSha(commitRef)) return "no usable previous or current commit";
  // Netlify sets both to the same commit when a build runs without a cache.
  if (cachedRef.toLowerCase() === commitRef.toLowerCase()) return "no earlier build to compare with";
  return null;
}

// Returns { skip, reason }. `changedFiles` is null when the diff could not be read.
export function decideBuild({ cachedRef, commitRef, changedFiles, devToolsOnly = false } = {}) {
  const problem = refProblem(cachedRef, commitRef);
  if (problem) return { skip: false, reason: problem };
  if (!Array.isArray(changedFiles)) return { skip: false, reason: "could not read the changed files" };
  if (changedFiles.length === 0) return { skip: false, reason: "no changed files reported" };
  const siteFiles = changedFiles.filter((file) => !isNonSitePath(file) && !(devToolsOnly === true && PACKAGE_FILES.includes(file)));
  if (siteFiles.length) {
    const shown = siteFiles.slice(0, 5).join(", ");
    return { skip: false, reason: `${siteFiles.length} site file(s) changed: ${shown}${siteFiles.length > 5 ? ", ..." : ""}` };
  }
  return { skip: true, reason: `all ${changedFiles.length} changed file(s) are docs, tests, CI, tooling or development packages` };
}

export function readChangedFiles(cachedRef, commitRef) {
  try {
    // --no-renames lists both the old and the new path of a moved file.
    const output = execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", cachedRef, commitRef, "--"], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return output.split("\0").filter(Boolean);
  } catch {
    return null;
  }
}

function readPackages(ref) {
  try {
    const [manifest, lock] = PACKAGE_FILES.map((file) => JSON.parse(execFileSync("git", ["show", `${ref}:${file}`], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    })));
    return { manifest, lock };
  } catch {
    return null;
  }
}

// Reads the two commits Netlify provides and returns { skip, reason }.
export function decideFromEnvironment(env = process.env) {
  const cachedRef = env.CACHED_COMMIT_REF || "";
  const commitRef = env.COMMIT_REF || "";
  // git only runs once the two commits are known to be usable and different.
  const changedFiles = refProblem(cachedRef, commitRef) ? null : readChangedFiles(cachedRef, commitRef);
  const devToolsOnly = Boolean(changedFiles?.some((file) => PACKAGE_FILES.includes(file)))
    && onlyDevToolsChanged(readPackages(cachedRef), readPackages(commitRef));
  return decideBuild({ cachedRef, commitRef, changedFiles, devToolsOnly });
}
