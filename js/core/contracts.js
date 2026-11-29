'use strict';
/* Function-level manifests for every feature module.
 *
 * A feature declares its public entry points in `functions` and implements
 * them in `actions`. The checks here cover that contract for every function a
 * module exports — declared actions and internal helper exports alike — so a
 * self-check reports coverage per function instead of one row per feature.
 * Plain value exports (constant tables such as DEFAULTS or THEMES) are
 * recorded separately: they are exports, but not callable functions. */

function functionContracts(feature) {
  const declared = Array.isArray(feature.functions) ? feature.functions : [];
  const actions = feature.actions && typeof feature.actions === 'object' ? feature.actions : {};
  const exported = Object.keys(actions);
  const duplicates = [...new Set(declared.filter((name, index) => declared.indexOf(name) !== index))];
  const names = [...new Set([...declared, ...exported])].sort();

  const rows = [];
  const values = [];
  for (const name of names) {
    const isDeclared = declared.includes(name);
    const duplicate = duplicates.includes(name);
    const fn = actions[name];
    const callable = typeof fn === 'function';
    if (!callable && !isDeclared) {
      values.push({ id: `${feature.id}.${name}`, feature: feature.id, name, value: true, ok: true, detail: 'exported value (not a function)' });
      continue;
    }
    const arity = callable ? fn.length : 0;
    const ok = callable && !duplicate;
    let detail = `callable(${arity} args)`;
    if (duplicate) detail = 'declared more than once in functions';
    else if (!callable) detail = 'declared but missing from actions';
    else if (!isDeclared) detail = `helper export · callable(${arity} args)`;
    rows.push({
      id: `${feature.id}.${name}`,
      feature: feature.id,
      name,
      declared: isDeclared,
      helper: !isDeclared,
      callable,
      duplicate,
      arity,
      ok,
      detail,
    });
  }

  return {
    id: feature.id,
    rows,
    values,
    declared: declared.length,
    exported: exported.length,
    helpers: rows.filter((row) => row.helper).length,
    duplicates,
    passed: rows.filter((row) => row.ok).length,
  };
}

function summarizeFunctions(features) {
  const perFeature = [...features].map(functionContracts);
  const rows = perFeature.flatMap((entry) => entry.rows);
  const values = perFeature.flatMap((entry) => entry.values);
  const failed = rows.filter((row) => !row.ok);
  return {
    total: rows.length,
    passed: rows.length - failed.length,
    failed: failed.length,
    declared: perFeature.reduce((sum, entry) => sum + entry.declared, 0),
    exported: perFeature.reduce((sum, entry) => sum + entry.exported, 0),
    helpers: perFeature.reduce((sum, entry) => sum + entry.helpers, 0),
    values: values.length,
    duplicates: perFeature.reduce((sum, entry) => sum + entry.duplicates.length, 0),
    features: perFeature.length,
    perFeature,
    rows,
    failures: failed,
    ok: failed.length === 0,
  };
}

module.exports = { functionContracts, summarizeFunctions };
