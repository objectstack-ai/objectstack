---
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

fix(approvals): after a send-back and a resubmission, the approval page and the inbox show the resubmitted values as submitted

Clause-②: no
Metadata-protocol: none

Before this, a request at a later round (or a later step) showed the values of the run's first submission as "As submitted", and marked the resubmitted values as "Changed", as if someone had edited the record after submitting it. The inbox row's figure and the amount sort also used the first submission's value.

- **Request page.** "As submitted" now draws, for each field, the value the record held when THIS request opened (the request's `opening_reading`). A field the opening reading does not hold, such as a formula or a summary, is drawn from the run's start copy (`payload`) as before. "Changed" marks only an edit made after this request opened. A display name the service resolved for the first submission's value is no longer drawn beside a different value.
- **Inbox.** A row's figure and the amount sort read the same value. The service's formatted text for the figure is kept only while it still names that value.
- A request served no opening reading (a reader the service withholds it from, or a request that could not read its record) is drawn from `payload` alone, as before. Nothing is stored or served differently: `payload` is still the run's start copy.
