---
'@object-ui/plugin-grid': patch
---

fix(plugin-grid): the import wizard brings the validation result into view and keeps the keyboard on "Validate data"

Clause-②: no
Metadata-protocol: none

- When "Validate data" has checked the rows, the wizard scrolls the result into view. It used to be drawn below the visible part of the preview step.
- The "Validate data" button keeps the keyboard focus while the check runs and after it. It used to lose it, and the keyboard started again outside the step. A press while a check runs asks nothing more.
