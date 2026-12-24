---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): a bulk action opens its dialog over a phone's card list

Clause-②: no
Metadata-protocol: none

- On a narrow screen, where a list draws cards, a bulk action now opens its dialog, asks its input, runs and shows its result, as over the table. Before, the menu closed and nothing happened.
- A grid that reads its own records keeps the dialog, with its step, its values and its result, when the run empties the grid, and every grid keeps it when the phone is turned.
- In the dialog, a long list of failed or refused records now scrolls instead of being cut off, at every width. On a narrow screen its buttons are 44 px high and it scrolls when it is taller than the screen.
