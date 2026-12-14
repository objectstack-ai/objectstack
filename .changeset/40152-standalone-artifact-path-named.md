---
'@objectstack/runtime': patch
---

fix(runtime): a standalone boot names the compiled artifact it read, and the file a refusal came from

Clause-②: no
Metadata-protocol: none

When neither `artifactPath` nor `OS_ARTIFACT_PATH` names an artifact, a standalone-stack boot (`os serve`, `os migrate plan` and the other commands built on `createStandaloneStack`) reads `<cwd>/dist/objectstack.json`. It now prints one line on stderr naming that file when it finds one there, so a leftover build output is visible instead of silent.

When the app plugin refuses the artifact (for example a stale file with `permissions` and `plugins` but no `manifest`), the error now names the artifact path and where the path came from (the config key, the env var, or the default), and suggests recompiling or removing it. The original refusal is kept as the error's `cause`. Nothing to migrate.
