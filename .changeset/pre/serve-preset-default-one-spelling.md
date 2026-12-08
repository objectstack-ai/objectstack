---
'@objectstack/cli': patch
---

refactor(cli): `os serve` names its built-in preset once

Clause-②: no
Metadata-protocol: none

`os serve` resolved its preset as `flags.preset ?? (isDev ? 'default' : 'default')`. Both arms of the inner conditional were the same string, so the development check decided nothing: a boot with no `--preset` used `default` in development and in production alike. The line now reads `flags.preset ?? 'default'`. Behaviour is unchanged; a static analyser no longer reports a conditional that returns the same value on both branches, and a reader no longer looks for a production preset that was never there.
