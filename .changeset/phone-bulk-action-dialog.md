---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): a bulk action opens its dialog over a phone's card list

Clause-②: no
Metadata-protocol: none

- On a narrow screen, where a list draws cards, a bulk action now opens its dialog, asks its input, runs and shows its result, as over the table. Before, the menu closed and nothing happened.
- The dialog stays, with its step, its values and its result, when the run empties the list or the phone is turned.
