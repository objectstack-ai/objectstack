---
'@objectstack/skills': patch
---

docs(skills): objectstack-upgrade passes the release to `os migrate meta --from`

Clause-②: no
Metadata-protocol: none

`os migrate meta --from` takes a release (`18.2`, `18.2.1`) as well as a bare major, and a bare major skips its own step. The upgrade skill taught the major only (`'^18'` gives `--from 18`), so an agent upgrading an app on 18.2 never listed the notes and rewrites that later 18.x releases added to step 18.

- **`SKILL.md`, First checks step 1.** `--from` is the floor of `manifest.engines.protocol` with the minor it names: `'^18.2.0'` gives `--from 18.2`, `'^18'` still gives `--from 18`. It also says what to do when a bare-major run prints the line counting entries that may have been missed: rerun with the app's last 18.x release.
- **`references/examples-upgrade.md`, 0 · Preflight.** The three spellings (`N`, `N.m`, `N.m.p`), what a bare major skips, what a release replays, where the minor comes from when the range names none (the lockfile history), and that the line is printed by the human run only, never under `--json`.
- **`references/examples-upgrade.md`, Failure modes.** `invalid_from` joins the `--json` error codes: a `--from` that is not one of the three spellings, such as `^18` or `18.x`.

Both files stay at their size. The new text is paid for by removing sentences the skill states elsewhere: the entry's one-line banner and three Quickstart comment tails (the First checks and the Quickstart steps say the same), and in the reference the opening line, the first sentence about `.upgrade/`, the opening line of 3 · Acceptance, and the "Data migrations are not metadata migrations" section, which repeated trap 4 of `SKILL.md`. Its anchor `#data-migrations-are-not-metadata-migrations` no longer exists, and the entry's "Where to go" row no longer names data gates.

No command, flag or behaviour changes. Nothing an author can write changes.
