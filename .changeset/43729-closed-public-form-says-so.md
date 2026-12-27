---
'@objectstack/cli': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
---

fix(console): a visitor to a public form that is missing or switched off reads a sentence, not JSON

Clause-②: yes (widening)
Metadata-protocol: none

Opening the published link of a public form that is switched off or never existed (`/forms/SLUG`) showed the server's JSON not-found answer as the whole page. The link now redirects to the public form page, which says in the visitor's language: "This form does not exist or no longer accepts responses." A visitor who submits a form that was switched off after they opened it reads the same sentence instead of the server's English text, and what they typed stays on the page. The sentence is the same for a missing form and a switched-off one, so the link still does not tell which it was.

The form API is unchanged: it answers `404 FORM_NOT_FOUND` as before, a `429` on the link is still passed through, and an app that serves a path under `/forms/` itself keeps it. The language packs gain one text, `publicForm.unavailable`.
