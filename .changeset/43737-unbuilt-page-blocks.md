---
'@object-ui/app-shell': patch
'@object-ui/components': patch
---

fix(studio): the page designer no longer offers two blocks that are not built, and a page that holds one shows its app users nothing there

Clause-②: no
Metadata-protocol: none

- **The add-block picker no longer lists "Breadcrumb" (`nav:breadcrumb`) and "AI suggestion" (`ai:suggestion`).** Neither has a renderer. The page schema still accepts both, so a stored page that holds one stays valid.
- **The "Component Placeholder" box is drawn only on a design surface.** In the running app a type with no renderer behind its placeholder now draws nothing, where the dashed box with its technical name stood before. On the page designer's canvas the box still marks the block, so the author can select it and remove it. This holds for every type the placeholder serves, `nav:menu` and `global:search` included in a host that does not load `@object-ui/app-shell`, which renders those two.
