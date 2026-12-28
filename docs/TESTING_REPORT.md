# Testing report

`npm test` exercises HTTP behavior and OpenAPI without touching PostgreSQL. `npm run test:postgres` creates a new loopback-only PostgreSQL cluster, applies the repository migrations, and runs Phase 1 API integration tests. It requires PostgreSQL binaries on PATH or in `POSTGRES_BIN`. An existing disposable loopback test database can be used with `TEST_DATABASE_URL` and `npm run test:integration`.

The read-only Neon preflight returned PostgreSQL `28P01`. No live migrations or business test records were written to Neon.

| Executed check                                   | Result                                               |
| ------------------------------------------------ | ---------------------------------------------------- |
| Prisma schema validation and client generation   | Passed                                               |
| TypeScript build and type checking               | Passed                                               |
| ESLint, unit and HTTP tests                      | Passed, four unit tests and six HTTP tests           |
| Migration deployment to isolated PostgreSQL 18.3 | Passed, one migration applied                        |
| PostgreSQL API integration suite                 | Passed, five workflow subtests and their parent test |

The integration workflows covered login, credential rejection, session expiry, logout, CSRF, attempt limits, branch scope, branch hours validation, media origin validation, catalogue publication and archival, concurrent CMS version checks, public content filtering, idempotent contact submission, enquiry resolution, notes, and audit history.

The installed Prisma adapter emitted a node-postgres deprecation warning during a catalogue write. The tested operation succeeded with the pinned dependency set.
