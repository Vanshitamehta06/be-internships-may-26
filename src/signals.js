import { insertSignal, getByIdemKey, listSignals } from "./db.js";
import { checkAndConsume } from "./rateLimit.js";

function nowMs() {
  return Date.now();
}

/**
 * Asynchronous wrapper to handle transient DB errors with exponential backoff and jitter.
 */
async function withRetry(fn, retries = 4, initialDelayMs = 50) {
  for (let i = 0; i < retries; i++) {
    try {
      return fn();
    } catch (err) {
      const isTransient =
        err.code === "SQLITE_BUSY" || err.message === "simulated_db_failure";

      // If it's not a transient error, or we exhausted retries, escalate immediately
      if (!isTransient || i === retries - 1) {
        throw err;
      }

      // Exponential backoff with full jitter
      const jitter = Math.random() * 30;
      const delay = initialDelayMs * Math.pow(2, i) + jitter;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

export async function postSignal(req, reply) {
  const idem = req.headers["idempotency-key"] || null;
  const { userId, type, payload } = req.body || {};

  if (!userId || !type || typeof payload === "undefined") {
    return reply.code(400).send({ error: "invalid_body" });
  }

  // 1. Rate Limiting Check
  const { ok, remaining, resetMs } = checkAndConsume(userId, nowMs());
  if (!ok) {
    return reply.code(429).send({ error: "rate_limited", remaining, resetMs });
  }

  // 2. Pre-emptive Idempotency Check (Optimistic optimization)
  if (idem) {
    try {
      const existing = await withRetry(() => getByIdemKey(idem));
      if (existing) return existing;
    } catch (e) {
      // Fall through to try writing if reading fails transiently
    }
  }

  // 3. Insert Entry with Race Condition protection
  try {
    const t = nowMs();
    const info = await withRetry(() =>
      insertSignal(userId, type, payload, idem, t),
    );
    return {
      id: info.lastInsertRowid,
      userId,
      type,
      payload: String(payload),
      idempotencyKey: idem,
      createdAt: t,
    };
  } catch (e) {
    // Catch unique constraint violations resulting from parallel race conditions
    const isUniqueViolation =
      e.code === "SQLITE_CONSTRAINT" ||
      e.code === "SQLITE_CONSTRAINT_UNIQUE" ||
      e.message?.includes("UNIQUE");

    if (idem && isUniqueViolation) {
      try {
        const existing = await withRetry(() => getByIdemKey(idem));
        if (existing) return existing;
      } catch (retryErr) {
        req.log.error({ err: retryErr, ctx: "fetchAfterConflict" });
      }
    }

    req.log.error({ err: e, ctx: "insertSignal" });
    return reply.code(503).send({ error: "db_unavailable" });
  }
}

export async function getSignals(req, reply) {
  const { userId, limit = 20 } = req.query || {};
  if (!userId) return reply.code(400).send({ error: "missing_userId" });

  const lim = Math.min(Number(limit) || 20, 100);
  try {
    const rows = await withRetry(() => listSignals(userId, lim));
    return { items: rows };
  } catch (e) {
    req.log.error({ err: e, ctx: "listSignals" });
    return reply.code(503).send({ error: "db_unavailable" });
  }
}
