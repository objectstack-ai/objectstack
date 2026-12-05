---
'@objectstack/lint': patch
---

fix(lint): a form action targeting a `forms:` item resolves, and a field only a form item collects is consumed

Clause-②: no
Metadata-protocol: none

Two author-time advisories read form content out of `views:` only, so a stack that authors its forms as `form` items (ADR-0159) got false warnings from `os validate`, `os build` and `os dev`:

- `view-ref-form-target-missing` checked a `type: 'form'` action's `target` against the expanded views alone. A target equal to the `name` of an authored `forms:` item now resolves, as the console's form page does (it reads the form by that exact name). Neither that warning nor `view-ref-form-target-kind` fires on it. A target that names neither a form view nor a form item still warns.
- `field-no-consumers` did not scan `forms:`. `forms` is now a consumer root: a field a form item's sections collect (as a string or `{ field }`, bound by the form's `object`) is consumed. A field nothing reads is still reported.
