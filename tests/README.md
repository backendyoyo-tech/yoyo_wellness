# Tests

Run `npm test` to exercise the Express HTTP surface with the built-in Node.js test runner. The tests start an ephemeral local HTTP server and inject readiness results so they can run without database credentials.

After configuring a Neon connection, use `GET /health/ready` against the running server to verify the actual Prisma connection.
