---
'@object-ui/app-shell': patch
---

fix(studio): a read-only flow's settings are named by the flow's translated name

Clause-②: no
Metadata-protocol: none

In Studio, the Configuration panel of a flow in a read-only package tells a screen reader which flow its settings belong to. It read the name as the package's author wrote it, beside a header that shows the translated one. Both now read the same name.
