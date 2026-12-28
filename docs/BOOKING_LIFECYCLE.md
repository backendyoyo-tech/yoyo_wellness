# Booking lifecycle proposal

Begin with requested, confirmed, checked in, in progress, completed, cancelled and no-show states once booking workflows are implemented. A request can be accepted or cancelled. A confirmed booking can be checked in, cancelled, marked as no-show, or replaced by an atomic reschedule operation that preserves history. Check-in leads to in-progress and completion. Cancellation is independent of refund processing.

Add payment and hold states only after their policies are approved. Availability uses branch time zones and operating hours, service duration, therapist skills and shifts, breaks and leave, and room or resource eligibility. Recheck assignments inside each write transaction and use database-enforced overlap protection for therapist and exclusive resources. Record who changed an appointment and why.
