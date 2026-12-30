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

## Phase 2 customer records

`Customer` has a stable identifier, display name, optional contact details, active status, contact verification timestamps, and an optimistic version. Email and phone are indexed for lookup and may be shared by different profiles. Changing a contact clears its corresponding verification timestamp.

`CustomerConsentEvent` links each event to its customer and recording administrator. Events record the supplied purpose, policy version, and grant or withdrawal. A unique customer and sequence pair orders the ledger. Updating the profile version and recording the consent and audit events happen in one transaction.

The customer migration creates new types and tables with restrictive foreign keys. Neon has the verified customer migration in addition to Phase 1.

## Phase 2 staff scheduling and rooms

Staff profiles have a versioned operating status and optional job title. A join table links staff to services they can perform. Each branch schedule links an individual to an existing branch, with its own version and enabled state. Weekly shift and break records store minute intervals in that branch's local time. Staff-wide time-off records store absolute timestamps and maintain cancellation history.

Rooms belong to branches and reference administrator-defined categories. Each branch has unique room slugs. Rooms store an explicit capacity, cleaning state, and equipment codes with quantities. Absolute-time room blocks record cleaning, maintenance, or other unavailability. A versioned update of the owning staff or room row serializes overlapping block checks and records each change with an audit event.

The staff and room migration adds separate tables, indexes, and foreign keys to the existing branch and service identities. Availability reads these tables through a repeatable-read transaction and evaluates each request against one database snapshot. It adds no tables.

## Appointment requests and allocation

`AppointmentRequest` stores contact details, the requested branch, service, time, party size, optional service variant, and optional staff preference. Its unique submission key protects public retries. The requested duration and variant label preserve what the requester chose when the catalogue changes.

`Appointment` records the staff and room selected by an administrator, the allocator, and the elapsed start and end timestamps. The unique request foreign key permits one allocation per request. The migration adds separate PostgreSQL exclusion constraints for staff and rooms over half-open timestamp ranges. Room equipment is covered by allocation of the whole room. Individually shared equipment is a future allocation concern. [PostgreSQL range constraints](https://www.postgresql.org/docs/current/rangetypes.html)

The appointment migration adds new tables and installs `btree_gist` for the exclusion constraints. All four migrations were verified on the configured Neon database. The migration preflight checked the previously applied checksums, table inventory, and extension permissions. The post-deployment check verified both exclusion definitions and all 38 application tables.

The walk-in migration adds `AppointmentRequest.source`. Existing requests retain the `PUBLIC_REQUEST` origin. Walk-ins record `WALK_IN` and reuse the same request and appointment foreign keys as online intake. Walk-in keys share the existing unique submission index and are namespaced by branch. The contact constraint still requires email or phone for public requests and allows both to be omitted for in-person intake. Existing overlap constraints and indexes remain in effect. The appointment history is derived from the original request and allocation records, including their timestamps and the allocator ID.

Neon has the verified walk-in migration. The deployment used a five-second lock timeout and a 30-second statement timeout inside the migration transaction. The post-deployment check verified the source enum, its non-null column and default, the revised contact constraint, and both existing overlap constraints.

Rescheduling adds a version to the active `Appointment` row and an append-only `AppointmentReschedule` record for each successful move. Existing appointments start at version `1`. Each record references the appointment and operator and stores the old and new time windows and resource IDs. Unique keys on appointment and version, and on appointment and idempotency key, keep the timeline ordered and preserve retries. The active row keeps its original request and identity. The existing staff and room exclusion constraints continue to protect the current allocation.

The rescheduling migration is applied on Neon. Preflight verified all five previous migration checksums and the existing overlap definitions. Deployment used the migration's five-second lock timeout and 30-second statement timeout. Post-deployment verification confirmed the appointment version default, the history constraints and unique indexes, and both overlap definitions.

The appointment lifecycle migration adds a current `Appointment.status` and an append-only `AppointmentStatusChange` table. Existing allocations start at `ALLOCATED`. Each status change records the appointment, version, operator, timestamp, prior status, and resulting status. The history table checks the allowed state pairs and has unique appointment-scoped version and idempotency keys. Rescheduling and status changes advance the same appointment version. Both history tables are read from one snapshot and combined in version order.

The lifecycle migration is applied on Neon. Preflight verified the six previous checksums and both overlap definitions. The isolated rehearsal initialized existing appointments to `ALLOCATED` while preserving their time, version, and reschedule history. Post-deployment verification confirmed the status enum and default, both history foreign keys, the lifecycle constraint, and history uniqueness indexes.

Internal notes append to `AppointmentNote` with the appointment, author, timestamp, and an appointment-scoped idempotency key. The optional `Appointment.customerId` links an allocation to a CRM profile. Existing bookings remain unlinked until a manager assigns them. `AppointmentCustomerChange` records the previous and replacement profile IDs and advances the same appointment version used for rescheduling and lifecycle updates. Notes, link changes, and their audit events commit together in their respective write transactions.

The notes and customer history migration is applied on Neon. Preflight verified seven existing migration checksums and both booking overlap constraints. The isolated rehearsal preserved existing allocations and lifecycle events and left the optional customer link empty for existing bookings. Post-deployment verification confirmed its foreign key, the note and customer history constraints, and the indexes for idempotency, history, and customer booking lookup.
