# Project architecture

The repository starts with Express 5, strict TypeScript, Prisma 7, Neon TLS, health checks, centralized errors, structured request logs, and a Swagger shell. The baseline has no business routes, models, or migration history. The read-only Neon check returned PostgreSQL authentication error `28P01`.

Retain a single HTTP application and Prisma client per process. Mount published site data under `/api/v1/public` and authenticated operations under `/api/v1/admin`. Express handles transport, Zod validates request contracts, module services enforce domain rules, and Prisma owns transactional persistence. Public projections are declared separately from administrative records.

Implement Phase 1 in dependency order. Establish the schema and security perimeter, then branch and media records, then the catalogue and revisioned CMS, and finally contact intake and administrative resolution. Verify validation, migration SQL, RBAC, public projections, and write transactions before booking development. Keep the website and admin clients outside this backend repository.
