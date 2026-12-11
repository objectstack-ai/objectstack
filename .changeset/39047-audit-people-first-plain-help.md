---
'@objectstack/plugin-audit': patch
'@objectstack/platform-objects': patch
'@objectstack/service-settings': patch
---

fix(setup): the audit log opens on people's actions, the unused time zone field is hidden, and settings help leads with a plain sentence

- Audit log: the default view is now "People's actions" (rows with a user). Rows a service or the system wrote are listed by "All, including system events", the view switcher being the toggle (ADR-0047 §3.4a). Nothing is deleted or hidden from the API.
- Business unit and Organization: the Timezone field is hidden from forms and lists. The column stays; the organization's working timezone is set under Settings → Localization.
- Authentication, Access policy and Localization: the help of five fields (allowed IP ranges twice, timezone, language, currency) opens with what the field does, and names the standard and its example after it.

Clause-②: no
