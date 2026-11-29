'use strict';
// F026 Ask-question tool: pause the loop, show choices, resolve with the user answer.
const { id } = require('../core/util');

const pending = new Map();

function toolAsk(ctx, args = {}) {
  const question = String(args.question || '');
  if (!question) return { status: 'error', code: 'EEMPTY', detail: 'question is required' };
  const requestId = args.requestId || id('ask');
  const choices = Array.isArray(args.choices) ? args.choices : Array.isArray(args.options) ? args.options : [];
  const timeoutMs = Math.max(100, Number(args.timeoutMs || 120000));
  ctx.emit('ask:request', { requestId, question, choices, multi: Boolean(args.multiple) });

  if (args.autoAnswer !== undefined) {
    return { status: 'answered', requestId, question, answer: args.autoAnswer, choices };
  }

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      resolve({ status: 'timeout', requestId, question, answer: null, choices });
    }, timeoutMs);
    pending.set(requestId, { resolve, timer, question, choices });
  });
}

function answerQuestion(ctx, args = {}) {
  const request = pending.get(args.requestId);
  if (!request) return { status: 'error', code: 'ENOENT', detail: `No pending question ${args.requestId}` };
  clearTimeout(request.timer);
  pending.delete(args.requestId);
  ctx.emit('ask:answered', { requestId: args.requestId, answer: args.answer });
  request.resolve({ status: 'answered', requestId: args.requestId, question: request.question, answer: args.answer, choices: request.choices });
  return { status: 'ok', requestId: args.requestId, answer: args.answer };
}

function pendingQuestions() {
  return { status: 'ok', questions: [...pending.entries()].map(([requestId, r]) => ({ requestId, question: r.question, choices: r.choices })) };
}

module.exports = {
  id: 'F026',
  name: 'Ask-question tool',
  part: 1,
  description: 'Emits an option dialog and pauses the agent loop until the user answers.',
  functions: ['toolAsk'],
  actions: { toolAsk, answerQuestion, pendingQuestions },
  async selftest(ctx) {
    const promise = toolAsk(ctx, { question: 'Pick one', choices: ['a', 'b'], timeoutMs: 1000 });
    const pendingList = pendingQuestions();
    const requestId = pendingList.questions[0].requestId;
    answerQuestion(ctx, { requestId, answer: 'b' });
    const result = await promise;
    return { ok: pendingList.questions.length === 1 && result.status === 'answered' && result.answer === 'b', detail: `pending=${pendingList.questions.length} answer=${result.answer}` };
  },
};