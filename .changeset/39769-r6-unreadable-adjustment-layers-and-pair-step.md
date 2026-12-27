---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): the layered read and the draft previews name an access adjustment row they cannot read, and a refused save names the step that creates the app's custom package

Clause-②: no
Metadata-protocol: none

- **A damaged access adjustment no longer fails the whole read.** `GET /meta/:type/:name/layers`, `GET /meta/:type/:name?preview=draft` and `GET /meta/:type?preview=draft` answered `503` over one stored `object_extension`, `position_extension` or `permission_extension` row whose body does not parse. They now answer `200` and serve that row the way the plain item and list reads already do: its target (`extend`) and a `_diagnostics` verdict with the code `unreadable_body`, which says what to repair. A damaged row of any other type is answered as before.
- **These reads no longer serve the body of a damaged row.** A row whose body parses but names no target (no `extend`) is damaged too: they serve the same `unreadable_body` verdict for it, never the stored body. No readable row is answered differently.
- **The `403 NOT_OVERRIDABLE` refusal names the missing step.** When an app's `BASE.custom` package does not exist yet, the refusal told you to save into it, and that save was refused too. It now adds "create that package first, with POST /api/v1/packages/BASE/ensure-customization". The code, the status and the cases refused are unchanged, and once the package exists the text is the one served before.
