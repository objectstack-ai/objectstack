---
'@object-ui/plugin-detail': patch
'@object-ui/components': patch
---

fix(ui): the record page banner (`record:alert`) draws each severity in the same status colours as the `alert` block

Clause-②: yes (widening)
Metadata-protocol: none

- **`@object-ui/plugin-detail`.** A `record:alert` banner with `severity: info | warning | error | success` now draws in the theme's status pair for that severity (`error` in the danger pair), with no outline, exactly as an `alert` block with the same `severity` does, in light and dark themes. It keeps its per-severity icon, coloured by the pair's text colour. The raw palette classes it used before are gone.
- **`@object-ui/components`.** The `alert` block's severity map is exported from the package root as `ALERT_SEVERITY_CLASSES`, so both surfaces read one source.
- No authored key, accepted value or default changes.
