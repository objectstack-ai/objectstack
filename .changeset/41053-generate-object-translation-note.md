---
'@objectstack/cli': patch
---

fix(cli): `os generate object` names the translation keys the new object lacks in each declared locale, and the file to add them to

Clause-②: no
Metadata-protocol: none

In a project that declares locales besides its source locale (a Starter made with zh-Hans and en, say), `os generate object ticket` now prints, after the permission-set note, the keys each of those locales lacks for the new object and where they go:

```text
⚠ zh-Hans has no translation of acme_crm_ticket yet: its menu entry, list and form show the en labels there
    Add these keys to `src/translations/zh-Hans.translation.ts`:
      objects.acme_crm_ticket.label
      objects.acme_crm_ticket.pluralLabel
      objects.acme_crm_ticket.fields.name.label
      objects.acme_crm_ticket._sections.details.label
```

The keys are read the way `os i18n check` reads the stack, so adding exactly these turns `i18n:check --strict` green for the object. Locales lacking the same keys share one note. A project that declares only its source locale gets no note. Nothing is written to a translation file: the generator still writes the source language only.
