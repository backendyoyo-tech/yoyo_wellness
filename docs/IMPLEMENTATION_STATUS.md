# Implementation status

Phase 1 adds administrative access, audit history, branch schedules, media references, the service catalogue, revisioned CMS, and general enquiry workflows. Public and administrative routes share PostgreSQL and use separate response projections.

The additive migration is in `prisma/migrations/202612280001_core_business`. It applied successfully to an isolated PostgreSQL 18.3 cluster, and the Phase 1 integration suite passed there. The configured Neon endpoint rejected authentication during read-only preflight with `28P01`. Target deployment and live acceptance are blocked pending valid credentials and target schema inspection. The next gated phase is the booking system.

## File inventory

| Area          | Created or updated                                                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Data          | `prisma/schema.prisma`, `prisma/migrations/migration_lock.toml`, `prisma/migrations/202612280001_core_business/migration.sql`                         |
| Modules       | `src/modules/auth/`, `audit/`, `branches/`, `catalogue/`, `cms/`, `media/`, and `enquiries/`                                                          |
| Runtime       | `src/app.ts`, `src/server.ts`, `src/routes/business.ts`, and the database, CORS, environment and OpenAPI configuration                                |
| Shared HTTP   | `src/common/utils/http.ts`, `src/common/errors/http-error.ts`, and the rate-limit and error middleware                                                |
| Operations    | `src/cli/bootstrap-admin.ts`, `package.json`, `.env.example`, and `README.md`                                                                         |
| Verification  | `tests/http.test.ts`, `tests/phase1.integration.ts`, and `scripts/test-postgres.mjs`                                                                  |
| Documentation | Architecture, modules, database, APIs, booking lifecycle, security, business decisions, implementation status, testing report, and roadmap in `docs/` |

See the [business decisions register](BUSINESS_DECISIONS_REQUIRED.md) for operational inputs and the [testing report](TESTING_REPORT.md) for executed verification.
