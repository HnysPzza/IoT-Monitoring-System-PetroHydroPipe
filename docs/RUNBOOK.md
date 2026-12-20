# Runbook

Use this file for common development tasks.

## Start Backend

```bash
cd Backend
npm run dev
```

## Start Frontend

```bash
cd Frontend
npm run dev
```

## Centralized Test Runner

Run from the repository root to open the central test and verification menu. The script name is `run-tests.js` (plural).

```powershell
node scripts\run-tests.js
```

Use `node scripts\run-tests.js --list` to list available suites or `node scripts\run-tests.js --suite all` to run the required backend, frontend, and production-build checks.

## Required Test Suite

Backend: verifies all API, database, security, analytics, watchdog, health, and shutdown behavior. Expected: `0 fail` (current baseline: 784 tests).

```bash
cd Backend
npm test
```

Frontend: verifies UI behavior and production compilation. Expected: all tests pass (current baseline: 650 tests across 67 test files) and Vite build completes.

```bash
cd Frontend
npm test
npm run build
```

Documentation: run after editing public docs. Expected: `0 fail`.

```bash
cd Backend
node --test tests/contracts/documentation.contract.test.js
```

## Focused Backend Tests

### Request deadlines

Verifies safe `504 UPSTREAM_TIMEOUT`, upstream cancellation, disconnect handling, SSE exemption, and timeout configuration. Simulated timeout warnings are expected.

```bash
cd Backend
node --test tests/system/request-deadline.api.test.js tests/system/env.test.js
```

Expected: `0 fail`.

### Current backend migration chain through 064

For existing installations, apply pending migrations 029 through 064 in numeric order before deploying the current backend, which requires readiness version 64. The base schema already includes migrations through 028. Migration 029 requires exactly one active, unarchived Admin. Migration 046 stops if the legacy Managing Director role is assigned to an account, then removes it and verifies the five-role catalog. Migrations 056 through 064 add absence-disable fault clearing, atomic user status/archive audit RPCs, analytics/audit/report query indexes, production calendar exclusions, S-05 schedule/offline output validation, same-boot S-03 ISP-outage S-05 pipe preservation, WAN-outage/recovery-pause `S-05` retry promotion, and a partial index on visible `audit_logs`. Existing installations use only pending migrations, not the complete schema or old migration replays.

For a fresh installation, run `schema.sql` (baseline 028) and the credential-free operational seed. Privately provision exactly one active, unarchived Admin with a bcrypt hash, then apply migrations 029 through 064. Do not replay migrations 001 through 028 over the fresh baseline.

### Telemetry staleness migration 028

The migration runs in one transaction with a two-second lock timeout. If it fails to acquire locks, allow the transaction to roll back and retry during a quiet ingestion window. It does not delete raw events, rewrite historical timestamps, or change sensor roles.

New events receive database-computed `stale = true` when their timestamp is at or behind their sensor's last applied timestamp; otherwise they receive `false`. Both ingestion paths share this insert trigger. Stale rows are excluded from pulse totals, the Analytics start date, and live snapshot selection.

Pre-migration rows remain `NULL` (unclassified) and retain their existing contribution to totals. There is no reliable reconstruction of the original ingestion decision from the final sensor watermark alone. Do not mark every older row stale or silently erase those counts. Historical repair needs separate evidence and review. Legitimate newly delayed pulses are also excluded under this conservative policy; offline reconciliation is not implemented.

Run local regressions from `Backend`:

```powershell
node --test --test-concurrency=1 tests/migrations/telemetry-staleness.migration.pglite.test.js tests/modules/health/health.api.test.js
npm test
```

For the real-connection concurrency check, point `TELEMETRY_REVIEW_PG_PORT`, `TELEMETRY_REVIEW_PSQL`, and `TELEMETRY_REVIEW_PG_USER` at a disposable local PostgreSQL cluster, then run `node --test tests/integration/telemetry-staleness.concurrency.test.js`. It creates and drops its own test database and requires database-creation privileges. Without the port variable, it explicitly skips. Local PostgreSQL 18 verification passed concurrent ingestion with the older request blocked until the newer event committed.

After applying 028, verify in the project SQL editor:

```sql
select public.get_backend_readiness();
select stale, count(*) from public.sensor_events group by stale;
```

### Migration readiness versions

Expected readiness after migration 044 and before 045: `44`. Migration 045 advances readiness to `45`; migration 046 advances it to `46` after removing the unused legacy Managing Director role. Subsequent migrations 047 through 055 advance readiness to `55` (atomic confirmed device recovery and live readiness repair). Migration 056 advances readiness to `56` (clearing active fault/downtime when absence detection is disabled). Migration 057 advances readiness to `57` (atomic user status and archive RPCs with `audit_logs` and revoked direct `service_role` user mutations). Migration 058 advances readiness to `58` (query speed indexes for audit logs, analytics pulses, and S-05 reports plus bounded first-event lookup). Migrations 059 through 064 advance readiness to `64` (production calendar exclusions, S-05 offline/schedule validation, same-boot S-03 ISP-outage S-05 pipe preservation, WAN-outage/recovery-pause retry promotion, and visible `audit_logs` partial pagination index). Apply all migrations through 064 before deploying the current backend. A passing readiness check is a schema check, not a hosted-data or hardware certification.

### S-05 output validation migration 044

Migration 044 keeps every S-05 pulse as raw evidence but classifies whether it is eligible to count. A pulse is accepted only when the latest non-stale S-03 evidence at or before its recorded time is `pulse` or `recovered`, no S-03 downtime overlaps that time, and the pulse is outside the 100 ms server debounce floor. Stationary, downtime, stale, and rapid-bounce pulses receive an explicit rejection reason.

Rejected S-05 pulses do not update sensor state or watermark, create downtime or alerts, appear as the live latest event, or contribute to shared analytics, reports, or estimated output loss. Historical rows from before migration 044 retain `NULL` classification and remain included; do not retroactively label them without independent evidence.

The 100 ms debounce floor is provisional until the physical cutter and firmware are measured and calibrated. Run the focused local check from `Backend`:

```powershell
node --test --test-concurrency=1 tests/migrations/s05-output-validation.migration.pglite.test.js
```

This local check proves the SQL contract and routing guards only. It does not prove hosted Supabase permissions, firmware debounce, electrical behavior, or production-machine correlation.

### User password reset migration 045

Migration 045 adds a `purpose` to password setup tokens and supports admin-issued reset links for active, non-admin accounts that completed setup. Reset links expire after one hour, work once, and revoke existing sessions when used. Apply it after 044; then apply migration 046 and verify readiness returns `46` before deploying the matching backend and frontend.

### Role consolidation migration 046

The application now stores five roles. The protected internal role remains `Admin`; the interface displays it as **Managing Director**. The role API keeps its `{ roles }` response shape and returns the five database role names. Account creation continues to reject `Admin`.

Migration 046 takes short locks on `roles` and `users`, then checks that no account references the legacy Managing Director role before deleting that role row. If an account is found, the transaction aborts without changing the role or account. It also aborts if the role catalog contains any unexpected or missing role. Its two-second lock timeout makes it abort and roll back if the required locks are not promptly available. On success, readiness advances from `45` to `46`.

After applying the full migration chain, verify readiness and the role catalog:

```sql
select public.get_backend_readiness();
select name from public.roles order by name;
```

Expected readiness is `64`, with `Admin`, `Operation Manager`, `Quality Control`, `Engineering Supervisor`, and `Production Supervisor`. The migration is transactional and has a two-second lock timeout. Local tests do not verify the hosted database or its account contents.

### Production Render, Supabase & Brevo preflight (`ASAP-4`)

Before cutting over to Render, run this read-only preflight in the hosted Supabase SQL editor and verify all rows pass:

```sql
select
  public.get_backend_readiness() as readiness_version,
  (select count(*) from public.users u join public.roles r on r.id = u.role_id
   where r.name = 'Admin' and u.status = 'Active' and u.deleted_at is null) as active_admins,
  (select count(*) from public.users u join public.roles r on r.id = u.role_id
   where r.name = 'Managing Director') as legacy_md_users,
  (select array_agg(name order by name) from public.roles) as roles_catalog;
```

Expected: `readiness_version = 64`, `active_admins = 1`, `legacy_md_users = 0`, and the exact five-role catalog. Confirm `CORS_ORIGIN` and `ACCOUNT_SETUP_ORIGIN` are set to the non-localhost production Render origin and `WATCHDOG_MODE=enforce` is configured (production startup fails fast otherwise). Confirm the hosted Supabase project is on **Pro** (no 7-day idle auto-pause, PITR enabled), rotate all five ESP32 device keys via `cd Backend && npm run iot:keys` (`scripts/generate-device-keys.js`), verify Brevo custom sender domain `SPF`, `DKIM`, and `DMARC` DNS records, and confirm `GET /api/health/ready` returns `200` on Render.

### Health and readiness (historical migration 024 checks)

Verifies liveness, bounded readiness, schema version 24, critical dependencies, safe `503`, and service-role-only migration access. Negative-case warnings are expected.

```bash
cd Backend
node --test tests/modules/health/health.api.test.js tests/migrations/health-readiness.migration.pglite.test.js tests/system/env.test.js
```

Expected: `0 fail`. Apply migration `024_add_backend_readiness_check.sql` after migration `023` before hosted readiness checks.

```bash
curl -i http://localhost:3000/api/health/live
curl -i http://localhost:3000/api/health/ready
```

Expected: liveness returns HTTP `200`. Readiness returns HTTP `200` only when Supabase and migration 024 are ready; otherwise safe HTTP `503`.

### Graceful shutdown

Verifies normal drain, duplicate signals, forced deadline, cleanup failure, and listen-error handling.

```bash
cd Backend
node --test tests/system/server-lifecycle.test.js tests/system/env.test.js
```

Expected: `0 fail`.

Manual check: start Node directly, then press `Ctrl+C`.

```bash
cd Backend
node src/server.js
```

Expected logs:

```text
API server shutdown started.
API server shutdown completed.
```

### Phase 3 watchdog and heartbeat

Verifies heartbeat contracts, watchdog transitions, planned breaks, S-05 protection, and SSE shutdown.

```bash
cd Backend
node --test tests/modules/iot/heartbeat.api.test.js tests/modules/iot/heartbeat.service.test.js tests/modules/watchdog/watchdog.repository.test.js tests/modules/watchdog/watchdog.service.test.js tests/system/sse.test.js
```

Expected: `0 fail`.

### Phase 4 settings and live feed

Verifies settings validation, snapshot migration, live feed, and API authorization.

```bash
cd Backend
node --test tests/migrations/live-monitoring-snapshot.migration.pglite.test.js tests/migrations/database.contract.test.js tests/modules/iot/iot.service.test.js tests/modules/settings/settings.service.test.js tests/system/api.test.js
```

Expected: `0 fail`.

```bash
cd Frontend
npm test -- src/features/dashboard/settings/SettingsSection.test.jsx src/features/dashboard/settings/settingsUtils.test.js
npm test -- src/features/dashboard/live/LiveSection.test.jsx src/features/dashboard/live/livePresentation.test.js
npm run build
```

Expected: focused tests pass and production build completes.

## Hosted Supabase Integration

Default command skips hosted checks unless enabled.

```bash
cd Backend
npm run test:integration
```

Run against configured Supabase from a terminal:

```bash
cd Backend
RUN_SUPABASE_INTEGRATION_TESTS=true npm run test:integration
```

Expected: `0 fail`. Never target an unreviewed production database.

## Simulate ESP32 Events

```bash
cd Backend
npm run iot:simulate:demo-once
```

The simulator randomly chooses which of the 5 sensors reports a process or machine fault in each batch. This is a demonstration batch, not a downtime-rule test. Verify one S-01 process fault stays separate from downtime and then recovers:

```bash
npm run iot:simulate:process-isolation
```

To verify direct S-03 downtime, duplicate retry, and stale recovery while leaving downtime open:

```bash
npm run iot:simulate:verify-direct-s03-lifecycle
```

To verify Threat #5, run this pulse command once with a Running machine and no open downtime, and once after opening direct S-03 downtime. The first S-05 pulse must be accepted; with S-03 downtime open, it must report `outputAccepted: false` with `machine_downtime` and leave recovery to `iot:simulate:recover-active-faults`:

```bash
npm run iot:simulate:send-s05-pulse
```

To verify the grouped rule against the real ingestion endpoint, send faults for S-01, S-04, and S-02 in sequence. The first two remain process-level; the third opens one S-03-owned downtime record and leaves its process faults active:

```bash
npm run iot:simulate:verify-grouped-lifecycle
```

After inspecting either open scenario, recover its active faults:

```bash
npm run iot:simulate:recover-active-faults
```

To verify realtime alerts, keep the dashboard open and run the loop simulator:

```bash
cd Backend
npm run iot:simulate:demo-continuous
```

The selected issue sensor should appear in the dashboard notification bell. A process fault alone is not machine downtime. The direct and grouped downtime modes require `IOT_SIM_BEARER_TOKEN`, read a clean baseline, verify the open state, and leave it active for `iot:simulate:recover-active-faults`. Hosted simulator runs write operational records, so use a disposable environment and review the persisted owner/status after verification.

## Phase 3 Heartbeat and Watchdog Checks

Apply migrations `011`–`014` in order using a backup and staging first. Keep watchdog disabled until heartbeat and manual-log checks pass. Repair forward; do not use destructive rollback SQL.

Keep the first deployment disabled:

```env
IOT_HEARTBEAT_EXPECTED_INTERVAL_MS=10000
IOT_HEARTBEAT_STALE_AFTER_MS=30000
WATCHDOG_MODE=disabled
WATCHDOG_TICK_INTERVAL_MS=5000
WATCHDOG_EVALUATION_TIMEOUT_MS=4000
```

Send one authenticated heartbeat batch:

```bash
cd Backend
npm run iot:heartbeat:once
```

Run continuous heartbeat simulation:

```bash
npm run iot:heartbeat
```

The simulator uses `IOT_SIM_S01_KEY` through `IOT_SIM_S05_KEY`. Set `IOT_SIM_S##_ACTIVE=false` to simulate inactivity while keeping connectivity. Increase positive `IOT_SIM_BOOT_COUNTER` for each simulated reboot.

As an Admin, inspect bounded aggregate diagnostics:

```text
GET /api/operations/watchdog
```

Expected in disabled mode: `running: false`, `lastOutcome: "idle"`, `counters.cycles: 0`, and `states: {}` while heartbeats continue. Response must use `Cache-Control: no-store`.

Move from disabled to observe only after heartbeat checks. Enforce requires physical calibration and parallel-run approval. Never enable absence detection for S-05.

If the watchdog behaves unsafely:

1. Set `WATCHDOG_MODE=disabled` and restart the backend.
2. Preserve settings history, watchdog runtime/transition evidence, downtime, alerts, and audits.
3. Reconcile any committed watchdog-owned downtime through the authorized workflow.
4. Diagnose with safe aggregate diagnostics and server logs.
5. Correct forward with reviewed code or a new migration.

## Phase 4 Settings and Live Feed Checks

Apply migration `015` after `014` in staging first. It adds the service-role live snapshot.

Start the backend with `WATCHDOG_MODE=disabled`, log in as Admin, then verify:

1. Settings loads Spiral Mill 01 and shows Watchdog disabled.
2. S-05 trigger and recovery inputs are locked.
3. A reviewed harmless settings change saves once and increments the version once.
4. A stale browser version receives a conflict, retains the draft, and requires Reload latest.
5. `GET /api/iot/live` returns `Cache-Control: no-store`, one machine, and five sensors.
6. Live Feed refreshes every 15 seconds, never overlaps requests, and pauses in a hidden tab.
7. Disconnecting the network keeps the last snapshot visible with a stale-data warning.
8. Production Supervisor can read Live Feed but cannot access the Admin Settings route.

Settings does not change `WATCHDOG_MODE`. Do not use enforce mode as a UI test; physical calibration, concurrency, soak, and parallel-run approval remain required.

## Deployment Planning

Current production direction:

```text
React Dashboard -> Express Backend -> PostgreSQL Database
ESP32 Devices -> Express Backend -> PostgreSQL Database
```

For a public deployment, use separate frontend and API domains:

```text
https://petrohydropipe-monitoring.com
https://api.petrohydropipe-monitoring.com
```

Keep Supabase as database-only unless the architecture is revisited. Keep auth in Express.

See [DEPLOYMENT_AUTH_PLANNING.md](./DEPLOYMENT_AUTH_PLANNING.md).

## Common Issues

### 401 on Dashboard APIs

Usually means the frontend still has an old token. Log out and log back in.

### 401 on ESP32 Simulation

Usually means the simulator keys in `Backend/.env` do not match `sensors.device_key_hash` in Supabase.

### Frontend Cannot Reach Backend

Check `Frontend/.env`:

```env
VITE_API_BASE_URL=http://localhost:3000
```

Check backend CORS:

```env
CORS_ORIGIN=http://localhost:5173
```

## Database Secrets and Recovery Verification

For development, keep runtime secrets in the ignored backend environment file with filesystem access limited to the developer. Never copy secrets into frontend variables, build artifacts, screenshots, logs, or documentation. Git ignore rules do not encrypt files or remove previous exposure.

For deployment, inject `SUPABASE_SERVICE_ROLE_KEY` and `JWT_SECRET` through the hosting provider's protected environment configuration. Restrict dashboard/operator access and separate development credentials. Missing required production values must prevent startup. Environment injection does not protect a compromised running backend. If exposure is confirmed, rotate the affected key and verify dependent services; do not paste the value into a ticket.

### Synthetic Restore Drill

From `Backend`, with a local PostgreSQL installation:

```powershell
$env:RECOVERY_PG_BIN = 'C:\Program Files\PostgreSQL\18\bin'
node --test tests/integration/database-recovery.test.js
Remove-Item Env:\RECOVERY_PG_BIN
```

This opt-in test creates its own temporary cluster bound to loopback on a temporary port, uses synthetic records only, dumps `recovery_source`, and restores into a separate empty `recovery_target`. It never loads application environment credentials or connects to Supabase. Local trust authentication is used only for this disposable synthetic cluster. Shutdown runs through test cleanup; the diagnostic output identifies retained temporary evidence. Do not expose this cluster to a network or use it for real data.

The drill verifies 10,000 downtime records, foreign keys, audit/settings rows, RLS, denied client-role access, restricted backend writes, and refresh-token rotation after restoration. PostgreSQL roles are bootstrapped separately: a database-only dump is not a backup of cluster-global roles. A schema-based fixture demonstrates that snapshot, not every historical migration path.

September 5, 2026 result: passed on PostgreSQL 18.1; `pg_restore` took 934ms. This excludes cluster creation, application validation and operational recovery. It is not a production recovery-time guarantee.

### Actual Project Recovery Gate

Before deployment, record the selected backup mechanism, most recent successful backup, retention, encryption/access policy, and exactly what it includes (database, roles/configuration, and any external storage). Actual vendor backup coverage remains unverified. Keep backup files outside Git and the Obsidian vault.

Agree the maximum acceptable data loss (RPO) and service recovery time (RTO) with the project owner; both remain unset until that decision. Choose backup frequency and retention to meet them, rather than assuming a vendor default is sufficient.

For a real drill, confirm a disposable restore target distinct from the source, restore an actual project backup there, then verify record counts, relationships, schema/RPC versions, grants, negative client-role access, and representative application reads. Record backup timestamp, recoverable cutoff, total elapsed recovery time, and failures. Never overwrite the source database. Synthetic test success does not close this gate.

### Downtime Performance Scope

The list computes detailed metrics only for returned rows, while summaries still cover all matching records. Full-history fetching remains. See [Database Loading Improvement Evidence](./Database%20Loading%20Improvement%20Evidence.md) for measurements and the SQL parity stop condition. No new migration is required for this incremental change.
