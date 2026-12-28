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
