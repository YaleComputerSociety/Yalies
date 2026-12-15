# API traffic spikes

These are operator recommendations. No cloud commands are executed by the code changes.
Live logs are needed to establish whether an incident comes from database saturation,
container memory, application exceptions, or another dependency.

## Inspect the incident

Run these read-only commands when ready:

```sh
gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="yalies-backend" AND severity>=ERROR' --project=yalies --freshness=1h --limit=100 --format=json
gcloud run services describe yalies-backend --project=yalies --region=us-central1 --format=export
gcloud sql instances list --project=yalies
```

Look for `SequelizeConnectionAcquireTimeoutError`, PostgreSQL `too many connections`,
unhandled promise rejections, container memory-limit messages, and HTTP 429/503/504.
Check Cloud Run request latency, concurrent requests, CPU, memory, and instance count
alongside Cloud SQL CPU and connection usage over the same interval. Treat service
exports and logs as sensitive; redact configuration values and personal data before sharing.

Using an approved database connection, inspect:

```sql
SHOW max_connections;
SELECT state, count(*) FROM pg_stat_activity GROUP BY state;
SELECT count(*) AS waiting_sessions FROM pg_stat_activity WHERE wait_event_type = 'Lock';
```

## Code protections

- Directory and filter requests check a shared PostgreSQL revision. Requests that
  arrive together can share the check until the database read begins. Major-only
  edits refresh cached card majors and rebuild searches that match or exclude a
  major. Name and location edits and roster imports invalidate all directory pages.
- Concurrent filter cache misses share one refresh per revision. The API queries
  categories sequentially and caches the choices for up to five minutes. A major
  edit reloads only the major choices. Both filter routes send `Cache-Control: no-store`
  so reopening the Major menu reaches the API.
- The API records a search page once per 60-second cache window across workers.
  `record_directory_search` checks an indexed hash of the viewer-specific request
  under a transaction lock. Reordering filter fields or selections reuses the same
  key. A refresh retains the original expiry. Distinct pages, including normal
  preloads, still count separately.
- Search and suggestion promise rejections reach the Express error handler, including
  cached-profile refreshes and search enrichment queries.
- Search pagination requires valid integers before any search work begins.
- `MAX_IN_FLIGHT_REQUESTS` defaults to 20 per process. Excess requests receive 503
  and `Retry-After: 2` before session/database work. The admin reverse proxy has its
  own upstream and is outside this limit. Existing admitted work can still time out.
- `DB_POOL_MAX` defaults to 5 connections per process; `DB_POOL_ACQUIRE_MS` defaults
  to 10000 ms. These settings must be positive integers. Keep the pool small until
  the aggregate database connection budget is known.
- Startup awaits database initialization and fails on setup errors. `/v3/ping` is a
  database-free liveness endpoint after startup; use an authenticated search to verify
  database readiness during operation.

## Rollout recommendation

First save rollback state with the existing checkpoint script, then deploy the API
from a reviewed commit. The staging script only copies tracked files, so include the
new helper and tests in that commit. Use the Node version pinned in `.nvmrc`.

An initial concurrency setting to evaluate in staging is 10, with the application's
20-request guard providing headroom. It is a starting point for measurement.

```sh
bash scripts/deploy/continue-with-yalies.sh checkpoint
bash scripts/deploy/api.sh --concurrency=10
```

These commands change remote state. The deployment wrapper immediately directs
traffic to the latest revision. Follow `docs/deployment.md` for rollback.

Before increasing maximum instances, budget for all API revisions, admin, pipeline,
other clients, and operational headroom:

`API instances × DB_POOL_MAX + other clients + rollout/headroom < max_connections`

Account for temporary extra instances during rollout; instance caps are not a strict
connection safety guarantee. Configure the instance limit from this budget. Increasing
pool size or instance counts during database saturation can worsen the incident.
Consider a minimum warm instance if measurements show cold starts; it adds cost.
Increase container memory only if memory metrics or termination logs justify it.

After rollout, check login and representative authenticated search/filter requests,
then watch 5xx rates, new 503s, p95 latency, connection waits, and memory. Test bursts
against staging with several distinct sessions and repeated filter cache misses;
avoid load testing the live service during the incident.

References: [Cloud Run PostgreSQL connections](https://docs.cloud.google.com/sql/docs/postgres/connect-run)
and [Cloud SQL limits](https://docs.cloud.google.com/sql/docs/postgres/quotas).
