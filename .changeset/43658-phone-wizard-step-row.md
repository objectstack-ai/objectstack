---
'@object-ui/plugin-form': patch
---

fix(plugin-form): on a phone, a wizard form's step buttons stay inside the form in every language

Clause-②: no
Metadata-protocol: none

Below the `sm` width, the step counter of a wizard form stands on a line of its own above the buttons. When Cancel, Back and Next are together wider than the form, Back and Next move to the line under Cancel, and a button whose text is longer than a line wraps it. Before, in German, French, Spanish and Portuguese the Next button was cut off at the screen's edge and the page scrolled sideways. From `sm` up nothing changes.
