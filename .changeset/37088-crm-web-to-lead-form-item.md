---
'@objectstack/example-crm': patch
---

examples(crm): the public Web-to-Lead form is a `form` item

Clause-②: no
Metadata-protocol: none

The Web-to-Lead form moves out of `crm_lead`'s view container (its `formViews.web_to_lead` entry) into `src/forms/lead.form.ts`, a `defineForm` item named `crm_lead.web_to_lead` and listed in the stack's `forms:`. Its name, sections, `/forms/contact-us` link and submit answer stay as they were: `GET /api/v1/meta/form` names the same form, now authored rather than projected, and the anonymous resolve door answers the same body less the old shape's `form.data` binding. The lead view container now declares lists only.
