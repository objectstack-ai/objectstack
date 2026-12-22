---
'@objectstack/skills': patch
---

docs(skills): the i18n key map names every key of a flow translation

Clause-②: no
Metadata-protocol: none

`skills/objectstack-i18n/SKILL.md`: the `flows.{flow}` entry of the key map now lists every key the flow translation schema declares (`packages/spec/src/system/translation.zod.ts`). It gains the flow's own `label`, `successMessage` and `errorMessage`, a screen's `description` beside its `title`, and a screen field's `label`, `placeholder`, `inlineHelpText` and `options.{value}`. The keys the entry already listed (`approvals`, `nodes`, `notices`, `refusals`, `records`) keep their spelling; `approvals` and `nodes` are written as one `{approvals,nodes}.{node_id}.label`. An author filling a locale from the map can now find where a flow's name, its completion and failure text and its screen copy go.

Four clauses of the same file are cut to pay for it, each a fact the file still states elsewhere: that `defineTranslationBundle` assembles the locales (the example under that sentence), that `os validate` does not judge a platform app's navigation ids (first check 3), the pointer from the child-table bullet to the related-list bullet (which is still there), and that a book group is never keyed by position (the map's `groups.{group_key}`). The flow bullet's "(any other kind)" now reads "(all others)". The file goes from 9024 to 9022 bytes and stays at 2251 tokens by the ratchet's count; its ceiling is not raised.
