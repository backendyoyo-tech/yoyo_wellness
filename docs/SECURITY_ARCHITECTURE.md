# Security architecture

Bootstrap creates the first owner in a serializable transaction when the account table is empty. The command takes credentials from the process environment. Passwords use salted Node.js scrypt with bounded parameters and constant-time comparison. Login uses a database-backed account limit, a per-process IP limit and a uniform invalid-credential response. [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)

| Role                                                                | Phase 1 permissions                                                   |
| ------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `SUPER_ADMIN`                                                       | All Phase 1 permissions, including account management and audit reads |
| `BUSINESS_MANAGER`                                                  | Global branches, CMS, catalogue, media, and enquiries                 |
| `BRANCH_MANAGER`                                                    | Read and update explicitly assigned branches                          |
| `CUSTOMER_SUPPORT`                                                  | Enquiries and internal enquiry notes                                  |
| `RECEPTIONIST`, `THERAPIST`, `INVENTORY_MANAGER`, `FINANCE_MANAGER` | Session access and logout until their operational workflows ship      |

Owner recovery and additional owner accounts require a separately reviewed operational process. Account role, password, status, and branch-scope changes revoke existing sessions. Account status and permissions are checked on every protected request.

Sessions use opaque random credentials and expire after eight hours. The database stores token digests. Production uses a Secure, HttpOnly, SameSite Strict host cookie. Put browser admin and API hosts on the same site and configure the exact admin origin in `CORS_ORIGINS`. Admin mutations require a session-bound CSRF token. Browser origin checks also apply to login. [OWASP CSRF Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html)

IP limits use the direct client address. Configure an upstream rate limit for multiple instances or a reverse proxy. Helmet, the JSON size limit, allowlisted CORS, Zod, safe Prisma queries, selective API projections, and centralized errors remain in the request path. Application logs omit request payloads, credentials and raw database errors. CMS copy is intended for plain-text rendering, and the server links to hosted media without fetching it.

Approve retention and enquiry access policies before accepting live contact data. Include expired sessions and login-counter cleanup in deployment maintenance.

The customer API grants profile and consent access to `SUPER_ADMIN` and `BUSINESS_MANAGER`. Customer fields are explicitly selected and use the admin route's no-store response header. Profile and consent writes use optimistic versions and commit with a metadata-only audit event. Define customer retention and branch access before onboarding live customer records.

The staff registry, branch assignments, global time off, and room category writes require a global management role. Branch managers can read and replace the schedules of staff already assigned to their branches, and manage rooms and room blocks in those branches. Out-of-scope resource lookups return `404`. Schedule and room mutations require an authenticated session, CSRF validation, and audit logging.

Operational availability checks require an authenticated global manager or a manager assigned to the requested branch. They expose candidate IDs and blocker codes without staff contact information, customer records, or leave details.

Appointment administration requires the `appointments` permission. It is granted to `SUPER_ADMIN`, `BUSINESS_MANAGER`, and `BRANCH_MANAGER` within assigned branches. Public request intake is rate-limited and returns a receipt without contact details. Administrative responses are marked private through `Cache-Control: no-store`. Appointment audits record actors and record IDs, with contact information confined to the request record.

Walk-in allocation requires the same permission, branch scope, and CSRF validation. Walk-in idempotency keys are scoped to the branch and checked against the original payload. Appointment history enforces the same branch scope and returns event timestamps and operator IDs.

Rescheduling uses the same authenticated appointment role, branch scope, and CSRF checks. Its idempotency keys are scoped to the appointment, and the supplied version prevents a stale operator view from overwriting a newer allocation. The history and audit event commit with the new allocation and contain no customer contact data.

Lifecycle transitions use the same permission, branch scope, and CSRF checks. A version check prevents a concurrent reschedule or status change from overwriting the last committed action. The status history stores operator IDs, statuses, and timestamps.

Internal appointment notes require access to the appointment's branch, and note writes also require CSRF validation. The note body is returned only by the notes API. Audit events contain the author, note ID, request ID, and timestamp. Customer links can be changed by operators with both CRM and appointment permissions. Branch managers can read booking history only through existing linked appointments in their assigned branches, without access to CRM profiles or other branch totals.
