'use strict';
/* Ultron — circuit breaker.
 *
 * Wraps provider calls so a repeatedly failing endpoint is quickly tripped:
 * after `failureThreshold` failures within `windowMs`, the breaker opens and
 * calls fail fast for `coolDownMs` before trying again (half-open).
 *
 * This prevents a dead provider from blocking every turn while the user waits
 * for timeouts. Company deployments can tune thresholds per provider.
 */
function createCircuitBreaker(options = {}) {
  const failureThreshold = Number(options.failureThreshold || 5);
  const windowMs = Number(options.windowMs || 60 * 1000);
  const coolDownMs = Number(options.coolDownMs || 30 * 1000);

  let failures = []; // timestamps within window
  let state = 'closed'; // closed | open | halfOpen
  let lastFailure = 0;

  function now() { return Date.now(); }

  function prune() {
    const cutoff = now() - windowMs;
    failures = failures.filter((t) => t > cutoff);
  }

  function recordSuccess() {
    failures = [];
    state = 'closed';
  }

  function recordFailure() {
    lastFailure = now();
    failures.push(lastFailure);
    prune();
    if (state === 'halfOpen') {
      state = 'open';
    } else if (failures.length >= failureThreshold) {
      state = 'open';
    }
  }

  function isOpen() {
    prune();
    if (state === 'open') {
      if (now() - lastFailure >= coolDownMs) {
        state = 'halfOpen';
        return false;
      }
      return true;
    }
    return false;
  }

  /* Runs `fn` if the breaker allows it. If open, fails fast with a
   * { status: 'error', code: 'ECIRCUIT' } result instead of calling fn. */
  async function run(fn) {
    if (isOpen()) {
      return {
        status: 'error',
        code: 'ECIRCUIT',
        detail: 'Circuit breaker is open — provider is failing repeatedly',
        state,
        retryAfterMs: Math.max(0, coolDownMs - (now() - lastFailure)),
      };
    }
    try {
      const result = await fn();
      recordSuccess();
      return result;
    } catch (error) {
      recordFailure();
      throw error;
    }
  }

  function snapshot() {
    prune();
    return {
      state,
      failures: failures.length,
      threshold: failureThreshold,
      windowMs,
      coolDownMs,
      lastFailure,
      retryAfterMs: state === 'open' ? Math.max(0, coolDownMs - (now() - lastFailure)) : 0,
    };
  }

  function reset() {
    failures = [];
    state = 'closed';
    lastFailure = 0;
  }

  return {
    run,
    isOpen: () => isOpen(),
    snapshot,
    reset,
    recordFailure,
    recordSuccess,
  };
}

module.exports = { createCircuitBreaker };
