// Headless Chromium/Edge over the DevTools protocol, for golden-path browser tests.
// Launches its own browser with a throwaway profile, and stops only that child.
// Requires Node 22+ (global WebSocket).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const CANDIDATES = [
  process.env.GOLDEN_BROWSER,
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];

const pause = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** @param {() => boolean} ready @param {number} ms @param {string} what */
async function until(ready, ms, what) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (ready()) return;
  throw Error(`Timed out waiting for ${what}`);
}

/**
 * @typedef {object} Page
 * @property {(expression: string) => Promise<unknown>} evaluate
 * @property {(expression: string, ms?: number) => Promise<void>} waitFor Polls a JS expression until truthy.
 * @property {(url: string) => Promise<void>} go Navigates and waits for the app's ready flag.
 * @property {(selector: string) => Promise<void>} click Real mouse click on a visible element.
 * @property {(width: number, height: number, mobile?: boolean) => Promise<void>} size
 * @property {(source: string) => Promise<void>} addInitScript Runs before page scripts on every navigation.
 * @property {(text: string) => Promise<void>} type Inserts text into the focused element.
 * @property {(key: "Enter" | "Escape" | "Tab" | "ArrowDown" | "ArrowUp") => Promise<void>} press
 * @property {string[]} errors Uncaught page exceptions.
 * @property {() => Promise<void>} close
 */

/** @param {string} url */
async function connect(url) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.close();
      reject(Error("Timed out opening DevTools WebSocket"));
    }, 5_000);
    socket.onopen = () => { clearTimeout(timer); resolve(undefined); };
    socket.onerror = () => { clearTimeout(timer); reject(Error("DevTools WebSocket failed")); };
  });
  return socket;
}

const PROFILE_PREFIX = "live-map-golden-";
const STILL_HELD = ["EPERM", "EBUSY", "ENOTEMPTY"];

/**
 * Deletes a throwaway browser profile. A busy Windows machine holds a stopped browser's files for up to
 * half a minute, even after a forced stop. That says nothing about the page under test, so the folder
 * stays and removeOldProfiles takes it later. Any other error still fails the run.
 * @param {string} folder @param {typeof rm} [remove]
 */
export async function removeProfile(folder, remove = rm) {
  try {
    await remove(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (error) {
    if (!STILL_HELD.includes(/** @type {NodeJS.ErrnoException} */ (error).code ?? "")) throw error;
  }
}

/**
 * Deletes profiles that earlier runs had to leave, a few per start so that no test waits long for it.
 * After an hour no run still uses one.
 * @param {string} [root] @param {number} [now]
 */
export async function removeOldProfiles(root = os.tmpdir(), now = Date.now()) {
  const folders = (await readdir(root)).filter((name) => name.startsWith(PROFILE_PREFIX)).map((name) => path.join(root, name));
  // Another run may delete one at any moment, so a folder that is gone or held is simply passed over.
  const ages = await Promise.all(folders.map((folder) => stat(folder).then((info) => now - info.mtimeMs, () => 0)));
  let left = 5;
  for (const folder of folders.filter((_, index) => ages[index] > 3_600_000)) {
    if (left && await rm(folder, { recursive: true, force: true }).then(() => true, () => false)) left -= 1;
  }
}

/** @returns {Promise<Page>} */
export async function launch() {
  const executable = CANDIDATES.find((candidate) => candidate && existsSync(candidate));
  if (!executable) throw Error("No Chromium/Edge found. Set GOLDEN_BROWSER to its path.");
  await removeOldProfiles();
  const profile = mkdtempSync(path.join(os.tmpdir(), PROFILE_PREFIX));
  const child = spawn(executable, [
    "--headless=new", `--user-data-dir=${profile}`, "--remote-debugging-port=0",
    "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost",
    "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--no-sandbox", "--window-size=1280,900", "about:blank",
  ], { stdio: "ignore" });
  let launchError;
  child.once("error", (error) => { launchError = error; });
  try {
    const portFile = path.join(profile, "DevToolsActivePort");
    await until(() => {
      if (launchError) throw launchError;
      if (child.exitCode !== null) throw Error(`Browser exited before DevTools started (${child.exitCode})`);
      return existsSync(portFile) && readFileSync(portFile, "utf8").includes("\n");
    }, 20_000, "browser start");
    const port = readFileSync(portFile, "utf8").split("\n")[0];
    /** @type {{ type: string, webSocketDebuggerUrl: string }[]} */
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(5_000) })).json();
    const page = targets.find((target) => target.type === "page");
    if (!page) throw Error("No page target");

    const ws = await connect(page.webSocketDebuggerUrl);
    let nextId = 0;
    /** @type {Map<number, { resolve: (v: any) => void, reject: (e: Error) => void }>} */
    const pending = new Map();
    /** @type {string[]} */
    const errors = [];
    ws.onmessage = (message) => {
      const data = JSON.parse(String(message.data));
      const waiter = data.id ? pending.get(data.id) : undefined;
      if (waiter) {
        pending.delete(data.id);
        if (data.error) waiter.reject(Error(data.error.message));
        else waiter.resolve(data.result);
      }
      if (data.method === "Runtime.exceptionThrown") {
        const details = data.params.exceptionDetails;
        errors.push(details.exception?.description ?? details.text);
      }
    };
    /** @param {string} method @param {object} [params] */
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++nextId;
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(Error(`DevTools command timed out: ${method}`));
      }, 10_000);
      pending.set(id, {
        resolve: (value) => { clearTimeout(timeout); resolve(value); },
        reject: (error) => { clearTimeout(timeout); reject(error); },
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
    await send("Page.enable");
    await send("Runtime.enable");

    /** @param {string} expression */
    const evaluate = async (expression) => {
      /** @type {any} */
      const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      return result.result?.value;
    };
    /** @param {string} expression @param {number} [ms] */
    const waitFor = async (expression, ms = 15_000) => {
      for (const end = Date.now() + ms; Date.now() < end; await pause(100)) {
        try { if (await evaluate(expression)) return; } catch { /* page navigating */ }
      }
      throw Error(`Timed out waiting for: ${expression}`);
    };

    return {
      evaluate,
      waitFor,
      errors,
      go: async (url) => {
        await send("Page.navigate", { url });
        await waitFor("document.readyState === 'complete' && document.body?.dataset.liveMapReady === '1'", 30_000);
      },
      /** @param {string} selector @param {number} [hold] how long the button stays down, for a slow click */
      click: async (selector, hold = 0) => {
        const box = /** @type {{ x: number, y: number }} */ (await evaluate(`(() => {
          const element = document.querySelector(${JSON.stringify(selector)});
          if (!element) throw Error("Missing: ${selector.replaceAll('"', "'")}");
          element.scrollIntoView({ block: "center", inline: "center" });
          const rect = element.getBoundingClientRect();
          if (!rect.width || !rect.height) throw Error("Not visible: ${selector.replaceAll('"', "'")}");
          const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
          // A real user can only click what is on top at that point.
          const hit = document.elementFromPoint(point.x, point.y);
          if (!hit || !(hit === element || element.contains(hit))) {
            const what = hit ? hit.tagName.toLowerCase() + (hit.id ? "#" + hit.id : "") + (typeof hit.className === "string" && hit.className ? "." + hit.className.split(" ")[0] : "") : "nothing (outside the viewport)";
            throw Error("Not clickable: ${selector.replaceAll('"', "'")} is covered by " + what);
          }
          return point;
        })()`));
        await send("Input.dispatchMouseEvent", { type: "mousePressed", ...box, button: "left", clickCount: 1 });
        if (hold) await pause(hold);
        await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...box, button: "left", clickCount: 1 });
        await pause(200);
      },
      addInitScript: async (source) => { await send("Page.addScriptToEvaluateOnNewDocument", { source }); },
      type: async (text) => { await send("Input.insertText", { text }); await pause(150); },
      press: async (key) => {
        const codes = { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowUp: 38 };
        const base = { key, code: key, windowsVirtualKeyCode: codes[key], ...(key === "Enter" ? { text: String.fromCharCode(13) } : {}) };
        await send("Input.dispatchKeyEvent", { type: "keyDown", ...base });
        await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
        await pause(150);
      },
      size: async (width, height, mobile = false) => {
        await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
        await pause(300);
      },
      close: async () => {
        const exited = new Promise((resolve) => child.once("exit", resolve));
        try {
          if (child.exitCode === null) {
            // Send the close command to the browser itself, then release both sockets.
            const version = await (await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(5_000) })).json();
            const browser = await connect(version.webSocketDebuggerUrl);
            browser.send(JSON.stringify({ id: 1, method: "Browser.close" }));
            await Promise.race([exited, pause(2_000)]);
            browser.close();
          }
        } finally {
          ws.close();
          if (child.exitCode === null) child.kill();
          await removeProfile(profile);
        }
      },
    };
  } catch (error) {
    child.kill();
    await removeProfile(profile).catch(() => {}); // The start error is the one to report.
    throw error;
  }
}
