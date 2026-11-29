'use strict';
// F035 Piped input: join stdin to the prompt, with size limits and line handling.
function readStdin(ctx, args = {}) {
  if (typeof args.input === 'string') {
    return { status: 'ok', text: args.input, bytes: Buffer.byteLength(args.input), lines: args.input.split('\n').length };
  }
  const stream = args.stream || process.stdin;
  if (!stream || typeof stream.on !== 'function') return Promise.resolve({ status: 'ok', text: '', bytes: 0, lines: 0 });
  return new Promise((resolve) => {
    let data = '';
    let settled = false;
    const maxBytes = Number(args.maxBytes || 2 * 1024 * 1024);
    const finish = (truncated) => {
      if (settled) return;
      settled = true;
      resolve({ status: 'ok', text: data, bytes: Buffer.byteLength(data), lines: data ? data.split('\n').length : 0, truncated: Boolean(truncated) });
    };
    stream.setEncoding && stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      data += chunk;
      if (Buffer.byteLength(data) > maxBytes) {
        data = data.slice(0, maxBytes);
        // destroy() emits 'close', not 'end', so resolve here as well.
        if (stream.destroy) stream.destroy();
        finish(true);
      }
    });
    stream.on('end', () => finish(false));
    stream.on('close', () => finish(false));
    stream.on('error', () => finish(false));
  });
}

function combinePrompt(ctx, args = {}) {
  const stdin = String(args.stdin || '').trimEnd();
  const prompt = String(args.prompt || '');
  if (!stdin) return { status: 'ok', prompt, piped: false };
  const combined = prompt ? `${prompt}\n\n<stdin>\n${stdin}\n</stdin>` : stdin;
  return { status: 'ok', prompt: combined, piped: true, stdinBytes: Buffer.byteLength(stdin) };
}

module.exports = {
  id: 'F035',
  name: 'Piped input',
  part: 1,
  description: 'Reads stdin and joins it to the prompt for `cat file | ultron -p ...` workflows.',
  functions: ['readStdin'],
  actions: { readStdin, combinePrompt },
  async selftest(ctx) {
    const { Readable } = require('stream');
    const stream = Readable.from(['line1\nline2\nline3\n']);
    const read = await readStdin(ctx, { stream });
    const combined = combinePrompt(ctx, { stdin: 'piped text', prompt: 'explain' });
    return { ok: read.lines >= 3 && read.text.includes('line3') && combined.prompt.includes('<stdin>') && combined.piped, detail: `lines=${read.lines} bytes=${read.bytes} piped=${combined.piped}` };
  },
};