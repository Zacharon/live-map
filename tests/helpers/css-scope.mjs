import assert from 'node:assert/strict';

/** The selectors of a stylesheet that do not start with `scope`. Splits on top-level commas only; :is(a,b) stays whole. */
export function unscopedSelectors(css, scope) {
  const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(?<=^|[{}])\s*([^{}@]+)\{/g)];
  assert.ok(rules.length > 10, 'the stylesheet has rules to check');
  return rules.flatMap(([, selector]) => selector.split(/,(?![^(]*\))/)).map((part) => part.trim()).filter((part) => !scope.test(part));
}
