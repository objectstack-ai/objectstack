---
'@objectstack/spec': patch
'@objectstack/plugin-email': patch
'@objectstack/rest': patch
---

feat(rest, plugin-email): preview an email template through the real send-time renderer, the pending draft when one exists

Clause-②: yes
Metadata-protocol: none

Who sees it: an administrator who previews an email template, and anyone reviewing a template the AI assistant or an MCP client left as a pending draft.

- **New door `POST /api/v1/email/render`.** It renders a saved email template by name against sample values the caller types, through the same locale ladder, required-variable check and renderer a send uses. Nothing is delivered, nothing is queued, no mail-log (`sys_email`) row is written and no business record is read. It requires the mail capability (`manage_platform_settings`), as the send door does. The body is a closed set: `template` (required), `data`, `locale`, `timezone`, `currency`, `package`, `previewDrafts`; any other key, an inline subject or body included, is refused `400`.
- **The pending draft.** With `previewDrafts: true`, a caller the draft-read admission admits (the system, or a holder of `studio.access`, `setup.access` or `manage_metadata`) gets each language member's pending draft where one exists, and a template that exists only as a draft renders. A caller it does not admit gets the published rendering, never a refusal.
- **The answer says what it rendered:** `version` (`draft` or `published`), `locale`, and for a draft its `publishVerdict`, what a publish of that draft would refuse. The send's own refusals keep their sentence: a missing required variable answers `400` with `details.refusal: 'MISSING_VARIABLES'`, an unknown template `404`.
- **Contract (`@objectstack/spec`, additive):** `RenderTemplateInput.previewDrafts?`, `RenderTemplateResult.resolved?` and the new `RenderedTemplateVersion` type. `SendTemplateInput` is unchanged, and `sendTemplate` never reads a draft, even when its input object carries the key.
- **`@objectstack/plugin-email`:** `renderTemplate` sets `resolved` on every render; `TemplateLoadOptions.previewDrafts?` and `EmailTemplateRow.draft?` carry the draft read through the registry loader. A replacement `TemplateLoader` that ignores the option renders the published row, labelled published.
