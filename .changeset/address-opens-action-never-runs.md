---
'@object-ui/app-shell': minor
'@object-ui/components': minor
'@object-ui/i18n': minor
'@objectstack/spec': minor
---

Clause-②: no
Metadata-protocol: semantic

fix(console): an address opens an action, never runs it

A page address that names a list action (the nav item's `runAction`) may open that action, and nothing more: its own param dialog, its own modal or form, or a question the user must accept. An action with none of those is asked first whether to run it now (new key `actions.runFromAddressConfirm` in all eleven packs), and it runs only once the user accepts; declining runs nothing. An action that declares its own confirmation is asked that question, once, and an action with a param dialog opens its dialog with no extra question. This holds for every action kind, the spec-default kind included, and on every list that reads the address, the environment list included.

The published meaning of `runAction` changes accordingly: its description in `@objectstack/spec`, the apps and actions guides and the generated reference now say "open this declared action on arrival" instead of "auto-run" it. No key, type or accepted value changed. Nothing to migrate: an action that needs no confirmation today now asks one question before it runs.

This builds on the list deep link's open-only renderers (`addressOpens`): where those alone leave an action with no dialog of its own unopened, the console now asks the question instead, so the link still reaches the action the nav entry names. `@object-ui/components` exports `opensASurface(action)`, the one test for the kinds whose dispatch only opens a surface (`modal` / `form` with no `operation`), and `addressOpens` counts those kinds, so a deep link to a modal or form action opens it with no extra question.
