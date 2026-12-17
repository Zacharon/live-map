// Builds a small form description from a command's JSON Schema, and reads the values back.
// Supports the schema subset the command registry checks: string, number, integer, boolean, enum,
// array and object (the last two as JSON text). Pure functions: the palette draws the controls.

const humanise = (name) => name.replace(/[-_.]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

/** One field description per property, required ones first. */
export function fieldsFromSchema(schema = {}) {
  const required = new Set(schema.required || []);
  const fields = Object.entries(schema.properties || {}).map(([name, spec]) => {
    const kind = spec.enum ? 'enum' : ['string', 'number', 'integer', 'boolean'].includes(spec.type) ? spec.type : 'json';
    return {
      name,
      label: spec.title || humanise(name),
      kind,
      required: required.has(name),
      options: spec.enum ? [...spec.enum] : null,
      min: spec.minimum ?? null,
      max: spec.maximum ?? null,
      maxLength: spec.maxLength ?? null,
      hint: spec.description || (kind === 'json' ? (spec.type === 'array' ? 'JSON list, for example [1, 2]' : 'JSON object') : ''),
    };
  });
  return fields.sort((a, b) => Number(b.required) - Number(a.required));
}

/**
 * Reads raw control values ({ name: string | boolean }) into command input.
 * Empty optional fields are left out. Returns { input, errors } where errors maps a field name to a message.
 */
export function readForm(fields, raw) {
  const input = {};
  const errors = {};
  for (const field of fields) {
    const value = raw[field.name];
    if (field.kind === 'boolean') {
      if (value === true || field.required) input[field.name] = value === true;
      continue;
    }
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text) {
      if (field.required) errors[field.name] = `${field.label} is required.`;
      continue;
    }
    if (field.kind === 'number' || field.kind === 'integer') {
      const number = Number(text);
      if (!Number.isFinite(number) || (field.kind === 'integer' && !Number.isInteger(number))) errors[field.name] = `${field.label} must be ${field.kind === 'integer' ? 'a whole number' : 'a number'}.`;
      else input[field.name] = number;
    } else if (field.kind === 'json') {
      try { input[field.name] = JSON.parse(text); } catch { errors[field.name] = `${field.label} must be valid JSON.`; }
    } else if (field.kind === 'enum') {
      const match = field.options.find((option) => String(option) === text);
      if (match === undefined) errors[field.name] = `${field.label} must be one of ${field.options.join(', ')}.`;
      else input[field.name] = match;
    } else input[field.name] = text;
  }
  return { input, errors };
}
