# Scale Plan (10k RPS Production Architecture)

- **Data model/indexes:**
  - **Migration:** Move away from SQLite to a distributed relational system like Managed PostgreSQL (AWS Aurora or GCP Cloud SQL) to handle connection pooling and heavy concurrent writes.
  - **Indexing Strategy:** - Keep a composite index on `(user_id, created_at DESC)` to fulfill query paths instantly.
    - Ensure a B-Tree unique index stays enforced on `idempotency_key`.

- **Idempotency across instances:**
  - Implement a two-tier verification layer:
    - **Tier 1 (Fast-cache):** Store the response payloads inside an enterprise Redis cluster using the `idempotency_key` as the primary lookup string with a short Time-To-Live (TTL) window (e.g., 2-24 hours).
    - **Tier 2 (Database Constraint):** Keep the database unique constraint active. If a cache-miss happens concurrently, the database unique key stops duplicates and returns the identical resource safely.

- **Rate limiting across instances:**
  - In-memory maps cannot share data across horizontal instances. We would scale out using a global **Redis Cluster** utilizing a **Sliding Window Log** via Redis sorted sets (`ZSET`).
  - Every incoming transaction executes a multi-command transaction (`MULTI/EXEC` or a Lua script):
    1. `ZREMRANGEBYSCORE key 0 (now - 60000)` (evict old timestamps).
    2. `ZCARD key` (fetch current window velocity).
    3. If lower than the threshold, run `ZADD key now now` and set an explicit key expiration window (`EXPIRE`).

- **Observability (logs/metrics/alerts):**
  - **Metrics Engine:** Use Prometheus or Datadog tracking transaction metrics: `http_requests_total` (tagged by code `200`, `429`, `503`), database processing durations, and Redis operational latency.
  - **Structured Logs:** Stream JSON output directly to OpenSearch/ELK or Grafana Loki.
  - **Alert Paths:** Trigger PagerDuty alerts if the `5xx` rate pushes past 0.5% or rate-limiting responses jump abnormally (signaling potential brute-force vectors or malicious behavior).

- **Failure modes (DB down / partial outages / retries):**
  - **Circuit Breaker:** Introduce a circuit-breaker middleware (e.g., Cockatiel / Opossum). If database errors hit 15% inside a 10-second window, open the circuit breaker instantly to prevent cascading failures.
  - **Asynchronous Dead Letter Queue (DLQ):** For critical write signals, fail over to an un-ordered fallback queue (AWS SQS or Kafka) to prevent dropping client messages when primary clusters degrade.

- **10k RPS design sketch (infra & cost ballpark):**
  - **Infrastructure setup:**
    - **Load Balancer:** AWS ALB routing traffic across multiple availability zones.
    - **Compute Fleet:** ~15-20 nodes running Node.js / Fastify inside AWS ECS (Fargate) or EKS, provisioned to auto-scale dynamically via target CPU metrics tracking around 60%.
    - **Cache Layer:** AWS ElastiCache for Redis (3 shards, 1 replica configuration for durability).
    - **Primary DB:** AWS Aurora PostgreSQL server running an 8xlarge writer with a dedicated auto-scaling reader replica.
  - **Cost Ballpark:** Estimated monthly expenditure runs around **$4,500 - $6,500** depending on the specific retention rules and log indexing rates.
