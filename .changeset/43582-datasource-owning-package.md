---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(app-shell): the New datasource form asks which package owns the datasource

Clause-②: yes (widening)
Metadata-protocol: none

A new datasource is saved into a package. The form in **Setup → Datasources** did not ask for one, so the first **Create datasource** was always refused with an English message written for API callers, and only then offered the packages.

The form now has a required **Owning package** field. It lists the packages you can change, and **New package…** beside it creates one without losing what you typed. It is filled in when you open Datasources from a package in Studio, and when there is only one package to choose.

If the package list cannot be read, the form still lets you create, and asks for the package in your language when the server needs one.

It adds five text keys to `@object-ui/i18n`, in the group `setupAccess.datasources` of the namespace `@object-ui/i18n/namespaces/setup-access`: `package`, `packageHint`, `packageNone`, `packagePick` and `packageRefused`. No existing key or text changes.
