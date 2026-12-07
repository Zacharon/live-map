#!/usr/bin/env node
// Netlify `ignore` command (netlify.toml [build] ignore). Netlify runs it with
// Node.js 18 before a build. Exit 0 stops the build; exit 1 lets it run.
// https://docs.netlify.com/build/configure-builds/ignore-builds/
//
// The exit code is 1 (build) from the first line on, and changes to 0 only after
// the rules have positively decided to skip. A crash or a missing file builds.
process.exitCode = 1;

try {
  const { decideFromEnvironment } = await import("./lib/netlify-ignore-rules.mjs");
  const decision = decideFromEnvironment(process.env);
  console.log(`netlify-ignore: ${decision.skip === true ? "skipping build" : "building"} (${decision.reason})`);
  if (decision.skip === true) process.exitCode = 0;
} catch (error) {
  process.exitCode = 1;
  console.log(`netlify-ignore: building (check failed: ${error?.message || error})`);
}
