'use strict';
/* Ultron — rate limiter.
 *
 * Token-bucket rate limiter for provider API calls. Prevents a misbehaving
 * agent loop from exhausting rate limits or running up costs. Each provider
 * gets its own bucket; the limit is requests per minute.
 *
 * Company deployments can tune limits per provider to match their account
 * tier and budget.
 */
function createRateLimiter(options = {}) {
  const defaultRpm = Number(options.defaultRpm || 60);
  const burst = Number(options.burst || 10);
  const buckets = new Map();

  function bucketFor(provider) {
    let b = buckets.get(provider);
    if (!b) {
      b = { tokens: burst, last: Date.now(), rpm: defaultRpm };
      buckets.set(provider, b);
    }
    return b;
  }

  function setRpm(provider, rpm) {
    const b = bucketFor(provider);
    b.rpm = Number(rpm) || defaultRpm;
  }

  function check(provider) {
    const b = bucketFor(provider);
    const now = Date.now();
    // Refill tokens based on elapsed time
    const elapsed = now - b.last;
    b.last = now;
    b.tokens += (elapsed / 60000) * b.rpm;
    if (b.tokens > burst) b.tokens = burst;

    if (b.tokens >= 1) {
      b.tokens -= 1;
      return { allowed: true, remaining: Math.floor(b.tokens), resetInMs: 0 };
    }
    // No tokens: calculate when the next token will be available
    const needed = 1 - b.tokens;
    const msPerToken = 60000 / b.rpm;
    const resetInMs = Math.ceil(needed * msPerToken);
    return { allowed: false, remaining: 0, resetInMs, retryAfterMs: resetInMs };
  }

  function snapshot() {
    const out = {};
    for (const [provider, b] of buckets.entries()) {
      out[provider] = { tokens: Math.round(b.tokens * 100) / 100, rpm: b.rpm };
    }
    return out;
  }

  return {
    check,
    setRpm,
    snapshot,
  };
}

module.exports = { createRateLimiter };
