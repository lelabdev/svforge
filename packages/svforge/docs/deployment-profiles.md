# Deployment profiles

Set `deployment.profile` in `.svforge.json` before selecting an adapter or adding runtime modules. For example: `{ "deployment": { "profile": "long-lived-node" } }`. `svforge doctor` warns only when an installed runtime module is incompatible with that declared target.

| Profile           | Use it for                                                                        | Do not assume                                               |
| ----------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `long-lived-node` | `@sveltejs/adapter-node` 6.x (SvelteKit 3), containers, a persistent Node process | horizontal WebSocket fan-out without a shared broker        |
| `serverless`      | request-scoped Node functions                                                     | process-local pools, polling workers, or a WebSocket server |
| `edge`            | Cloudflare Workers or edge functions                                              | Node APIs, TCP PostgreSQL drivers, or `ws`                  |
| `separate-worker` | a dedicated Node process for jobs or WebSockets                                   | that it replaces the web adapter; it complements it         |

## Minimal examples

### Node application with attached realtime

Use `@sveltejs/adapter-node` 6.x (the SvelteKit 3 line), declare `long-lived-node`, attach `realtime` to the Node HTTP server, and keep one PostgreSQL client per process. This is the only profile where the bundled `ws` hub can attach to the application server.

```ts
const hub = createRealtimeHub({
  authorize: (userId, channel) =>
    userId !== undefined && channel === `user:${userId}`,
});
hub.attach(server); // the long-lived Node HTTP server you own
```

### Serverless web app with a worker

Declare `serverless` for the web application. Use the dashboard DB factory with a small request-scoped pool and close it when the request finishes:

```ts
const connection = createDb(env.DATABASE_URL, {
  maxConnections: 1,
  idleTimeout: 20,
});
try {
  return await loadData(connection.db);
} finally {
  await connection.close();
}
```

Keep uploads as direct-to-storage presigned requests. If jobs or realtime are needed, run them in a separately deployed `separate-worker` Node process and communicate through durable storage/broker infrastructure; do not start an interval or WebSocket server in a request handler.

## Runtime modules

The generated `.svforge.json` and `llms.txt` list supported and unsupported profiles for each installed runtime module. In summary:

- `realtime` supports `long-lived-node` or `separate-worker`; its `ws` server is not compatible with serverless or edge adapters.
- `jobs` supports `long-lived-node` or `separate-worker`. The runner is never auto-started in the web runtime: production deployments run the dedicated worker (`bun run jobs:worker`), claims are atomic (`FOR UPDATE SKIP LOCKED`) and lease-guarded, so several worker processes split the queue without duplicate execution (#328). In serverless, enqueue only and run the worker elsewhere.
- dashboard, audit, notifications, and chat use PostgreSQL and support Node/serverless, not edge.
- `mcp` uses the official stateless Fetch handler. Its configurable rolling-window per-client rate cap, active-request cap (held until streaming response completion/cancellation) and verifier/handler timeout (`MCP_RATE_LIMIT_PER_MINUTE`, `MCP_MAX_CONCURRENT_REQUESTS`, `MCP_REQUEST_TIMEOUT_MS`) are enforced per Node process; they do not coordinate across replicas. Use a shared ingress policy for global limits and verify adapter streaming behavior. Generated scaffolds build with adapter-auto; no production adapter deployment was exercised. The catalog lists long-lived Node as supported and serverless/edge as unvalidated/unsupported. MCP also requires an OAuth resource-server verifier, exact Host/Origin allowlists and HTTPS in production.
- uploads supports Node/serverless. A presigned PUT's `ContentLength` is metadata, not a portable storage-level limit: enforce a bucket POST policy where available, record per-user quotas before signing, and trigger a malware/content scan callback before serving the object.

## Dashboard PostgreSQL migrations

The Dashboard scaffold keeps one supported migration workflow: the official `sv add drizzle` integration provides `drizzle.config.ts`, `drizzle-kit generate` (`db:generate`), `drizzle-kit migrate` (`db:migrate`), and `drizzle-kit push` (`db:push`). The generated app keeps `drizzle-kit` in `devDependencies`; the ORM and PostgreSQL driver are runtime dependencies. The example production Docker image installs production dependencies only and copies the built app, so it does not contain Drizzle Kit or the source config/migration directory needed by `db:migrate`. A Drizzle-based one-shot migration job therefore needs a separate image/stage that includes the development toolchain; a SQL-only runner can avoid that toolchain but needs the separate ledger contract described below. Schema source is TypeScript (`src/lib/server/db/schema.ts` plus the generated Better Auth schema), while generated SQL and Drizzle's migration history live under `drizzle/` (`*.sql`, `meta/<n>_snapshot.json`, and `meta/_journal.json`). `db:push` is the documented local setup path; `db:migrate` is the Drizzle-owned SQL migration path.

A SQL-only production migration job is technically possible as a **separate deployment integration**, but is not shipped or enabled by SVForge. On a generated Dashboard created with the pinned `sv` 1.7.1, the Drizzle Kit 0.31.11 `db:generate` command produced PostgreSQL SQL plus a version-7 Drizzle journal and snapshot. Atlas Community 1.2.4 could checksum that SQL directory and apply it to a fresh PostgreSQL 17 database without the Node/Drizzle Kit toolchain; a second `atlas migrate apply` was a no-op. Atlas wrote its own `atlas.sum` and `atlas_schema_revisions` history. This verifies a fresh-database SQL-only path, not interoperability of the histories.

**Do not run both migration commands against the same migration directory/database.** Atlas does not consume Drizzle's `_journal.json` as its revision ledger: it uses `atlas.sum` and its own revision table. Drizzle Kit uses `meta/_journal.json` and `__drizzle_migrations`. The SQL files may be understood by both tools, but their independent histories do not coordinate execution; a migration applied by one is not thereby recorded in the other's ledger. Consequently, mixing runners can attempt already-applied DDL. Keep exactly one executor and history owner for each database. Never delete or synthesize either history to make the tools appear synchronized.

For deployments that choose Atlas independently, package only reviewed immutable SQL migration files and Atlas Community in a one-shot job, use Atlas consistently for that database, and retain its checksum/revision state. Continue generating changes from the Drizzle schema with `db:generate`; review the SQL, and establish an explicit, verified baseline for any database already provisioned with `db:push` or Drizzle Kit before switching executor. This issue did not verify safe baselining of existing databases, transactional rollback/failure recovery, or cross-runner history conversion, so no migration-runner recipe should claim those guarantees. Until a deployment owns that separate contract, use the standard Drizzle `db:migrate` path. The default Dashboard dependencies and developer scripts are unchanged.

For the optional Docker deployment recipe (#695), any such migration job must be a distinct one-shot image/process, run to completion before app instances are started, with the same reviewed migration artifact and a single selected ledger owner. It must not be coupled to web-container startup or run Atlas and Drizzle Kit as fallback/parallel executors.

## Optional production Docker recipe

`svforge create <dir> --deploy docker` (or the interactive Docker choice) opts into a production `Dockerfile` and `.dockerignore`; Base and Dashboard projects without this choice receive no production deployment files. The plan includes `sv add sveltekit-adapter=adapter:node`, so generated containers use SvelteKit's Node server rather than assuming adapter-auto, static, or edge output. Run `docker build -t app .` and then `docker run --rm -p 3000:3000 app` for a Base project; provide runtime values through Docker/your orchestrator rather than a presumed `.env.production` file. Dashboard's SvelteKit build validates private env, so its build stage uses non-secret placeholder values that are not copied to the runtime image. For Dashboard, provide `ORIGIN`, `DATABASE_URL`, and `BETTER_AUTH_SECRET` through deployment environment/secrets, never build arguments or image files. The Dashboard-only `docker-compose.production.yml` describes the app service and requires those external values; it intentionally does not provision PostgreSQL. Local `scripts/setup.sh --compose` remains a separate development-only PostgreSQL workflow.

The generated image uses the selected package manager's actual lockfile and native install/run commands, performs a frozen install, and runs unprivileged on port 3000. Runtime stages install production dependencies for npm, pnpm, Bun and Yarn Classic; modern Yarn uses its full immutable dependency set because focused production installs require a project-provided Yarn plugin. Yarn projects retain their Yarn configuration and use a `node_modules` linker inside the image (including for PnP consumer projects) so the standard Node runtime can resolve production dependencies. Adapter and runtime-profile selection is checked from the active configuration; edge/static/serverless outputs are not interchangeable with `@sveltejs/adapter-node`. `jobs` requires a separately-run worker (`<pm> run jobs:worker`), and realtime needs a persistent Node process; neither is started by the web container. Dashboard migrations must be run as an explicitly managed one-shot task before deployment, not at web startup. Docker image builds and HTTP smoke tests remain environment-dependent and are not run by `svforge create`.

## Security and data lifecycle

Realtime defaults: incoming frames are capped at 16 KiB, each connection may retain 50 channels and request 60 subscriptions per minute. Authorization is deny-by-default and asynchronous checks reserve their channel before awaiting, so concurrent checks cannot bypass the cap. Tune the limits at hub construction for the product's traffic model.

Audit metadata must not contain secrets or unnecessary PII. Define retention and deletion/anonymization rules per product, restrict audit reads to administrators, and add a database trigger that rejects `UPDATE`/`DELETE` when an append-only guarantee is required. The included application API is append-only but does not itself create that database policy.
