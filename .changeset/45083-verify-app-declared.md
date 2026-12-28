---
'@objectstack/verify': patch
---

fix(verify): `objectstack verify` passes on an app without a fault, so it can gate a CI run

Clause-②: no
Metadata-protocol: none

`objectstack verify` failed on an app whose own declarations refused or changed the sample record it writes. It now reads those declarations, and each object's row names the reason:

- **An object nobody creates through the API is skipped.** This covers `managedBy: 'engine-owned'`, `'append-only'` and the other buckets whose create the server refuses, `enable.apiEnabled: false`, and `enable.apiMethods` without `create`. The create is still sent: an admitted one, or a refusal that is not the one the declaration gives, is a failure.
- **A field the signed-in administrator may not write is left out.** A field with `requiredPermissions` no longer fails the whole object. When the field is required, the object is skipped and the field is named.
- **A refusal a hook declares is `needs-fixture`.** The row names the hook and the code. A refusal the app does not declare is still a failure.
- **A value the app's own hook changed is no fidelity gap.** The row names the value written and the value stored. A stored value other than the one the hooks left is still a gap.
- **The stack's `demoStaff` exist before the seed runs**, as under `os dev`, in `objectstack verify` and in `bootStack`. A seed record that names one of these people is written instead of dropped. A test that boots an app with `demoStaff` now finds these accounts and those records.

A cross-owner hole still ends the run with exit 1. There is no new flag.
