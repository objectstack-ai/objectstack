---
'@objectstack/cli': patch
'@objectstack/plugin-audit': patch
---

fix(cli): `os migrate` and `os audit` boot a host whose plugin depends on the sign-in plugin, sign with the host's own signer, and amend a sealed row before a blank clean rewrites it

Clause-②: yes (widening)
Metadata-protocol: none

- A plugin of the project config whose `dependencies` name `com.objectstack.auth` no longer ends `os migrate plan` and the other commands that load the config with "Dependency 'com.objectstack.auth' not found". `os serve` starts such a host, and these commands now load it too. They run no sign-in: a plugin that needs the `auth` service in `init()` is told so in one sentence.
- `os migrate audit-key-material`, `audit-mail-bodies`, `audit-metadata-bodies` and `audit-side-copies` find the checkpoint signer and sink a plugin of the host registers, from the config or installed with `os plugin install`. Before, they looked for both and never loaded the plugin, so on such a host every sealed row was refused. A plugin that cannot be loaded is named. Every run, a dry run too, says who signs, and `--json` carries it as `signing`.
- With `--apply` these four commands now bring only the tables they write up to date. They no longer create or change any other table of the database: that is the work of `os serve` and `os migrate apply`.
- `os migrate blank-single-values` and `blank-multi-values` write a signed amendment before they rewrite a sealed row (`lifecycle.seal`), so `os audit verify` reads it `redacted` where it read `modified`. A row whose amendment cannot be written is left as it is, named, and the run exits 1. On SQLite and Turso, `--apply` over a sealed object that holds such a value needs `--sealer-stopped`: stop the servers that seal the database first. An app with no sealed object sees no change.
- A row that one of these two commands rewrote before this release still reads `modified`: no amendment was stored for it, and none can be written afterwards.
- `@objectstack/plugin-audit` exports `RedactionAmender`, the writer of these amendments.
