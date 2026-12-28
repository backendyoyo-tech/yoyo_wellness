# Feature modules

Create one folder per feature as its requirements are approved. A module owns its routes, controllers, services, repositories, request schemas, and tests as needed. Controllers adapt HTTP inputs and outputs, services own business rules, and repositories handle persistence through Prisma. Expose a narrow interface when another module needs to use the feature.

Register feature routers under the versioned API router in `src/routes/index.ts`. Introduce authentication, authorization, and branch scoping as their requirements are defined.
