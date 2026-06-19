# Scale Plan (10k RPS)

- **Data model/indexes:** Migrate from SQLite to an active database cluster (e.g., AWS Aurora PostgreSQL). Ensure a composite index exists on `(user_id, created_at)` for quick queries, and a unique B-Tree index on `idempotency_key`.
- **Idempotency across instances:** Use a centralized high-speed key-value store like Redis to store active `idempotency_key` statuses with an exact TTL match window. Fall back to the database's native unique constraint engine as the source of truth.
- **Rate limiting across instances:** Implement an atomic Redis Sorted Set (`ZREMRANGEBYSCORE` and `ZADD`) using a sliding window log, or deploy a Redis Cell (Token Bucket token implementation) to avoid race conditions across stateless application nodes.
- **Observability:** Use Prometheus for scraping hardware metrics, OpenTelemetry for structured performance spans, and Grafana dashboards tracking 4xx/5xx ratios and tail latencies ($p99$).
- **Failure modes:** Leverage distributed message queues (like AWS SQS or Apache Kafka) to buffer non-blocking client requests if the core ingestion DB experiences temporary service disruption.