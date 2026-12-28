# Database architecture

The baseline has a PostgreSQL datasource and zero checked-in migrations. Phase 1 introduces the following additive model groups. The Prisma schema is the authoritative column and relation definition.

| Group     | Models and relationships                                                                           | Integrity and access paths                                                                                                    |
| --------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Access    | Admin accounts, branch assignments, expiring sessions, attempt counters                            | Unique normalized email and session digest, composite assignment key, session expiry index                                    |
| Audit     | Actor, operation, subject, request ID and timestamp                                                | Append-only application operations, actor and subject history indexes                                                         |
| Locations | Branch, weekly hours, holiday closures                                                             | Unique slug and closure per branch and date, minute range checks, branch-dependent relations                                  |
| Catalogue | Hierarchical categories, services, variants, add-ons, branch availability, resource requirements   | Unique slugs, branch and service join keys, positive durations, integer minor-unit prices and currency                        |
| Media     | References to images and video hosted on configured HTTPS origins                                  | Unique URL, media foreign keys, no uploaded bytes in PostgreSQL                                                               |
| CMS       | Content identities, immutable numbered revisions, ordered sections and featured service references | Unique kind and slug, unique revision per identity and number, foreign keys to media and services, separate published pointer |
| Contact   | Enquiries and internal notes, optionally linked to a branch or assigned admin                      | Status and date indexes, unique optional submission key, restricted access to customer contact fields                         |

Generate the first migration from the Prisma schema and review it for additive DDL and business-neutral constraints. Verify against an isolated PostgreSQL database before deploying. If the target contains existing objects or migration history, reconcile its state before applying this baseline. A successful schema validation only checks the schema definition. [Prisma migration commands](https://www.prisma.io/docs/cli/v7/migrate)
