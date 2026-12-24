---
'@object-ui/console': patch
---

fix(console): a settings slider that declares no step moves finely enough for its range

Clause-②: no
Metadata-protocol: none

A slider with no declared `step` moved by 1, so Temperature on the AI settings page (0 to 2) could only be set to 0, 1 or 2. It now moves by 0.1. A range narrower than 5 moves by the largest power of ten that gives it at least five steps; a wider one still moves by 1, and a declared `step` still wins.

Only the control changes. The save enforces a step only where the settings manifest declares one, so 0.15 is still accepted for Temperature.
