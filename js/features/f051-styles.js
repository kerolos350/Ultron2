'use strict';
// F051 Output styles: swap extra prompt text to change reply tone.
const STYLES = {
  concise: { label: 'Concise', prompt: 'Answer briefly. Prefer bullet points and code over prose.' },
  explanatory: { label: 'Explanatory', prompt: 'Explain the reasoning, trade-offs and alternatives before the final answer.' },
  formal: { label: 'Formal', prompt: 'Use precise professional language. Avoid contractions and slang.' },
  playful: { label: 'Playful', prompt: 'Be friendly and lightly playful while staying accurate.' },
  review: { label: 'Reviewer', prompt: 'Act as a strict code reviewer. Lead with blocking issues.' },
};

function listStyles(ctx) {
  const custom = ctx.store('styles').get('custom', {});
  return { status: 'ok', styles: { ...STYLES, ...custom }, active: ctx.settings().get('style', 'concise') };
}

function setStyle(ctx, args = {}) {
  const name = String(args.style || args.name || '');
  const styles = listStyles(ctx).styles;
  if (!styles[name]) return { status: 'error', code: 'ENOENT', detail: `Unknown style: ${name}` };
  ctx.settings().set('style', name);
  ctx.emit('style:changed', { style: name });
  return { status: 'ok', style: name, prompt: styles[name].prompt };
}

function getStyle(ctx) {
  const name = ctx.settings().get('style', 'concise');
  const styles = listStyles(ctx).styles;
  return { status: 'ok', style: name, ...(styles[name] || STYLES.concise) };
}

function addStyle(ctx, args = {}) {
  const name = String(args.name || '').trim();
  if (!name) return { status: 'error', code: 'EEMPTY', detail: 'name is required' };
  const custom = ctx.store('styles').get('custom', {});
  custom[name] = { label: args.label || name, prompt: String(args.prompt || '') };
  ctx.store('styles').set('custom', custom);
  return { status: 'ok', name, styles: Object.keys({ ...STYLES, ...custom }) };
}

function stylePrompt(ctx, args = {}) {
  const name = args.style || ctx.settings().get('style', 'concise');
  const styles = listStyles(ctx).styles;
  return { status: 'ok', style: name, prompt: (styles[name] || STYLES.concise).prompt };
}

module.exports = {
  id: 'F051',
  name: 'Output styles',
  part: 2,
  description: 'Named prompt snippets that change response tone, with custom styles.',
  functions: ['setStyle'],
  actions: { setStyle, getStyle, listStyles, addStyle, stylePrompt },
  async selftest(ctx) {
    const list = listStyles(ctx);
    const set = setStyle(ctx, { style: 'explanatory' });
    const got = getStyle(ctx);
    addStyle(ctx, { name: 'selftest', prompt: 'Be terse.' });
    const custom = listStyles(ctx).styles.selftest;
    ctx.store('styles').set('custom', {});
    setStyle(ctx, { style: 'concise' });
    return { ok: Object.keys(list.styles).length >= 5 && set.status === 'ok' && got.style === 'explanatory' && custom.prompt === 'Be terse.', detail: `styles=${Object.keys(list.styles).length} active=${got.style}` };
  },
};