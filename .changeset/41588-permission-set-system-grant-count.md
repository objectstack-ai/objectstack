---
'@object-ui/app-shell': patch
---

fix(console): Setup's permission-set list says when a head count is a platform grant, and the personal-exception picker marks the chosen person

Clause-②: no
Metadata-protocol: none

In Setup → Permission sets, a set that no position uses and that has no personal exception, but still has holders, now reads "N (system grant)" (「N（系统授予）」 in Chinese) in the People column, with a tooltip explaining that the platform grants it directly. On a fresh environment this is the administrator holding the full-access admin set: the row used to show "Not used" next to a bare 1, which read as a contradiction. Every other row is unchanged.

In the dialog that adds a personal exception, the chosen person is now tinted in the primary colour and carries a check mark, in light and dark themes; before, the selection was barely distinguishable from the hover shade. Keyboard handling and `aria-selected` are unchanged. No prop or metadata changed. Nothing to migrate.
