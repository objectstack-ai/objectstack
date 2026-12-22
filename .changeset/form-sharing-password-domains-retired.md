---
"@objectstack/spec": minor
---

feat(spec)!: a form's sharing block no longer declares `password` or `allowedDomains`

Clause-②: no (narrowing)

Metadata-protocol: narrowed

<!-- adr-0087: registered form-sharing-password-domains-removed, ui-form-sharing-password-domains-retired -->

**BREAKING** accept-set narrowing on the form sharing surface (`@objectstack/spec`), ADR-0049 enforce-or-remove.

A public form is served to anonymous callers. Its public access is its address (`publicLink`), its two switches (`enabled`, `allowAnonymous`) and its `expiresAt`, and a form closes at its `expiresAt`. A form has no password gate and no email-domain gate, so the two keys that declared one are retired.

- **FROM → TO.** `sharing: { …, password, allowedDomains }` on a form (a view's `form` and `formViews.<key>`, a form view item's `config`, a flattened form overlay, a `form` item) → `sharing: { … }`. Nothing on the form replaces them.
- **The one-line fix.** Delete `password` and `allowedDomains` from the form's `sharing` block. `os migrate meta --from 19.0` lists the edits for existing sources, and `--write` applies them. A stored row is converted when it is read (the `form-sharing-password-domains-removed` conversion), so a form saved with either key keeps loading. Then decide whether the form should stay public: set `enabled: false` to stop serving it, or an `expiresAt` to close it at a moment. A record that should sit behind a password is shared through a share link, which takes one.
- **What the parse says.** "`sharing.password` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — a public form has no password gate: …" and "`sharing.allowedDomains` was removed in @objectstack/spec 19.1.0 (ADR-0049 enforce-or-remove) — a public form has no email-domain gate: …", at every form door. TypeScript rejects either key at the authoring site. The spellings `domains`, `allowedDomain` and `emailDomains`, which used to be answered with a rename onto `allowedDomains`, are answered with the retirement.
- **Unchanged.** `enabled`, `allowAnonymous`, `publicLink` and `expiresAt`. The `expiresAt` description now says what the form doors do with it.

The retirement kit: the `retiredKey()` tombstones on `SharingConfigSchema` (the form view and the `form` item carry it by reference); the D2 conversion `form-sharing-password-domains-removed` (protocol 19, retired from the load path, reaching `form`, `formViews.*`, form view items, flattened form overlays and `forms[]`); `RETIRED_KEYS_BY_MAJOR[19]` rows `ui/SharingConfig:password` and `ui/SharingConfig:allowedDomains`; the D3 entry `ui-form-sharing-password-domains-retired`; the liveness row `form.json` `sharing` notes the retirement and stays live on the block.
