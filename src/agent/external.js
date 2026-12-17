// window.liveMap: the same command registry for agents outside this page's code (browser agents,
// extensions, automation). Every call runs with actor 'agent'. Reads and view changes run directly.
// A write is never approved here: it waits for the person in the agent dock, if one is mounted,
// and is refused otherwise. Scripts running in the page can still press buttons, so this is a
// supervision boundary for well-behaved agents, not a security boundary against page scripts.
import { cleanText } from './untrusted.js';

export function installExternalInterface(target, commands, { requestApproval } = {}) {
  if (!target || target.liveMap) return () => {};
  const api = Object.freeze({
    version: 1,
    commands: Object.freeze({
      list: () => commands.list().map(item => ({ ...item, input: JSON.parse(JSON.stringify(item.input)) })),
      async run(name, input = {}) {
        const meta = commands.list().find(item => item.name === name);
        const outcome = await commands.run(String(name), input, { actor: 'agent' });
        if (!outcome.needsApproval || !meta || typeof requestApproval !== 'function') return outcome;
        const approved = await requestApproval({ name: meta.name, title: meta.title, effect: meta.effect, input, from: 'external agent' });
        if (approved !== true) return { ok: false, error: `${cleanText(meta.title, 80)} was denied by the person` };
        return commands.run(meta.name, input, { actor: 'agent', approved: true });
      },
    }),
  });
  Object.defineProperty(target, 'liveMap', { value: api, configurable: true, enumerable: false, writable: false });
  return () => { if (target.liveMap === api) delete target.liveMap; };
}
