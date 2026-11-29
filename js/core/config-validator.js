'use strict';
/* Ultron — config validation.
 *
 * Validates settings.json against a typed schema. Company deployments can
 * extend the schema with their own required fields. Validation runs at boot
 * and whenever settings are saved, so a bad value never silently breaks the app.
 *
 * Schema entries:
 *   { type: 'string'|'number'|'boolean'|'object'|'array',
 *     required: bool,
 *     default: any,
 *     min/max: for numbers,
 *     enum: array of allowed values,
 *     pattern: regex for strings,
 *     validate: custom (value) => { ok, detail } }
 */
const TYPES = ['string', 'number', 'boolean', 'object', 'array'];

function createConfigValidator(schema = {}) {
  const errors = new Map();

  function validate(value) {
    errors.clear();
    // The schema itself is a flat map of property names to schemas. Treat it
    // as an object node whose properties are the schema entries.
    const schemaNode = { type: 'object', properties: schema };
    walk(value, schemaNode, '');
    return { ok: errors.size === 0, errors: [...errors.entries()] };
  }

  function walk(value, node, path) {
    if (typeof node !== 'object' || Array.isArray(node)) return;

    const { type, required, default: def, min, max, enum: allowed, pattern, validate } = node;

    // Missing value
    if (value === undefined || value === null) {
      if (required) {
        errors.set(path, `required field is missing`);
        return;
      }
      if (def !== undefined) return; // has a default, nothing to validate
      return;
    }

    // Type check
    if (type) {
      const jsType = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
      if (type === 'object' && jsType !== 'object') {
        errors.set(path, `expected object, got ${jsType}`);
        return;
      }
      if (type !== 'object' && jsType !== type) {
        errors.set(path, `expected ${type}, got ${jsType}`);
        return;
      }
    }

    // Number constraints
    if (type === 'number' && typeof value === 'number') {
      if (min !== undefined && value < min) errors.set(path, `must be >= ${min}`);
      if (max !== undefined && value > max) errors.set(path, `must be <= ${max}`);
    }

    // Enum
    if (allowed && Array.isArray(allowed) && !allowed.includes(value)) {
      errors.set(path, `must be one of: ${allowed.join(', ')}`);
    }

    // Pattern
    if (pattern && typeof value === 'string') {
      const re = pattern instanceof RegExp ? pattern : new RegExp(pattern);
      if (!re.test(value)) errors.set(path, `does not match pattern ${pattern}`);
    }

    // Custom validator
    if (validate && typeof validate === 'function') {
      try {
        const result = validate(value);
        if (result === false || (result && result.ok === false)) {
          errors.set(path, result && result.detail ? result.detail : 'validation failed');
        }
      } catch (error) {
        errors.set(path, `validator threw: ${error.message}`);
      }
    }

    // Recurse into object properties
    if (type === 'object' && typeof value === 'object' && !Array.isArray(value)) {
      // Schema can be flat (the schema object itself maps property names to
      // schemas, like BASE_SCHEMA) or nested (node.properties holds them).
      const props = node.properties || node;
      for (const [key, propSchema] of Object.entries(props)) {
        // Skip schema-level keywords when recursing a flat schema
        if (['type', 'required', 'default', 'min', 'max', 'enum', 'pattern', 'validate', 'items', 'properties'].includes(key)) continue;
        walk(value[key], propSchema, path ? `${path}.${key}` : key);
      }
    }

    // Recurse into array items
    if (type === 'array' && Array.isArray(value)) {
      const itemSchema = node.items;
      if (itemSchema) {
        value.forEach((item, i) => walk(item, itemSchema, `${path}[${i}]`));
      }
    }
  }

  function defaults() {
    const out = {};
    for (const [key, node] of Object.entries(schema)) {
      if (node && node.default !== undefined) out[key] = node.default;
    }
    return out;
  }

  function mergeWithDefaults(value) {
    const result = { ...value };
    for (const [key, node] of Object.entries(schema)) {
      if (node && node.default !== undefined && result[key] === undefined) {
        result[key] = node.default;
      }
    }
    return result;
  }

  return {
    validate,
    defaults,
    mergeWithDefaults,
    errorCount: () => errors.size,
  };
}

/* Base schema for Ultron settings. Companies extend this with their own fields. */
const BASE_SCHEMA = {
  language: { type: 'string', default: 'en', enum: ['en', 'ar', 'de', 'es', 'fr', 'ja', 'ko', 'zh'] },
  mode: { type: 'string', default: 'bypass', enum: ['ask', 'accept-edits', 'plan', 'bypass', 'auto'] },
  agent: { type: 'string', default: 'plan', enum: ['plan', 'build'] },
  model: { type: 'string', default: 'ultron-local' },
  defaultFolder: { type: 'string', default: '' },
  defaultFolderVersion: { type: 'number', default: 0, min: 0 },
  theme: { type: 'string', default: 'dark' },
  designSystem: { type: 'string', default: '' },
  extendedThinking: { type: 'boolean', default: true },
  webSearchEnabled: { type: 'boolean', default: true },
  memoryEnabled: { type: 'boolean', default: true },
  toastsEnabled: { type: 'boolean', default: true },
  sandboxLevel: { type: 'string', default: 'workspace', enum: ['read-only', 'workspace', 'full'] },
  maxLogFiles: { type: 'number', default: 5, min: 1, max: 50 },
  updaterFeedUrl: { type: 'string', default: 'https://example.com/ultron/updates.json', pattern: '^https?://' },
  healthCheckPort: { type: 'number', default: 4770, min: 1024, max: 65535 },
  healthCheckEnabled: { type: 'boolean', default: false },
};

module.exports = { createConfigValidator, BASE_SCHEMA, TYPES };
