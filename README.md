# YOYO WELLNESS backend

YOYO WELLNESS is a TypeScript and Express API for a spa and wellness management platform. Phase 1 adds administrative access, audit, branches, service catalogue, CMS, media references, and contact enquiries to the existing modular monolith. See the [project architecture](docs/PROJECT_ARCHITECTURE.md), [API reference](docs/API_DOCUMENTATION.md), and [implementation status](docs/IMPLEMENTATION_STATUS.md).

## Technology

| Area                       | Stack                                                        |
| -------------------------- | ------------------------------------------------------------ |
| Runtime and HTTP           | Node.js 22.13+ or 24.x, Express 5, TypeScript in strict mode |
| Database                   | Neon PostgreSQL, Prisma 7, PostgreSQL driver adapter         |
| Configuration and security | dotenv, Zod, Helmet, CORS allowlist                          |
| API documentation          | OpenAPI 3.0 and Swagger UI                                   |
| Development                | npm, tsx, ESLint, Prettier, Node.js test runner              |

## Project layout

- `prisma/` contains the relational schema and checked-in migration history.
- `src/modules/` contains auth, audit, branches, catalogue, CMS, media, and enquiries.
- `src/routes/` mounts the versioned public and admin APIs. `src/config/` and `src/middleware/` handle shared HTTP and runtime behavior.
- `src/cli/` contains the operator-only administrator bootstrap.
- `tests/` and `scripts/test-postgres.mjs` cover HTTP and database workflows.
- `docs/` contains architecture, security, API, testing, implementation, and roadmap documents.

`app.ts` composes the Express application. `server.ts` loads environment configuration, starts HTTP and database readiness checks, and manages shutdown. Prisma generates its client into `src/generated/prisma/`. The build emits JavaScript into `dist/`. Both directories are ignored by Git.

## Local setup

Install the locked dependencies from the project root.

```powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

| Variable               | Local value                   | Purpose                                                                                                                                                    |
| ---------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`             | `development`                 | Selects development, test, or production behavior.                                                                                                         |
| `PORT`                 | `3001`                        | HTTP listener port on all IPv4 interfaces.                                                                                                                 |
| `DATABASE_URL`         | Placeholder in `.env.example` | Complete Neon PostgreSQL connection string. A real URL is required in production.                                                                          |
| `CORS_ORIGINS`         | Empty                         | Comma-separated, exact HTTP or HTTPS origins such as `http://localhost:5173,https://app.example.com`. An empty list grants no cross-origin browser access. |
| `MEDIA_ORIGINS`        | Empty                         | Comma-separated, exact HTTPS origins where approved media is hosted. Empty disables registration.                                                          |
| `CUSTOMER_CRM_ENABLED` | `false`                       | Enables customer management after the customer migration is installed.                                                                                     |
| `STAFF_ROOMS_ENABLED`  | `false`                       | Enables staff, rooms, and availability after the staff and room migration is installed.                                                                    |
| `APPOINTMENTS_ENABLED` | `false`                       | Enables public appointment requests, admin allocation, and appointment conflict checks after the appointment migration is installed.                       |

Environment variables supplied by the shell or deployment platform take precedence over `.env`. Origins use a scheme, hostname, and optional non-default port without a trailing slash. Keep credentials in the ignored local `.env` or your deployment secret store.

### Configure Neon

Open **Connect** in the Neon console for the intended branch, database, and role, then paste the rotated PostgreSQL connection string into `DATABASE_URL`. Keep the supplied TLS parameters. Both direct and pooled PostgreSQL URLs are accepted. The runtime accepts `sslmode=require` or `sslmode=verify-full`, connects with `verify-full` for certificate and hostname verification, and enables driver support for channel binding. [Neon secure connection documentation](https://neon.com/docs/connect/connect-securely)

Prisma uses one client per process. Readiness checks database connectivity and verifies the schema required by the enabled features. It returns `503` during database or schema unavailability. On `SIGINT` or `SIGTERM`, the server drains HTTP connections and disconnects Prisma within a bounded shutdown period.

The configured Neon database has the core, customer, staff and room, appointment, walk-in, rescheduling, lifecycle, and appointment notes and customer history migrations. The local backend enables these features through its ignored `.env`. `npm run prisma:deploy` applies every pending migration in the checkout. Review the target and pending migrations before running it. Use a direct connection for migration when the application uses a pooler. [Prisma PostgreSQL connection documentation](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/postgresql)

For a new database, the appointment migration needs a deployment role that can install `btree_gist` if the extension is absent. Enable appointments once the migration has been applied and verified on the target.

```powershell
npm run dev
```

With the placeholder still in `.env`, development starts and `GET /health/live` returns `200`. Readiness returns `503`. Once the real connection string is in place, restart the server and check both endpoints.

```powershell
curl.exe -i http://localhost:3001/health/live
curl.exe -i http://localhost:3001/health/ready
curl.exe -i http://localhost:3001/api/v1
```

## Development and production commands

| Command                   | Behavior                                                                                |
| ------------------------- | --------------------------------------------------------------------------------------- |
| `npm run dev`             | Generates Prisma Client and starts the TypeScript server in watch mode.                 |
| `npm run lint`            | Runs ESLint on project source and tests.                                                |
| `npm run typecheck`       | Generates Prisma Client and type-checks the source, tests, and Prisma config.           |
| `npm test`                | Runs HTTP tests with simulated readiness and an ephemeral local port.                   |
| `npm run test:postgres`   | Starts a disposable PostgreSQL cluster, applies migrations, and runs integration tests. |
| `npm run prisma:deploy`   | Deploys checked-in migrations to the configured database.                               |
| `npm run prisma:validate` | Validates the Prisma schema without connecting to PostgreSQL.                           |
| `npm run prisma:generate` | Regenerates Prisma Client from the schema.                                              |
| `npm run build`           | Generates Prisma Client and compiles the application to `dist/`.                        |
| `npm start`               | Runs the compiled HTTP server.                                                          |

### Bootstrap the first administrator

After deploying the migration and building the application, set `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_NAME`, and `BOOTSTRAP_ADMIN_PASSWORD` through the process environment, then run `npm run admin:bootstrap`. The password must be at least 14 characters. Bootstrap requires an empty account table. Remove the bootstrap variables afterward.

Install development dependencies during the build, then deploy the compiled `dist/` directory with production dependencies. Set `NODE_ENV=production`, `DATABASE_URL`, and the needed `PORT` and `CORS_ORIGINS` values in the deployment environment before running `npm start`. For a local PowerShell run of the compiled application, configure the real database connection first.

```powershell
npm ci
npm run build
$env:NODE_ENV = 'production'
npm start
```

Point the deployment platform's liveness and readiness probes at `/health/live` and `/health/ready` respectively. The API uses a 100 KB limit for parsed JSON bodies. HTTP logs carry a generated request ID, method, status, and elapsed time. Application logs omit raw driver errors, request bodies, query strings, and headers.

## HTTP endpoints

| Method and path     | Response                                                                                                                          |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health/live`  | `200` when the HTTP process is responsive.                                                                                        |
| `GET /health/ready` | `200` when PostgreSQL and the schema required by enabled features are available. Returns `503` during unavailability or shutdown. |
| `GET /api/v1`       | `200` with the API name and version.                                                                                              |

Successful responses use `{ "success": true, "data": { ... } }`. Errors use `{ "success": false, "error": { "code": "...", "message": "..." } }`. The response header `X-Request-Id` correlates responses with server logs. Health responses are served with `Cache-Control: no-store`.

Swagger UI at `/docs/` and the OpenAPI JSON document at `/docs/openapi.json` are available in development and test environments.

See the [public and administrative endpoint list](docs/API_DOCUMENTATION.md) for Phase 1 routes and permissions.

## Adding feature modules

Add a folder under `src/modules/` for each approved feature. Put HTTP translation and input validation in the route and controller layer, business rules in services, and persistent projections and access in the repository layer where needed. Mount public and admin routers in `src/routes/business.ts`. Keep module dependencies explicit and use shared code for capabilities that multiple modules need.

Authentication and RBAC, branch management, services and treatments, appointments, staff, CRM, memberships, packages, payments, rooms, inventory, notifications, reporting, and super-admin capabilities can use these boundaries. Define ownership and branch scope in the relevant feature requirements before adding branch-specific models and access checks.
