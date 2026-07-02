import { insertSignal, getByIdemKey, listSignals } from './db.js';
import { checkAndConsume } from './rateLimit.js';

export async function postSignal(req, reply) {
  const idem = req.headers['idempotency-key'] || null;
  const { userId, type, payload } = req.body || {};
  if (!userId || !type || typeof payload === 'undefined') {
    return reply.code(400).send({ error: 'invalid_body' });
  }

  // 1. Rate Limiting Check
  const { ok, remaining, resetMs } = checkAndConsume(userId, Date.now());
  if (!ok) {
    return reply.code(429).send({ error: 'rate_limited', remaining, resetMs });
  }

  // 2. Atomic Write with Transient Retry/Backoff (Handles DB_FAIL_RATE)
  let attempts = 0;
  const maxAttempts = 3;
  let baseDelay = 50; // ms

  while (attempts < maxAttempts) {
    try {
      attempts++;
      const t = Date.now();
      const info = insertSignal(userId, type, payload, idem, t);
      
      return { 
        id: info.lastInsertRowid, 
        userId, 
        type, 
        payload: String(payload), 
        idempotencyKey: idem, 
        createdAt: t 
      };
    } catch (e) {
      // Handle Unique Constraint Violation (Someone already inserted this key!)
      if (idem && (e.code === 'SQLITE_CONSTRAINT' || e.message.includes('UNIQUE'))) {
        return getByIdemKey(idem);
      }

      // Handle Transient DB Failures (SQLITE_BUSY / simulated_db_failure)
      if (e.code === 'SQLITE_BUSY' || e.message === 'simulated_db_failure') {
        if (attempts >= maxAttempts) break;
        // Exponential backoff with randomized jitter
        const jitter = Math.random() * 30;
        const delay = baseDelay * Math.pow(2, attempts) + jitter;
        await new Promise(resolve => setTimeout(resolve, delay));
        continue;
      }

      // Re-throw any unexpected fatal developer bugs
      throw e;
    }
  }

  return reply.code(503).send({ error: 'db_unavailable' });
}

export async function getSignals(req, reply) {
  const { userId, limit = 10 } = req.query || {};
  if (!userId) {
    return reply.code(400).send({ error: 'missing_user_id' });
  }
  return listSignals(userId, Number(limit));
}