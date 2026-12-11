---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): an address opens an action, never runs it

A page address that names a list action may open that action, and nothing more: its own param dialog, its own modal or form, or a question the user must accept. An action with none of those is asked first ("Run "{{action}}" now?", new key `actions.runFromAddressConfirm` in all eleven packs), and it runs only once the user accepts; declining runs nothing. An action that declares its own confirmation is asked that question, once, and an action with a param dialog opens its dialog with no extra question. This holds for every action kind and on every list that reads the address, the environment list included. No prop or metadata changed. Nothing to migrate.
