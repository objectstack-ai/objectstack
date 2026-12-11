---
"@objectstack/rest": patch
---

Clause-②: no
Metadata-protocol: none

The anonymous form doors (`GET /api/v1/forms/:slug` and `POST /api/v1/forms/:slug/submit`) serve allow-listed form keys and honour the form's declared expiry.

- The resolve answer's `form` carries only the keys a public renderer needs to draw and submit the form: `type`, `layout`, `columns`, `title`, `description`, `defaultTab`, `tabPosition`, `allowSkip`, `showStepIndicator`, `sections`, `groups`, `submitBehavior`, `buttons` and `defaults`. The `sharing` block is no longer part of the answer. A client that read `form.sharing` from this answer reads the form's address from the answer's own `slug`.
- A form whose `sharing.expiresAt` has passed is closed on both doors: each answers `404 FORM_NOT_FOUND`, as for a form that is not public, and nothing is written. An `expiresAt` that is not a readable date closes the form too.
