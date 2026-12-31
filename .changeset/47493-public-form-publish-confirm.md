---
'@object-ui/app-shell': patch
'@object-ui/console': patch
'@object-ui/i18n': patch
---

feat(studio): publishing a public form asks first, and says who will be able to submit it

Clause-②: yes (widening)
Metadata-protocol: none

- A publish that opens a public form now asks before anything goes live. The question names the form and its address, says that anyone who has the address can submit it without signing in, and says where to switch it off (Setup → Public forms). Cancel publishes nothing.
- It is one question for every place that publishes a draft form: the form editor, Publish all in Studio, the pending changes on the workbench, the draft preview bar, and the draft card in the AI chat.
- It is asked only when an address that is closed now would open: a first publish, a new address, or a switched-off form that the draft switches on. Publishing a change to a form that is already live does not ask. A form that cannot be read is asked about.
- What a publish does is unchanged.
- `@object-ui/i18n` gains `preview.publicForms.*` (six keys) in every console language.
