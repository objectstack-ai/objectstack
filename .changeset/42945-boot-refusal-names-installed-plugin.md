---
'@objectstack/runtime': patch
---

fix(runtime): the boot refusal of a pull job with no organization names the installed plugin it comes from

Clause-②: no
Metadata-protocol: none

Under the `group` and `isolated` tenancy postures a job with a `pull` declares its `organization`, or the server does not start. When the job came from a plugin that `os plugin install` installed, the error told the operator to edit a job that is not theirs. It now also names the plugin by its installed id, and the ways to start the server: install a version that declares the organization, or run `os plugin uninstall <id>` or `os plugin disable <id>`. The error of an app the host composes itself is unchanged.
