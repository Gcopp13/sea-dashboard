// ---------------------------------------------------------------------------
// fetchWithRetry — one transient blip shouldn't cost a day of notifications.
//
// Added 2026-12-01 after morning-reminder died on a single Supabase 500
// ("Internal server error.") at 11:01 UTC. The database was answering in ~11s
// instead of its usual ~2s — a brief wobble, nothing structural. The function
// gave up on the first failure and sent nothing; only Netlify's own at-least-
// once retry, 11 seconds later, saved that morning's pushes.
//
// Retries on a network throw or a 5xx / 408 / 429 response. A 4xx is NOT
// retried: a bad key or a renamed column fails identically every time, and
// hammering it just delays the alert.
//
// Never throws: callers get a Response (ok or not) exactly as with fetch(),
// so existing `if (!res.ok)` handling keeps working untouched. When every
// attempt fails on a network error, the last error is re-thrown so the caller's
// own try/catch still sees it.
//
//   const { fetchWithRetry } = require('./_lib/fetch-retry');
//   const res = await fetchWithRetry(url, { headers }, { label: 'morning-reminder' });
//
const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function fetchWithRetry(url, options = {}, config = {}) {
  const attempts = Math.max(1, config.attempts || 3);
  const baseDelayMs = config.baseDelayMs || 500;   // 500ms, then 1000ms
  const label = config.label || 'fetch';
  let lastError = null;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(url, options);
      if (res.ok || !RETRYABLE_STATUS.has(res.status) || attempt === attempts) {
        if (!res.ok && attempt > 1) {
          console.warn(`[${label}] still failing after ${attempt} attempts (status ${res.status})`);
        } else if (res.ok && attempt > 1) {
          console.log(`[${label}] recovered on attempt ${attempt}`);
        }
        return res;
      }
      console.warn(`[${label}] attempt ${attempt}/${attempts} got status ${res.status}, retrying`);
    } catch (err) {
      lastError = err;
      if (attempt === attempts) {
        console.error(`[${label}] attempt ${attempt}/${attempts} threw, giving up:`, err && err.message);
        throw err;
      }
      console.warn(`[${label}] attempt ${attempt}/${attempts} threw (${err && err.message}), retrying`);
    }
    await sleep(baseDelayMs * attempt);
  }

  // Unreachable in practice — the loop returns or throws — but keeps the
  // contract explicit if attempts is ever misconfigured.
  if (lastError) throw lastError;
  throw new Error(`[${label}] exhausted retries`);
}

module.exports = { fetchWithRetry };
