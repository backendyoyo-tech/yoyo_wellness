# Business decisions required

| Area            | Decision needed                                                                            | Backend handling                                                                                |
| --------------- | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| Catalogue       | Actual services, categories, variants, durations, prices, currencies and add-ons           | Authorized admins create records. The database starts without catalogue data.                   |
| Locations       | Branch details, IANA time zones, operating hours, holidays and branch prices               | Store supplied values. Empty schedules produce no usable availability.                          |
| Booking         | Confirmation, prepayment, temporary holds, rescheduling, cancellation and no-show handling | Keep these policies explicit and branch-configurable before accepting bookable slots.           |
| Resources       | Staff skills, capacity rules, room requirements, breaks and leave approval                 | Assign from approved operating data.                                                            |
| CRM and support | Consent wording, retention, deletion requests and enquiry handling policies                | Limit intake to contact and request information. Approve a retention policy before live intake. |
| Revenue         | Payment provider, tax, refund, invoice and reconciliation policies                         | Use explicit provider and policy configuration before taking payments.                          |
| Products        | Membership validity, package expiry, rollover, voucher and discount rules                  | Derive dates and limits from approved plan or offer terms.                                      |
| Staff           | Commission, compensation and performance policy                                            | Treat these as future configurable workflows.                                                   |
| Inventory       | Procurement thresholds and treatment consumption quantities                                | Require explicit quantities and rules from operators.                                           |
| Publication     | Approved content, media origins, public therapist profiles and review moderation           | Admins publish approved content explicitly.                                                     |
| Messaging       | Providers, sender identities, consent and templates                                        | Integrate only approved and configured channels.                                                |
