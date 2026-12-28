# YOYO WELLNESS backend

YOYO WELLNESS is starting with a TypeScript and Express API for a spa and wellness management platform. This repository provides the modular monolith foundation, including process lifecycle, HTTP configuration, database access, and API documentation. The Prisma schema contains the PostgreSQL datasource and the client generator.

## Technology

| Area                       | Stack                                                        |
| -------------------------- | ------------------------------------------------------------ |
| Runtime and HTTP           | Node.js 22.13+ or 24.x, Express 5, TypeScript in strict mode |
| Database                   | Neon PostgreSQL, Prisma 7, PostgreSQL driver adapter         |
| Configuration and security | dotenv, Zod, Helmet, CORS allowlist                          |
| API documentation          | OpenAPI 3.0 and Swagger UI                                   |
| Development                | npm, tsx, ESLint, Prettier, Node.js test runner              |

## Project layout

```text
.
├── prisma/
│   └── schema.prisma
├── src/
│   ├── app.ts
│   ├── server.ts
│   ├── common/
│   │   ├── constants/api.ts
│   │   ├── enums/.gitkeep
│   │   ├── errors/http-error.ts
│   │   ├── interfaces/.gitkeep
│   │   ├── types/.gitkeep
│   │   └── utils/.gitkeep
│   ├── config/
│   │   ├── cors.ts
│   │   ├── database.ts
│   │   ├── env.ts
│   │   └── swagger.ts
│   ├── docs/README.md
│   ├── infrastructure/README.md
│   ├── middleware/
│   │   ├── error.middleware.ts
│   │   ├── not-found.middleware.ts
│   │   ├── request-logger.middleware.ts
│   │   └── security.middleware.ts
│   ├── modules/README.md
│   └── routes/
│       ├── health.routes.ts
│       └── index.ts
├── tests/
│   ├── README.md
│   └── http.test.ts
├── .env
├── .env.example
├── .gitignore
├── .prettierrc
├── eslint.config.js
├── package-lock.json
├── package.json
├── prisma.config.ts
├── README.md
├── tsconfig.build.json
└── tsconfig.json
```

`app.ts` composes the Express application. `server.ts` loads environment configuration, starts HTTP and database readiness checks, and manages shutdown. Prisma generates its client into `src/generated/prisma/`. The build emits JavaScript into `dist/`. Both directories are ignored by Git.

## Local setup

Install the locked dependencies from the project root.

```powershell
npm ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

| Variable       | Local value                   | Purpose                                                                                                                                                    |
| -------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`     | `development`                 | Selects development, test, or production behavior.                                                                                                         |
| `PORT`         | `3000`                        | HTTP listener port on all IPv4 interfaces.                                                                                                                 |
| `DATABASE_URL` | Placeholder in `.env.example` | Complete Neon PostgreSQL connection string. A real URL is required in production.                                                                          |
| `CORS_ORIGINS` | Empty                         | Comma-separated, exact HTTP or HTTPS origins such as `http://localhost:5173,https://app.example.com`. An empty list grants no cross-origin browser access. |

Environment variables supplied by the shell or deployment platform take precedence over `.env`. Origins use a scheme, hostname, and optional non-default port without a trailing slash. Keep credentials in the ignored local `.env` or your deployment secret store.

### Configure Neon

Open **Connect** in the Neon console for the intended branch, database, and role, then paste the rotated PostgreSQL connection string into `DATABASE_URL`. Keep the supplied TLS parameters. Both direct and pooled PostgreSQL URLs are accepted. The runtime accepts `sslmode=require` or `sslmode=verify-full`, connects with `verify-full` for certificate and hostname verification, and enables driver support for channel binding. [Neon secure connection documentation](https://neon.com/docs/connect/connect-securely)

Prisma uses one client per process. The readiness check runs `SELECT 1` without changing the database. A connection failure makes readiness return `503`, and subsequent requests can recover after Neon becomes reachable. During `SIGINT` or `SIGTERM`, the server stops accepting requests, drains HTTP connections, and disconnects Prisma within a bounded shutdown period.

The initial schema has no models or migrations. Once a feature introduces a reviewed schema change, use a direct Neon connection for Prisma Migrate and keep the application's deployment connection configured separately when it uses a pooled URL. [Prisma PostgreSQL connection documentation](https://www.prisma.io/docs/orm/v7/core-concepts/supported-databases/postgresql)

```powershell
npm run prisma:validate
npm run prisma:generate
npm run dev
```

With the placeholder still in `.env`, development starts and `GET /health/live` returns `200`. Readiness returns `503`. Once the real connection string is in place, restart the server and check both endpoints.

```powershell
curl.exe -i http://localhost:3000/health/live
curl.exe -i http://localhost:3000/health/ready
curl.exe -i http://localhost:3000/api/v1
```

## Development and production commands

| Command                   | Behavior                                                                      |
| ------------------------- | ----------------------------------------------------------------------------- |
| `npm run dev`             | Generates Prisma Client and starts the TypeScript server in watch mode.       |
| `npm run lint`            | Runs ESLint on project source and tests.                                      |
| `npm run typecheck`       | Generates Prisma Client and type-checks the source, tests, and Prisma config. |
| `npm test`                | Runs HTTP tests with simulated readiness and an ephemeral local port.         |
| `npm run prisma:validate` | Validates the Prisma schema without connecting to PostgreSQL.                 |
| `npm run prisma:generate` | Regenerates Prisma Client from the schema.                                    |
| `npm run build`           | Generates Prisma Client and compiles the application to `dist/`.              |
| `npm start`               | Runs the compiled HTTP server.                                                |

Install development dependencies during the build, then deploy the compiled `dist/` directory with production dependencies. Set `NODE_ENV=production`, `DATABASE_URL`, and the needed `PORT` and `CORS_ORIGINS` values in the deployment environment before running `npm start`. For a local PowerShell run of the compiled application, configure the real database connection first.

```powershell
npm ci
npm run build
$env:NODE_ENV = 'production'
npm start
```

Point the deployment platform's liveness and readiness probes at `/health/live` and `/health/ready` respectively. The API uses a 100 KB limit for parsed JSON bodies. HTTP logs carry a generated request ID, method, status, and elapsed time. Application logs omit raw driver errors, request bodies, query strings, and headers.

## HTTP endpoints

| Method and path     | Response                                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------------ |
| `GET /health/live`  | `200` when the HTTP process is responsive.                                                             |
| `GET /health/ready` | `200` when the service can query PostgreSQL. Returns `503` during database unavailability or shutdown. |
| `GET /api/v1`       | `200` with the API name and version.                                                                   |

Successful responses use `{ "success": true, "data": { ... } }`. Errors use `{ "success": false, "error": { "code": "...", "message": "..." } }`. The response header `X-Request-Id` correlates responses with server logs. Health responses are served with `Cache-Control: no-store`.

Swagger UI at `/docs/` and the OpenAPI JSON document at `/docs/openapi.json` are available in development and test environments.

## Adding feature modules

Add a folder under `src/modules/` for each feature as its requirements are approved. Put HTTP translation and input validation in the route and controller layer, business rules in services, and Prisma queries in repositories. Mount each feature router under the versioned API in `src/routes/index.ts`. Keep module dependencies explicit and use shared code for capabilities that multiple modules actually need.

Authentication and RBAC, branch management, services and treatments, appointments, staff, CRM, memberships, packages, payments, rooms, inventory, notifications, reporting, and super-admin capabilities can use these boundaries. Define ownership and branch scope in the relevant feature requirements before adding branch-specific models and access checks.
