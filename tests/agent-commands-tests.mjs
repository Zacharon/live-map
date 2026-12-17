import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommands } from '../src/agent/commands.js';

const command = overrides => ({ name: 'map.go', title: 'Go', description: 'Move the map', effect: 'view',
  input: { type: 'object', required: ['lat'], properties: { lat: { type: 'number', minimum: -90, maximum: 90 } } },
  run: ({ lat }) => lat, ...overrides });

test('a valid command runs and returns its result', async () => {
  const commands = createCommands();
  commands.register(command());
  assert.deepEqual(await commands.run('map.go', { lat: 4 }), { ok: true, result: 4 });
});

test('bad, missing and unknown arguments never reach the command', async () => {
  const commands = createCommands();
  let calls = 0;
  commands.register(command({ run: () => { calls += 1; } }));
  for (const input of [{}, { lat: 91 }, { lat: NaN }, { lat: '4' }, { lat: 4, extra: 1 }]) {
    assert.equal((await commands.run('map.go', input)).ok, false);
  }
  assert.equal(calls, 0);
});

test('an agent cannot write without approval, and a person can', async () => {
  const commands = createCommands();
  let writes = 0;
  commands.register(command({ name: 'notes.save', effect: 'write', run: () => { writes += 1; } }));
  const refused = await commands.run('notes.save', { lat: 1 }, { actor: 'agent' });
  assert.equal(refused.needsApproval, true);
  assert.equal(writes, 0);
  await commands.run('notes.save', { lat: 1 }, { actor: 'agent', approved: true });
  await commands.run('notes.save', { lat: 1 });
  assert.equal(writes, 2);
});

test('duplicate and incomplete commands are refused', () => {
  const commands = createCommands();
  commands.register(command());
  assert.throws(() => commands.register(command()), /already/);
  assert.throws(() => commands.register(command({ name: 'x' })), /name/);
  assert.throws(() => commands.register(command({ name: 'a.b', effect: 'delete' })), /Incomplete/);
});
