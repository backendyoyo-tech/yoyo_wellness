# API documentation

Business routes use `/api/v1`. The development OpenAPI document at `/docs/openapi.json` describes request bodies, query parameters, status codes, and permissions. Swagger UI is available at `/docs/`.

| Public path                                                                                                                                                                     | Operations                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `/public/pages`, `/public/experiences`, `/public/therapists`, `/public/gallery`, `/public/testimonials`, `/public/faqs`, `/public/contact`, `/public/banners`, `/public/offers` | GET collections or GET `/{slug}` for published content                                                  |
| `/public/services`, `/public/services/{slug}`, `/public/services/categories`                                                                                                    | GET the published catalogue and categories                                                              |
| `/public/branches`, `/public/branches/{slug}`                                                                                                                                   | GET active branches and their hours and holidays                                                        |
| `/public/contact`                                                                                                                                                               | POST a contact enquiry, complaint or feedback. An optional UUID `Idempotency-Key` deduplicates retries. |

| Administrative path                                                        | Operations                                                                   |
| -------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `/admin/auth/login`, `/admin/auth/session`, `/admin/auth/logout`           | POST login, GET session, POST logout                                         |
| `/admin/accounts`, `/admin/accounts/{id}`                                  | GET and POST accounts, PATCH an account                                      |
| `/admin/audit-logs`                                                        | GET audit events                                                             |
| `/admin/branches`, `/admin/branches/{id}`                                  | GET and POST branches, GET and PUT a branch                                  |
| `/admin/services/categories`, `/admin/services/categories/{id}`            | GET and POST categories, PUT category labels and order                       |
| `/admin/services`, `/admin/services/{id}`                                  | GET and POST services, GET and PUT a service                                 |
| `/admin/services/{id}/publication`, `/admin/services/{id}/archive`         | POST publication or archive changes                                          |
| `/admin/cms`, `/admin/cms/{id}`, `/admin/cms/{id}/revisions`               | GET content, draft details and revisions, POST new content at the collection |
| `/admin/cms/{id}/draft`, `/admin/cms/{id}/publication`                     | PUT a draft revision, POST a publication change                              |
| `/admin/media`                                                             | GET and POST hosted media references                                         |
| `/admin/enquiries`, `/admin/enquiries/{id}`, `/admin/enquiries/{id}/notes` | GET enquiries and notes, PATCH assignment or status, POST an internal note   |

Admin mutations require an active session and the `X-CSRF-Token` from login or session. A stale, versioned write returns `409`. Collections accept `page`, `limit`, and `order` and return a `pagination` object. Successful JSON uses `success` and `data`. Errors carry `error.code` and `error.message`. The `X-Request-Id` header correlates server logs.

Weekly hours use branch-local time. Day `0` is Sunday and day `6` is Saturday. Start and end values count minutes from midnight. Split an overnight schedule at midnight into separate intervals. Holiday entries are branch-local calendar dates and close the whole date. Monetary amounts are integer minor units, with an explicit three-letter currency for base or branch prices.

## Phase 2 customer API

The following routes appear in OpenAPI when `CUSTOMER_CRM_ENABLED=true` and the customer schema is installed in the intended environment. Access requires the customer-management permission.

| Administrative path              | Operations                                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `/admin/customers`               | GET paginated profiles filtered by status or search, POST a profile                                           |
| `/admin/customers/{id}`          | GET a profile, PUT a replacement profile with its current version                                             |
| `/admin/customers/{id}/consents` | GET the ordered ledger, POST a grant or withdrawal with purpose, policy version, and current customer version |

Recording consent returns the new customer version. A stale profile or consent operation returns `409`. Contact verification timestamps reset independently when their corresponding values change.

## Phase 2 staff and room management

These routes appear in OpenAPI when `STAFF_ROOMS_ENABLED=true`. Apply the staff and room migration to the intended environment first.

| Administrative path                                                         | Operations                                                                    |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `/admin/staff`, `/admin/staff/{id}`                                         | GET and POST staff profiles, GET and PUT a profile and service qualifications |
| `/admin/staff/branches/{branchId}`                                          | GET the staff roster at a branch                                              |
| `/admin/staff/{id}/branches`, `/admin/staff/{id}/branches/{branchId}`       | POST an assignment, GET and PUT a recurring schedule with breaks              |
| `/admin/staff/{id}/time-off`, `/admin/staff/{id}/time-off/{entryId}/cancel` | GET and POST time-off windows, POST a cancellation                            |
| `/admin/rooms/categories`, `/admin/rooms/categories/{id}`                   | GET and POST room categories, PUT a category                                  |
| `/admin/rooms`, `/admin/rooms/{id}`                                         | GET and POST branch rooms, GET and PUT room details and equipment             |
| `/admin/rooms/{id}/blocks`, `/admin/rooms/{id}/blocks/{blockId}/cancel`     | GET and POST unavailability windows, POST a cancellation                      |

Shift and break minutes are local to the assigned branch. Time off and room blocks require ISO timestamps with an explicit offset or `Z`. Adjacent intervals are accepted. Overlapping current time-off or room-block records return `409`. Versioned writes and block cancellations retain audit history. Branch managers can manage schedules and rooms in assigned branches.

## Operational availability check

`GET /api/v1/admin/availability/check` is enabled with staff and rooms or with appointments. It requires `branchId`, `serviceId`, `startsAt` as an ISO timestamp with an explicit offset or `Z`, and `partySize` for the minimum room capacity. Optional `variantId` selects the recorded variant duration. Optional `staffId` and `roomId` narrow the result.

The response includes the requested interval in UTC, the branch time zone, eligible staff and room IDs, an `available` boolean, and any blockers. The check requires an active branch, a published service configured at that branch, full coverage by branch hours, and one eligible staff member and one eligible room. It checks holidays, staff qualifications, shifts and breaks, uncancelled time off, current room cleaning state, capacity, configured equipment quantities, and uncancelled room blocks. A window ending at the start of a break or block remains clear at that boundary.

With appointments enabled, availability excludes staff and rooms occupied by overlapping allocations. The check is read-only. The booking operation runs its own check inside the write transaction. Capacity and equipment requirements apply to one requested service.

## Phase 2 appointment APIs

Apply the appointment migrations to the intended database before enabling `APPOINTMENTS_ENABLED`. These paths are under `/api/v1` and appear in OpenAPI when enabled.

| Method and path                               | Behavior                                                                                                                |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `POST /public/appointments/requests`          | Submit an appointment request and receive a receipt with `accepted` and `id`.                                           |
| `GET /admin/appointments/requests`            | List branch-scoped requests with optional `branchId` and `state` (`REQUESTED` or `ALLOCATED`).                          |
| `GET /admin/appointments/requests/{id}`       | Read a request and its allocation, if one exists.                                                                       |
| `POST /admin/appointments/requests/{id}/book` | Allocate the selected staff member and room for the requested interval.                                                 |
| `POST /admin/appointments/walk-ins`           | Record an in-person intake and allocate staff and a room in one transaction.                                            |
| `GET /admin/appointments`                     | List branch-scoped appointments with optional `branchId`, `source`, `status`, `startsFrom`, and `startsBefore` filters. |
| `GET /admin/appointments/{id}`                | Read an allocated appointment.                                                                                          |
| `POST /admin/appointments/{id}/reschedule`    | Move an allocated appointment and record the old and new allocations.                                                   |
| `POST /admin/appointments/{id}/transitions`   | Record check-in, start, completion, or no-show.                                                                         |
| `GET /admin/appointments/{id}/history`        | Read the appointment timeline, including customer link changes.                                                         |
| `GET /admin/appointments/{id}/notes`          | List paginated internal notes in the appointment's branch.                                                              |
| `POST /admin/appointments/{id}/notes`         | Append an internal note and record its author and audit event.                                                          |
| `PUT /admin/appointments/{id}/customer`       | Set or clear an explicit CRM link.                                                                                      |
| `GET /admin/customers/{id}/appointments`      | List the customer's linked bookings in authorized branches.                                                             |

Public submissions require `branchId`, `serviceId`, `startsAt` with a UTC offset or `Z`, an integer `partySize`, `contactName`, and at least one of `email` or `phone`. Optional `variantId` and `preferredStaffId` record the preference. The published service must be offered at the selected active branch. Send a UUID in `Idempotency-Key` to safely retry the same payload. A new submission returns `201`, an identical replay returns `200`, and reuse of the key for a different payload returns `409`. The public response contains no contact data.

Allocation requires `staffId`, `roomId`, and an administrative session with the `appointments` permission and CSRF token. The server rechecks the requested interval and returns `201` on allocation, `200` on an identical retry, or `409` for an unavailable interval, stale duration or variant, or a different allocation of the same request. List endpoints accept `page`, `limit`, and `order`. Branch managers can access only their assigned branches.

Walk-ins require the same permission and CSRF protection, a UUID `Idempotency-Key`, and `branchId`, `serviceId`, `startsAt`, `partySize`, `contactName`, `staffId`, and `roomId`. The operator supplies `startsAt` with an explicit UTC offset or `Z`. `variantId`, `email`, and `phone` are optional. A successful allocation returns `201`. A retry in the same branch with the same key and payload returns `200` and the existing appointment's current allocation. A conflicting schedule or reuse of the key with a changed payload returns `409`. When allocation fails, no walk-in request is saved.

Appointment lists can filter by `PUBLIC_REQUEST` or `WALK_IN`, current `status`, and the current appointment start window. `startsFrom` includes its boundary and `startsBefore` excludes its boundary. Appointment responses include the current `version` and `status`. On the request list, `state=ALLOCATED` selects requests with an appointment in any lifecycle status.

Rescheduling requires the existing appointments permission, branch access, a CSRF token, and a UUID `Idempotency-Key`. Supply the current `version`, new `startsAt` with `Z` or an explicit offset, `staffId`, and `roomId`. A new move requires `ALLOCATED` status. The appointment retains its branch, service, requested duration, and original intake. The server rechecks the schedule and resources before moving the allocation. A new reschedule returns `201` with `previous` and `next` allocations and the new version. An identical retry returns `200` with the original transition, even after later moves or status changes. A stale version, an ineligible status, a conflicting slot, a changed service duration or removed variant, or a different payload using the same key returns `409`. An unchanged allocation returns `400`.

To change an appointment's status, submit its current `version` and the target `status` with an administrative session, branch access, CSRF token, and UUID `Idempotency-Key`. The allowed paths are `ALLOCATED → CHECKED_IN → IN_PROGRESS → COMPLETED` and `ALLOCATED → NO_SHOW`. A new transition returns `201` with its recorded event. An identical retry returns `200` with the same event, even after later actions. A stale version, a transition invalid for the current status, or changing a payload for the same key returns `409`. A status outside the supported action set returns `400`.

History returns `appointmentId`, `source`, the current `version` and `status`, and ordered `events`. Online appointments show `REQUEST_SUBMITTED` followed by `APPOINTMENT_ALLOCATED`. Walk-ins show `WALK_IN_ALLOCATED`. Initial allocations contain their original time and resources. Each `APPOINTMENT_RESCHEDULED` event includes both allocation snapshots. Each `APPOINTMENT_STATUS_CHANGED` event includes the previous and new statuses. Both events include the operator ID, timestamp, and resulting version. The public submission event has a null `actorId`. The timeline contains no contact data.

### Internal notes and customer booking history

Notes are staff-only and append-only. To add a note, send a plain-text `body` of 1–4,000 characters with an administrative session, CSRF token, and UUID `Idempotency-Key`. The appointment's branch determines access. A new note returns `201`. An identical retry from the same author returns `200` with the stored note. Reusing the key for different content or another author returns `409`. Notes are excluded from booking, public, timeline, and audit responses. The note list returns body, author ID, and timestamp. To audit its creation, an authorized audit reader can query `/admin/audit-logs?target=AppointmentNote&targetId=<note-id>`.

Customer linking and booking history require both the CRM and appointment features. To link an appointment, send its current `version` and a `customerId` with both the `appointments` and `customers` permissions and a CSRF token. A `null` ID removes the link. An actual change advances the appointment version and writes an `APPOINTMENT_CUSTOMER_CHANGED` timeline entry and an `APPOINTMENT_CUSTOMER_CHANGE` audit event. Contact details never automatically assign an appointment to a customer.

Booking history requires the `appointments` permission and uses the same pagination and filters as the appointment list. Branch managers see only linked appointments in assigned branches, and their pagination total includes only those rows. A customer without a booking in their scope returns `404`. Global managers can retrieve an empty history for an existing customer. Booking history returns allocation details and current status without CRM profile fields, contact details, or note bodies.
