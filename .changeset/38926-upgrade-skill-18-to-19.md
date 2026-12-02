---
'@objectstack/skills': patch
---

docs(skills): the objectstack-upgrade skill replays from the project's own floor, shows the 18 → 19 run, and names the steps that run adds

Clause-②: no
Metadata-protocol: none

`skills/objectstack-upgrade/SKILL.md`: the quickstart and the floor-reading check show the current move. `--from` is still the floor of `manifest.engines.protocol`, never guessed from the installed spec; the worked example is now `'^18'` → `os migrate meta --from 18`, replayed with `os migrate meta --from 18 --to 19 --json` (`applied` `[]`, no `replayedNothing`), where it was `--from 16` and `--to 18`. A fourth quickstart step names what an 18 → 19 run also owes: `os build --update-access-matrix` only on "Access matrix drift", with the owner reviewing the matrix diff; `os migrate apply --yes` per deployment, after `os migrate plan`; and `os migrate meta --stored` per deployment, a dry run and then `--stored --apply --yes`. The spec-changes harvest is one `cp` from `node_modules/@objectstack/spec/`.

`references/examples-upgrade.md` gains "The 18 → 19 run, as it ships", and `SKILL.md`'s "Where to go" table names it. It holds the protocol handshake that refuses `'^18'` (`OS_PROTOCOL_INCOMPATIBLE`, from `os validate` and `os build` too after `19.0.0-next.3`), what `--write` writes on `19.0.0-next.3` (nothing in a scaffolded project, each edit listed `not written [helper]`, exit `0`) and after it (the edits that stand alone, `Wrote N of M mechanical change(s)`, exit `1` while an edit or the range is left), the access-matrix gate that only `os build` runs, `os migrate apply --yes` in a non-interactive shell, and the stored pass with the 19 CLI. It links the v19 release page for each step in full.

Two sentences of that file were no longer true and are corrected. `--write` does not restore every file when its re-run disagrees: after `19.0.0-next.3` it keeps the edits that stand alone. And the build does ship a migration-chain-only conversion: protocol 19's `permission-view-all-fields-beside-record-bypass`, where View All with no `viewAllFields` still parses and no longer reads every field. The R2 search uses `--from 18`, the branch is `upgrade/protocol-19`, and the report template's range is `<from> → <to>`. "Arriving several majors late" keeps `--from 16`: its subject is the multi-major replay, and 16 is the chain's support floor.

`skills/objectstack-data/rules/indexing.md`: the note on the retired `type` and `partial` says `os migrate meta --from N`, N the floor of `engines.protocol`, where it said `--from 16`.

The eval cases move with the text. Case 1 is a `'^18'` project moving to 19, and also expects `--update-access-matrix` and `--stored`; case 4 is an 18 → 19 bump whose expected answer names the protocol-19 default flip.

No token ceiling moves: each file's additions are paid by deleting restatement in the same file. What left, and what answers it now:

- `SKILL.md`, trap 7 (prove the parse gate once, with a plain data literal, no `define*` call): `references/examples-upgrade.md` 3.5, which "Where to go" names as the reverse check. First check 4 no longer names the lock entry's `sourceType: github`: the reference's "Re-install the skills" section says which entries the sync skips.
- `references/examples-upgrade.md`, 2.4: the "One target" and "Observable without a test failing" bullets and "While you wait, do not stall the upgrade" restated `SKILL.md`'s "Decide alone, or ask", which keeps all three.
- 2.5, "the fix is never a tolerant read of the old one": `SKILL.md`'s boundary. 2.6, why the AI conventions file matters most: trap 6. 2.1, "measure each number again in the report": first check 3.
- Failure modes, the row "`validate` green, but a feature silently stopped working": trap 5 holds the cause and the search; the row's "exercise the path for real" is cut.
- 3.6, "valid only on the release you are leaving": trap 3 says a release that dropped the conversions answers 0 whatever the row holds.
- Shortened with no rule lost: the data-migration paragraph, 2.1's opening, 3.1, 3.4's opening, and the sentence that listed `os migrate meta --help`.
