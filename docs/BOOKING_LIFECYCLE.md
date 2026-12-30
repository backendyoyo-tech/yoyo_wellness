# Appointment request and allocation lifecycle

1. `REQUESTED` begins when a public submission records the branch, service, requested time, and contact details. The request may include a variant and a preferred staff member. The receipt acknowledges intake. The request consumes no staff or room capacity.
2. `ALLOCATED` begins when an authorized administrator selects a staff member and room and the allocation commits. The server checks availability for those exact resources at the recorded time, verifies that the requested duration still matches the catalogue, and writes the appointment and audit event together. The allocation reserves capacity for the recorded interval.

A walk-in enters `ALLOCATED` in one transaction. The operator supplies the start time and selects the service, staff member, and room. The server checks the same operating hours, qualifications, schedules, and resource occupancy used for public requests. A rejected walk-in leaves no pending request. A successful one records a single `WALK_IN_ALLOCATED` timeline event with the operator and timestamp.

Request status is derived from the presence of an appointment. The appointment itself has a recorded lifecycle status and begins at `ALLOCATED`. Repeating an allocation with the same request and original resources returns the existing appointment at its current allocation. Use rescheduling to change the time or resources while the appointment is `ALLOCATED`. A missing variant or changed duration requires a fresh request. Back-to-back appointments can share resources when the first ends at the next start.

Rescheduling keeps the appointment in `ALLOCATED`. An authorized operator supplies the current version and the proposed time and resources. The new allocation replaces the current one only when the transaction commits with its audit event and history entry. A conflict leaves the previous allocation and history intact. The original request remains unchanged. The history retains each before-and-after snapshot in version order.

## Operator status changes

| Current status | Allowed next status       |
| -------------- | ------------------------- |
| `ALLOCATED`    | `CHECKED_IN` or `NO_SHOW` |
| `CHECKED_IN`   | `IN_PROGRESS`             |
| `IN_PROGRESS`  | `COMPLETED`               |
| `COMPLETED`    | Terminal                  |
| `NO_SHOW`      | Terminal                  |

Authorized operators record these actions manually. Status changes and reschedules share the appointment version, so a competing action with an older version returns a conflict. The status change, history entry, and audit event commit together. The timeline preserves the original intake, allocations, and operator actions. Existing appointments begin at `ALLOCATED` after the migration. Scheduled resource reservations remain in place for the recorded interval after a status change.

Customer confirmation, deposit collection, cancellations, holds, and timing or fee policies for attendance remain pending approval. A later cancellation workflow must preserve booking history and keep refunds separate. See the [business decisions register](BUSINESS_DECISIONS_REQUIRED.md).

The availability check uses the configuration at allocation time. Later changes to schedules, time off, or room blocks do not automatically move or cancel existing appointments. Appointment history displays intake, allocations, and status changes. The list can look up appointments by start date, source, and current status.
