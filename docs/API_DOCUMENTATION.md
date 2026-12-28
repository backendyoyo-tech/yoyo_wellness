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
