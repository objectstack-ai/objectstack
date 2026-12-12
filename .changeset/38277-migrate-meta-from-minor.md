---
'@objectstack/cli': patch
'@objectstack/spec': patch
---

feat(cli): `os migrate meta --from` takes the release an app is on

Clause-②: yes (widening)
Metadata-protocol: none

`os migrate meta --from` now accepts `N.m` and `N.m.p` (for example `--from 18.2`) besides a bare major. Given a release, the run also replays the notes and rewrites of major N first shipped after that release, then every later major as before. Before, the flag took only a major, so an app on 18.0 to 18.5 that ran `--from 18` never saw the notes and rewrites added in later 18.x releases.

A bare `--from N` keeps its meaning: it reads as N's latest release, and step N is not replayed. When step N holds entries first shipped after N.0, the human run now prints one line counting them and naming the rerun: `--from N.MINOR`, or the release the manifest's `engines.protocol` floor names when it is above N.0.0 (`^18.2.0` gives `--from 18.2`, `^18.2.1` gives `--from 18.2.1`). Its `--json` payload is unchanged; a from-version run adds `fromVersion` (`"18.2.0"`). Any other spelling (`18.x`, `v18`, `^18`) is refused with exit 1 (`--json`: `error: "invalid_from"`) rather than read as its leading number.

In `@objectstack/spec`, the `MigrationFromVersion` documentation no longer says `os migrate meta --from` takes a bare major only.
