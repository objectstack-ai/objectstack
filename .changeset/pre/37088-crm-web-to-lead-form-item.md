---
'@objectstack/example-crm': patch
---

examples(crm): the public Web-to-Lead form is a `form` item

Clause-②: no
Metadata-protocol: none

The Web-to-Lead form moves out of `crm_lead`'s view container (its `formViews.web_to_lead` entry) into `src/forms/lead.form.ts`, a `defineForm` item named `crm_lead.web_to_lead` and listed in the stack's `forms:`. Its name, sections and submit answer stay as they were, and `GET /api/v1/meta/form` names the same form, now authored rather than projected. The lead view container now declares lists only.

**The public address moves from `/forms/contact-us` to `/forms/web-to-lead`** (`GET /api/v1/forms/web-to-lead`, `POST /api/v1/forms/web-to-lead/submit`). The showcase example's contact form holds `/forms/contact-us`, and two `form` items may not share one public address, so installing the CRM example into an environment that runs the showcase was refused (`409 FORM_ADDRESS_TAKEN`). An embed or link that pointed at the CRM example's `/forms/contact-us` must point at `/forms/web-to-lead`. The resolve door answers the same body at the new address, less the old shape's `form.data` binding.
