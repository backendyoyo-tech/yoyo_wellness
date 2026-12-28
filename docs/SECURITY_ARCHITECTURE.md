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
