# Tests

Run `npm test` to exercise the Express HTTP surface with the built-in Node.js test runner. The tests start an ephemeral local HTTP server and inject readiness results so they can run without database credentials.

Run `npm run test:postgres` to apply migrations and exercise the business workflows, including CRM, staff scheduling, rooms, and concurrent appointment allocation, in a temporary, loopback-only PostgreSQL cluster. Set `POSTGRES_BIN` if PostgreSQL tools are outside PATH.

After deploying the schema to Neon, use `GET /health/ready` against the running server to verify the actual Prisma connection and schema required by enabled features.
