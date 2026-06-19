const RATE = Number(process.env.RATE_LIMIT_PER_MIN || 5);
const WINDOW_MS = 60_000;
const buckets = new Map();

/**
 * Checks and consumes a rate limit token using a Sliding Window Log.
 * @param {string} userId
 * @param {number} nowMs
 * @returns {{ok: boolean, remaining: number, resetMs: number}}
 */
export function checkAndConsume(userId, nowMs = Date.now()) {
  const wStart = nowMs - WINDOW_MS;

  if (!buckets.has(userId)) {
    buckets.set(userId, []);
  }

  const timestamps = buckets.get(userId);

  // Evict timestamps that have fallen out of the sliding window
  while (timestamps.length > 0 && timestamps[0] <= wStart) {
    timestamps.shift();
  }

  if (timestamps.length < RATE) {
    timestamps.push(nowMs);
    const remaining = RATE - timestamps.length;
    const resetMs =
      timestamps.length > 0 ? timestamps[0] + WINDOW_MS : nowMs + WINDOW_MS;
    return { ok: true, remaining, resetMs };
  } else {
    const remaining = 0;
    const resetMs = timestamps[0] + WINDOW_MS;
    return { ok: false, remaining, resetMs };
  }
}
