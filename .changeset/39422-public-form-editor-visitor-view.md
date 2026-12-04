---
'@objectstack/spec': patch
'@objectstack/rest': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): Studio's public-form editor shows what a visitor gets: a field the public address never serves is flagged, the preview has the live buttons, a Chinese title derives the address

Clause-②: yes
Metadata-protocol: none

Who sees it: an administrator building a public form in Studio (Studio → an object → Forms).

- **A field the public address never serves is no longer a surprise.** A public form's address drops every `lookup`, `master_detail` and `user` field, and the server-managed columns, from what it serves, so a visitor never sees them. On a form with a public address the editor no longer offers such a field in Add field, flags one already on the form as "Not on the public form", and leaves it out of the preview. A field the object requires but the address never serves is no longer demanded on a public form (so such a form still saves); the editor says instead that a rule, hook or default must set it, or every submission is refused. The served form is unchanged: dropping the field stays right, the author is now told.
- **One rule for both.** `@objectstack/spec/security` exports `isPublicFormServedField(name, def)` and `PUBLIC_FORM_NEVER_SERVED_FIELD_TYPES` beside `PUBLIC_FORM_SERVER_MANAGED_FIELDS`. `GET /api/v1/forms/:slug` strips by it (same fields as before), and the editor reads it.
- **The preview's buttons are the live page's.** It showed Cancel and Create; on a public form it now shows only the submit button, named as the visitor reads it (the form's own label, else Submit); a form an action opens keeps Cancel, as its in-app page draws it.
- **The address derives from a Chinese title.** A new form's address follows its title through pinyin, as Studio's other create doors derive names (维修中心 → `weixiu-zhongxin`); an address the author typed is kept.
- **A blank after-submit message says what a visitor sees.** The two fields show the default thank-you texts the live page falls back to, with a line saying a visitor sees them after submitting.
