# Implementation status

Phase 1 adds administrative access, audit history, branch schedules, media references, the service catalogue, revisioned CMS, and general enquiry workflows. Public and administrative routes share PostgreSQL and use separate response projections.

Phase 1 is deployed to the configured Neon target. After authenticating with the current credential from the Neon Console, the direct connection preflight found an empty public schema. Prisma applied `202612280001_core_business`, and the deployed checksum and 24 application tables matched the repository. The local API returned `200` for liveness, readiness, and the public branch list against Neon.

Neon also has the verified `202612280002_customer_foundation` migration. The API is running with `CUSTOMER_CRM_ENABLED=true`, and readiness returned `200`. The authenticated CRM smoke test covered create, search, read, update, consent grant, and withdrawal within a rollback-only transaction.

Neon has the verified `202612280003_staff_rooms` migration alongside the core and customer migrations. All three checksums and 36 application tables matched. Staff and room features are enabled in the running API, and readiness returned `200`. Staff assignments, schedules, time off, rooms, and room blocks were verified inside a rollback-only Neon transaction.

`GET /api/v1/admin/availability/check` calculates the interval for a service or variant and evaluates branch hours and holidays, qualified staff schedules and time off, and room capacity, cleaning, equipment, and blocks. With appointments enabled, it also excludes overlapping allocations.

The appointment module implements public request intake and branch-scoped administration, including staff and room allocation, walk-ins, operator rescheduling, appointment history, internal notes, and customer booking history. Operator check-in, start, completion, and no-show tracking are live. Neon has all eight migrations, including `202612280008_appointment_notes_customer_history`. All eight checksums, 42 application tables, and both exclusion constraints were verified. Customer confirmation, deposits, and cancellation rules remain pending approval.

The restarted YOYO backend is listening on port 3001 because port 3000 was occupied. `/health/ready` returned `200`. The port override applies to the running process.

## File inventory

| Area          | Created or updated                                                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Data          | `prisma/schema.prisma` and the core business, customer foundation, staff and room, and appointment migrations                                         |
| Modules       | `src/modules/` contains the Phase 1 modules plus customers, staff, rooms, availability, and appointments                                              |
| Runtime       | `src/app.ts`, `src/server.ts`, `src/routes/business.ts`, and the database, CORS, environment and OpenAPI configuration                                |
| Shared HTTP   | `src/common/utils/http.ts`, `src/common/errors/http-error.ts`, and the rate-limit and error middleware                                                |
| Operations    | `src/cli/bootstrap-admin.ts`, `package.json`, `.env.example`, and `README.md`                                                                         |
| Verification  | `tests/http.test.ts`, `tests/business.integration.ts`, and `scripts/test-postgres.mjs`                                                                |
| Documentation | Architecture, modules, database, APIs, booking lifecycle, security, business decisions, implementation status, testing report, and roadmap in `docs/` |

See the [business decisions register](BUSINESS_DECISIONS_REQUIRED.md) for operational inputs and the [testing report](TESTING_REPORT.md) for executed verification.
