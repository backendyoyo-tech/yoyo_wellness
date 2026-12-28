# Feature modules

Create one folder per feature as its requirements are approved. A module owns its routes, controllers, services, repositories, request schemas, and tests as needed. Controllers adapt HTTP inputs and outputs, services own business rules, and repositories handle persistence through Prisma. Expose a narrow interface when another module needs to use the feature.

Register public and admin feature routers in `src/routes/business.ts`. Admin routes use the shared session and CSRF middleware and declare the applicable permission. Enforce branch scope where an operation is limited to specific locations.
