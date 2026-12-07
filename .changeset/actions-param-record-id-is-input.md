---
'@objectstack/skills': patch
---

docs(skills): the actions page of objectstack-ui says a record id in an action's own params is input the body checks, and its examples check it

Clause-②: no
Metadata-protocol: none

`skills/objectstack-ui/rules/actions.md`, in the section on the body's `ctx`, now says which ids the platform reads as the caller for an action body or a registered handler: the call's `recordId` and its `_selectedIds`, and no other. A record id that arrives in the action's own params (a lookup param, or a custom key a handler action passes through) is the body's input, and the body, which runs trusted, reads that row and refuses unless the app's rule for that object lets `ctx.user` use it (its owner; an active catalogue row).

The page's examples now follow that rule. The add-to-campaign example reads the campaign and refuses one the caller does not own, with a declared `NOT_OWNER` refusal. The add-invoice-line example refuses a product that is missing or inactive before copying its price. The convert-lead example keeps its `record.is_converted == false` guard and its `successMessage`.

The skill's evals change to match: `skills/objectstack-ui/evals/views-apps-actions-pages.json` eval 3 expects the campaign body to check the campaign against `ctx.user` (and asserts `ctx.user`), and eval 18 expects the product check and no longer says the trusted body may read the price without one (and asserts `refusals`).

`content/docs/ui/actions.mdx` says the same under "Authorization inside an action", beside the text on the selection read and the param pass-through, and points at the flow start door, which does load an input a flow reads as a record id in the caller's own scope.

Nothing in the platform changes; this is how the action door already behaves. A caller-scoped read for action bodies is a separate card (#40212).

The file's token ceiling moves from 4071 to 4172 (`scripts/check-skills-token-ratchet.mjs`), after paying down first in the same file: the `ctx` sentence's words "server-side", "target" and "scoped"; the `errorMessage` line of the reassign example (the `successMessage` / `errorMessage` bullet above it still teaches the key); the `timeoutMs` line and the `status` value of the add-to-campaign example (a body's `timeoutMs` is taught in objectstack-data, `references/data-hooks.md`); and a few connecting words in the new-tab warning and the closing note on lines written past the action.
