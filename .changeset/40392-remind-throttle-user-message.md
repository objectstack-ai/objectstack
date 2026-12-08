---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): a reminder refused inside the cool-down tells the submitter, in their language, how long until the next one is accepted

Clause-②: no
Metadata-protocol: none

`POST /api/v1/approvals/requests/:id/remind` inside the reminder cool-down still answers `429 THROTTLED` with the same English `error`, and now also carries a `userMessage` in the caller's language (the request's `Accept-Language`, every language the approvals bundle ships): a reminder was already sent, and the next one can be sent in a stated wait, in hours and minutes rounded up to the minute. The wait is counted from the newest reminder and the same cool-down the throttle tests. The console's Send reminder action shows that text in its dialog and toast instead of the English sentence.
