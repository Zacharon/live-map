// The one command registry. Buttons and the agent both call run(), so they share code and limits.
const EFFECTS = new Set(['read', 'view', 'write']);
const NAME = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9-]*)+$/;
const TYPES = {
  string: value => typeof value === 'string',
  number: value => typeof value === 'number' && Number.isFinite(value),
  integer: value => Number.isInteger(value),
  boolean: value => typeof value === 'boolean',
  array: value => Array.isArray(value),
  object: value => value !== null && typeof value === 'object' && !Array.isArray(value),
};

// Small JSON Schema subset: type, enum, required, properties, items, minimum, maximum, maxLength, maxItems.
// Unknown properties are refused so a model cannot pass arguments a command would silently ignore.
export function checkInput(schema, value, path = 'input') {
  if (schema.type && !TYPES[schema.type]?.(value)) return [`${path} must be ${schema.type}`];
  const errors = [];
  if (schema.enum && !schema.enum.includes(value)) errors.push(`${path} must be one of ${schema.enum.join(', ')}`);
  if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path} must be at least ${schema.minimum}`);
  if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path} must be at most ${schema.maximum}`);
  if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${path} is too long`);
  if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${path} has too many items`);
  if (schema.type === 'array' && schema.items) value.forEach((item, index) => errors.push(...checkInput(schema.items, item, `${path}[${index}]`)));
  if (schema.type === 'object') {
    const properties = schema.properties || {};
    for (const key of schema.required || []) if (!Object.hasOwn(value, key)) errors.push(`${path}.${key} is required`);
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(properties, key)) errors.push(...checkInput(properties[key], item, `${path}.${key}`));
      else errors.push(`${path}.${key} is not recognised`);
    }
  }
  return errors;
}

export function createCommands() {
  const registry = new Map();
  return {
    register(command) {
      const { name, title, description, effect, run } = command;
      if (!NAME.test(name || '')) throw new Error(`Invalid command name: ${name}`);
      if (registry.has(name)) throw new Error(`Command already registered: ${name}`);
      if (!title || !description || !EFFECTS.has(effect) || typeof run !== 'function') throw new Error(`Incomplete command: ${name}`);
      const input = command.input || { type: 'object', properties: {} };
      if (input.type !== 'object') throw new Error(`Command input must be an object: ${name}`);
      registry.set(name, { name, title, description, effect, input, run });
      return () => registry.delete(name);
    },
    list: () => [...registry.values()].map(({ name, title, description, effect, input }) => ({ name, title, description, effect, input })),
    async run(name, input = {}, context = { actor: 'person' }) {
      const command = registry.get(name);
      if (!command) return { ok: false, error: `Unknown command: ${name}` };
      const errors = checkInput(command.input, input);
      if (errors.length) return { ok: false, error: errors.join('; ') };
      // An agent may look and navigate by itself. Saving or changing data needs the person's approval.
      if (command.effect === 'write' && context.actor !== 'person' && context.approved !== true) {
        return { ok: false, needsApproval: true, error: `${command.title} needs your approval` };
      }
      try {
        return { ok: true, result: await command.run(input, context) };
      } catch (error) {
        return { ok: false, error: error?.message || 'Command failed' };
      }
    },
  };
}
