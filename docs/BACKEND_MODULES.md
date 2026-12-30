# Backend modules

| Phase 1 module | Workflow                                                                                                                               |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Admin access   | Operator bootstrap, login, session validation, logout, account creation, role and status updates, and branch assignments               |
| Audit          | Write administrative audit events with resource changes and filter records by actor and subject                                        |
| Branches       | Manage status, time zone, contact details, weekly operating periods and holiday closures                                               |
| Catalogue      | Manage dynamic categories, treatments, prices, variants, add-ons, images, branch prices, related services and resource requirements    |
| CMS            | Edit and publish revisions for pages, experiences, public therapist profiles, gallery, testimonials, FAQs, contact, banners and offers |
| Media          | Register hosted images and videos from approved HTTPS origins and attach them to content and services                                  |
| Enquiries      | Accept general contact, complaints and feedback with retry deduplication. Assign enquiries, update status, and record notes.           |

Use the CMS `PAGE` kind for Home, About, terms, privacy, and cancellation policies. Sections support ordered links to published content and services, images and calls to action. Staff schedules and operational therapist profiles belong to Phase 2.

CMS drafts and published revisions can coexist. Withdrawing content also removes it from public cross-references. Services have explicit publication and archival operations. An authorized catalogue edit updates the service and its branch configuration in one versioned transaction.

Phase 2 manages customer profiles and their consent events. Authorized managers can create, search, view, and update profiles, including active status and contact fields. Contact verification timestamps support a future verification workflow. Consent entries retain the supplied purpose and policy version and record withdrawals as separate events.

Staff administration covers service qualifications, branch assignments, shifts, breaks, and time off. Room administration covers branch rooms, categories, capacity, cleaning state, equipment requirements, and unavailability blocks. The availability module reads this configuration to check a requested service interval and return eligible staff and rooms.

Appointments handles public request intake, administrative staff and room allocation, walk-ins, and branch-scoped history. It shares the availability evaluator with the operational check and uses independent database overlap guards for staff and rooms. Walk-in intake, allocation, and audit commit together. Booking contact details remain separate from CRM profiles.

Rescheduling updates the active allocation under a version check and appends a transition with the old and new allocation. The original request supplies the branch, service, and duration for the availability check. Other bookings use only the current allocation when calculating occupancy.

Operators can record check-in, start, completion, or a no-show. A checked version and allowed status pair govern each change. The appointment history combines these changes with the original allocation and any reschedules.

Appointments stores internal notes and explicit links to CRM profiles. The customer module reads booking history through those links and applies the appointment module's branch access. Notes and customer-link changes are audited against the corresponding records.
