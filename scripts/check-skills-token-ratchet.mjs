#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * published-skills TOKEN ratchet (#10473, extended #12392) — shrink-only
 * ceilings on every HAND-AUTHORED file in the catalog that ships to customer
 * projects, not merely on each skill's SKILL.md.
 *
 *   node scripts/check-skills-token-ratchet.mjs               # the gate
 *   node scripts/check-skills-token-ratchet.mjs --self-test   # verify the checker
 *
 * ## Why a ceiling here at all
 *
 * Maintainer ruling, 2026-08-21, on PR #10402 (verbatim, untranslated):
 * 「10402 需要整体考虑 skills 的长度,不能为了一个小功能扩写很多。」 That PR had
 * added +111 lines to the published bundle for one small feature. The principle
 * was established; nothing enforced it, and the only control left was a
 * reviewer remembering the ruling — which this board's history says is the
 * expensive way to rediscover a rule.
 *
 * `skills/` is loaded WHOLE into customer agent context windows. Its length is
 * therefore not a repo-hygiene question: it is a per-token cost paid again in
 * every customer session, in every customer project, forever. That is the cost
 * curve this gate prices.
 *
 * ## Relationship to the `.claude/**` line ratchet
 *
 * `scripts/pm/check-skill-line-ratchet.mjs` is the proven precedent and this
 * gate mirrors its discipline deliberately. The two are SEPARATE gates over
 * SEPARATE roots, and that separation is the design, not an accident:
 *
 *   - that one prices `.claude/**` in LINES, a surface read per seat session
 *     and per Routine fire inside THIS repo;
 *   - this one prices `skills/**` in TOKENS, a surface read by customer
 *     projects.
 *
 * Its header states that the published catalog is outside ITS map and that
 * extending coverage there is a policy change needing a maintainer's ruling.
 * That ruling is the one quoted above, and this file is how it landed — as a
 * second gate with its own cost unit, rather than as a row bolted onto a map
 * built for a different unit. Its self-test still correctly pins that no
 * `skills/` key appears in ITS map.
 *
 * ## The counting convention — `ceil(utf8 bytes / 4)`, and its limits
 *
 * Tokens, not lines, because tokens are what a context window is billed in: a
 * re-wrap that halves the line count changes the customer's cost by nothing.
 *
 * The count is `Math.ceil(Buffer.byteLength(text, 'utf8') / 4)`. Three reasons
 * this beats a real tokenizer HERE:
 *
 *   - DETERMINISM. A ratchet's numbers are pinned constants. A tokenizer's
 *     output is a function of its vocabulary version, so a dependency bump
 *     would silently re-price every ceiling — a ratchet that moves when
 *     nobody edited a file is not a ratchet.
 *   - NO DEPENDENCY. The workspace carries no tokenizer today (checked at
 *     landing: no `tiktoken` / `gpt-tokenizer` / `gpt-3-encoder` in any
 *     manifest). Adding one to make a lint gate's numbers prettier is not a
 *     trade this gate needs. Refused on that merit alone, not by a fence: root
 *     dependencies as a CLASS are not #9465 territory -- the GATE INVOCATION
 *     IDIOM note at the top of `.github/workflows/lint.yml` carries that lane's
 *     verbatim scope, and it is pointed at rather than restated here.
 *   - INDEPENDENTLY REPRODUCIBLE. Anyone can audit a ceiling without running
 *     this script: `ceil($(wc -c < file) / 4)` — on a stamped SKILL.md, first
 *     subtract its release-stamp line's bytes, and on a body-pinned file its
 *     pin values' bytes (the two exclusions below).
 *     A tokenizer's count can only be checked by re-running the tokenizer.
 *
 * ~4 bytes per token is the standard rule of thumb for BPE over English prose
 * and markdown, which is what this catalog is. Its KNOWN limitation, stated
 * rather than hidden: it UNDER-prices CJK, where 3 UTF-8 bytes buy 0.75 units
 * while a real tokenizer charges roughly 1–2 per character. Measured across the
 * catalog when the ceilings were pinned: 235 CJK codepoints against ~117,000
 * units — 0.2%, an order of magnitude below the ratchet's own resolution. If
 * the catalog ever turns substantially non-Latin, the convention needs
 * revisiting rather than the ceilings.
 *
 * TWO EXCLUSIONS, ONE RULE: bytes the version script writes are not priced.
 *
 * FIRST EXCLUSION — the release stamp's whole line. Maintainer ruling: decision
 * record 6139629628, item 2 (A2′), ruled by the maintainer's 「同意」; the
 * record's text, verbatim: "counts authored content only: the frontmatter
 * `version:` line that the release bot rewrites is excluded from the count …
 * ceilings stay shrink-only and the current headroom (0 and 1 tokens) stays as
 * it is." It replaced route A of record 6138951701, which priced only the
 * stamp's prerelease segment at zero and so still priced the stable part
 * (`18.9.0` -> `18.10.0` is one byte).
 *
 * A published SKILL.md's frontmatter `metadata.version` line is not authored
 * text: the root `version` script rewrites it from `@objectstack/spec`'s
 * version (`scripts/check-skill-compatibility-version.mjs --fix`, whose check
 * reds on any other value). Its width moves with releases — `"17.7.0"` to
 * `"18.0.0-next.0"` is 7 bytes — and no author wrote those bytes or can pay for
 * them by deleting text, so a file at zero headroom went red on a Version
 * Packages PR alone. The whole line is therefore not priced, on every tree and
 * at every stamp width: a stamped file's count is the count of everything ELSE
 * in it, and it cannot move when only the stamp does. Nothing else moves but
 * the second exclusion below — a version-shaped string anywhere else in a file
 * (prose, a `version:` line in a code block), every other frontmatter line (the
 * `compatibility:` pins included), and every byte of a file the version script
 * does not stamp are priced as before. Which line it is comes from the stamp WRITER, never a
 * second parser here: `stampLine()` has that script's `deriveFrontmatter`
 * restamp the file with a probe value and takes the one line it rewrote; which
 * files carry a stamp is that script's `stampedSkillPaths()`.
 *
 * The ceilings were re-pinned with the exclusion, never loosened by it. On the
 * basis tree (`STAMP_LINE_REPIN`) every stamp line read `  version: "17.7.0"`,
 * 20 bytes — exactly 5 units, so every stamped file's count fell by exactly 5
 * whatever its length, and every stamped row was lowered by exactly 5: each
 * file's headroom is what it was. The self-test pins that identity on the real
 * bundle. Hand audit of a stamped SKILL.md, whose first indented `version:`
 * line is its stamp (pinned in the self-test):
 *
 *   ceil(($(wc -c < FILE) - $(grep -m1 -E '^[[:space:]]+version:' FILE | wc -c)) / 4)
 *
 * SECOND EXCLUSION — the body pin VALUES. Maintainer ruling on #31115, letter
 * B (maintainer 「31115 … 同意」, 2026-11-09, recorded in triage comment
 * 6730018726): the same `--fix` now rewrites the exact versions a skill BODY
 * names — the install pins of a starter package.json
 * (`"@objectstack/spec": "18.3.0"`) and prose that does not read as history —
 * and the token ratchet "stops pricing writer-rewritten body pin values,
 * generalising the frontmatter stamp-line rule". The trap is the stamp's:
 * `18.9.0` -> `18.10.0` is one more byte per pin, five pins in
 * `references/bootstrap.md`, which sat at 1 token of headroom. What is left
 * unpriced is the VALUE only, never its line: the package name, the quotes and
 * a `^`/`~` range are authored and stay priced, and so is every version in a
 * sentence that reads as history (the writer leaves those alone). Which bytes
 * comes from the WRITER again: `bodyPinValues()` has that script's
 * `deriveBodyVersions` rewrite the file with a probe value and counts what it
 * replaced; which files carry body pins is that script's `bodyPinnedPaths()`,
 * the list the release guard reads too.
 *
 * Re-pinned, never loosened (`BODY_PIN_REPIN`): on its basis tree the one
 * body-pinned file carried five `18.3.0` values, 30 bytes, and its count fell
 * 1350 -> 1342, so its row was lowered by the same 8 and its headroom is what
 * it was. Hand audit of a body-pinned file whose writer-owned versions are all
 * install pins (true of every such file today, pinned in the self-test):
 *
 *   ceil(($(wc -c < FILE) - $(grep -oE '"@objectstack/[a-z0-9-]+"[[:space:]]*:[[:space:]]*"[~^]?[0-9][^"]*"' FILE \
 *     | sed -E 's/.*"[~^]?([^"]*)"$/\1/' | tr -d '\n' | wc -c)) / 4)
 *
 * and of every other file, `ceil($(wc -c < FILE) / 4)`.
 *
 * ⚠️ Counts produced here are comparable ONLY against other counts produced
 * here. They are not an estimate of any specific model's tokenizer, and the
 * ceilings below are pinned in this convention — changing the convention
 * re-prices every one of them.
 *
 * ## The ratchet discipline (shrink-only, per file)
 *
 *   - New text is paid for by DELETING text in the SAME FILE. Genuine deletion:
 *     a re-wrap moves no tokens and pays nothing.
 *   - A ceiling is LOWERED by the PR that shrinks its file, to the new
 *     measurement, in that same PR. Lowering is always legitimate and every
 *     author's to make. A row left ABOVE its measurement is RED, naming the
 *     row, the measurement and the ceiling (#37630): green, it banked the freed
 *     tokens as budget, and a later raise spent them with no deletion shown —
 *     a raise outlived by a later shrink, caught only by a reviewer's
 *     arithmetic. So every row sits AT its measurement, and a reservation of
 *     the `pending10402` kind below (headroom held for an approved PR) is no
 *     longer something the gate can carry.
 *   - Going the other way has ONE gate-recognised path — the standing ruling
 *     (maintainer, 2026-10-27, on the skills-lane decision card 「skills 修复卡
 *     的教学和 eval 都撞 token 天花板,怎么付?」, verbatim and untranslated:
 *     「A:先削重复,余额按实测提高」), made the recognised path by ruling record
 *     6513306068 on #27847 (letter B, maintainer 「其他同意」, 2026-10-30), in
 *     the form #23606 B gave the `.claude/**` line ratchet. A PR whose diff
 *     shows deletion of restatement IN THE SAME FILE and whose body quotes
 *     that ruling (the 2026-10-27 words or record 6513306068) may move the
 *     row by the measured remainder, pinned AT the measurement, with no
 *     per-card ruling. A raise with no deletion shown and no ruling quoted
 *     stays RED; a ruling of record that orders text into a file still
 *     authorises its own measured delta; the 10402 principle (no growth for
 *     a small feature) stands. The script cannot read diffs or rulings: the
 *     deletion and the quote are checked by the seat's contract-review
 *     record, never here.
 *   - One standing case of that last clause, so it is not re-asked per PR:
 *     a PR that adds an authorable top-level key or a liveness Leg 2 bound
 *     member carries the matching enumeration row in the published skill
 *     (ruling A on #32584, record 6819475461), and may raise that file's row
 *     by the row's own measured delta and by no more. Nothing else in the
 *     file is cut to make room and no wider raise rides along; the body quotes
 *     ruling A and the ruling that made this standing (#32673, letter A,
 *     maintainer 「32843 32673 同意」, record 6840575378). A rename whose
 *     replacement is such a key or member is the same case.
 *
 * ## Enumeration, never a hand list
 *
 * The catalog is read off the filesystem — every file under every published
 * skill directory, walked recursively — and a discovered AUTHORED file with no
 * ceiling is RED. A hand-maintained list would let the twelfth published skill
 * land unpriced, which is precisely the hole the ruling is about — the bundle
 * grows by a whole file, and every existing ceiling stays green. Missing file
 * or empty read is RED, never a pass (#4690: a gate that cannot find its input
 * must fail, not skip).
 *
 * ## What is priced, and what is deliberately NOT — the boundary (#12392)
 *
 * ⚠️ Read this before concluding the gate prices `skills/**` as a category. It
 * does not, and the shape of the exception is the whole point of this section.
 * Until #12392 this gate priced ONLY `skills/<name>/SKILL.md` — 11 files — while
 * the bundle that ships is 50. The other 37% (`rules/**`, `evals/**`, the
 * hand-authored `references/*.md`) carried no ceiling at all, so an author could
 * add thousands of tokens of `rules/*.md` and truthfully report a `+0` package
 * delta against the only number this gate produced. The population below is the
 * repair; this paragraph exists so the boundary is legible WITHOUT diffing the
 * population against the filesystem, which is what #12392 was filed about.
 *
 * Four populations, and each one's reason:
 *
 *   1. PRICED — every hand-authored TEACHING file inside a published skill
 *      directory. A published skill directory is a child of `skills/` carrying
 *      a SKILL.md; everything under it but `evals/` ships into the customer
 *      project together, and everything under it that a customer session LOADS is
 *      priced together. `SKILL.md`, `rules/**`, `guides/**` and hand-authored
 *      `references/**` are all this.
 *
 *   1b. EVAL FIXTURES — `skills/<name>/evals/**`. Measured and printed in the
 *      bundle total, NOT ratcheted (ruling record 6513306068 on #27847,
 *      letter B). An eval fixture scores the skill for its maintainers and is
 *      not in the published package (`packages/skills/scripts/sync-catalog.mjs`
 *      leaves `evals/` out; no SKILL.md points at one), so it never enters the customer
 *      context this gate prices — a ceiling on it priced repo bytes as if they
 *      were customer tokens, and collided with #26369 B (a protocol addition
 *      owes an eval). Their quality gates (`check:skill-eval-tokens`, the eval
 *      self-consistency rule) are untouched. A CEILINGS row on an eval path is
 *      RED, exactly as on a generated file. Membership is the path alone,
 *      pinned in `--self-test`.
 *
 *   2. EXCLUDED — GENERATOR-OWNED outputs. `skills/<name>/references/_index.md`
 *      is written by `gen:skill-refs` and `references/react-blocks.md` by
 *      `gen:react-blocks`. A ceiling
 *      on a generated file reds on a legitimate REGENERATION — a spec author
 *      moves an indexed headline, the generator faithfully rewrites the index,
 *      and this gate stops them. That is the wrong actor: the generated bytes
 *      are a function of the schema source, so the author who could pay the
 *      ratchet's price by deleting text is not the author the red would land on.
 *      Their cost is still MEASURED and printed below — excluded from
 *      RATCHETING is not excluded from the bundle total. Population 1b takes
 *      the same treatment.
 *
 *   3. OUTSIDE — `skills/README.md`. Not inside any published skill directory:
 *      it is the catalog's own front page (and itself carries a generated index
 *      block from `build-skill-docs.ts`), not content an agent loads with a
 *      skill. The exclusion is structural, not a carve-out.
 *
 * ## The one definition of "generator-owned" — reused, never re-authored
 *
 * Membership in population 2 is decided by `generatedExceptionFor()` from
 * `scripts/pm/check-governed-merges.mjs` — the register the maintainer ruled
 * into existence for exactly this question (#11705, 2026-08-25, on the
 * governed-merge fork): "The exemption is **enumerated from the generator**,
 * never a hand-copied path list … Extend that registry; ⛔ do not author a
 * second mechanism." This gate obeys that literally: it imports the register's
 * membership test rather than restating which paths are generated. Two
 * definitions of "generator-owned" that can drift is the failure this avoids —
 * if a generator's output set changes, it changes in ONE place and both the
 * governed-merge fork and this ratchet follow it.
 *
 * ⚠️ Known limit of the reuse, stated rather than hidden. The register's rows
 * answer the QUESTION cheaply (a narrowing regexp) and prove the ANSWER
 * expensively (recompute the generator, compare bytes). This gate runs in the
 * pre-build lint group with no toolchain, so it can only take the cheap half.
 * The residual risk is one-directional and small: a hand-authored file whose
 * path matches a generated spelling — an `_index.md` under a skill the
 * generator does not write — would be excluded rather than priced. It is closed
 * by PINNING the excluded set in `--self-test`: the excluded paths are asserted
 * by name, so a new one cannot appear without reddening this gate's own
 * self-test and getting a human's eyes. The pin is not a second definition; it
 * is a tripwire on the first one.
 */

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

import { isEntrypoint } from './invoked-as.mjs';
// THE membership test for "generator-owned", imported rather than restated —
// see the boundary section in the header. #11705's ruling forbids a second
// mechanism, so this gate consults the register the governed-merge fork owns.
import { generatedExceptionFor } from './pm/check-governed-merges.mjs';
// The stamp's WRITER and the stamped set, from the script that owns the stamp —
// see "ONE EXCLUSION" in the header. Its reader is imported only to cross-check
// the writer's answer in the self-test.
import {
  bodyPinnedPaths, deriveBodyVersions, deriveFrontmatter, extractBodyVersions, extractMetadataVersion, stampedSkillPaths,
} from './check-skill-compatibility-version.mjs';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const REPO_ROOT = resolve(HERE, '..');
const SKILLS_DIR = join(REPO_ROOT, 'skills');

/** The compliance token. Byte-identical to every instrumented gate's const (#8435). */
const RATCHET_AUTHORITY_MARKER = '⛔ MAINTAINER-ONLY';

/** How the numbers below were produced. Printed on every run — see the header. */
export const TOKEN_CONVENTION = 'ceil(utf8 bytes / 4)';

/**
 * Where each pinned number was measured. Two bases, deliberately.
 *
 * `main` is the ordinary basis. `pending10402` is PR #10402's branch head: that
 * PR is reviewed and waiting on a maintainer's hand-merge, and it grows the two
 * files named in `from10402`. Pinning those two at main's counts would have
 * this gate turn red the moment an already-approved PR lands — a gate that
 * reds on the merge it was never about teaches authors to ignore it.
 *
 * ⚠️ The resulting headroom on those two files is NOT budget. It is #10402's
 * already-spent text, priced ahead of its merge; when that PR lands the
 * headroom returns to zero on its own and the next author is back to paying by
 * deletion.
 */
export const CEILING_BASIS = {
  main: '465bfce90',
  pending10402: '7228d6c25',
  from10402: ['skills/objectstack-data/SKILL.md', 'skills/objectstack-platform/SKILL.md'],
  /**
   * Every ceiling below was RE-MEASURED after the internal issue-id strip, on
   * this sha plus that change. Maintainer ruling 2026-08-23: strip the internal
   * issue-id references from the published catalog, per-file ceiling drops
   * landing in the same PR.
   *
   * The re-measure supersedes both bases above as the origin of the numbers —
   * they are kept because they still explain the SHAPE of the two rows that
   * carried a second basis, not because any current number is read from them.
   * ⚠️ #10402's reserved headroom was already spent when this landed:
   * `objectstack-data` measured 13817 against a 13817 ceiling on the base
   * below — exactly zero, which is the header's "the headroom returns to zero
   * on its own", observed.
   *
   * Several rows drop by MORE than their file shrank, because a lowering also
   * reclaims whatever slack the row already carried (`objectstack-formula`
   * shrank 34 and its ceiling drops 53). That is the ratchet working as
   * designed: shrink-only means a ceiling may be lowered to the measurement
   * whenever one is taken, not merely by the size of the day's deletion.
   */
  strippedInternalIds: '3f571a6d2',
  /**
   * #12392's extension basis. Every row added below the `SKILL.md` block was
   * measured on this sha — a fresh `origin/main` tree — and initialised AT its
   * measurement, so each of the 27 newly-priced files starts with exactly zero
   * headroom. The `SKILL.md` rows were NOT re-measured by that change and keep
   * `strippedInternalIds` as their origin; this basis explains only the new
   * rows, which is why it is a separate field rather than a rewrite of the one
   * above.
   */
  bundleExtension: 'c026b0d2d',
};

/**
 * The A2′ re-pin (ruling record 6139629628 item 2): the tree it was measured on,
 * the stamp every stamped SKILL.md carried there, and what taking that stamp's
 * line out of the count took off each stamped file's count — and therefore off
 * each stamped row's ceiling, so no file's headroom moved. The basis line,
 * `  version: "17.7.0"` plus its newline, is 20 bytes — a whole 5 units — which
 * is why the re-pin is the same 5 on every row whatever the rest of the file
 * weighs.
 * Every SKILL.md row in {@link CEILINGS} carries the matching `-> ` line.
 */
export const STAMP_LINE_REPIN = Object.freeze({ basis: 'd4aaeaf0e', stamp: '17.7.0', tokens: 5 });

/**
 * The body-pin re-pin (#31115, ruling B; "SECOND EXCLUSION" in the header): the
 * tree it was measured on, the one body-pinned file there, its pins and their
 * value, and what leaving those values unpriced took off that file's count —
 * and therefore off its row, so its headroom did not move. Five `18.3.0`
 * values are 30 bytes: 5398 -> 5368, ceil 1350 -> 1342.
 */
export const BODY_PIN_REPIN = Object.freeze({
  basis: 'f2abd476', file: 'skills/objectstack-platform/references/bootstrap.md', pins: 5, value: '18.3.0', tokens: 8,
});

// ── The 2026-08-31 app-repo-principles raise, shared by five rows below ─────
//
// ⚠️ PLACEMENT IS LOAD-BEARING: this block sits ABOVE the doc comment below, not
// between it and the declaration. check-ratchet-remedy-authority.mjs anchors this
// gate's expanding-remedy offer by finding SHRINK testimony within 400 chars of a
// `CEILINGS` mention in source, and that testimony is the "SHRINK-ONLY" line in
// that doc comment. Inserting prose between the two pushed it out of the window
// and flipped this gate's classification from `marked` to `excluded` — a MISCLASSIFIED
// failure, i.e. the farm reporting that a gate silently left the convention.
// Measured both ways while landing this raise. Keep new prose on this side.
//
// The maintainer ruled that day that the way a metadata app works is itself
// published-skill material. Verbatim and untranslated:
//
//   「元数据应用就应该是在平台的规范下，基于skills 写元数据，并且使用平台提供的
//   os命令校验元数据的合法性，而不是重新造轮子。这个也应该进入 hotcrm 的规范，
//   甚至是 objectstack 的skills」
//
// and, on the layout escape hatch (same day):
//
//   「或者说 skills 应该说明，逃生仓是极端场景按照客户需求自定义的场景下才需要，
//   应该尽量避免。」
//
// That is the authorization this raise runs on, and it names THIS surface —
// `skills/`. The app-side half of the same ruling landed first in the app repo's
// own AGENTS.md; these rows are the platform half, carrying only the items that
// are universal to any ObjectStack app (the app/platform boundary, the docs
// discipline, the invariant-vs-transition-gate choice, blocking on a human
// judgement, flow privilege, the org predicate, and the section ladder).
//
// PAID DOWN FIRST, then raised for the remainder. The only genuine deletion
// available was in the ui row and it is recorded there; every other file's new
// text is a live fact with no existing text it makes redundant, so deleting to
// fund would have removed a fact with no other home. 27 tokens of existing
// headroom across three rows absorb part of the growth, so the ceilings move by
// 900 while the bundle grows by 927. The raising PR's body carries the same
// arithmetic, per-file and summed.

// ── The 2026-11-27 re-lock: every row AT its measurement (#37630) ──────────
//
// When the gate began to red a row above its measurement, 37 of the 61
// authored rows sat above theirs on `origin/main` ce4d8c7d7, 4813 tokens in
// all: files shrunk by later PRs that left their rows standing. None was a
// reservation (the header's one, `pending10402`, is spent). Each was lowered to
// the measurement on that tree; its `-N to the measurement (was C)` note is
// the whole change, and no file's text moved. One more row followed on the
// merge of `origin/main` 077831538: `state-machines-and-approvals.md` had
// shrunk 9 tokens there with its row left standing — the red this re-lock
// exists to raise, raised by the merge queue on its first run. The next
// merge (`origin/main` 247382446) did the same to `context-packs.md`, -1.
// `objectstack-ai/SKILL.md` went the other way: lowered here 6801 -> 6799,
// then #37765 (9862d636) grew the file to 6801 on main's own row, so the row
// is main's 6801 again — the measurement, not a raise by this re-lock.

/**
 * Measured counts, in the convention above. SHRINK-ONLY: lower freely, and see
 * the header for what the other direction costs.
 *
 * Basis: `main` = 465bfce90 for every file, EXCEPT the two files PR #10402
 * touches (`objectstack-data`, `objectstack-platform`), measured from that PR's
 * branch head `7228d6c25` — see {@link CEILING_BASIS}.
 */
export const CEILINGS = new Map([
  // Every row re-measured after the internal issue-id strip — see
  // CEILING_BASIS.strippedInternalIds. `(was N)` is the ceiling this replaced.
  // Every SKILL.md row was later lowered by exactly 5 when its release-stamp
  // line left the count (A2′, see STAMP_LINE_REPIN) — its headroom did not move.
  // 6801 -> 6800: pitfall 2 no longer says Modify All grants a field edit (19: View All and
  // Modify All cast no field vote). 27230 -> 27225 bytes; the row follows the measurement down.
  // 6800 -> 6799 (card #37304): the `supportKb` example's two renamed keys add
  // two bytes and its comment gives back six; the row follows the measurement down.
  // 6799 -> 6795 (#37797): LOWERED to the measurement on that PR's head merged
  // with `main`. Two retired-key rows name their replacements; one sample
  // instruction line left the skill example and over-paid by 4 tokens.
  // 6795 -> 6791 (#37782): the `agent.tools` row no longer teaches an aged-out migration; LOWERED to the measurement.
  // 6791 -> 6609: the section that taught an authored AI button on a record
  // page is replaced by one sentence (ADR-0160 D6, "Entry point": the shell's
  // entry is the only one); the row follows the measurement down.
  // 6609 -> 6639 (2026-11-27, the ADR-0161 K6 item 6 skills follow-up): § Knowledge
  // Sources teaches the `knowledge_source` item (`name`, an explicit `content`
  // list with `'*'` refused, the optional `adapter`), egress and cost with the
  // save-time permission and admission, the retired keys with their fixes, and
  // `split.strategy` as required. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068,
  // letter B). PAID DOWN FIRST: the wiring paragraph's package list, the old key
  // table's `source.kind` Hygiene column (folded into the `content` and `where`
  // rows), the example's four comments restating those rows and its
  // `refresh: { onRecordChange: true }` line restating the default, and the
  // split passage's adapter-list aside. Arithmetic in priced bytes (stamp line
  // excluded), against `main`'s 26435 (headroom 0): the file is 26462 -> 26581
  // bytes, so the LANDED priced text is 26554 -> ceil(26554 / 4) = 6639; the row
  // moves +30, the measured remainder only. Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-ai/SKILL.md) - 27) / 4) == ceil(26554 / 4)
  // 6639 -> 6695 (2026-11-27, the same follow-up's review round): the section
  // says which items mount the service (a SHIPPED `knowledgeSources` item does;
  // an app that ships none and authors sources at run time needs
  // `requires: ['knowledge']`), that a source is identified by its package and
  // `name` (`search_knowledge` lists a package's source as `NAMESPACE-NAME`; a
  // code registration and an environment item of one name are one slot), that
  // the display field is kept as each title, and that no shipped store has a
  // rerank or hybrid-weight setting. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN
  // FIRST: the intro's "which records of one object are indexed, and which of
  // their fields" (the `source.object` and `source.content` rows say it), its
  // separate `search_knowledge` sentence (folded into the identity sentence),
  // the "one name is one source" clause it replaces, and a shorter closing
  // note. Arithmetic in priced bytes (stamp line excluded), against the row's
  // 26554: the file is 26581 -> 26806 bytes, so the LANDED priced text is
  // 26779 -> ceil(26779 / 4) = 6695; the row moves +56, the measured remainder
  // only. Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-ai/SKILL.md) - 27) / 4) == ceil(26779 / 4)
  // 6695 -> 6893 (2026-11-28, the same follow-up's second half, after the
  // `os validate` rules for `knowledge_source` landed): the section names the
  // five rules `os validate` and publish report for a source
  // (`knowledge-source-object-unknown`, `-field-unknown`,
  // `-object-not-searchable`, `-system-object-not-ai-readable`, and the
  // `-field-never-indexed` warning), each with its fix. Raise path the
  // standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068,
  // letter B). PAID DOWN FIRST: the `content` row's "credential-class and
  // `internal` fields are never indexed" (the `-field-never-indexed` line
  // says it), its "embedding is egress" (the egress paragraph says it), the
  // `name` row's "with the package, its identity" (the intro says it), and
  // the example's "no adapter: the deployment's store" comment (the `adapter`
  // row says it). Arithmetic in priced bytes (stamp line excluded), against
  // the row's 26779: the file is 26806 -> 27596 bytes, so the LANDED priced
  // text is 27569 -> ceil(27569 / 4) = 6893; the row moves +198, the
  // measured remainder only. Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-ai/SKILL.md) - 27) / 4) == ceil(27569 / 4)
  // 6893 -> 6906 (2026-11-28, the no-knowledge-service save refusal): the
  // section's run-time clause said an app that ships no source "needs
  // `requires: ['knowledge']`, or its items are never indexed"; the save is now
  // refused (`503 SERVICE_UNAVAILABLE`, nothing written) until the stack
  // declares the token and the server restarts, and the clause says so. Raise
  // path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068, letter B). PAID DOWN FIRST: the replaced clause itself, and the
  // refusal's "then save the source again" (the "until" says it). Arithmetic in
  // priced bytes (stamp line excluded), against the row's 27569: the file is
  // 27596 -> 27650 bytes, so the LANDED priced text is 27623 ->
  // ceil(27623 / 4) = 6906; the row moves +13, the measured remainder only.
  // Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-ai/SKILL.md) - 27) / 4) == ceil(27623 / 4)
  // 6906 -> 7148 (2026-11-28, knowledge sources over business objects): the
  // section taught a source for a document library only. It now says three
  // things, one example each: `content` lists long free text only (a title or
  // subject line with it), and counts and filters go to the record tools,
  // named by both spellings (`aggregate_records`, `aggregate_data` in `ask`);
  // one source per corpus, a skill's `instructions` naming which to pass in
  // `sourceIds`, the argument of `search_knowledge`; attachment text reaches
  // an index through a text field. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN
  // FIRST: the `content` row's "Meaningful text only" (the first rule says
  // it; the row keeps "Never ids or system fields"), and the `agent.knowledge`
  // pitfall row's "describe intended grounding in `instructions`", now a
  // pointer to the second rule; the retired-kinds line's "no form in 19"
  // became a pointer to the third rule. Arithmetic in priced bytes (stamp
  // line excluded), against `main`'s 27621 (the row's 6906, headroom 0): the
  // file is 27648 -> 28617 bytes, so the LANDED priced text is 28590 ->
  // ceil(28590 / 4) = 7148; the row moves +242, the measured remainder only.
  // Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-ai/SKILL.md) - 27) / 4) == ceil(28590 / 4)
  // 7148 -> 7200 (2026-11-28, the unmounted-adapter save refusal): the
  // `adapter` row named the refusal of an omitted adapter only; a run-time save
  // naming an adapter the deployment does not mount is refused too
  // (`400 VALIDATION_ERROR`, nothing written), and the row now says so with
  // what the refusal names and the two remedies. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN
  // FIRST: the row's "Optional" (its "Omitted:" clause says it). Arithmetic in
  // priced bytes (stamp line excluded), against `main`'s 28590 (the row's 7148,
  // headroom 0): the file is 28617 -> 28827 bytes, so the LANDED priced text is
  // 28800 -> ceil(28800 / 4) = 7200; the row moves +52, the measured remainder
  // only. Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-ai/SKILL.md) - 27) / 4) == ceil(28800 / 4)
  // 7200 -> 7248 (2026-11-29, the fitting `markdown` section): the Splitting
  // block taught "one section per heading" and a `minChars` merge for every
  // strategy; under `markdown` a section that fits `maxChars` with its heading
  // path is one passage, and `minChars` merges only in `recursive` text and in
  // a section that does not fit. Its last sentence said a changed `split`
  // re-splits a document only when it next changes; a changed `split` rebuilds
  // the source's whole index and its searches are refused until the rebuild
  // finishes, and the block now says so. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN
  // FIRST, in the same block: "For documents with headings" (the bullet's "one
  // section per heading" says it), "once `split` is written" (the signature
  // and the omitted-`split` clause say it), "never truncated" (the `whole`
  // bullet's "removed from the index and reported" says it), and the "and
  // refused" of "Retired and refused" (its `400 UNKNOWN_KEY` and "parse error"
  // say it); the settings label also became "Longest passage". Arithmetic in
  // priced bytes (stamp line excluded), against `main`'s 28800 (the row's
  // 7200, headroom 0): the file is 28827 -> 29017 bytes, so the LANDED priced
  // text is 28990 -> ceil(28990 / 4) = 7248; the row moves +48, the measured
  // remainder only. Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-ai/SKILL.md) - 27) / 4) == ceil(28990 / 4)
  // -1 (was 7248): #38692 phase 1a added the `source.retrieval.mode` row and
  // paid for it in the same file: the `adapter` row's save refusal names the
  // mounted stores alone, the one-slot sentence of the source's identity went
  // (the registry's 409 names both doors), and "Rerank and hybrid weighting"
  // became one clause. Banked at the measurement.
  //   ceil(($(wc -c < skills/objectstack-ai/SKILL.md) - 27) / 4) == ceil(28987 / 4)
  // 7247 -> 7401 (2026-12-01, the document unit): the Knowledge Sources section
  // did not name `source.documentBy`. It gains the key's row (the single-valued
  // `lookup` / `master_detail` parent link, listed in `metadataFields`; any
  // other field is refused; setting it rebuilds nothing) and one rule beside
  // the corpus rules: an app that cuts its own passages writes each as a child
  // record indexed with `split: { strategy: 'whole' }`, the index stays one
  // record = one document, and `documentBy` is the unit `granularity: 'record'`
  // counts in `topK` and groups by. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN
  // FIRST: the `maxChars` sentence's "the longest passage" (the setting it
  // overrides is named **Longest passage** in the same sentence). Arithmetic in
  // priced bytes (stamp line excluded), against `main`'s 28987 (the row's 7247,
  // headroom 0): the file is 29014 -> 29629 bytes, so the LANDED priced text is
  // 29602 -> ceil(29602 / 4) = 7401; the row moves +154, the measured remainder
  // only. Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-ai/SKILL.md) - 27) / 4) == ceil(29602 / 4)
  // 7401 -> 7489 (2026-12-01, mounted is not enabled): the section said a
  // shipped item mounts the knowledge service and its store, which read as
  // "shipped, so searchable". ADR-0161 K8's dated note on item 12 holds a
  // runtime-mounted service until an embedder provider is saved, the
  // deployment's store is mounted and the server restarts, and the sentence
  // now says so: held sources are listed and never built or searched,
  // `search_knowledge` is not offered, a search or a run-time save answers
  // `503 SERVICE_UNAVAILABLE` naming the missing half, `os knowledge status`
  // prints the state and why, and `os knowledge rebuild` exits 1 with it; the
  // remedy where an app ships none gains the embedder save and its restart.
  // Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068, letter B). PAID DOWN FIRST, in the same paragraph: the
  // "(`KnowledgeSourceSchema` in `@objectstack/spec/ai`)" aside (the section's
  // example imports that schema from that path), the second
  // "`SERVICE_UNAVAILABLE`, nothing written" (the held refusal beside it says
  // both), and "to the stack" / "the server" of the remedy. Arithmetic in
  // priced bytes (stamp line excluded), against 29602 (the row's 7401,
  // headroom 0): the file is 29629 -> 29980 bytes, so the LANDED priced text is
  // 29953 -> ceil(29953 / 4) = 7489; the row moves +88, the measured remainder
  // only. Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-ai/SKILL.md) - 27) / 4) == ceil(29953 / 4)
  // 7489 -> 7499 (2026-12-01, the same two additions' review round): the
  // `source.documentBy` row ended "Setting it rebuilds nothing" right after
  // requiring the field in `metadataFields`. The key is in neither hash, but
  // `metadataFields` is in the recipe hash, so listing the parent field there
  // for the first time rebuilds the source in place; the row now says both
  // halves. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068, letter B). PAID DOWN FIRST: the held sentence's "and
  // its store" (the same sentence names the deployment's store as one of the
  // halves the service waits for). Arithmetic in priced bytes (stamp line
  // excluded), against 29953 (the row's 7489, headroom 0): the file is 29980 ->
  // 30020 bytes, so the LANDED priced text is 29993 -> ceil(29993 / 4) = 7499;
  // the row moves +10, the measured remainder only. Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-ai/SKILL.md) - 27) / 4) == ceil(29993 / 4)
  // 7499 -> 2242 (#34770): the entry becomes a router. It keeps four first checks, one
  // type-checked skill and one type-checked knowledge source, the traps that parse and then do
  // nothing or the wrong thing (a tool record that runs nothing, an opted-in action that is no
  // tool, `confirmText` taken for a gate, `confirm` sent to `run_action`, a pending answer retried, a script deciding a pending
  // item, a `file` field indexed for its text, a gate on the action with no lock on the state)
  // and a routing list. The headings three other bundle files point at by name stay: Actions as
  // AI Tools, MCP (the elicitation outcomes), Common Pitfalls. Nothing MOVED:
  // `references/context-packs.md` takes context-pack text only and already held all of it (row
  // below, untouched), so the rest is CUT behind what already says it: the contract
  // (`ai/skill.zod.ts`, `ai/tool.zod.ts`, `ai/knowledge-source.zod.ts`, `ai/agent.zod.ts`, whose
  // strict shapes refuse a wrong or retired key with the key to write, and the confirmation
  // contract in `contracts/ai-service.ts`), `os validate` (`ai-skill-tool-unresolved`,
  // `agent-authoring-withdrawn`, the `knowledge-source-*` rules), the MCP door's own tool
  // descriptions, or the published AI pages. The two additions of 2026-12-01 above stay as one
  // clause each: mounted is not enabled (held sources, `os knowledge status`), and an app that
  // cuts its own passages indexes the child records with `documentBy`; the `documentBy` row and
  // the rest of the held paragraph are the contract's docblock and the published knowledge
  // page's. No row rises and no row is added. The file is 30020 bytes (29993 priced) -> 8995
  // (8968 priced) -> 2242 tokens, pinned AT the measurement; the sum of all ceilings falls by
  // the same 5257. (The review round put back that `confirmText` gates no AI call and that the
  // pending answer is every AI door's, paid by wording cuts: 8997 -> 8995.)
  // Authority: the ruling of record that orders the entry file down to router size, decision
  // record #34691 S3 = A.
  //   ceil(($(wc -c < skills/objectstack-ai/SKILL.md) - 27) / 4) == ceil(8968 / 4)
  // 2242 -> 2243: the entry spells the action tool's name as the runtime does,
  // `action_<object>__<action>` (top-level: `action_<action>`), in the Skills example and under
  // `## Actions as AI Tools`; the unqualified spelling it taught names every action of that name
  // whatever its object. PAID DOWN FIRST in this file: "Name it in a skill's `tools`." (home:
  // the Skills example and its "Every `tools` name resolves" bullet), and that bullet's own
  // `action_<name>` pattern, which the section below now carries once. 8995 -> 8999 bytes
  // (8968 -> 8972 priced), +4, -> 2243 tokens, zero headroom, the row moves +1, pinned AT the
  // measurement; the entry stays inside the 9 KB budget. Raise path, for a remainder of at most 10 tokens: the standing note
  // 7216253348 on the ratchet card, the maintainer's words of 2026-11-27 05:20Z, verbatim and
  // untranslated: 「后续遇到这种问题，能适当放宽token 的限制」.
  //   ceil(($(wc -c < skills/objectstack-ai/SKILL.md) - 27) / 4) == ceil(8972 / 4)
  // 2243 -> 2230 (#38610): the knowledge section routes `affinity`, `expand` (`window`, `follow`)
  // and an app's own passages (`documentBy`, MOVED from the split bullet word for word, now
  // under a bold lead and re-wrapped) to
  // `references/knowledge-sources.md` (row below) with one pointer bullet; the split bullet keeps
  // "Passages never overlap: no key adds one." (eval case 9 grades it). No ruling needed: the
  // row falls. 8991 -> 8940 bytes (8971 -> 8920 priced), so the entry stays inside the 9 KB
  // router target (decision record 6943107981, S3 = A), 60 bytes under it.
  //   ceil(($(wc -c < skills/objectstack-ai/SKILL.md) - 20) / 4) == ceil(8920 / 4)
  // 2230 -> 2230 (#40967): the entry stops calling the `agent` type closed (ADR-0164) and
  // routes a package's own agent to `references/agents.md` (row below) with one pointer bullet
  // and `*.agent.ts` in the description's "use when" list. PAID IN FULL in this file: the
  // "type is closed / filtered out / `os validate` warns" clause of the Skills bullet and the
  // description's "not by authoring `*.agent.ts`" sentence. The file is 8940 bytes before and
  // after (8920 priced), so the row does not move and the entry stays under the 9 KB router
  // target.
  // 2230 -> 2230 (#41472): the same pointer bullet says how a package's agent starts, ", by
  // hand or by `trigger`," (+26 bytes), now that `references/agents.md` (row below) teaches the
  // agent `trigger` key. PAID IN FULL in this file: the heading "## Context packs — one record's
  // material" drops its tagline (-26 bytes; home: the section's first sentence, "A context pack
  // (...) is the material of one record that `get_record_context` hands a model"). The file is
  // 8940 bytes before and after (8920 priced), so the row does not move.
  ['skills/objectstack-ai/SKILL.md', 2230],
  // -12 (was 6331): the `http.server` decision-table row dropped a trailing
  // clause that taught `contributes.routes` as a key that "parses but serves
  // nothing". The key is retired — an authored entry is now REFUSED, carrying
  // the removal prescription — so the clause described a state the runtime no
  // longer has. Lowered to the measurement, per the shrink-only discipline.
  // 6319 -> 6314: A2′ — the release-stamp line left the count (see
  // STAMP_LINE_REPIN); the file's count fell by the same 5, headroom unchanged.
  // 6314 -> 5333: lowered to the measurement (-981).
  // 5333 -> 2240 (#34770): the entry becomes a router. It keeps four first checks, the
  // generated routes with the two request contracts a client gets wrong (the closed query set
  // of the metadata list, an import mapping's `applyOn`), the `apiMethods` primitives and what
  // derives from them, one type-checked declared endpoint, six traps (each passes the build
  // and then answers wrong at run time, or is refused only at publish with the form to write)
  // and a routing table. This skill has no hand-authored reference file, so nothing MOVED: the
  // rest is CUT behind a pointer, to the contract (`api/*.zod.ts`, whose strict endpoint shape
  // refuses a wrong key with the key to write), to the publish gates (`os validate` runs them
  // and each rejection carries its fix) or to the published API pages. No row rises and no
  // row is added. The file is 21359 bytes (21332 priced) -> 8986 (8959 priced) -> 2240
  // tokens, pinned AT the measurement; the sum of all ceilings falls by the same 3093.
  // Authority: the ruling of record that orders the entry file down to router size, decision
  // record #34691 S3 = A.
  //   ceil(($(wc -c < skills/objectstack-api/SKILL.md) - 27) / 4) == ceil(8959 / 4)
  ['skills/objectstack-api/SKILL.md', 2240],
  // 12511 -> 12643 (#11348): the flow value-expression section documented the
  // expression surface but not the function vocabulary (round/floor/ceil/abs/
  // min/max); an unknown function fails at RUNTIME, not at flow-save, so the
  // published teaching is the only guard. +132 tokens, compressed to minimum.
  // Maintainer ruling 2026-08-25 (option B1, raise the ceiling), verbatim and
  // untranslated: 「我看到了,你分析过了,接受你的建议」.
  // 12643 -> 12768 (2026-08-31 app-repo-principles raise, see the block above).
  // Two flow rules an app author gets wrong in the direction that leaks data.
  // The `readonly` blockquote above them says "a flow that maintains a readonly
  // field must run runAs:'system'" — true of the SCHEDULED flow it was written
  // for, and read by an agent writing a SCREEN flow it says "elevate the whole
  // screen flow", which elevates every other write in it. The second rule has no
  // prior statement anywhere in the bundle: a `runAs:'system'` sweep has no
  // trigger user to narrow it, so one with no organization predicate reads and
  // writes across every tenant. +150 tokens, of which the row's 25 tokens of
  // headroom absorb 25; the CEILING moves 125.
  // 12768 -> 5762: RE-LOCK at the landed count after the #19715 split (decision
  // batch #213 item 1, maintainer 「1 2 4 同意」): the Flow Example, the whole State
  // Machines & Approvals block and the Time-relative triggers section moved
  // VERBATIM into `references/examples-flows.md` and
  // `references/state-machines-and-approvals.md` (rows below), one pointer line
  // each left in place. The moved text is priced in its own rows, so the split
  // banks the entry's shrink instead of leaving 7,006 tokens of headroom behind.
  // 5762 -> 5785: the pointer line for that block also carries the one route
  // spelling a repo test pins to THIS entry file —
  // `packages/rest/src/meta-state-route-doc-spelling.test.ts` asserts the
  // automation entry teaches `/api/v1/meta/object/:name/state/:field`, and the
  // only spelling had moved with the section. +23 tokens, re-locked at the
  // landed count of the same split (no ruling needed: the raise is against a
  // row this PR itself lowered by 7,006, and the entry stays 448 lines).
  // 5785 -> 5780: A2′ — the release-stamp line left the count (see
  // STAMP_LINE_REPIN); the file's count fell by the same 5, headroom unchanged.
  // 5780 -> 6004 (card #26298, audit #26184 rows A1/A3/A4): three teachings an
  // author had no row for — the fourth `notify` recipient form `{ emailField }`
  // (an envelope over an address no user holds now fails the node), flow-level
  // `requiredPermissions` (who may START a flow), and the screen field typed
  // `file` (the run resumes with the `sys_file` id). Paid down first: the CRM
  // Blueprint's approval row restated the approvals reference's config table
  // and branching section and was cut to a pointer (~17 tokens). Landed 5771 ->
  // 6004: +233 net, 9 absorbed by headroom, ceiling +224. Maintainer ruling
  // 2026-10-27 on the skills-lane decision card 「skills 修复卡的教学和 eval 都撞
  // token 天花板,怎么付?」, verbatim and untranslated: 「A:先削重复,余额按实测提高」.
  // 6004 -> 6164 (card #26347, the skills half of the `record_link` screen
  // field): the `screen` node row teaches the read-only `type: 'record_link'`
  // field — it shows the `reference` record whose id `defaultValue` evaluates
  // to, both keys required, the five input keys refused, the resume refuses a
  // value under its name — with the one result-screen example over a
  // `create_record` `outputVariable`, and the two workarounds an author
  // otherwise reaches for (a completed `end` `message`, a markdown link in a
  // screen `description`). Paid down first: the Filter operands bullet
  // restated Valid-but-silently-wrong item 1's refusal detail
  // (`expression-invalid`, "with its envelope") and was cut to the bare
  // refusal (-41 bytes). Arithmetic in priced bytes (stamp line excluded):
  // 24014 -> 24654 (+681 added, -41 cut, +640 net) -> ceil(24654 / 4) = 6164;
  // headroom was 2 bytes, 0 tokens, so the ceiling moves +160, pinned AT the
  // measurement. Maintainer ruling 2026-10-27 on the seat's decision card
  // 「skills 修复卡的教学和 eval 都撞 token 天花板,怎么付?」, tap A verbatim and
  // untranslated: 「A:先削重复,余额按实测提高」.
  // 24654 -> 25429 (#26502): one paragraph beside "Elevate the write, not the
  // flow" — a `runAs: 'system'` flow's insert, update, delete, transfer, restore
  // or purge of the four identity-assignment objects is refused
  // `PERMISSION_DENIED`, a dedicated system subflow included, and the refusal's
  // own remedy (the grant from a `runAs: 'user'` flow, invitations and
  // memberships through the organization endpoints), linking system-context
  // row 1b. Paid down first: the file's `runAs` guidance restates nothing
  // elsewhere in it, nothing to cut (0 bytes). Arithmetic in priced bytes
  // (stamp line excluded): 24654 -> 25429 (+775) -> ceil(25429 / 4) = 6358;
  // headroom was 2 bytes, 0 tokens, so the ceiling moves +194, pinned AT
  // the measurement. Maintainer ruling 2026-10-27 on the seat's decision card
  // 「skills 修复卡的教学和 eval 都撞 token 天花板,怎么付?」, tap A verbatim and
  // untranslated: 「A:先削重复,余额按实测提高」.
  // 25429 -> 25864 (#26756): the `screen` node row says Next / Submit and
  // "Step N of M" are engine-served, never authored — when a screen pauses
  // the engine reads the graph and serves `progress` (`nextScreen` `none` /
  // `possible` / `certain`; `step` / `stepCount` only when every path
  // agrees), a `decision`, `fault` edge, loop back, non-screen pause or
  // `subflow` after a screen answers `possible` ("Next", no count), a
  // `progress` key in the node config is refused, and a hand-rolled label or
  // counter in `fields` is wrong. Paid down first, three restatements each
  // with a surviving home: the Filter-operands bullet's "every other `{…}`
  // token is refused" (Valid-but-silently-wrong item 1 lists every CRUD
  // `filter` operand, -42 bytes); the Trigger Configuration lead-in "The
  // binding is the START NODE" (the Triggers intro says the binding lives on
  // the start node `config`, -23 bytes); item 3's "; flow functions don't"
  // (its own bold lead says a flow function does not read or write the
  // database, -22 bytes), plus the trimmed bullet's re-wrap indentation (-2
  // bytes of whitespace). Arithmetic in priced bytes (stamp line excluded):
  // 25429 -> 25864 (+524 added, -89 cut, +435 net) -> ceil(25864 / 4) =
  // 6466; headroom was 3 bytes, 0 tokens, so the ceiling moves +108, pinned
  // AT the measurement. Maintainer ruling 2026-10-27 on the seat's decision
  // card 「skills 修复卡的教学和 eval 都撞 token 天花板,怎么付?」, tap A
  // verbatim and untranslated: 「A:先削重复,余额按实测提高」.
  // 6466 -> 6465 (card #27223): the `connector_action` row no longer says
  // "pre-built", the "reserve custom code for edge-case integrations" line is
  // gone, and a new section "Integrations are declared, not coded" states the
  // declarative-connector-first rule, the five cases that justify platform
  // code and the gap-naming discipline. Paid down in the same file: the `http`
  // row's auth-routing tail (now in references/integration-recipes.md), the
  // Flow Variables example re-spelled one entry per line, a stale "(see the
  // approval example below)" pointer, the ADR-0032 sentence and the eval
  // pointer in References, and eight clause-level trims. Arithmetic in priced
  // bytes (stamp line excluded): 25864 -> 25860 (-4 net) -> ceil(25860 / 4) =
  // 6465; re-locked AT the measurement, headroom 0 tokens.
  // 6465 -> 6457 (same card, contract-review patch round): the five-condition
  // sentence gains "and then it is the platform's, filed as a card; the app
  // still writes none" (ADR-0019 D2), and the flow-type table's `api` row names
  // `secretRef` (or a literal `secret`) instead of `secret` alone. Paid down in
  // the same file: the CEL blockquote's "(the example apps use plain strings)",
  // three pointer lines' "Moved to", and five clause-level trims. Arithmetic in
  // priced bytes: 25860 -> 25827 (-33 net) -> ceil(25827 / 4) = 6457; re-locked
  // AT the measurement, headroom 0 tokens.
  // 6457 -> 6450 (card #28299): the loader-gap line no longer names OAuth or
  // request signing, which the built-in providers serve (recipe 6 and the
  // `signed` kind in references/integration-recipes.md). Re-locked AT the
  // measurement, headroom 0 tokens.
  // 6449 -> 6448 (cards #30731 + #30826): the notify section's option-label
  // line and the user-target active-member clause, paid by deleting the CRM
  // Automation Blueprint section (the `src/flows` layout lives in
  // objectstack-platform's bootstrap reference), the "When to Use" restatement
  // of the assignment-rules heading and the scaffolded-project validate line
  // (objectstack-formula's Verify section). Re-locked AT the measurement,
  // headroom 0 tokens — 6448 at first, then 6444 once the bare-name phase-2
  // rename (crm_ prefixes, "The third automation family" cut) merged in, then
  // 6426 after the click-through default's three tokens landed on main and
  // the "A Flow is a directed graph of nodes" opener was cut (the node tables
  // and the `nodes` + `edges` FlowSchema line already say it).
  // 6426 -> 6527 (card #31155, the objectstack-automation port of cloud's private
  // authoring rules): § Valid-but-silently-wrong gains item 4 — a `select` is
  // compared and written by its option `value`, never the label the request
  // speaks, in the start `condition` and every `fields` / `filter` entry (the
  // condition leg otherwise stages clean and never fires; the `fields` /
  // `filter` leg fails the run as `invalid_option`). No same-file restatement
  // was left to pay it; the comment says so honestly. Arithmetic in priced
  // bytes (stamp line excluded), against `main`'s 25654: 25654 -> 26108 (+454)
  // -> ceil(26108 / 4) = 6527; headroom was 12 tokens, so the ceiling moves +101,
  // pinned AT the measurement. Authorised by the ruling of record that orders
  // this text into the published skills: objectstack-ai/cloud#3659, letter A,
  // ruling comment 6682024726 (2026-11-06): "How to write valid, working
  // metadata lives in the public skills … The private corpus's rules of that
  // kind move there". The raise path is the standing 2026-10-27 ruling (ruling
  // record 6513306068), quoted verbatim and untranslated in the PR body.
  // 6527 -> 6568 (card #31741, the ADR-0150 E1 skills follow-up): the
  // `subflow` / `map` rows teach how a child's bare `config.flowName`
  // resolves from the calling flow's package (own flow, else the one holder
  // in its `dependencies` closure plus `sys`) and the three run-time refusals.
  // Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068, letter B). PAID DOWN FIRST — nine restatements cut, each
  // keeping its other home (listed in the PR body and the changeset). Arithmetic
  // in priced bytes (stamp line excluded), against `main`'s 26108 (headroom 0):
  // the rows add 581, the cuts remove 417, so the LANDED priced text is 26272
  // bytes -> ceil(26272 / 4) = 6568; the ceiling moves +41, the measured
  // remainder only. Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-automation/SKILL.md) - 20) / 4) == ceil(26272 / 4)
  // 6568 -> 6687 (card #31853, the ADR-0150 D3 skills follow-up of #31790):
  // § Assignment rules teaches how a packaged rule's queue `value` resolves
  // (its package's own, else the one holder in its `dependencies` closure plus
  // `sys`), the refusals `outside-closure` / `ambiguous-in-closure` (row
  // written ownerless, in no queue, warned once), the callers that read
  // environment-wide (`ambiguous-in-environment`) and the `sys_queue` fallback.
  // Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068, letter B). PAID DOWN FIRST — four restatements cut, each keeping
  // its other home (listed in the PR body and the changeset). Arithmetic in
  // priced bytes (stamp line excluded), against `main`'s 26263 (headroom 2):
  // the text adds 695, the cuts remove 212, so the LANDED priced text is 26746
  // bytes -> ceil(26746 / 4) = 6687; the ceiling moves +119, the measured
  // remainder only. Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-automation/SKILL.md) - 20) / 4) == ceil(26746 / 4)
  // 6687 -> 6861 (2026-11-11, card #32264, the ADR-0150 D3 skills follow-up of
  // #32073): silently-wrong item 3 teaches how a `script` node's
  // `config.function` resolves from the calling flow's package (as `subflow`'s
  // `flowName` does), the platform's owner-less function in every flow's reach,
  // a `.custom` override read package-less, the two-package `normalize_phone`
  // example (the boot still warns), the guard refusal (`$error.code:
  // 'RESOURCE_CONFLICT'`; a flow door's `400 FLOW_FAILED` with
  // `error.details.innerRefusal`) and the two fixes. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068, letter B; seat amendment 6782965220). PAID DOWN FIRST —
  // one restatement cut: item 3's `defineStack({ functions: { my_fn: (ctx) => … } })`
  // example, whose surviving home is the same item's
  // `defineStack({ functions: { 'helpdesk.aiTriageStub': … } })` block.
  // Arithmetic in priced bytes (stamp line excluded), against `main`'s 26746
  // (headroom 2): the paragraph adds 715, the cut removes 18, so the LANDED
  // priced text is 27443 bytes -> ceil(27443 / 4) = 6861; the ceiling moves
  // +174, the measured remainder only (contract review's should-fix scoped the
  // status to a flow door: +37 bytes, no further restatement left to cut).
  // Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-automation/SKILL.md) - 20) / 4) == ceil(27443 / 4)
  // 6861 -> 6903 (2026-11-16, card #34434, the skills follow-up of #34062):
  // silently-wrong item 1 teaches the third `create_record` / `update_record`
  // `fields` form, the text envelope `{ dialect: 'template', source }`: written
  // in the organization's language (Localization setting, else the app's
  // `i18n.defaultLocale`), never the run starter's; untranslated, the authored
  // text; an unreadable setting fails the node; a bare string stays a literal.
  // Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068, letter B). PAID DOWN FIRST — three restatements cut, each keeping
  // its other home: the CEL callout's "Contract, stdlib, legacy → CEL table:
  // objectstack-formula" (the frontmatter description's "load
  // objectstack-formula alongside"); the Trigger Configuration lead-in naming
  // the flow's `label` / `type` / `nodes` / `edges` (references/examples-flows.md's
  // whole flows); item 3's `// pure — the default` function row (the same item's
  // "A flow `function` is a PURE compute step"). The state-introspection route
  // after the State Machines pointer is NOT a cut: packages/rest's
  // meta-state-route-doc-spelling test pins this file as one of its teaching
  // sites. Arithmetic in priced bytes (stamp line excluded), against `main`'s
  // 27431 (headroom 3): the diff's added lines carry 441 bytes and its removed
  // lines 261 (a trimmed line counted on both sides), net +180, so the LANDED
  // priced text is 27611 bytes -> ceil(27611 / 4) = 6903; the ceiling moves +42,
  // the measured remainder only. Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-automation/SKILL.md) - 20) / 4) == ceil(27611 / 4)
  // 6903 -> 6992 (2026-11-17, card #34655, its Done-when "Document it in the
  // automation skill", ruled into the same PR by the area): one paragraph under
  // "A flow an installed package ships" teaches `defaultActive: false` — the
  // flow ships unarmed (`_status` `enabled: false`) until an administrator turns
  // the packaged-flow switch on, that choice outlives restart / upgrade /
  // reinstall, `status: 'obsolete'` disarms past the switch, and a flow
  // authored in the deployment is refused the key. Raise path the standing
  // ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B).
  // NOTHING PAID DOWN: the file was read whole for a restatement of the
  // activation switch, its default or `status` as a switch and none exists —
  // the paragraph points at the switch the preceding paragraph introduces
  // rather than restating it. Arithmetic in priced bytes (stamp line
  // excluded), against `main`'s 27611 (headroom 0): the diff adds 357 bytes
  // and removes none, so the LANDED priced text is 27968 bytes ->
  // ceil(27968 / 4) = 6992; the ceiling moves +89, the measured addition only.
  // Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-automation/SKILL.md) - 20) / 4) == ceil(27968 / 4)
  // 6992 -> 7045 (#34771): the JSON forms #34691 S3 = A orders into the sections the
  // hosted MCP door serves. `### \`notify\`` trades its TypeScript block for the node
  // as JSON plus a key list carrying the block's comments; item 3 of `## Valid-but-
  // silently-wrong` shows its two nodes as a JSON array (each now with the `label` the
  // schema requires) and says the function registration has no JSON form. Raise path:
  // ruling record 6513306068, letter B, 「A:先削重复,余额按实测提高」. Paid down first: the block's import line, type annotation and check marker
  // went with it. The file is 27988 -> 28199 bytes (27968 -> 28179 priced); the row
  // moves +53, the measured remainder, pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-automation/SKILL.md) - 20) / 4) == ceil(28179 / 4)
  // 7045 -> 2239 (#34770, the entry file becomes a router; decision record 6943107981, S3 = A,
  // "a router-sized `SKILL.md` (6–9 KB, at most 500 lines)"): LOWERED. The entry keeps four
  // first checks, the routing table, the trigger-on-the-start-node rule, and the seven sections
  // the hosted door serves by exact heading, each cut to what fails silently: `#### Data
  // Operations` (whole), `#### External Integration`, the `notify` section (its JSON node), `###
  // Failure routing & runAs`, `### Filter operands (config.filter)`, `##
  // Valid-but-silently-wrong (passes build, fails at runtime)` (its JSON node pair and its
  // TypeScript registration) and `## Integrations are declared, not coded`. What left, and its
  // home: Flow Types, the packaged-flow paragraphs, the Control Flow table, the remainder of
  // each served section, Flow Variables, Triggers and Assignment rules ->
  // `references/examples-flows.md`; the inbound-webhook section and the platform-code list of §
  // Integrations -> `references/integration-recipes.md`. 28198 bytes (28178 priced) -> 8973
  // (8953 priced) -> 2239 tokens; the ceiling follows the file down to the measurement, the
  // ratchet's ordinary direction, which also pins the 9 KB budget from here on.
  //   ceil(($(wc -c < skills/objectstack-automation/SKILL.md) - 20) / 4) == ceil(8953 / 4)
  // 2239 -> 2670 (#34770, ruling record 7168461386, letter A): RAISED, and the one row that
  // ruling authorises. The eval round on the router head lost six objectstack-automation cases on
  // flow-shape facts the split had moved to `references/examples-flows.md`; the ruling orders
  // them back into the entry, this row rising "by exactly the measured bytes restored, with zero
  // headroom". Back in the entry: a flow's project form and its `type` list (`type: 'schedule'`,
  // and where its cadence sits), `variables`, the human sign-off node (`type: 'approval'`), the
  // option label evaluated once per run (§ notify), the refusal of a `{…}` token beside its CEL
  // envelope (item 1 of § Valid-but-silently-wrong), where a flow's start is gated (§ Failure
  // routing & runAs) and `## Assignment rules` (`defineAssignmentRule` beside its approval node);
  // `## First checks` gains the line the objectstack-data entry gains, on the same reading. What
  // stood in `references/examples-flows.md` in the same words left that file, whose row falls.
  // The file is 8973 -> 10699 bytes (8953 -> 10679 priced), +1726, -> 2670 tokens, pinned AT the
  // measurement. The entry is over the 9 KB the row above pinned, by this ruling and by no more
  // than it.
  //   ceil(($(wc -c < skills/objectstack-automation/SKILL.md) - 20) / 4) == ceil(10679 / 4)
  // 2670 -> 2669 (#34770, the merge of `main`): LOWERED. Item 4 of § Valid-but-silently-wrong
  // follows the correction `main` made to it while this change was open (an option label in a
  // `filter` or an edge `condition` is refused at publish where the options are inline; it is no
  // longer "never checked"), in the entry's shorter words; the sentence `main` wrote stands whole
  // in `references/examples-flows.md`. 10703 bytes (10676 priced; the stamp line is 27 bytes on
  // this tree) -> 2669 tokens; the row follows the measurement down, inside the 2670 that ruling
  // record 7168461386 authorises and ruling record 7176941587 keeps.
  //   ceil(($(wc -c < skills/objectstack-automation/SKILL.md) - 27) / 4) == ceil(10676 / 4)
  // 2669 -> 2696 (the `save_notice` row's translation key, and the gate that judges a grant made
  // from a flow): RAISED. Raise path: the standing ruling 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068, letter B). The `save_notice` row of `#### Data Operations` gains
  // `flows.{flow}.notices.{node_id}.message`, read in the saver's locale; the identity-elevation
  // bullet of `### Failure routing & runAs` gains the delegated-administration gate, the user it
  // judges and `granted_by`, and sends only a position or a permission set to a `runAs: 'user'`
  // flow. PAID DOWN FIRST, each cut keeping its other home: the pointer sentence under `### Flow
  // Node Types` (the routing table's first row names control-flow nodes and the same file), the
  // `notify` section's "TypeScript: the same literal" aside (§ Flows: "a JSON block is that
  // literal"), and "create/update" said twice in the `save_notice` row. NOT a cut: the routing
  // table's "Routing a new record to a queue or a person" row, the entry's one task-keyed route
  // to § Assignment rules of `references/examples-flows.md`; and the state-introspection route
  // stays for the reason the block above gives. Arithmetic in priced bytes (stamp line
  // excluded), against `main`'s 10676 (headroom 0): the row +72 and the bullet +187, the cuts
  // -107 and -45, net +107 -> 10783 -> 2696 tokens. The row moves +27, the measured remainder,
  // pinned AT the measurement. The entry is over the 2670 of ruling record 7168461386 by this
  // raise and by no more than it.
  //   ceil(($(wc -c < skills/objectstack-automation/SKILL.md) - 27) / 4) == ceil(10783 / 4)
  // 2696 -> 2241 (#34770, the entry is cut back to the router budget its Done-when names, 6-9
  // KB): LOWERED. Every fact ruling record 7168461386 ordered into the entry stays in it (the
  // project form and the `type` list with `type: 'schedule'` and its cadence, `variables`, the
  // `type: 'approval'` node, the option label evaluated once per run, the refused `{…}` token
  // beside its CEL envelope, `requiredPermissions`, `defineAssignmentRule` beside its approval
  // node), and so do the `save_notice` translation key and the delegated-administration gate
  // of the 2696 block above, both whole. What pays: restatements whose other home is
  // `references/examples-flows.md` (the `autolaunched` gloss, the long form of the button
  // rule, the widened-query clause and the computed-operand sentence of § Filter operands, the
  // value-slot keys that file lists, the assignment rule's once-per-insert sentence), the
  // routing table's rows for triggers (now on the `examples-flows.md` routing line) and for
  // assignment rules (now a link inside that section), the package.json path of first check
  // 1, the second `variables` entry and "Most are caught by `objectstack build`". The limit
  // of the button rule stays in the entry as one clause on the `readonly` bullet (contract
  // review 7364905628, S1: no publish-time check covers that trap). 776 bytes had no other
  // home and MOVED to `references/examples-flows.md`, whose row rises by them: the notify
  // `message` and source-pair examples, the two remedies of a `null` operand, the three doors
  // that refuse a `{…}` token with the empty-field spelling, and the node that persists a
  // `script` node's `outputVariable`. The state-introspection route stays for the reason the
  // 6903 block gives. 10810 bytes (10783 priced) -> 8991 (8964 priced) -> 2241 tokens, pinned
  // AT the measurement; the 9 KB budget is pinned again from here on.
  //   ceil(($(wc -c < skills/objectstack-automation/SKILL.md) - 27) / 4) == ceil(8964 / 4)
  // 2241 -> 2244 (card #45288, the list form of `create_record`): RAISED. The `create_record`
  // row of `#### Data Operations` says that `create_record` with a list in `collection` (a CEL
  // envelope or an inline array, at most 10,000 items) creates one record per item, instead of
  // a `loop`, that `fields` read the item as `item`, and that `iteratorVariable` renames it and
  // is refused without `collection`. The `get_record` row under it says that the node fetches
  // one record, and with `limit` above 1 a list, which such a `collection` can read. Item 2 of
  // `## Valid-but-silently-wrong` no longer says `outputVariable` always holds the record: with
  // `collection` it holds `{ total, created, refused, ids, refusals }`, and the step can
  // succeed with records refused, so the flow checks `refused`. Raise path: the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B).
  // PAID DOWN FIRST, each cut keeping its other home: the second half of the title (the
  // frontmatter `name`); first check 3's sentence on the shape a running environment serves,
  // `GET /api/v1/meta/types`, where a defaulted key reads as required (first check 3 of
  // `skills/objectstack-data/SKILL.md` and of `skills/objectstack-ui/SKILL.md`); the clause
  // "there is no top-level `trigger`, `event` or `schedule` key" (the lead of its sentence
  // says a trigger is the start node's `config`, the paragraph above puts the cadence on that
  // node's `config.schedule`, and `FlowSchema` refuses each of the three keys at parse); the
  // `requires` tokens `automation` and `triggers` (§ Prerequisite of
  // `references/examples-flows.md`); the row's "Insert / modify / remove records" (the three
  // node names in its first cell); "record create/update trigger only" in the `save_notice`
  // row, which keeps "not after a pause" (§ Save Notice of
  // `skills/objectstack-data/rules/lifecycle.md`, which the row names and the hosted door
  // serves as well; `FlowSchema` refuses the node in any other flow); the long name in
  // `objectstack validate` (first check 4 writes `os validate`); and item 3's separate
  // sentence on the `update_record` that persists the value, now a clause of the item's lead
  // (its `outputVariable` is in the JSON node below it and in item 2 of § Value slots of
  // `references/examples-flows.md`). Arithmetic in priced bytes (the release-stamp line, 20
  // bytes on this tree, is not priced), against `main`'s 8964 (headroom 0): the
  // `create_record` sentence adds 236, the `get_record` row 33 and item 2 120; the cuts and
  // the rewrapped lines beside them remove 379 (36, 118, 60, 63, 32, 35, 12 and 23, in the
  // order above), net +10, so the LANDED file is 8994 bytes (8974 priced) ->
  // ceil(8974 / 4) = 2244; the row moves +3, the measured remainder only, pinned AT the
  // measurement. The file is inside the 9 KB router target (decision record 6943107981,
  // S3 = A), measured at 8994 bytes.
  //   ceil(($(wc -c < skills/objectstack-automation/SKILL.md) - 20) / 4) == ceil(8974 / 4)
  // 2244 -> 2243 (#47163): the `readonly` bullet says that no update stores a roll-up, `runAs: 'system'`
  // included. PAID IN FULL BY DELETION, same file: the two examples of a rerun in the `dedupKey`
  // bullet, whose "one send per key" says what they illustrate. Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-automation/SKILL.md) - 20) / 4) == ceil(8969 / 4)
  // 2243 -> 2243 (#47653): who adds to an append-only object. PAID IN FULL BY DELETION, same file: the
  // save notice's translation path, which the linked page gives, and words in the `dedupKey` bullet
  // and three other places. 8992 -> 8992 bytes.
  //   ceil(($(wc -c < skills/objectstack-automation/SKILL.md) - 20) / 4) == ceil(8972 / 4)
  ['skills/objectstack-automation/SKILL.md', 2243],
  // 13783 -> 13892 (2026-08-31 app-repo-principles raise, see the block above).
  // The invariant-vs-transition-gate choice, placed in the field-conditional-rule
  // bullet list where the tool is actually picked. Both wrong picks are silent:
  // a transition gate written as a `validations[]` invariant bricks rows that
  // were legal when stored, and an invariant written as `requiredWhen` never
  // enforces itself at all. +110 tokens, 1 absorbed by headroom, ceiling +109.
  // 13892 -> 10009: RE-LOCK at the landed count after the `rules/security.md`
  // split (#14296 item 1 = A, condition (b)). The raise recorded above is spent
  // and its headroom leaves with it; the moved text is priced in its own row
  // below, so the package total is unchanged by the re-lock itself.
  // 10009 -> 6128: RE-LOCK at the landed count after the #19715 split (decision
  // batch #213 item 1, maintainer 「1 2 4 同意」): Field Groups, the Quick-Start
  // Template, Lifecycle Hooks, Metadata Protection, the whole Seed Data &
  // Fixtures block and Linting & Generation Quality moved VERBATIM into
  // `references/examples-objects.md`, `references/seeds.md` and
  // `references/lint-rules.md` (rows below); the frontmatter `description`
  // shrank to 689 characters (card item 3). One pointer line per moved block.
  // 6128 -> 6123: A2′ — the release-stamp line left the count (see
  // STAMP_LINE_REPIN); the file's count fell by the same 5, headroom unchanged.
  // 6123 -> 6078: re-locked at the landed count. The rule index's `rules/lifecycle.md`
  // entry names the save notice (+16); the `lifecycle` property row dropped the
  // bounding-policy clause that entry and `rules/lifecycle.md` already carry (-25).
  // 6078 -> 6665 (#31155, card 1 of the cloud#3659 ruling-A split): the
  // metadata-authoring judgment the hosted build agent carried privately, now
  // the one published source — the `sharingModel` posture chosen from the
  // request; a yes/no flag is `defaultValue: false` and never `required`; a
  // person on the record is `type: 'user'`, optional unless asked; a dynamic
  // default resolves on save; three Relationship Patterns rows (status is a
  // `select`, never a table; approvals and audit trails are not objects; the
  // owner is the platform `owner_id`, `ownership: 'none'` only for catalogs and
  // junctions); a `state_machine` declares `initialStates`. Paid down first,
  // two restatements in this file: the `unique`-validation blockquote restated
  // `rules/validation.md` § Uniqueness and is a one-line pointer now; the
  // `secret` / `user` parentheticals restated `rules/field-types.md` rows 42-43
  // and 96 and are gone; the contract-review round then cut the `initialStates`
  // mechanic sentence (a restatement of `validation.zod.ts`'s describe) and
  // aligned the conditional-rules `invoice` example with the posture paragraph;
  // the approver's round then put the two example phrases into English (the
  // shipped skill text is English-only; eval prompts are exempt).
  // Arithmetic in priced bytes (stamp line excluded), against `main`'s 24308:
  // 24308 -> 26658 (+2350 net) -> ceil(26658 / 4) = 6665; headroom was 1
  // token, so the ceiling moves +587, pinned AT the measurement. Authorised by
  // the ruling of record that orders this text into the published skills:
  // objectstack-ai/cloud#3659, letter A, maintainer 「A」 (ruling comment
  // 6682024726, 2026-11-06): "How to write valid, working metadata lives in the
  // public skills … The private corpus's rules of that kind move there". The
  // raise path is the standing 2026-10-27 ruling, verbatim and untranslated:
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068).
  // 6665 -> 6710 (#34771): `### Object Definition` gains the object as JSON and
  // `### Field Type Selection` names the `expression` envelope beside the TypeScript
  // tag (#34691 S3 = A). Raise path: ruling record 6513306068, letter B, 「A:先削重复,余额按实测提高」. Paid down first, in the same section: the
  // sentence restating the `sharingModel` row (omitted resolves to `private`, the
  // publish door refuses first) and the `namespace` row's `ObjectSchema.create()`
  // clause and `name` example, which the JSON now shows. 26678 -> 26859 bytes (26658
  // -> 26839 priced); the row moves +45, the measured remainder, pinned AT it.
  //   ceil(($(wc -c < skills/objectstack-data/SKILL.md) - 20) / 4) == ceil(26839 / 4)
  // 6710 -> 2221 (#34770, the entry file becomes a router; decision record 6943107981, S3 = A):
  // LOWERED. The entry keeps four first checks, three run-time traps, the routing table, `##
  // Conditional Field Rules` (the anchor two other skills link), the four sections the hosted
  // door serves by exact heading (`### Object Definition` with its JSON object, `### Field Type
  // Selection`, `### Relationship Patterns`, `### Validation Patterns`), each cut to what fails
  // silently, and the Leg 2 enumeration `check-skill-identifier-liveness` binds to this file
  // (`### Access depth …`). What left, and its home: the object key and `enable` tables, Search
  // Fields and the Object Extension Model -> `references/examples-objects.md`; Schema evolution
  // and the type-choice detail -> `rules/field-types.md`; the Conditional Field Rules example
  // and bullets -> `rules/validation.md`; Ownership queues and the access-depth mechanics ->
  // `rules/security.md`; the handler-beside-the-owner rule -> `rules/relationships.md`. Gone,
  // each restating a file the routing table now names: Skill Boundaries, the Detailed Rules
  // list, Naming Rules Summary, Index Patterns, the required-properties table, the four-value
  // `sharingModel` table (the values stay as one bullet). 26854 bytes (26834 priced) -> 8902
  // (8882 priced) -> 2221 tokens; the ceiling follows the file down to the measurement, which
  // also pins the 9 KB budget from here on.
  //   ceil(($(wc -c < skills/objectstack-data/SKILL.md) - 20) / 4) == ceil(8882 / 4)
  // 2221 -> 2239 (#34770, the parity round): the routing table's seed row names again what
  // `references/seeds.md` holds (`defineSeed()`, import modes, `externalId`, relationship
  // references, CEL values), the words the entry carried before the split; without the factory's
  // name a seed request was answered without it. `## First checks` gains one line (with nothing
  // to read yet, say so and still give the whole definition as code), paid inside the file by the
  // sentence that defined an object under `### Object Definition` and by words of the routing
  // table's lead. 8902 -> 8976 bytes (8882 -> 8956 priced), +74, -> 2239 tokens, pinned AT the
  // measurement. Ruling record 7128031203, fork 4 = A: the row equals its measurement and the sum
  // of ceilings does not rise (the accounting is on the `references/examples-flows.md` row).
  //   ceil(($(wc -c < skills/objectstack-data/SKILL.md) - 20) / 4) == ceil(8956 / 4)
  // 2239, unchanged by the merge of `main`: the two edits `main` made to this file while the
  // change was open are carried where their text now lives (the `actionLayout` sentence in
  // `references/examples-objects.md` § Object Extension Model; the rule list `main` trimmed is
  // the routing table here). 8983 bytes on this tree, whose stamp line is 27 bytes: 8956 priced.
  //   ceil(($(wc -c < skills/objectstack-data/SKILL.md) - 27) / 4) == ceil(8956 / 4)
  // 2239 -> 2224 (#37405, ADR-0163): LOWERED to the measurement. The first bullet of
  // `## Conditional Field Rules` keeps its trap (the value is dropped, the write is not
  // refused, a declarative action's included) and routes the choice of lock to
  // `rules/validation.md` § Locking a Field in place of the clause on which writers
  // `readonly: true` binds, which that section now carries. 8983 -> 8923 bytes (8956 ->
  // 8896 priced), -60, -> 2224 tokens, pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-data/SKILL.md) - 27) / 4) == ceil(8896 / 4)
  // 2224 -> 2233 (#38939): the routing table's Field Types row names what the platform ships
  // for money and units, exchange rates (`sys_exchange_rate`) and units of measure
  // (`unitConfig`), so a request to build a rate object or a free-text unit field is sent to
  // `rules/field-types.md`, where both are taught (+71 bytes). PAID DOWN FIRST, in the same
  // section: the table's lead sentence ("Open the file for your task first."), which the
  // table's own `Open first` column header restates (-36 bytes). 8923 -> 8958 bytes (8896 ->
  // 8931 priced), +35, -> 2233 tokens, zero headroom, the row moves +9, the measured
  // remainder, pinned AT the measurement; the entry stays inside the 9 KB budget its row above
  // pinned. Raise path: ruling record 6513306068, letter B; the standing ruling (2026-10-27,
  // verbatim and untranslated): 「A:先削重复,余额按实测提高」.
  //   ceil(($(wc -c < skills/objectstack-data/SKILL.md) - 27) / 4) == ceil(8931 / 4)
  // 2233 -> 2240 (#38939, the measurement round): the Field Types row's unit phrase reads "a
  // unit of measure or `uom` (`unitConfig`, never free text)" in place of "units of measure
  // (`unitConfig`)". With the old phrase a request for a `uom` text field was answered as plain
  // text without opening `rules/field-types.md` (eval objects 22: 1 of 3 with the skill); the
  // row now says the request's own word and that the plain answer is wrong (6 of 6). No
  // restatement is left in the entry to pay it down: the two pointer lines under `### Object
  // Definition` and `### Field Type Selection` are what a reader served one section by its
  // heading follows. 8958 -> 8985 bytes (8931 -> 8958 priced), +27, -> 2240 tokens, zero
  // headroom, the row moves +7, pinned AT the measurement; the entry stays inside the 9 KB
  // budget. Raise path, for a remainder of at most 10 tokens: the standing note 7216253348 on
  // the ratchet card, the maintainer's words of 2026-11-27 05:20Z, verbatim and untranslated:
  // 「后续遇到这种问题，能适当放宽token 的限制」.
  //   ceil(($(wc -c < skills/objectstack-data/SKILL.md) - 27) / 4) == ceil(8958 / 4)
  // 2240 -> 2238 (2026-12-09, #40526): § Object Definition no longer lists RLS among what
  // widens a `private` object (a read policy only narrows); the row follows the measurement down.
  // 2238 -> 2236 (cards #39730, #38425): trap 3 names the validation rule beside the field
  // under `__c`, and the Validation row of § Where to go names `closedStates`; § Validation
  // Patterns gives back the aside on entry states, which `rules/validation.md` § State Machine
  // Validation keeps. 8972 -> 8961 bytes; the row follows the measurement down.
  // 2236 -> 2245: trap 3 names the kernel-object exception to pair extension. An
  // `object_extension` item whose target a package of scope `system` or `cloud` owns (`sys_user`)
  // is refused `400 VALIDATION_ERROR` at `extend` on save, publish and restore, and the entry
  // taught pair extension with no exception; the clause gives the refusal and the route the
  // refusal itself prescribes (an object of your own with a lookup). Raise path the standing
  // ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN FIRST,
  // same file: § Object Definition no longer says `readScope`/`writeScope` widen a `private`
  // object and § Access depth no longer says "Only `own` and `org` work in open source", each of
  // which § Access depth states in its other words. 8961 -> 8998 bytes, inside the 9 KB entry
  // budget, pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-data/SKILL.md) - 20) / 4) == ceil(8978 / 4)
  // 2245 -> 2242 (#44661, #44220): LOWERED. The dynamic-default bullet drops "not as a
  // pre-filled form" (untrue since the console's create form shows the defaults it can work out;
  // `rules/field-types.md` § Choosing a type says which) and is cut to one clause; § Access
  // depth gains only the link to `rules/security.md`, where the rule that a depth is read post
  // by post lives. 8999 -> 8987 bytes, inside the 9 KB entry budget, pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-data/SKILL.md) - 20) / 4) == ceil(8967 / 4)
  // 2242 -> 2241 (#46004): LOWERED. The record hooks row also routes to `references/batch-hooks.md`
  // (row below). PAID IN FULL: "never `NOT NULL`" leaves trap 1, which links to where
  // `rules/field-types.md` says it, and three words of emphasis leave the first checks.
  // 8987 -> 8984 bytes, pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-data/SKILL.md) - 20) / 4) == ceil(8964 / 4)
  // 2241 -> 2226 (#46190): LOWERED. § Access depth no longer sends the reader to a paid package or a
  // `requires` token: record sharing applies the three hierarchy depths.
  // Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-data/SKILL.md) - 20) / 4) == ceil(8901 / 4)
  ['skills/objectstack-data/SKILL.md', 2226],
  // 5997 -> 6008 (the formula skills follow-ups of PRs #34443 and #34447): the
  // `label(record.f)` row teaches a multi-select (`multiple: true`) reading each
  // selected label in stored order, joined with `, `, and the built-ins line
  // teaches that `timestamp()` over a `date` field is refused (`date-text-call`)
  // and that a date shifts with `isoDate(addDays(record.d, n))`. Raise path the
  // standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068,
  // letter B). PAID DOWN FIRST — three restatements cut, each keeping its other
  // home (listed in the PR body): the `has()` paragraph's null-check sentence
  // (the cheat-sheet `Null check` row), the template section's
  // `shared/expression.zod.ts` sentence (Core contract and See also), and the
  // translation-table note's per-matched-row clause (§5's table). Arithmetic in
  // priced bytes (stamp line excluded), against `main`'s 23952 (headroom 9): the
  // text adds 321, the cuts remove 243, so the LANDED priced text is 24030
  // bytes -> ceil(24030 / 4) = 6008; the ceiling moves +11, the measured
  // remainder only. Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-formula/SKILL.md) - 20) / 4) == ceil(24030 / 4)
  // #35356 (ADR-0157 D4), by the standing ruling 「A:先削重复,余额按实测提高」
  // (record 6513306068): the working-day functions paragraph, with the
  // contract review's asks on PR #36796 (start excluded and end included, the
  // refused sites, the blank-until-next-write consequence, and the PRIOR() and
  // date `+ duration` sentences it found were not restatement). Paid first by
  // deleting restatement IN THIS FILE: the "No date arithmetic" note folded
  // into the table header it repeated, the Salesforce-flavor examples the
  // translation table lists, and the ISBLANK() translation. Priced bytes
  // against `main`'s 24016 (headroom 4): the changed lines remove 789 bytes and
  // add 1130, so the LANDED priced text is 24357 bytes -> ceil(24357 / 4) =
  // 6090; the ceiling moves +82, the measured remainder only. Pinned AT the
  // measurement.
  //   ceil(($(wc -c < skills/objectstack-formula/SKILL.md) - 20) / 4) == ceil(24357 / 4)
  // 6090 -> 6088: the action `visible` / `disabled` paragraph says "a list row" where it wrote
  // the retired action location word `list_item` (-7 bytes); the row follows the measurement
  // down, 24384 bytes (24357 priced) -> 24377 (24350 priced) -> 6088 tokens.
  // 6088 -> 2243 (#34770): the entry becomes a router. It keeps four first checks, one
  // type-checked block of the three tags, the roots and the advertised function names as one
  // list (`packages/formula/src/skill-catalog-sync.test.ts` reads them here), eight traps and a
  // routing table. This skill has no hand-authored reference file, so nothing MOVED: the rest
  // is CUT behind a pointer, to the contract (`shared/expression.zod.ts` and the key's own
  // schema), to `os validate` / `os build` (syntax, unknown functions, `date-text-call`,
  // `list-equality` and the nullable-operand refusal are errors there) or to the published
  // formulas page. No row rises and no row is added. The router was first measured at 8974
  // bytes; the contract review of its PR then asked for two fixes, paid in the entry: the
  // checked block's transition line gains its insert guard (`previous != null && `, +20) and
  // the sentence on a condition that cannot evaluate names the hook again (+7), against one
  // blank line and one comma (-2). The file is 24377 bytes (24350 priced) -> 8999 (8972
  // priced) -> 2243 tokens, pinned AT the measurement; the sum of all ceilings falls by the
  // same 3845.
  // Authority: the ruling of record that orders the entry file down to router size, decision
  // record #34691 S3 = A.
  //   ceil(($(wc -c < skills/objectstack-formula/SKILL.md) - 27) / 4) == ceil(8972 / 4)
  // 2243 -> 2252: trap 5 names a date ordered against a number beside date arithmetic, the
  // refusal `validateExpression` now makes for a formula field, a rule and a flow condition
  // (`date-number-ordering` and its arms). One sentence changed, no bullet added; the file sat
  // one byte under its ceiling, 8991 bytes (8971 priced, the 20-byte release-stamp line
  // unpriced) -> 9027 (9007 priced). Nothing in a router this size restates that sentence, so
  // there is no deletion to show: the row moves by the measured 9 tokens, pinned AT the
  // measurement, under the note of record 7216253348 (a PR's own legitimate change, at most 10
  // tokens over).
  //   ceil(($(wc -c < skills/objectstack-formula/SKILL.md) - 20) / 4) == ceil(9007 / 4)
  // 2252 -> 2309 (#40988, #41003), by the standing ruling 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068, letter B) as ruled for these two cards in record 7701941824, which caps
  // the remainder at 57 tokens. Trap 5 teaches that `daysFromNow` / `daysAgo` take whole days
  // as an int and never a field, with both refusal codes (`day-offset-number-field`,
  // `day-offset-field`) and both rewrites; trap 1's refusal sentence names `requiredWhen` and
  // the six injected system columns a write can hold null in. PAID DOWN FIRST, by deleting
  // restatement IN THIS FILE: first check 2's clause on a nullable field and its guard (trap 1
  // defines both), trap 3's `previous != null && …` spelling (the checked block's transition
  // line carries it) and trap 5's `timestamp(s)` sentence (the paragraph's first sentence
  // refuses a date field in a timestamp-only call). One sentence is tightened and is NOT
  // counted as restatement: trap 1's flow sentence. Bytes against `main`'s 9028 (9008 priced,
  // the 20-byte release-stamp line unpriced, headroom 0): the two texts add 395 (trap 5: 266,
  // trap 1: 129), the three restatements remove 145 with their line wraps and the tightening
  // 25, so the LANDED file is 9253 bytes (9233 priced) -> ceil(9233 / 4) = 2309; the row moves
  // +57, the measured remainder only, pinned AT the measurement. The entry is past the 9 KB
  // router target (decision record 6943107981, S3 = A) by record 7701941824 and by no more than
  // it.
  //   ceil(($(wc -c < skills/objectstack-formula/SKILL.md) - 20) / 4) == ceil(9233 / 4)
  // 2309 -> 2309: trap 1's refusal sentence reaches, in a validation rule, a nullable field of
  // the referenced record, and one sentence sends an optional reference to the `conditional`
  // rule of `objectstack-data`. PAID IN FULL inside the file, no raise: the title's suffix, the
  // type name beside the envelope, six asides that state no rule, one tightened clause in trap
  // 2 and the tail of trap 1's flow example. 9256 -> 9254 bytes (9236 -> 9234 priced).
  //   ceil(($(wc -c < skills/objectstack-formula/SKILL.md) - 20) / 4) == ceil(9234 / 4)
  // 2309 -> 2302 (#46674): `owning_business_unit_id` leaves trap 1's list of injected
  // fields, since the platform no longer adds it. 9254 -> 9227 bytes (9207 priced).
  //   ceil(($(wc -c < skills/objectstack-formula/SKILL.md) - 20) / 4) == ceil(9207 / 4)
  ['skills/objectstack-formula/SKILL.md', 2302], //     -7 (was 2309), earlier:     -53 (was 6055), then -5 A2′ (was 6002), then +11 (was 5997), then +82 (was 6008), then -2 (was 6090), then -3845 (was 6088), then +9 (was 2243), then +57 (was 2252)
  // 6333 -> 6315: the top-level group list gains `packages` (`name` / `description` by
  // `manifest.id`, the `os lint` warning `i18n/missing-package` and what clears it), and the
  // `_relatedLists` row's remedy names both routes under a `.custom` arrangement (the owner's
  // `label`, or the arrangement's own, read from the `.custom` package's bundle). Paid in full
  // by deleting restatement in this file: the translation-reference paragraph's list of action
  // keys judged against a declaration, each already conditioned in the `_actions` row (now one
  // sentence pointing at that row, which gains "non-empty" on `submitText`), and the
  // first example's three code-comment tails ("one TranslationData per locale", "assemble the
  // locales into one bundle…", "…and register it on the stack"), which repeat the sentence
  // introducing that example. No raise, no ruling spent:
  // 25359 bytes (25332 priced) -> 25285 (25258 priced); the row follows the measurement down.
  //   ceil(($(wc -c < skills/objectstack-i18n/SKILL.md) - 27) / 4) == ceil(25258 / 4)
  // 6315 -> 2243 (#34770): the entry becomes a router. It keeps three first checks, one
  // type-checked bundle, the key map as one path listing with the six placements a path cannot
  // show, seven traps (each parses and ships, then translates nothing or the wrong text) and a
  // routing table. This skill has no hand-authored reference file, so nothing MOVED: the rest
  // is CUT behind a pointer, to the contract (`translation.zod.ts`, whose strict shapes refuse
  // a wrong key with the key to write), to `os validate` (`translation-target-unknown` is an
  // error) or to the published i18n standard page. No row rises and no row is added. The file
  // is 25285 bytes (25258 priced) -> 8996 (8969 priced) -> 2243 tokens, pinned AT the
  // measurement; the sum of all ceilings falls by the same 4072.
  // Authority: the ruling of record that orders the entry file down to router size, decision
  // record #34691 S3 = A.
  //   ceil(($(wc -c < skills/objectstack-i18n/SKILL.md) - 27) / 4) == ceil(8969 / 4)
  // 2243 -> 2250: the key map's `navigation.{id}` line names `keywords[]` beside `label` and
  // says a node carries at least one of the two, which is what the contract accepts since a
  // navigation translation node parses with keywords and no label. One line changed, no
  // bullet added; the file is 8999 bytes (8972 priced) -> 9027 (9000 priced). Nothing in a
  // router this size restates that line, so there is no deletion to show: the row moves by
  // the measured 7 tokens, pinned AT the measurement, under the maintainer's standing words
  // of 2026-11-27 05:20Z, 「后续遇到这种问题，能适当放宽token 的限制」, as the note of
  // record 7216253348 applies them (a PR's own legitimate change, at most 10 tokens over).
  //   ceil(($(wc -c < skills/objectstack-i18n/SKILL.md) - 27) / 4) == ceil(9000 / 4)
  // 2250 -> 2248: the write tag is the platform table's (`zh-Hans`, `ja`; `zh-CN` a read
  // alias, ruling F of #29349), paid by trims in the same file; the shrink is banked.
  //   ceil(($(wc -c < skills/objectstack-i18n/SKILL.md) - 27) / 4) == ceil(8989 / 4)
  // 2248 -> 2251: the key map's `picklists.{picklist}` line names `description` beside `label`
  // and `options.{value}`, the slot the contract declares (`translation.zod.ts`, the picklist
  // translation's `description`). One line changed, no bullet added; the file sat AT its
  // ceiling, 9009 bytes (8989 priced, the 20-byte release-stamp line unpriced) -> 9022 (9002
  // priced). Nothing in a router this size restates that line, so there is no deletion to
  // show: the row moves by the measured 3 tokens, pinned AT the measurement, under the note
  // of record 7216253348 (a PR's own legitimate change, at most 10 tokens over).
  //   ceil(($(wc -c < skills/objectstack-i18n/SKILL.md) - 20) / 4) == ceil(9002 / 4)
  ['skills/objectstack-i18n/SKILL.md', 2251],
  // 12705 -> 12984 (2026-08-31 app-repo-principles raise, see the block above).
  // The largest of the five and the frame the other four are read under: what an
  // app IS (metadata under the platform's spec, authored from these skills,
  // checked with `os`), where a capability gap gets fixed (upstream, never
  // compensated for locally), and what a platform defect obliges — wait for the
  // fix; no defensive coding, no shape tolerance, no hand-written predicate
  // re-implementing a platform rule, and no landing of the half that fits.
  // Nothing in this file said any of it. +280 tokens, 1 absorbed, ceiling +279.
  // 12984 -> 5833: RE-LOCK at the landed count after the #19715 split (decision
  // batch #213 item 1, maintainer 「1 2 4 同意」): Part 2 (plugin development) and
  // Part 3 (the operations tail) moved VERBATIM into
  // `references/plugin-development.md` and `references/operations.md`, and six
  // Part 1 example / composition sections into `references/bootstrap.md` (rows
  // below). One pointer line per moved block; the entry keeps its rules and
  // decision tables at 487 lines.
  // 5833 -> 5828: A2′ — the release-stamp line left the count (see
  // STAMP_LINE_REPIN); the file's count fell by the same 5, headroom unchanged.
  // 5828 -> 5981 (card #26302, the objectstack-platform row of the skills gap
  // audit): the Seed Data section gains `demoStaff` against `devLogins` — a
  // seed deals records to people and cannot create one, so the people are
  // declared in `demoStaff` and `os dev` creates the accounts (position and
  // permission sets from the stack's own declarations, the seed password, never
  // in the built artifact), while `devLogins` is banner text that creates and
  // grants nothing. Maintainer ruling 2026-10-27 on the seat's decision card
  // 「skills 修复卡的教学和 eval 都撞 token 天花板,怎么付?」, his tap verbatim
  // and untranslated: 「A:先削重复,余额按实测提高」. Paid down first, as the
  // ruling asks — four restatements cut, each with a surviving home in the
  // file: the `defineStack()` intro (the opening paragraph and the project
  // tree say it), the "read the source for the exact shape" paragraph (the
  // References section keeps the rule; one pointer line stays), the boot
  // sequence's "(see Ports & networking)" aside and the two cheat-sheet port
  // comments (the Port resolution paragraph says both). Arithmetic in bytes:
  // on `origin/main` the priced text was 23294 bytes (5824 tokens, headroom 4);
  // the cuts remove 309 bytes and the section adds 939, so the LANDED priced
  // text is 23924 bytes -> 5981 tokens: the 4 tokens of headroom are absorbed
  // and the ceiling moves 5828 -> 5981 (+153). Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 20) / 4) == ceil(23924 / 4)
  // 5981 -> 5997 (card #26302, the follow-up its contract review ordered): the
  // section's opening reason reworded — a `sys_user` row written through
  // `data` is not refused, it lands as a directory row with no account — +61
  // bytes, so the priced text is 23924 -> 23985 bytes -> 5997 tokens, ceiling
  // +16, pinned AT the measurement. Same ruling, same arithmetic rule as above.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 20) / 4) == ceil(23985 / 4)
  // 5997 -> 6014 (card #26764, the follow-up PR #26763 owed this file): the
  // Demo accounts example names a line manager (`manager`, another entry's
  // `email`) and the prose says what the key does — the development boot
  // writes `manager_id` itself once every account exists and keeps one set by
  // hand, so no seed hook writes it; a display name, an address no entry has,
  // the entry itself or a loop is refused at load. Triage 6448202744 ordered
  // the room made inside the package; the spec seat's note 6445537040 names
  // the payment path, the standing ruling on this row
  // 「A:先削重复,余额按实测提高」. PAID DOWN FIRST — three restatements cut, each
  // rule keeping its other home in the file: the sample refusal output under
  // the phantom-key sentence (the sentence stays — `check:skill-top-level-keys`
  // quotes it as the page's contract — and the "Refused" posture bullet says
  // the top level refuses and names the key), the "bad platform default"
  // bullet (the "fix is upstream" bullet of the same list), and the
  // driver-wiring parenthetical "(memory in dev, SQL in prod)" (step 4 of
  // the boot sequence and the drivers table). The `sys_metadata` clause of
  // the config-generation sentence was cut too and then restored on the
  // seat's review: its only other home is references/plugin-development.md,
  // a different reader from one generating objectstack.config.ts. Arithmetic
  // in bytes: on `origin/main` the priced text was 23980 bytes (5995 tokens,
  // headroom 2); the cuts remove 257 and the addition is 332, so the LANDED
  // priced text is 24055 bytes -> 6014 tokens: the 2 tokens of headroom are
  // absorbed and the ceiling moves 5997 -> 6014 (+17), the measured
  // remainder only. Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 20) / 4) == ceil(24055 / 4)
  // 6011 -> 6145 (card #34210, the Skills-docs follow-up the MCP action
  // confirmation hand-off owed this file): a sixth `requires:` rule says the
  // confirmation of an AI-door action is a service the host registers — an
  // `IActionConfirmationService` under `'ai.actionConfirmation'` takes the
  // hand-off (`pending_confirmation`, a `pendingId`), a host with none refuses
  // 428 `no_confirmation_service`, `run_action` / `resume_run` refuse a call
  // that sends `confirm`, and the `service_account` and elicited `declined` /
  // `cancelled` / `timed_out` reasons point at objectstack-ai. Raise path the
  // standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068,
  // letter B). PAID DOWN FIRST — two restatements cut, each keeping its other
  // home in the file: "Never rebuild what the platform owns." in the App /
  // Platform Boundary intro (the first bullet under it, "capability belongs in
  // the platform", and the third, "no hand-written predicate re-implementing a
  // platform rule") and the `HonoServerPlugin` row's "(this is what `os dev` /
  // `os serve` register)" (step 4 of the boot sequence lists the plugin under
  // those two commands). Arithmetic in priced bytes (stamp line excluded): on
  // `origin/main` the text was 24021 bytes (6006 tokens, headroom 5); the cuts
  // remove 84 and the rule adds 640, so the LANDED priced text is 24577 bytes
  // -> 6145 tokens: the 5 tokens of headroom are absorbed and the ceiling moves
  // 6011 -> 6145 (+134), the measured remainder only. Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 20) / 4) == ceil(24577 / 4)
  // 6145 -> 6163 (card #35285): the "Declaring is a demand" rule is scoped to
  // what `os serve` does — a declared token of the provider table or
  // `ai`/`ai-studio` with its package absent fails the boot, a declared
  // enterprise / cloud token with no provider only warns, and
  // `hierarchy-security`'s scopes then fall back to owner-only. Raise path the
  // standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068,
  // letter B). PAID DOWN FIRST — two restatements cut, each keeping its other
  // home in the same sentence: ", not at boot" after "rejected by `defineStack`
  // at authoring time", and "— so new routes added to HttpDispatcher work
  // automatically" after "delegates everything else to it". Arithmetic in
  // priced bytes (stamp line excluded): on `origin/main` the text was 24577
  // bytes (6145 tokens, headroom 0); the cuts remove 78 and the rule adds 150,
  // so the LANDED priced text is 24649 bytes -> 6163 tokens: the ceiling moves
  // 6145 -> 6163 (+18), the measured remainder only. Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 20) / 4) == ceil(24649 / 4)
  // 6163 -> 6148 (#34798): RE-LOCK at the landed count; the Seed Data passage
  // no longer lists the retired modes `insert` and `replace`. 24649 -> 24591
  // priced bytes; the row follows the measurement down, zero headroom.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 20) / 4) == ceil(24591 / 4)
  // 6148 -> 6149 (card #37189): the enumeration row for the new `record-context`
  // capability token — the token joins the `@objectstack/service-` + token cell
  // of the `requires:` table, which `check:skill-identifier-liveness` holds
  // exhaustive over `PLATFORM_CAPABILITY_TOKENS`. The standing enumeration-row
  // case: ruling A on #32584 (record 6819475461), made standing by #32673
  // letter A (record 6840575378). Raised by the row's own measured delta and
  // by no more; nothing else in the file is cut and nothing rides along.
  // Arithmetic in priced bytes (stamp line excluded): on the base the text was
  // 24577 bytes (6145 tokens, headroom 3); the row adds 17 bytes, so the
  // LANDED priced text is 24594 bytes -> 6149 tokens: the 3 tokens of headroom
  // are absorbed and the ceiling moves 6148 -> 6149 (+1). Pinned AT the
  // measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 20) / 4) == ceil(24594 / 4)
  // 6149 -> 6151 (card #37102): the enumeration row for the new `knowledge`
  // capability token, in the same cell of the same `requires:` table and under
  // the same standing enumeration-row case (ruling A on #32584, record
  // 6819475461; #32673 letter A, record 6840575378). Raised by the row's own
  // measured delta and by no more; nothing else in the file is cut and nothing
  // rides along. Arithmetic in priced bytes (stamp line excluded): on the base
  // (after #37568 took 2 bytes out of the file and left this row at 6149) the
  // text is 24591 bytes (6148 tokens, headroom 1); the row adds 12 bytes, so
  // the LANDED priced text is 24603 bytes -> 6151 tokens: the 1 token of
  // headroom is absorbed and the ceiling moves 6149 -> 6151 (+2). Pinned AT
  // the measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 20) / 4) == ceil(24603 / 4)
  // 6151 -> 6153 (card #37086): the enumeration row for the new `forms` stack
  // key (ADR-0159 card ②) — `forms` joins the top-level key list, which
  // `check:skill-top-level-keys` holds exhaustive over
  // `ObjectStackDefinitionSchema`. The standing enumeration-row case: ruling A
  // on #32584 (record 6819475461), made standing by #32673 letter A (record
  // 6840575378). Raised by the row's own measured delta and by no more;
  // nothing else in the file is cut and nothing rides along (its prose,
  // examples and evals are #37105's). Arithmetic in priced bytes (stamp line
  // excluded): on the base (after #37102's `knowledge` row above) the text is
  // 24603 bytes (6151 tokens, headroom 0); the row adds 9 bytes, so the LANDED
  // priced text is 24612 bytes -> 6153 tokens: the ceiling moves 6151 -> 6153
  // (+2). Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 27) / 4) == ceil(24612 / 4)
  // 6153 -> 6158 (card #37304): the enumeration row for the new top-level
  // collection `knowledgeSources` — the key joins the same list, under the
  // same standing enumeration-row case (ruling A on #32584, record 6819475461;
  // #32673 letter A, record 6840575378). Raised by the row's own measured
  // delta and by no more; nothing else in the file is cut and nothing rides
  // along. Arithmetic in priced bytes (stamp line excluded): after #37086's
  // `forms` row above the text is 24612 bytes (6153 tokens, headroom 0); the
  // row adds 20 bytes, so the LANDED priced text is 24632 bytes -> 6158
  // tokens: the ceiling moves 6153 -> 6158 (+5). Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 27) / 4) == ceil(24632 / 4)
  // 6158 -> 2241 (#34770, the entry file becomes a router; authority as the
  // `skills/objectstack-data/SKILL.md` row): LOWERED. The entry keeps four first checks, five
  // traps that pass `os validate` and fail at run time (a driver in `plugins:`, customizing an
  // installed package from its pair, who owns the HTTP server, `manifest.engines.protocol`,
  // `manifest.namespace`), the routing table, and the three sections a gate binds to this file:
  // the `defineStack()` key enumeration (`check-skill-top-level-keys`), the `requires:` provider
  // table and `## Seed Data` (both Leg 2 of `check-skill-identifier-liveness`), each cut to the
  // enumeration and what fails silently. What left, and its home: Strict Validation, the
  // manifest notes, Project Structure Conventions, the template paragraph, Runtime Boot
  // Sequence, the `requires:` detail, `onEnable`, Customizing an installed package and Demo
  // accounts -> `references/bootstrap.md`; Driver Selection Guide, HTTP Layer (Hono) and the
  // compile / alias paragraph -> `references/operations.md`. Gone, each restating a file the
  // entry now names: the App / Platform Boundary section (objectstack-project), the naming
  // table (objectstack-data), the annotated manifest example (`manifest.zod.ts`), the Hono
  // usage block, the References list. 24659 bytes (24632 priced) -> 8991 (8964 priced) -> 2241
  // tokens; the ceiling follows the file down to the measurement, which also pins the 9 KB
  // budget from here on.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 27) / 4) == ceil(8964 / 4)
  // 2241 -> 2250 (#34770, the parity round): trap 1 names again the package the CLI resolves
  // for a SQL database URL (`@objectstack/driver-sql`), the literal the entry's driver table
  // carried before the split; without it a deployment plan described the driver and did not
  // name it. Nothing else in the entry is cut to pay for it, on the owning seat's choice: the
  // file is 8991 -> 9027 bytes (8964 -> 9000 priced), +36, 27 bytes over the 9 KB target the
  // row above pinned, -> 2250 tokens, pinned AT the measurement. The row still falls 3908 from
  // the 6158 before this change, so no raise path is spent.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 27) / 4) == ceil(9000 / 4)
  // 2250 stays (#34770, the review round): the AI-door rule names the gated call again (an
  // action declaring `ai.requiresConfirmation: true`) and `pinyin-search` its `zh-*` locale
  // condition, both paid inside the entry: 9027 -> 9025 bytes (9000 -> 8998 priced), 25 over
  // the 9 KB target, the same 2250 tokens, still AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 27) / 4) == ceil(8998 / 4)
  // 2250 -> 2246 (#39789, the sharing floor): the `queues` / `assignmentRules` note also names
  // private objects on a boot with `auth` (the built-in tasks and notes are private) as needing
  // `sharing`, rewritten in place: 9025 -> 9008 bytes (8998 -> 8981 priced), 8 over the 9 KB
  // target, -> 2246 tokens, pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 27) / 4) == ceil(8981 / 4)
  // 2246 -> 2240 (the sharing floor re-keyed): the same note now says `auth` (it composes the
  // security plugin) needs `sharing`, whatever the objects, rewritten in place: 9008 -> 8985
  // bytes (8981 -> 8958 priced), -> 2240 tokens, pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 27) / 4) == ceil(8958 / 4)
  // 2240 -> 2236 (#46190): LOWERED. The "Declaring is a demand" rule loses its `hierarchy-security`
  // exception, which is untrue now; the token gets its row in the provider table (the
  // enumeration `check:skill-identifier-liveness` holds exhaustive).
  // Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 20) / 4) == ceil(8941 / 4)
  // 2236 -> 2235 (#46485, syncable packages): the Where to go row names `os pull` / `os push`
  // (syncable packages) and calls the push it already listed "mobile push", so the two are not
  // read as one (+50 B). Paid inside the entry (-51 B): the title's "ObjectStack", which the
  // description says; "There is … top-level" before `workflows`, which the sentence above it
  // says; and "(`requires: [...]`)" after "opt-in", which that section's heading says.
  // 8961 -> 8960 bytes (8940 priced; the stamp line is 20 bytes) -> 2235 tokens, pinned
  // AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/SKILL.md) - 20) / 4) == ceil(8940 / 4)
  ['skills/objectstack-platform/SKILL.md', 2235],
  // `skills/objectstack-pm-dispatch/SKILL.md` (9708) and its
  // `rules/dev-template.md` (1838) left this table on 2026-09-10 with the files:
  // the maintainer deleted the published PM skill whole (verbatim:
  // 「发布版 skills/objectstack-pm-dispatch 删」). A row for a file the walk cannot
  // read is red, not a skip (#4690), so the rows go with the files; the bundle
  // total drops by the two ceilings, which is the ratchet's ordinary direction.
  // 4607 -> 2240 (#34770): the entry becomes a router. It keeps four first checks, the calling
  // convention as one type-checked block (a find, a system read, an aggregate) with the
  // closed-set rule and the operator names as one list, seven traps (each is accepted and
  // answers, wrong or slow, with no error), `## Full-Text Search` (no rules file holds it and
  // objectstack-ui names the section), the removal table the three rules files point at, and a
  // routing table. Nothing MOVED: what left is CUT behind what already says it, the three
  // rules files (rows below), the contract (`data/filter.zod.ts` describes each operator,
  // `data/data-engine.zod.ts` holds each method's option keys, and the engine's refusal of an
  // unknown key prints the legal ones) or the published query-syntax page. No row rises and
  // no row is added; `rules/filters.md` falls 5 with it (row below). The router was first
  // measured at 8989 bytes; the parity round then put back, paid in the entry, the
  // `$icontains` example of the case-sensitivity trap and the stored-mirror prescription for a
  // search by a related record's title. The review round then added, paid in the entry, that
  // `$like` / `$ilike` match the whole value (8984 -> 8987 bytes, the same 2240 tokens), and
  // the second review round, also paid in the entry, that the engine silently drops a dotted
  // search field listed beside real ones (8987 -> 8984). The file is 18455 bytes (18428
  // priced) -> 8984 (8957 priced) -> 2240 tokens, pinned AT the measurement; with the filters
  // row the sum of all ceilings falls by 2372.
  // Authority: the ruling of record that orders the entry file down to router size, decision
  // record #34691 S3 = A.
  //   ceil(($(wc -c < skills/objectstack-query/SKILL.md) - 27) / 4) == ceil(8957 / 4)
  // 2240 -> 2240 (#44474): trap 5 gains one clause and the link to `rules/pagination.md` §
  // Keyset pagination, where the option-order rule lives. PAID IN FULL in this file, read whole
  // for restatement: ", never an engine bag" (the Calling convention's first line says it) and
  // "A total and a conditional count share one call" (the Calling convention example is that
  // call) are cut. Not a restatement, and kept: `searchFields` only narrows the object's
  // searchable fields (the engine intersects the two); § Full-Text Search says it in its
  // first sentence, folded with "Omitted, `searchFields` is ...", which that sentence now
  // implies. A field outside them is refused at the protocol door and when it stands alone,
  // and dropped silently by the engine beside real fields: the bullet under that sentence
  // says so of a dotted path and of any such field, paid by the parenthesis it replaces.
  // 8977 -> 8980 bytes, inside the 9 KB entry budget; the row does not move.
  //   ceil(($(wc -c < skills/objectstack-query/SKILL.md) - 20) / 4) == ceil(8960 / 4)
  // 2240 -> 2240 (#47609, #47760): a `phone` field is searched by its digits, and the user object is
  // `sys_user`. PAID IN FULL BY DELETION, same file: restatement in traps 1, 5 and 6, the clause that
  // a relation condition is a filter, and a pointer under Removed keys. 8980 -> 8979 bytes.
  //   ceil(($(wc -c < skills/objectstack-query/SKILL.md) - 20) / 4) == ceil(8959 / 4)
  ['skills/objectstack-query/SKILL.md', 2240], //       -17 (was 5569), then -5 A2′ (was 5552), then -940 to the measurement (was 5547), then -2367 (was 4607)
  // 25125 -> 25143: the CRM UI Blueprint — the catalog's module-completeness
  // list, and the only place an agent is told what a finished module contains —
  // priced `src/views/**`, `src/apps/**`, dashboards and reports but never the
  // DATASET those last two bind, so an agent grew the app face and left the
  // analytics face silently empty (a module shipped with views, nav, approvals
  // and permissions was simply absent from the report builder). Maintainer
  // ruling 2026-08-31, director seat batch #15, verbatim and untranslated:
  // 「同意」 — accepting option C, whose text is: 「发布技能与文档的「长模块」路径
  // 必须把 dataset 声明列为模块完整性的一部分」. Arithmetic, in bytes because that
  // is what this convention divides: +204 for the new blueprint row, -7 for the
  // Reports row it lets shrink, and -77 for a sentence deleted in the same file
  // that restated report binding a second time inside its own paragraph — +120
  // net, 25113 -> 25143 tokens. The row's 12 tokens of headroom absorb part of
  // it, so the CEILING moves 18. The raising PR's body carries the same numbers.
  // 25143 -> 25445 (2026-08-31 app-repo-principles raise, see the block above).
  // Two additions, one of them the escape-hatch ruling quoted there. The section
  // ladder joins Record Presentation, which already tells an author to declare
  // `fieldGroups` + `Field.group` and let the platform lay it out but never said
  // what `sections` are FOR: derive (author none) -> reference a declared group
  // (`{ group: '…' }`) -> enumerate members by hand, last, for a named-customer
  // shape a reference cannot express. Corpus gravity is the whole reason the
  // teaching has to move: every existing tutorial enumerates, so an agent copies
  // enumeration unless the page says otherwise. The docs rule is the second
  // addition — a doc explains business concepts, and a hand-copied inventory of
  // objects/fields/components has no producer and goes stale.
  // THE ONE GENUINE DELETION in this raise is here too: the file's two worked
  // `sections` examples enumerated their members, i.e. taught rung 3 as the
  // default in the very PR that demotes it. Both now reference a declared group,
  // which is shorter — -13 tokens, real, and the fix the ruling asks for rather
  // than a payment invented to fund it. +315 gross, -13, ceiling +302.
  // 25445 -> 3815: the #14296 item 1 split (ruled A). The entry file's body
  // moved into the five `rules/*.md` rows below; this row is RE-LOCKED to the
  // entry's landed count in the same PR, so the split banks its own shrink
  // instead of leaving 21,630 tokens of headroom behind for the next author.
  // Lowering is always legitimate (see the shrink-only section in the header).
  // 3815 -> 3856: the one-app-per-package cap, stated in App Navigation. The
  // entry page taught an author how to declare an App but never that a
  // `type: 'app'` package ships exactly ONE, so an agent authored a second App
  // object and met the cap at `defineStack` load time instead of at authoring
  // time — the published teaching is the only place that fact can reach them.
  // No existing text is made redundant by it, so there was nothing in this
  // file to delete to fund it. Maintainer ruling 2026-09-13, authorizing this
  // raise, verbatim and untranslated: 「17310 允许增加」.
  // Arithmetic, in bytes because that is what this convention divides. The
  // addition is +234 bytes (15260 -> 15494, i.e. 3815 -> 3874, +59 tokens),
  // which is the number the pre-merge CI run reported. `origin/main` then
  // deleted the `page` row from the same file's view-type table (-70 bytes),
  // so the LANDED file is 15424 bytes and the ceiling moves by 41, not 59.
  // Pinned AT the measurement taken on the merged head — zero headroom, so
  // the next token added here is paid for by deleting one from this file.
  // Independently reproducible without running this script:
  //   ceil($(wc -c < skills/objectstack-ui/SKILL.md) / 4) == ceil(15424 / 4)
  // 3856 -> 3851: A2′ — the release-stamp line left the count (see
  // STAMP_LINE_REPIN); the file's count fell by the same 5, headroom unchanged.
  // 3851 -> 3544 (#27059, record-page epic #26676 child 8): LOWERED. The two related-list
  // paragraphs that taught a Details / Related / Timeline tab strip (false since the
  // record page's tab row and right column landed) left for a two-line pointer at
  // `rules/record-page.md`; one Detailed Rules link and the CRM blueprint row reworded.
  // The file is 14194 bytes less its stamp line -> 3544 tokens; the ceiling follows it
  // down to the measurement, the ratchet's ordinary direction.
  // 3544 -> 3814 (#31155, the objectstack-ui port of the cloud#3659 ruling-A split): two
  // teachings the hosted build agent carried privately — an operation on a record is `action`
  // metadata, never a view, and a write button's body must CALL `ctx.api…update` with
  // `language: 'js'` and `api.write` (the return value is applied to nothing); and the view
  // kind the request names is kept, never downgraded to `grid`. PAID DOWN FIRST by genuine
  // deletion in this file: the intro paragraph restating the frontmatter description, the
  // "load objectstack-formula" sentence restating the frontmatter, Common Pitfalls 1–2
  // restating `rules/list-views.md` § Column Features (one pointer line now), the blueprint
  // row's `slotted` / `full` clause restating Detailed Rules' Record Page line, the
  // "canonical reference" sentence said twice, the App-navigation row's gloss. `main` base
  // 14151 bytes (14131 priced) -> 15276 (15256 priced) -> 3814 tokens, pinned AT the
  // measurement, zero headroom. Authority: the ruling of record that orders this text into
  // the published skills, objectstack-ai/cloud#3659 letter A (ruling comment 6682024726), via
  // the standing 2026-10-27 ruling (record 6513306068), quoted verbatim in the PR body.
  // 3814 -> 3833: one clause in the line-item grid paragraph — "never add an 'Add line'
  // button" is about the grid, and a record-header action that inserts a priced line is
  // `rules/actions.md` — so the paragraph does not read as forbidding the action that file
  // teaches. No passage of this file restates it or was found restating another, so nothing
  // is cut first; the standing ruling's second half carries the raise, verbatim and
  // untranslated: 「A:先削重复,余额按实测提高」 (record 6513306068). The file was 15253
  // bytes (15233 priced, 3809 tokens, headroom 5) -> 15349 (15329 priced) -> 3833 tokens,
  // the 5 absorbed, ceiling +19, pinned AT the measurement, zero headroom.
  //   ceil(($(wc -c < skills/objectstack-ui/SKILL.md) - 20) / 4) == ceil(15329 / 4)
  // 3833 -> 3888: Form Views stops steering a long form to `tabbed` — `simple` is the
  // default at any field count, `tabbed` names its cost, and one paragraph says how a long
  // form stays `simple` (collapsed groups, `columns`, `modalSize`). PAID DOWN FIRST by two
  // restatements cut from this file, each keeping a home: the derived-FK / roll-up paragraph
  // under Master-Detail Forms (-223 bytes; the line-item paragraph's "every behaviour is
  // derived from the DATA MODEL" and objectstack-data `rules/relationships.md` § Roll-up
  // Summaries) and the "row-by-row" sentence under Field Conditional Rules (-97; the
  // objectstack-data SKILL.md § Conditional Field Rules the line above links). Remainder
  // raised under the standing ruling 「A:先削重复,余额按实测提高」 (record 6513306068):
  // 15349 bytes (15329 priced) -> 15569 (15549 priced) -> 3888 tokens, pinned AT the
  // measurement, zero headroom.
  //   ceil(($(wc -c < skills/objectstack-ui/SKILL.md) - 20) / 4) == ceil(15549 / 4)
  // 3888 -> 3921: Master-Detail Forms item 1 names the save's precondition — a parent or
  // child declaring `enable.apiMethods` must list `'bulk'`, or the one `/api/v1/batch` is
  // refused 405. Nothing else in this file restates it or was left to cut after the row
  // above; same standing ruling (record 6513306068). 15569 bytes (15549 priced) -> 15704
  // (15684 priced) -> 3921 tokens, pinned AT the measurement, zero headroom.
  //   ceil(($(wc -c < skills/objectstack-ui/SKILL.md) - 20) / 4) == ceil(15684 / 4)
  // 3921 -> 2239 (#34770 part 1, the entry file becomes a router; decision record
  // 6943107981, S3 = A, whose target reads "a router-sized `SKILL.md` (6–9 KB, at most 500
  // lines)" with "pointers to the contract instead of restated lists"): LOWERED. The entry
  // keeps four first checks (the installed version, what the project already has, the
  // type's contract, `os validate`), the run-time traps, the routing table, the two
  // sections the hosted cloud serves by exact heading (`### List Views`: the nine kinds and
  // the keep-the-kind rule; `## Actions`: the write-button rule and the Action Types
  // table), and the three Leg 2 enumerations `check-skill-identifier-liveness` binds to
  // this file by heading (`### Navigation Item Types`, `### Action Types`,
  // `## Report Types`). What left, and its home: Form Views, Master-Detail Forms and Field
  // Conditional Rules in Forms -> `rules/list-views.md`; the App intro, the one-App-per-
  // package paragraph, the nav-item keys column and the `requiresObject` /
  // `AppContextSelector` notes -> `rules/navigation.md`; the action intro and the
  // placement / write-discarded detail -> `rules/actions.md`; what `os validate` catches
  // (a bare field ref, an unresolved widget binding) -> `rules/actions.md` and
  // `rules/dashboards.md`; the `layout` auto-flow clause -> `rules/dashboards.md`. The
  // Detailed Rules list and the CRM blueprint are the routing table now. 15704 bytes
  // (15684 priced) -> 8974 (8954 priced) -> 2239 tokens; the ceiling follows the file down
  // to the measurement, the ratchet's ordinary direction.
  //   ceil(($(wc -c < skills/objectstack-ui/SKILL.md) - 20) / 4) == ceil(8954 / 4)
  // 2239 -> 2277 (#34771): `## Actions` shows the write-button action as one JSON
  // object (#34691 S3 = A); the inline `type` / `body` fragment it replaces left the
  // paragraph. Raise path: ruling record 6513306068, letter B, 「A:先削重复,余额按实测提高」. 8974 -> 9128 bytes (8954 -> 9108 priced); the row
  // moves +38, the measured remainder, pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-ui/SKILL.md) - 20) / 4) == ceil(9108 / 4)
  // 2277 -> 2279 (#35178): the Actions row of the routing table names `refusals` in the
  // words of `rules/actions.md`'s heading ("refusing by code (`refusals`)", +31 bytes), so
  // a model looking for a refused action's message is sent to that rule. PAID DOWN FIRST
  // by one restatement cut from this file: First checks 3's ": it decides what to write"
  // (-26 bytes) restates First checks 1's "the installed contract is right". Remainder
  // raised under the standing ruling 「A:先削重复,余额按实测提高」 (record 6513306068,
  // letter B): 9128 bytes (9108 priced) -> 9133 (9113 priced) -> 2279 tokens, pinned AT
  // the measurement, zero headroom.
  //   ceil(($(wc -c < skills/objectstack-ui/SKILL.md) - 20) / 4) == ceil(9113 / 4)
  // 2279 -> 2272 (#35284): the Actions row's In column names the suffix the registry
  // declares and `os generate action` writes (`**/*.action.ts`, metadata-plugin.zod.ts;
  // `metadataFileName`), then `*.actions.ts`, which loads too when the actions barrel
  // imports it (+15 bytes). PAID DOWN FIRST by one restatement cut from this file: Trap
  // 3's "before writing any widget, dataset or chart" restates the subjects the routing
  // table's dashboards row sends to the same rule file, so the pointer reads "first"
  // (-41 bytes). Net shrink, so no raise: the ceiling follows the file down to the
  // measurement, 9133 bytes (9113 priced) -> 9107 (9087 priced) -> 2272 tokens.
  //   ceil(($(wc -c < skills/objectstack-ui/SKILL.md) - 20) / 4) == ceil(9087 / 4)
  // 2264 -> 2256: the Actions JSON fence drops its `locations` key (32 bytes), so it parses
  // under both action location vocabularies; the row follows the measurement down.
  // 2256 -> 2262: the Actions JSON fence declares its placement again, in the protocol-19 word
  // (`"locations": ["record"],`, +25 bytes; it had dropped the key so that it parsed under
  // both vocabularies, the 2264 -> 2256 note above). No cut pays for it: the one passage
  // weighed as restatement, " over an image, avatar or file field" beside `gallery` in the
  // List Views kind list, was ruled teaching by the seat's review of the PR and stays, and
  // nothing else in the file restates another passage. So the ruling's second half carries the
  // delta: 9050 bytes (9023 priced) -> 9075 (9048 priced) -> 2262 tokens, headroom 0 before,
  // ceiling +6, the measured remainder only, pinned AT the measurement (2 under the 2264 the
  // row held before the fence dropped its key). Standing ruling (2026-10-27, tap A):
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B).
  // 2262 -> 2228: the Action Types table drops its `ask_ai` row and the footnote under it
  // drops the same name, the type having left `ActionType` (ADR-0160 D7). 9075 bytes (9048
  // priced) -> 8937 (8910 priced) -> 2228 tokens; the row follows the measurement down.
  // 2228 -> 2227 (#37105, ADR-0159 card 4, the skill): Trap 1, the routing table's form row
  // and the Action Types `form` row name the `form` item (`forms:`, `defineForm`,
  // `*.form.ts`) where they named a form view. 8937 bytes (8910 priced) -> 8933 (8906
  // priced) -> 2227 tokens; net shrink, so the row follows the measurement down.
  ['skills/objectstack-ui/SKILL.md', 2227], // -1 to the measurement (was 2228)
  // 8333 -> 6193: RE-LOCK at the landed count after the #19715 split (decision
  // batch #213 item 1, maintainer 「1 2 4 同意」): the worked R1, the report
  // template and the v17-canonical shapes block moved VERBATIM into
  // `references/examples-upgrade.md` (row below), one pointer line each.
  // 6193 -> 6188: A2′ — the release-stamp line left the count (see
  // STAMP_LINE_REPIN); the file's count fell by the same 5, headroom unchanged.
  // 6170 -> 2244 (#34770): the entry becomes a router. It keeps the boundary, four first
  // checks, the Quickstart, seven traps (each looks finished and is not) and the decide-alone-
  // or-ask rule, then a routing table into `references/examples-upgrade.md` (row below), which
  // RECEIVES the rest as the complement of what stays, so nothing is stated twice. The file is
  // 24707 bytes (24680 priced) -> 9000 (8973 priced) -> 2244 tokens, pinned AT the measurement.
  // The two objectstack-upgrade rows sum 7363 -> 7288 (-75), so the sum of all ceilings falls.
  // Authority: the ruling of record that orders the entry file down to router size, decision
  // record #34691 S3 = A, and ruling 7128031203 fork 4 = A on #34770 for the row that rises.
  //   ceil(($(wc -c < skills/objectstack-upgrade/SKILL.md) - 27) / 4) == ceil(8973 / 4)
  ['skills/objectstack-upgrade/SKILL.md', 2244],

  // ── the #12392 extension: the rest of the AUTHORED bundle ────────────────
  // Every row below is an INITIAL measurement, taken on
  // CEILING_BASIS.bundleExtension, of a file that shipped to every customer
  // project while carrying no ceiling at all. They are initialised AT the
  // measurement, which is what makes this a pure ratchet installation and not
  // a budget grant: every one of these files starts with exactly zero
  // headroom, so the next token added to any of them is paid for by deleting
  // one from the same file — the same terms `SKILL.md` has had since #10473.
  // ⚠️ Nothing here is an invitation to grow to a number; see the shrink-only
  // section in the header for what the other direction costs.

  // `references/batch-hooks.md` (#46004): NEW file, initial measurement. How a hook takes all
  // records of one insert in one run (`batch: true`), and how to move one. A file of its own,
  // so that only an author of such a hook loads it; `data-hooks.md` has no headroom.
  //   ceil($(wc -c < skills/objectstack-data/references/batch-hooks.md) / 4) == ceil(3116 / 4)
  ['skills/objectstack-data/references/batch-hooks.md', 779],

  // objectstack-data — the heaviest unpriced surface by a wide margin.
  // `references/data-hooks.md` alone was larger than nine of the eleven
  // SKILL.md ceilings, which is the single fact that made #12392 a defect
  // rather than an observation.
  // 12611 -> 10066: RE-LOCK at the landed count (#19715, card item 4). The file
  // gained a 5-line table of contents (+182 tokens, anchors to its own
  // headings); the row carried 2,727 tokens of headroom left by an earlier
  // shrink that nobody re-locked, so the TOC needed no raise. Pinned AT the
  // measurement — zero headroom, the ratchet's steady state.
  // 10066 -> 10011: re-locked at the landed count (main measured 10056; the
  // move is -45). A `ctx.notice` row in the sandbox table and a `notice?` member
  // in the HookContext listing, paid by same-file restatements: the
  // reverse-engineering aside in the `body` intro, the `tenantId` blockquote
  // (its two halves live in the listing comment and the two-axes note, which
  // now names the two `tenantId` symbols), the `ctx.user` paragraph under the
  // `??` line that shows it, and the `session.roles` history clause.
  // 10011 -> 10122 (the data-hooks follow-ups of PRs #34503, #35102 and
  // #34545): the `api.transaction` row teaches that a body transaction is on
  // the default datasource only (`400 ERR_CROSS_DATASOURCE_TRANSACTION_WRITE`
  // for a write to any other) and that inside an open unit it joins that unit
  // (its return no commit, its throw no rollback); a `Declared texts` block
  // beside `refusals`, naming its translation key, and a `ctx.text` pointer row
  // teach hook `texts` + `ctx.text`. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN
  // FIRST — ten restatements cut, each keeping its other home (listed in the
  // PR body). Arithmetic against `main`'s 40004 bytes (headroom 10): the text
  // adds 1805, the cuts remove 1323, so the LANDED file is 40486 bytes ->
  // ceil(40486 / 4) = 10122; the ceiling moves +111, the measured remainder
  // only. Pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/references/data-hooks.md) / 4) == ceil(40486 / 4)
  // 10122 -> 10120: -2, re-locked at the measurement (ceil(40479 / 4)).
  // 10120 -> 10119 (#35605, the all-dropped no-op update): the new paragraph is paid in full by
  // same-file restatement cuts, no raise; re-locked at ceil(40474 / 4).
  // 10119 -> 10117: the two-axes note names one walled posture; re-locked at ceil(40468 / 4).
  // 10117 -> 9933: Common Patterns names the field keys for masking a value in place of the
  // "Data Masking on Read" pattern; re-locked at ceil(39730 / 4).
  // 9933 -> 9931: Gotcha 1 says afterUpdate's `ctx.result` is the whole record, and its
  // example reads it in place of a second query; re-locked at ceil(39722 / 4).
  // 9931 -> 9931: the read-event paragraph says which request members every read sets and
  // that each other step takes its own `has(...)`. PAID IN FULL inside the file, no raise: the
  // note on what the example gate skips, two asides that state no rule and a count of the
  // capability tokens. 39722 -> 39724 bytes.
  //   ceil($(wc -c < skills/objectstack-data/references/data-hooks.md) / 4) == ceil(39724 / 4)
  // 9931 -> 10031 (#44246, `increment`): the cross-object repo section teaches changing a stored
  // number by an amount in one write, and the `api.transaction` row names remote Turso. Raise
  // path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B).
  // PAID DOWN FIRST: two query examples that the methods table and the `findOne` and `$and`
  // examples show, and half of the `ctx.log` advice. 39724 -> 40121 bytes; pinned AT the
  // measurement.
  //   ceil($(wc -c < skills/objectstack-data/references/data-hooks.md) / 4) == ceil(40121 / 4)
  // 10031 -> 10592 (#44628, the stock work's lines for this file): the `ctx` table gains
  // `ctx.timezone` (the organization's day, where `toISOString().slice(0, 10)` is the UTC
  // day) and `ctx.currency`; the cross-object repo section teaches `updateEach` (many
  // records, each with its own values, in one call); a new section teaches code in `logic/`
  // (`handler` + `capabilities`, bundled into the `body` by `os build`), which the file had
  // called deprecated with every other `handler`; a paragraph teaches `os generate types`
  // and the typed contexts; the `sandboxed hook threw` entry says the line names the hook,
  // line and column. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068, letter B). PAID DOWN FIRST, each cut keeping its other home in the
  // file: the `interface HookContext` block (the sandbox `ctx` table, whose `ctx.session`
  // row takes the block's three notes on the session, and the type the References name),
  // Common Pattern 3 (the copy-paste example's cross-object update from `afterUpdate`;
  // the bulk call is in the methods table), the Before-vs-After table's
  // Purpose row (the events table's Use Cases column) and three Best Practices clauses
  // (§ Declared refusals, the table's `onError` row, the `ctx.session` row). 40121 -> 42368
  // bytes: the measured remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/references/data-hooks.md) / 4) == ceil(42368 / 4)
  // 10592 -> 10588 (#44628, the rest of this file's lines): LOWERED. The body shape says what a
  // write that waits for a locked record throws (`LOCK_CONFLICT`, not carried out later) and what
  // catching it costs on PostgreSQL and on MySQL; the
  // `logic/` section names `os lint`'s `repeated-code` suggestion and says that `memoryMb` may
  // stand beside a `handler` (it had said the opposite); the troubleshooting list teaches
  // `os run`. PAID IN FULL inside the file, no raise, each cut keeping its other home:
  // the "Why so few?" sentences on `findOne` and bulk writes (the events table), field masking
  // there (§ Common Patterns), "best-effort" and the call form on the `ctx.log` row (the
  // troubleshooting entry, the `log` capability row), "the engine's normal write path" in
  // gotcha 2 (its heading), the three causes of a thrown body spelled out (capabilities,
  // gotcha 2, sandbox restrictions), "open core since ADR-0132", the `tenancy` knob and
  // `single` in the two-axes note (`rules/security.md` § Multi-tenancy, which it points to),
  // the working-time clock of an approval (objectstack-automation, the platform catalog), the
  // copy-paste example's second `export` statement, the Error Handling lead-in on abort and
  // `onError` (the Before-vs-After table), "go through `ctx.api`" in Best Practices (the
  // `ctx.api` section) and "surfaces as a hook error" on an undeclared capability (the
  // troubleshooting entry). 42368 -> 42350 bytes; pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/references/data-hooks.md) / 4) == ceil(42350 / 4)
  // 10588 -> 10588 (#45316, the sentence its ruling orders for the data skill): NOT MOVED.
  // § `result` says that an `afterInsert` hook never sets `ctx.result` to empty or to anything
  // but a record, and that a field is hidden with `delete ctx.result.field`. PAID IN FULL inside
  // the file, no raise, each cut keeping its other home: the `afterUpdate` comment of that
  // block (gotcha 1, which it now names, and the `ctx.result` row of the sandbox table), "the
  // row: `ctx.previous.id`" in gotcha 1 and on the `afterDelete` comment (the `ctx.input` row
  // of the sandbox table), and "(mutable)" twice in the Can-modify row (the row's own label).
  // 42350 -> 42350 bytes; the row stays AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/references/data-hooks.md) / 4) == ceil(42350 / 4)
  // 10588 -> 10532 (#47836): LOWERED. The sentences on how MongoDB answers a hook's transaction,
  // an increment and a failed statement go: 19.2 removes that driver.
  // 42352 -> 42127 bytes.
  //   ceil($(wc -c < skills/objectstack-data/references/data-hooks.md) / 4) == ceil(42127 / 4)
  // 10532 -> 10531 (#47717): LOWERED. The `beforeRestore` row says that a restored row's optional
  // links are already cleared of records that are gone. PAID IN FULL in that row ("It cannot
  // change the record", "as on insert") and by "recycle-bin" in the overlap hook's known limits.
  // 42127 -> 42123 bytes.
  //   ceil($(wc -c < skills/objectstack-data/references/data-hooks.md) / 4) == ceil(42123 / 4)
  // 10531 -> 10522 (#47878): which databases take `increment`. PAID BY DELETION, same file: a code
  // comment and three clauses that say again what stands beside them. 42123 -> 42087 bytes.
  //   ceil($(wc -c < skills/objectstack-data/references/data-hooks.md) / 4) == ceil(42087 / 4)
  ['skills/objectstack-data/references/data-hooks.md', 10522],
  // 911 -> 908: the walled-posture bullet names one posture; re-locked at the measurement.
  // 908 -> 1052 (#46674): one paragraph says what a database the operator names (the two
  // flags, the three variables, `os dev --fresh`) does to a stack that declares its own: it
  // replaces the datasource of the `default: true` rule only, records already there are not
  // moved, objects placed by name stay, the command stops when every object is placed by
  // name, and the two ways back (name the datasource's own database, which a production
  // `os serve` with its own plugins needs; or name no database). The skill said none of it,
  // so a model told an owner their records were in the declared datasource. Raise path the
  // standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID
  // DOWN FIRST: the numbered auto-connect list folded into one sentence, the `schemaMode`
  // table folded into three lines, and the `field.columnName` bullet cut to one line (the
  // rule stays). 3631 -> 4206 bytes (+575), the measured remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/datasources.md) / 4) == ceil(4206 / 4)
  // 1052 -> 1096 (#46810): the example of § Federated (external) objects maps the table's key
  // (`cust_no: 'id'`) beside the ordinary column, and one sentence under it says that a record
  // is opened, edited and linked by `id`, so a remote key of another name is mapped to it, the
  // field is declared as `id`, and a create sends the key as `id`, unless the database generates
  // it. The skill said none of it, so an object written from it listed rows that could not be
  // opened. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068, letter B). PAID DOWN FIRST:
  // the `// remote TABLE` comment (the sentence above the block says it) and "— double opt-in"
  // in the Writes heading (its one line says both switches). 4206 -> 4381 bytes (+175), the
  // measured remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/datasources.md) / 4) == ceil(4381 / 4)
  // 1096 -> 1121 (#47032): § Federated (external) objects says that the mapped `id` is declared
  // `required: true` where neither the database nor a uuid makes the key, and the example does so.
  // Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068, letter B). PAID DOWN FIRST: "Objects route to one via their
  // `datasource` field" (the example and § Auto-connect say it) and "not a hint". The measured
  // remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/datasources.md) / 4) == ceil(4484 / 4)
  ['skills/objectstack-data/rules/datasources.md', 1121],
  // -552 (was 3584): re-locked at the landed count (#16374) after PR #16187
  // (the two `tree` rows) and PR #16369 (the ASCII decision tree deleted)
  // both merged. Lowering to the landed count is the ratchet's ordinary
  // direction — a seat's re-lock, not a maintainer ruling.
  // 3032 -> 3158 (#19715, card item 4): a 5-line table of contents at the top,
  // anchors to the file's existing headings, nothing else changed. +126 tokens,
  // zero headroom to absorb any of it, ceiling +126. Maintainer ruling
  // 2026-09-22 on decision batch #213 (item 1 carries the TOCs: 「四个超长 SKILL.md 按 500 行切,整段示例与 platform 的运维尾段下沉 references/,零删内容;同卡顺手:data 的 description 压到约 700 字符、长参考文件加目录」),
  // verbatim and untranslated: 「1 2 4 同意」.
  // 3158 -> 3207 (#27994): the Currency resolution paragraph teaches the two `fixed`
  // refusals #27991 added (a measure `currency` other than the field's `fixed` code; a
  // derived measure over two `fixed` codes), each fix, and the not-judged tenant case.
  // PAID DOWN FIRST by the Formula example's `returnType` comment, which restated the
  // Calculated table's return types. The file is 12827 bytes -> 3207 tokens, zero
  // headroom, ceiling +49, pinned AT the measurement. Standing ruling (2026-10-27, tap A,
  // verbatim and untranslated): 「A:先削重复,余额按实测提高」; recognised path per ruling
  // record 6513306068.
  // 3207 -> 3199 (#30824): RE-LOCK at the landed count. The formula row now also says
  // a formula is no dataset or cube dimension (group key), paid by the Formula example's
  // remaining `// see the Calculated table` pointer; 12794 bytes -> 3199 tokens, zero headroom.
  // 3199 -> 3250 (#31957, 2026-11-11): § Currency teaches a line amount following its
  // `master_detail` parent's code (`currencyField: '<master_detail>.<parent code>'`), one
  // invoice / line-item example with the roll-up declaration, and the parent-code lock.
  // +263 tokens (12795 -> 13847 bytes). PAID DOWN FIRST by two same-file restatement cuts,
  // 848 bytes (232 + 616), 212 tokens: the dataset-measure `currency` sentence, cut to a
  // pointer (home: objectstack-ui rules/dashboards.md, the money-measure paragraph; the
  // refusal code stays in the pointer), and the autonumber "Incorrect vs Correct" pair
  // with its TOC line (home: § Autonumber rules 1 and 2). `wc -c` = 12999 bytes ->
  // ceil(12999 / 4) = 3250 tokens, zero headroom, ceiling +51, pinned AT the measurement.
  // Standing ruling (2026-10-27, tap A, verbatim and untranslated):
  // 「A:先削重复,余额按实测提高」; recognised path per ruling record 6513306068; seat
  // widening record 6784270263.
  // 3250 -> 3208 (#31957, same PR, contract review): the `user` row's `deleteBehavior`
  // parenthetical is cut to a pointer (-168 bytes; home: rules/relationships.md § Delete
  // Behaviors, every fact). `wc -c` = 12831 bytes -> ceil(12831 / 4) = 3208 tokens: RE-LOCK
  // down at the landed count, zero headroom.
  // 3208 -> 3349 (#33714, 2026-11-15): § Currency teaches the roll-up of a stored home
  // amount: a `sum` / `min` / `max` / `avg` `summary` over a child's `homeAmount.field`
  // declares `currencyMode: 'dynamic'` with no `defaultCurrency` and shows in
  // `localization.currency`; `dynamic` on any other roll-up and a `currencyConfig` on a
  // `count` are refused; one `project` / `expense` example. +689 bytes. PAID DOWN FIRST by
  // two same-file restatement cuts, 115 bytes (45 + 70): the `currency` row's list of
  // `currencyConfig` keys, cut to a pointer (home: § Currency, which spells all four), and
  // the Autonumber snippet (home: the `autonumber` row's `format` example and the token
  // table, both `CASE-{0000}`). `wc -c` = 13395 bytes -> ceil(13395 / 4) = 3349 tokens,
  // zero headroom, ceiling +141, pinned AT the measurement. Standing ruling (2026-10-27,
  // tap A, verbatim and untranslated): 「A:先削重复,余额按实测提高」; recognised path per
  // ruling record 6513306068; seat widening record 6784270263.
  // 3349 -> 3553 (#34201, 2026-11-16): § Lookup teaches the `lookupFilters`
  // `{ $record: 'path' }` reference (a field of the record being edited, or one lookup
  // hop), its six operators, the record-form-only resolution, the dropped entry on an
  // empty value, `orEmpty: true`, and why a `$record` field is not also listed in
  // `dependsOn`; the section's one example becomes a `price_book` lookup. +994 bytes.
  // PAID DOWN FIRST by five same-file restatement cuts, 179 bytes (41 + 51 + 24 + 43 +
  // 20): the `secret` row's "recommended type for credentials" (home: the `password`
  // row, "Prefer `secret` for credentials"); the `autonumber` row's token-and-scope
  // parenthetical, cut to a pointer, and its second `format` example (home: § Autonumber,
  // the token table and the scope paragraph); rule 3's "Size it for readability, not as
  // a ceiling" (home: the same rule's heading); the token table's "(minimum width)"
  // (home: rule 3). `wc -c` = 14210 bytes -> ceil(14210 / 4) = 3553 tokens, zero
  // headroom, ceiling +204, pinned AT the measurement. Standing ruling (2026-10-27,
  // tap A, verbatim and untranslated): 「A:先削重复,余额按实测提高」; recognised path per
  // ruling record 6513306068.
  // 3553 -> 3541 (2026-11-19): the `homeAmount` literal returned to the currency
  // block and the time-zone / country sentence landed, paid by four same-file
  // restatement cuts that over-paid by 12 tokens; the row is lowered to the
  // measurement so the headroom is banked, not spent later. Shrink-only.
  // 3541 -> 4187 (#34770): RECEIVES from SKILL.md, no new teaching, § Schema evolution on an
  // existing database as `## Changing a field that has data` (its opening paragraph is one line
  // pointing at the entry's trap 1, which states it), and under `## Choosing a type` the detail
  // the entry's Field Type Selection no longer spells (the must-be-checked rule, the seeded-row
  // default, why a person stays optional, the other dynamic defaults). The file is 14156 ->
  // 16748 bytes (+2592) -> 4187 tokens, the row's 2 tokens of headroom
  // absorbed, ceiling +646, pinned AT the measurement. Authority as the
  // `references/examples-objects.md` row.
  //   ceil($(wc -c < skills/objectstack-data/rules/field-types.md) / 4) == ceil(16748 / 4)
  // 4187 -> 4199 (#34770, the parity round): under `## Choosing a type` the yes/no bullet carries
  // the literal the entry gives it (`{ type: 'boolean', defaultValue: false }`), beside the rule
  // that explains it. 16748 -> 16795 bytes (+47) -> 4199 tokens, pinned AT the measurement;
  // authority as the `skills/objectstack-data/SKILL.md` row.
  //   ceil($(wc -c < skills/objectstack-data/rules/field-types.md) / 4) == ceil(16795 / 4)
  // 4199 -> 4200 (#34770, the merge of `main`): `main` moved this file 14156 -> 14160 bytes
  // while the change was open (its row 3541 -> 3540); the same two sections arrive on top of it,
  // 2639 bytes as before. 14160 -> 16799 bytes -> 4200 tokens, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/field-types.md) / 4) == ceil(16799 / 4)
  // 4200 -> 4566 (#38939): § Currency names the platform's rate table (`sys_exchange_rate`,
  // kept in Setup; never an app rate object or a conversion hook) and the refusal of a foreign
  // amount with no rate (`ERR_EXCHANGE_RATE_MISSING`); a new § Unit of measure teaches
  // `unitConfig` in its three shapes (`'code'` on a `text` field; `'fixed'` with `unit` and
  // `'record'` with `unitField` on a `number` field) in one checked example, the stored code
  // (exact uppercase; standard UN/ECE Rec 20 codes, `H87` and `KGM` named; an organization's
  // own in `sys_unit`), the two write refusals, `unitDimension` and the free-text conversion
  // run; the `text` and `number` rows point at it. +1560 bytes. PAID DOWN FIRST by two
  // same-file restatement cuts, 97 bytes (45 + 52): the `secret` parenthetical under `##
  // Choosing a type` (home: the `secret` row, which says encrypted at rest and names ADR-0100)
  // and the parenthetical under `## Changing a field that has data` that repeated the entry's
  // trap 1, which the same line already points at. `wc -c` = 18262 bytes (+1463) ->
  // ceil(18262 / 4) = 4566 tokens, zero headroom, ceiling +366, the measured remainder, pinned
  // AT the measurement. Raise path: ruling record 6513306068, letter B; the standing ruling
  // (2026-10-27, verbatim and untranslated): 「A:先削重复,余额按实测提高」.
  //   ceil($(wc -c < skills/objectstack-data/rules/field-types.md) / 4) == ceil(18262 / 4)
  // 4566 -> 4576 (#39213): the `number` and `percent` rows gloss `precision` as the spec's
  // refusal does (`PRECISION_LOWER_BOUND_MESSAGE`): total digits, at least 1, decimal places
  // are `scale`; +100 bytes, 50 a row. PAID DOWN FIRST by two same-file restatement cuts, 58
  // bytes (11 + 47): "equivalent" before the `Field.*` factory (home: "same schema", in
  // the same sentence) and "and it implies nothing about the column" under `## Changing a
  // field that has data` (home: that paragraph's bold opening, `required` is not the
  // `NOT NULL` dial). `wc -c` = 18304 bytes (+42) -> ceil(18304 / 4) = 4576 tokens, zero
  // headroom, ceiling +10, the measured remainder, pinned AT the measurement. Raise path: the
  // standing ruling (2026-10-27, verbatim and untranslated): 「A:先削重复,余额按实测提高」,
  // ruling record 6513306068; and, for a remainder of at most 10 tokens, the standing note
  // 7216253348 on the ratchet card, the maintainer's words of 2026-11-27 05:20Z, verbatim and
  // untranslated: 「后续遇到这种问题，能适当放宽token 的限制」.
  //   ceil($(wc -c < skills/objectstack-data/rules/field-types.md) / 4) == ceil(18304 / 4)
  // 4576 -> 4606 (#40707): the roll-up paragraph under § Currency teaches the rule the build
  // holds (`refuseUnadmittedSummaryCurrency`, `collectRecordCurrencyPathErrors`): a `dynamic`
  // roll-up reads a child `currency` field in `dynamic` mode or a child summary declared the
  // same way, the chain ends at a `currency` field, and a cycle is refused; it had said
  // `dynamic` is refused on every roll-up but one over a `homeAmount.field`. +139 bytes. PAID
  // DOWN FIRST by one same-file restatement cut, 19 bytes: "the expense amount's" in the
  // example's comment (home: the `expense.` prefix of the name it glosses). `wc -c` = 18423
  // bytes (+120; the file stood at 18303) -> ceil(18423 / 4) = 4606 tokens, zero headroom,
  // ceiling +30, the measured remainder, pinned AT the measurement. Raise path: ruling record
  // 6513306068, letter B; the standing ruling (2026-10-27, verbatim and untranslated):
  // 「A:先削重复,余额按实测提高」.
  //   ceil($(wc -c < skills/objectstack-data/rules/field-types.md) / 4) == ceil(18423 / 4)
  // 4606 -> 4712 (#44661): the last bullet of § Choosing a type lists the dynamic defaults the
  // console's create form shows as it opens, the ones only the server fills at the save, and
  // says the form does not refill a field the person typed in or cleared while a field saved
  // empty still takes the default. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068, letter B). PAID DOWN FIRST: "Whether a create form pre-displays it is a
  // client capability you cannot promise" is deleted (now untrue), and the bullet does not
  // repeat the entry's sentence on the save. CHECKED: the file was read whole; no other sentence
  // restates another of this file. 18421 -> 18846 bytes; the measured remainder, pinned AT the
  // measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/field-types.md) / 4) == ceil(18846 / 4)
  // 4712 -> 4910 (#44628, the stock work's line for this file): § Unit of measure teaches
  // `unitConfig.baseQuantity` in one paragraph: the three fields and what each must be, the
  // order the factor is taken in, the refusal when there is none, the unit change that needs
  // the factor in the same write, and the command for records stored earlier. Raise path the
  // standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN
  // FIRST: the `formula` row's restated percent scale rule (home: the `percent` row of
  // § Numbers). CHECKED: the file was read whole; no other sentence restates another of this
  // file. 18846 -> 19640 bytes; the measured remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/field-types.md) / 4) == ceil(19640 / 4)
  // 4910 -> 4937 (#43030, row 3 of a scenario-round list): § Choosing a type gains one bullet,
  // a record number nobody types is `autonumber`, never unique text, with its reason (a person
  // who sees only some rows cannot know which numbers are taken). The skill named `autonumber`
  // only as a row of the type table, so a model filling a unique text number guessed one the
  // caller could not see was taken. It stands here and not in the entry, which the bullet would
  // take past its 9 KB budget. Raise path the standing ruling 「A:先削重复,余额按实测提高」
  // (ruling record 6513306068, letter B). PAID DOWN FIRST, same section: the dynamic-default
  // bullet's "; a field saved empty still takes the default", which `SKILL.md` § Field Type
  // Selection says ("fills a field SAVED empty on create"). CHECKED: the file was read for
  // another restatement and none was found. 19640 -> 19745 bytes (+105), the measured
  // remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/field-types.md) / 4) == ceil(19745 / 4)
  // 4937 -> 4936 (#45435, #45390): LOWERED. § Enhanced Types takes `address` out of the
  // "No config" list and teaches `requiredParts` (the five parts, when they must be filled,
  // what is refused). § Lookup says that a field's own `{ $record }` filters also resolve in a
  // lookup cell of a line grid, what the line holds there, and that a path to the parent reads
  // the header as it stands on screen. PAID IN FULL inside the file, no raise, each cut keeping
  // its other home: the `### Formula` example (the `formula` row of § Calculated, `SKILL.md`
  // § Field Type Selection, and objectstack-formula for the `F` import), the "Critical" line on
  // option values (`rules/naming.md` rule 3, the example under it), "Prefer `secret` for
  // credentials" (`SKILL.md` § Field Type Selection, the `secret` row), `set_null` refused on
  // `master_detail`, a `tree` naming another object refused and a `user` field's declared
  // delete behaviour (`rules/relationships.md`, the type table and § Delete Behaviors), the
  // yes/no flag's literal and "not the `NOT NULL` dial" (`SKILL.md` § Field Type Selection and
  // trap 1), "(approver, reviewer)" on the optional person (the `user` row of § Relational,
  // `SKILL.md` § Relationship Patterns), and seven clauses that said their own sentence again
  // ("No other per-type display knob exists", "encrypted on write", "decimal places are
  // `scale`", "never `$`", "with it" after "so never `'fixed'`", "(at most one dot)", "`in`
  // takes none"). The roll-up sentence keeps "so never `'fixed'`": it names `defaultCurrency`,
  // and `currency-mode-family-closure.pin.test.ts` rule A reads the `fixed` condition there.
  // 19745 -> 19741 bytes; pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/field-types.md) / 4) == ceil(19741 / 4)
  // 4936 -> 5049 (#45627): § Currency teaches `homeAmount.rateFrom` in one paragraph after the
  // `homeAmount` one: what it is for (a reversal takes the rate its original stored), its
  // shape (a single-value `lookup` with `deleteBehavior: 'restrict'`, then the amount there),
  // what a write refuses and that it never falls back to `rateDate`, what the named record
  // can no longer change, and the destructive finding on removing or re-pointing it. The
  // skill did not name the key, so a model wrote a reversal that converts at the rate of its
  // own date. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068, letter B). PAID DOWN FIRST: the `password` row's "a generic `password`
  // field", which its own sentence says ("On a generic object"). CHECKED: the file was read
  // whole; no other sentence restates another of this file. 19741 -> 20196 bytes (+455), the
  // measured remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/field-types.md) / 4) == ceil(20196 / 4)
  ['skills/objectstack-data/rules/field-types.md', 5049],
  // 2495 -> 2482 (#47836): LOWERED. The sentence on MongoDB and `unique: 'company'` goes.
  // 9980 -> 9927 bytes.
  //   ceil($(wc -c < skills/objectstack-data/rules/indexing.md) / 4) == ceil(9927 / 4)
  // 2482 -> 2474 (#47639): a new unique rule over repeated records is refused. PAID BY DELETION, same
  // file: the general benefits of a partial index, and the example that repeats the paragraph above it
  // on access methods. 9927 -> 9894 bytes.
  //   ceil($(wc -c < skills/objectstack-data/rules/indexing.md) / 4) == ceil(9894 / 4)
  ['skills/objectstack-data/rules/indexing.md', 2474], // -746 to the measurement (was 3241)
  // 1590 -> 1909 (#32364, 2026-11-11): § Sealing (`seal`) teaches `lifecycle.seal`
  // (+1574 B). PAID DOWN FIRST by three same-file restatements (-296 B): the ❌
  // `class: 'record'` + retention example (home: the Lifecycle Classes `record` row,
  // "policies FORBIDDEN"), the ❌ `'2 weeks'` duration example (home: the "Duration
  // literals" line), and the intro clause "this page covers the rows' retention,
  // rotation and archival" (home: the first sentence). 6358 + 1574 - 296 = 7636 bytes
  // -> 1909 tokens, zero headroom, ceiling +319, pinned AT the measurement. Standing
  // ruling (2026-10-27, tap A, verbatim and untranslated): 「A:先削重复,余额按实测提高」;
  // recognised path per ruling record 6513306068.
  // 1909 -> 1931 (#32364 contract-review should-fix, 2026-11-11, same amendment): the
  // section names its second limit, that no verifier reads the checkpoints back yet
  // (+85 B, net of the expiry sentence it now shares). No same-file restatement was
  // left to cut. 7636 + 85 = 7721 bytes -> 1931 tokens, zero headroom, pinned AT the
  // measurement.
  ['skills/objectstack-data/rules/lifecycle.md', 1931],
  ['skills/objectstack-data/rules/naming.md', 321], // -452 to the measurement (was 773)
  // 3778 -> 3676: RE-LOCK at the landed count (#19715, card item 4). A 5-line
  // table of contents (+154 tokens) landed inside the row's 256 tokens of
  // headroom, so no raise; pinned AT the measurement — zero headroom.
  // 3676 -> 3873 (#26297): `sharing.controlledByParent.ownerMayEdit` — the
  // owner of a controlled_by_parent detail row may update it by id with read
  // access to the master; what it does not widen; refused off a detail and
  // one level up — which the file did not teach beside `controlled_by_parent`.
  // +201 tokens on a landed 3672, 4 absorbed by headroom, ceiling +197. No
  // repeated passage to cut first (measured: no sentence repeats). Maintainer ruling 2026-10-27 on the decision card 「skills 修复卡的教学和 eval 都撞 token 天
  // 花板,怎么付?」, tap A, verbatim and untranslated: 「A:先削重复,余额按实测提高」.
  // 3873 -> 4127 (#31155, card 1 of the cloud#3659 ruling-A split): the
  // Roll-up Summaries `filter` paragraph is REWRITTEN, not appended to — pick
  // the function from the words, every qualifier goes in `filter` (dropped, a
  // plausible wrong total), one child feeds several totals, a rate is a
  // formula over a working summary; and the recompute runs only on a child
  // write, so a summary declared after its rows exist is backfilled by
  // `os migrate summary-nulls --apply`, never by editing a child. Five example
  // objects take the posture the new SKILL.md paragraph teaches
  // (`public_read_write` on account / contact / invoice / the junction,
  // `public_read` on the category table). Paid down first: the `engagement`
  // signup/click example and the "aggregate only a subset" lead-in (both
  // restated by the kept `procurement_receipt` example), the `filter` code
  // comment's second line (the paragraph says it), and the child-field half of
  // the `filter` sentence (an enforce-or-remove row for the spec lane,
  // #31224 D, not prose). The approver's round then put the roll-up passage's
  // example phrases into English (the shipped skill text is English-only).
  // Arithmetic in bytes against `main`'s re-locked 15489:
  // 15489 -> 16505 (+1016 net) -> ceil(16505 / 4) = 4127; headroom was 0, so
  // the ceiling moves +254, pinned AT the measurement. Authorised by the ruling
  // of record that orders this text into the published skills:
  // objectstack-ai/cloud#3659, letter A, maintainer 「A」 (ruling comment
  // 6682024726); raise path the 2026-10-27 ruling 「A:先削重复,余额按实测提高」
  // (ruling record 6513306068).
  // 4127 -> 4232: the roll-up section tells the builder to resolve a
  // `security-rollup-source-unreadable` warning before finishing (grant the
  // child read, or mask the parent summary on the set, View All / Modify All on
  // the parent removed first), with one worked `client_viewer` example proven
  // against the lint rule. PAID DOWN FIRST — two restatements cut from the
  // same section, each keeping a home: the `procurement_receipt` /
  // `received_amount` filtered-sum example (the section's code block shows
  // `function: 'sum'` beside `filter: { status: 'received' }`, and the
  // three-counts sentence carries "one child, several totals") and the
  // "a child moving in or out of the predicate recomputes the parent" sentence
  // (the section's opening: recomputed whenever a child is inserted, updated
  // or deleted). Arithmetic in bytes against `main`'s 16444 (4111 tokens, 16
  // under the old ceiling): -239 cut, +720 added -> 16925 (+481 net) ->
  // ceil(16925 / 4) = 4232; the ceiling moves +105, pinned AT the measurement.
  // Raise path the 2026-10-27 ruling 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068), quoted verbatim and untranslated in the PR body.
  // 4232 -> 4229: Inline Editing names the save's `bulk` precondition (+129 bytes), paid by
  // restatement cut from the same file: the `subforms` sentence (the objectstack-ui pointer
  // now carries it), the related-list example's "write side" comment (the paragraph above
  // says it) and "(no UI config)" (the sentence says "purely from how you model"). 16925 ->
  // 16916 bytes -> ceil(16916 / 4) = 4229; the row follows the measurement down.
  // 4229 -> 4221: the roll-up section names the third way out of
  // `security-rollup-source-unreadable` (the set is meant to see the total but not the
  // children: keep the column readable and add `rollupSourceUnreadableReason` to the set's
  // entry; refused blank or beside `readable: false`), with the acknowledged entry in the
  // `client_viewer` example, and its mask sentence names Modify All alone (a set's own mask
  // binds beside its own View All). +419 bytes, PAID IN FULL by restatement cut from the
  // same file (-451), each keeping a home: the `'grid'` / `'form'` bullets (the code
  // comments beside the three `inlineEdit` values and the smart-default sentence), the
  // "`inlineEdit` is the write side, the related list is the read side" lead-in (the
  // heading's "read-side mirror" and the `relatedList` comment), "part of the record's main
  // content" (the same bullet's "full-width table in the record's detail body") and four
  // code comments the code or the prose above them states (the junction index's "one
  // assignment per pair", "On the PARENT object", the second "On the CHILD object's FK
  // field", the contact example's "independent lifecycle"). 16916 -> 16884 bytes ->
  // ceil(16884 / 4) = 4221; the row follows the measurement down.
  // 4221 -> 4203 (#34771): RE-LOCK at the landed count. `## Roll-up Summaries` gives
  // the summary field and the permission set as JSON; the commented-out alternatives
  // became a sentence and a second field entry. 16884 -> 16811 bytes.
  //   ceil($(wc -c < skills/objectstack-data/rules/relationships.md) / 4) == ceil(16811 / 4)
  // 4201 -> 4181: the roll-up visibility paragraph no longer asks to remove Modify All before
  // masking a summary (19: it overrides no mask). 16801 -> 16723 bytes.
  //   ceil($(wc -c < skills/objectstack-data/rules/relationships.md) / 4) == ceil(16723 / 4)
  // 4181 -> 4179: the `relatedLists` bullet's remedy under a `.custom` arrangement names the
  // arrangement's own `label` beside the owner's (translated in the `.custom` package's
  // bundle). Paid by deleting restatement in this file: "(cascade delete)" in the type table
  // (the Delete Behaviors section states it), "to aggregate" after the roll-up intro, and the
  // grid example's "(a field group names invoice_line, as above)", and "places the lines and"
  // in the inline-entry example's comment (the prose above it says so). 16724 -> 16714 bytes;
  // the row follows the measurement down.
  //   ceil($(wc -c < skills/objectstack-data/rules/relationships.md) / 4) == ceil(16714 / 4)
  // 4203 -> 4332 (#34770): RECEIVES from SKILL.md § Relationship Patterns, as `## Record owner,
  // and other people on a record`, the half of the Record owner row the entry no longer carries
  // (a handler named apart from the owner, the injected labels it must not repeat, when
  // `ownership: 'none'` fits) and the positional read of a multi-value lookup, whose example is
  // now the CEL spelling `record.tags[0]`: the `{record.tags.0}` token it showed is the one
  // objectstack-automation teaches as refused. The file is 16765 -> 17325 bytes (+560) -> 4332 tokens, the row's 11 tokens of headroom absorbed, ceiling +129,
  // pinned AT the measurement. Authority as the `references/examples-objects.md` row.
  //   ceil($(wc -c < skills/objectstack-data/rules/relationships.md) / 4) == ceil(17325 / 4)
  // 4332 -> 4319 (#34770, the merge of `main`): LOWERED. `main` took this file 16765 -> 16714
  // bytes while the change was open (the two entries above; its row 4203 -> 4179); the same
  // section arrives on top of it, 560 bytes as before. 16714 -> 17274 bytes -> 4319 tokens,
  // pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/relationships.md) / 4) == ceil(17274 / 4)
  // 4319 -> 4366: one bullet under § Detail-page related lists says a related tab's Add (link
  // existing records) is one `/api/v1/batch` write, so a child declaring `enable.apiMethods`
  // without `'bulk'` gets no Add on a parent's tab. The console withholds the button since
  // 19.0.0 and the skills named `bulk` only for the atomic parent-and-lines save; the two
  // other files that name the whitelist point here. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN FIRST,
  // same file: the "(fast bulk entry)" gloss on the `inlineEdit: 'grid'` comment, which
  // "editable line-item grid" beside it states (and which used "bulk" in a second sense two
  // paragraphs under the `'bulk'` rule). (`main` had moved the file 17274 -> 17276 under the
  // same token count.) 17276 -> 17461 bytes -> 4366 tokens, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/relationships.md) / 4) == ceil(17461 / 4)
  // 4366 -> 4346: LOWERED. § Detail-page related lists declares the list's columns on the
  // parent's `relatedLists` entry (`columns`); the child FK that carried the retired
  // `relatedListColumns` leaves the example. 17461 -> 17383 bytes; the row follows the
  // measurement down.
  //   ceil($(wc -c < skills/objectstack-data/rules/relationships.md) / 4) == ceil(17383 / 4)
  // 4346 -> 4458 (#44791): § Roll-up Summaries says which child update recomputes a summary and
  // that any other update leaves the parent unwritten (it said every update recomputes). Raise
  // path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN
  // FIRST: the old sentence is replaced, and "The recompute runs only on a child write." is cut,
  // which the section's opening now states. CHECKED: the file was read whole; no other sentence
  // restates another of this file. 17382 -> 17831 bytes; the measured remainder, pinned AT the
  // measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/relationships.md) / 4) == ceil(17831 / 4)
  // 4458 -> 4466 (#44503): the `ownership: 'none'` sentence says that `private` never goes
  // with it, the pair an author writes for a catalog. PAID DOWN FIRST: "pure" before
  // "junction table", one word, which nothing else on the page needs. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068, letter B). 17864 bytes -> 4466 tokens, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/relationships.md) / 4) == ceil(17864 / 4)
  // 4466 -> 4728 (#46577, #46362): a line grid column's `visibleWhen` (example and paragraph) and a
  // `relatedLists` entry's `recordLink`. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068, letter B). PAID DOWN FIRST, same file: the type table's "Use Case" column
  // (`rules/field-types.md` § Relational and the entry's § Relationship Patterns say it), "so the record
  // page keeps details | tabs", "as the inline save above", and "never a body table" beside the rule id
  // that says it. 17862 -> 18909 bytes, the measured remainder, pinned
  // AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/relationships.md) / 4) == ceil(18909 / 4)
  // 4728 -> 4784 (#47163): § Roll-up Summaries says that no hook or flow update changes the stored
  // total, and that a changed total is a field of its own. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068, letter B). PAID DOWN FIRST, same section: the two word pairs that
  // restate a function's own name ("total" / "sum", "average"). The measured remainder, pinned AT
  // the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/relationships.md) / 4) == ceil(19135 / 4)
  ['skills/objectstack-data/rules/relationships.md', 4784],
  // NEW FILE (#14296 item 1 = A, condition (b)): the entry's Security & Access
  // Control block moved here whole. Pinned at its landed count — no headroom,
  // because a split that arrives with budget is a raise wearing a new path.
  // 2480 -> 2543 (#17359, PR #18531): one three-line bullet after the RBAC
  // section's `Source:` line — `isDefault: true` is the `everyone` baseline
  // (ADR-0090 D5); it may carry app capabilities declared under `capabilities:`
  // and granted via `systemPermissions`; lint and boot refuse a platform
  // capability or an undeclared name there. The DECLARE/GRANT pair was taught
  // nowhere in the bundle, so an author writing `systemPermissions` from the
  // schema alone writes the refused shape. +63 tokens, zero headroom to absorb
  // any of it, ceiling +63. Maintainer ruling 2026-09-17 (recorded on #17359 as
  // comment 5710537499), verbatim and untranslated: 「security.md 允许增加到 2543」.
  // 2543 -> 2563 (#25234): the `current_user.*` placeholder table gains the
  // declared membership key row (`ObjectSchema.membershipKeys`, staged per
  // request since #25528), which the table did not teach, so an author reading
  // the bundle alone had no way to know a declared key resolves. +22 tokens on
  // a landed 2541, 2 absorbed by headroom, ceiling +20. Maintainer ruling
  // 2026-10-24 (project decision list item 9), verbatim and untranslated, the
  // line for item 8 of the same message elided:
  // 「9. 技能文档 security.md 的 token 上限 2543 → 2563 … 同意」.
  // 2563 -> 2956 (#26179): the field permission row condition `when` — the
  // choice rule (a lock for everyone is a validation; a lock that depends on
  // who edits is `when` on that set's field entries), one example and the
  // four boundaries — which the file did not teach, so an author locked the
  // fields for every user. +395 tokens on a landed 2561, 2 absorbed by
  // headroom, ceiling +393. The file carries no duplicated passage to cut
  // first (measured: no sentence repeats in the file). Maintainer ruling
  // 2026-10-27 on the decision card 「skills 修复卡的教学和 eval 都撞 token 天
  // 花板,怎么付?」, tap A, verbatim and untranslated: 「A:先削重复,余额按实测提高」.
  // 2956 -> 3693 (#26297): membership keys (`membershipKeys` on the roster
  // object — the three members, the refusals, the once-per-request system
  // read that fails closed, and the choice rule against owner scoping, a
  // position and a sharing rule), the position → `permissionSets` binding
  // (a namesake set is reported, never granted) and the `external`
  // membership tier for portal users (no baseline, explicit grants only) —
  // none of which the file taught, so an author wrote per-row policies and
  // expected a position-named set to grant itself. +737 tokens on a landed
  // 2956 at headroom 0, ceiling +737. No repeated passage in the file to
  // cut first (measured: no sentence repeats). Maintainer ruling 2026-10-27 on the decision card 「skills 修复卡的教学和 eval 都撞 token 天
  // 花板,怎么付?」, tap A, verbatim and untranslated: 「A:先削重复,余额按实测提高」.
  // 3693 -> 3687 (#27016): RE-LOCK at the landed count. `queues` joins the
  // kernel names a membership key may not take (+3 tokens), paid by cutting
  // "not a stamp on every data row," from the membership-keys intro; net -6.
  // 3687 -> 3698 (card #27660, the same Skills-docs follow-up): one rule
  // beside the `secret` example — a `secret` / `password` column is never a
  // filter, sort, group-by or import `matchFields` key (`400 INVALID_FIELD`),
  // search never scans it, and the only condition is has-a-value, shown in
  // both surfaces' spellings (`where` / hook `query.filter` and a list view's
  // `filter` rule). Same standing ruling, 2026-10-27, decision card 「skills
  // 修复卡的教学和 eval 都撞 token 天花板,怎么付?」, tap A, verbatim and
  // untranslated: 「A:先削重复,余额按实测提高」. PAID DOWN FIRST: four passages
  // the package holds elsewhere — the `secret` type's purpose, encryption and
  // masking (`rules/field-types.md`, net 150 bytes), the queue-parking aside
  // (`SKILL.md` § Ownership queues, 91), the `external` tier's mechanism list
  // (the choice list above it, net 107) and `— NOT permissionSets` (the
  // bullet below it, 25): 373 bytes = 93 units; the rule adds 442 bytes = 111
  // units. On `origin/main` the file was 14722 bytes (3681 tokens, headroom
  // 6); the LANDED file is 14791 bytes -> 3698 tokens, ceiling +11, pinned AT
  // the measurement, zero headroom.
  // 3698 -> 3768 (#31176, the docs-and-skill half of ruling A on #31129): the
  // membership key with `valueField: 'id'` ("the person is a record": an
  // `employee` roster's `my_employee_ids`, read by a `leave_request` policy as
  // `employee in current_user.my_employee_ids`), what it does not do (grants
  // nothing by itself; tested against a column not referencing the roster, or
  // another object's `id`: `rls-predicate-membership-key-target`), and the
  // correction of the false "nor `id`" clause on `valueField`. Same standing
  // ruling, 2026-10-27, decision card 「skills 修复卡的教学和 eval 都撞 token
  // 天花板,怎么付?」, tap A, verbatim and untranslated: 「A:先削重复,余额按实测提高」
  // (record 6513306068). PAID DOWN FIRST: the three `- Source:` pointer lines
  // (`security/permission.zod.ts`, `security/rls.zod.ts`, `data/field.zod.ts`),
  // each path kept in the generated `references/_index.md`; 208 bytes. On
  // `origin/main` the file was 14783 bytes (3696 tokens, headroom 2); the
  // LANDED file is 15069 bytes -> 3768 tokens, ceiling +70, pinned AT the
  // measurement, zero headroom.
  // 3768 -> 3959 (card #31819, the Skills-docs follow-up of ADR-0150 E3): a
  // package's position reads each `permissionSets` name as its package's set,
  // else the one holder in its declared `dependencies` closure plus `sys`;
  // else refused `outside-closure` (a non-dependency or the environment holds
  // it) or `ambiguous-in-closure` (two reachable holders), logged by the boot's
  // catalog reference report, granting nothing through that name; the callers
  // that still resolve environment-wide. Same standing ruling, decision card
  // 「skills 修复卡的教学和 eval 都撞 token 天花板,怎么付?」, tap A, verbatim
  // and untranslated: 「A:先削重复,余额按实测提高」 (record 6513306068). PAID
  // DOWN FIRST: the `secret` paragraph's fail-closed sentence, kept as
  // "fail-closed (ADR-0100)" in `rules/field-types.md`; 86 bytes. On
  // `origin/main` the file was 15056 bytes (3764 tokens, headroom 4); the
  // LANDED file is 15834 bytes -> 3959 tokens, ceiling +191, pinned AT the
  // measurement, zero headroom.
  // 3959 -> 4041: a `check` over a field the request never names refuses a
  // plain create, and the tying field's `defaultValue: 'current_user'` (a
  // `user` field) fills it before `check` is judged — four lines of prose
  // under the § Row-Level Security example, whose second policy becomes the
  // insert-only `own_tasks` that shows it. Same standing ruling, verbatim and
  // untranslated: 「A:先削重复,余额按实测提高」 (record 6513306068). PAID DOWN
  // FIRST: that example's `org_isolation` policy (137 bytes) — a select-only
  // policy carrying `using` alone stays shown twice in the § Membership keys
  // block, `current_user.organization_id` keeps its row in the placeholder
  // table, and the tenant predicate itself is the Layer 0 wall of
  // § Platform-global objects. On `origin/main` the file was 15834 bytes
  // (3959 tokens, headroom 0); the LANDED file is 16164 bytes -> 4041 tokens,
  // ceiling +82, pinned AT the measurement, zero headroom.
  // 4041 -> 4068 (card #33566, the follow-up of the position-rename paragraph):
  // a renamed position's holders are the only thing the boot carry rewrites,
  // so the author re-points their own source that names the old position; an
  // old name recorded under another owner, a package or the environment, is
  // not carried; and who may explain another user (`manage_users`, an
  // administrator of one of that user's organizations, or a delegated
  // `adminScope` covering that user). Same standing ruling, tap A, verbatim
  // and untranslated: 「A:先削重复,余额按实测提高」 (record 6513306068). PAID
  // DOWN FIRST, 313 bytes: the kernel-name list of the membership-keys bullet
  // (the placeholder table in the same file), the membership-tier list (the
  // linked docs anchor), the second definition of the two closure refusals
  // (the queue bullet above it), four restatements of a heading or a
  // neighbouring sentence, and a shorter `tabPermissions` pointer. On
  // `origin/main` the file was 16164 bytes (4041 tokens, headroom 0); the
  // LANDED file is 16272 bytes -> 4068 tokens, ceiling +27, pinned AT the
  // measurement, zero headroom.
  // 4068 -> 4292 (card #36053, the Skills-docs follow-up of the field-axis
  // split, ruling of record 6912661484): the three permission axes in the
  // ruled model's words (object permission, record scope, fields);
  // `viewAllFields` as "reads every field" (a read vote on every field, never
  // an edit vote; the set's own `readable: false` row beats it; no object
  // access and no record; on `'*'` it also votes on a private-posture object's
  // fields; authored in metadata); the three sensitivity tiers; "from v19"
  // View All / Modify All open no field; and `maskingRule` beside a field's
  // `requiredPermissions` — none of which the file taught, so an author
  // granted View All to open fields. Same standing ruling, tap A, verbatim and
  // untranslated: 「A:先削重复,余额按实测提高」 (record 6513306068). PAID DOWN
  // FIRST, 274 bytes: the `when` section's "Locks, never grants" bullet (140;
  // the choice rule above it already says the other sets keep their grant,
  // and the new section states the union rule) and the recipe URL (134; the
  // docs anchor the same bullet keeps links it). On `origin/main` the file was
  // 16272 bytes (4068 tokens, headroom 0); the LANDED file is 17168 bytes ->
  // 4292 tokens, ceiling +224, pinned AT the measurement, zero headroom.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(17168 / 4)
  // 4292 -> 4340 (objectstack#37762, from cloud#5080 item F): the Three axes list gains
  // that `allowDelete` removes only rows the caller created (`owner_only_deletes`) and what
  // widens it on a `private` object, which no line taught (two door builds lost the check).
  // Same standing ruling, tap A, verbatim and untranslated: 「A:先削重复,余额按实测提高」
  // (record 6513306068). PAID DOWN FIRST, 59 bytes: the "Prefer `member_default`" bullet's
  // `owner_only_deletes` (now taught above), "the built-in" and "for the common cases".
  // The bullet adds 248 bytes, the cut removes 59: 17168 -> 17357 bytes -> 4340 tokens,
  // headroom 0 before, ceiling +48, the measured remainder only, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(17357 / 4)
  // 4340 -> 4334: the `requiredPermissions` sentence no longer lists View All and Modify All
  // beside the field votes it beats (19: they cast none). 17357 -> 17335 bytes.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(17335 / 4)
  // 4292 -> 4781 (#34770): RECEIVES from SKILL.md, no new teaching, § Ownership queues whole (as
  // `##`; the sharing bullet that pointed at it in SKILL.md now points inside this file) and, as
  // `## Access depth — readScope / writeScope`, the mechanics the entry's bound Access depth
  // section no longer spells (the `owner_id IN (…)` resolution, the two ADR citations, the
  // `defineStack` error in the entry's own clause, what the CLI reports). The sharing bullet's
  // three `RESOURCE_CONFLICT` glosses are untouched; the position bullet says "the two closure
  // refusals" for the two reason names that bullet glosses. The file is 17168 -> 19123 bytes
  // (+1955) -> 4781 tokens, zero headroom before, ceiling +489, pinned AT the measurement.
  // Authority as the `references/examples-objects.md` row.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(19123 / 4)
  // 4781 -> 4823 (#34770, the merge of `main`): `main` took this file 17168 -> 17335 bytes
  // while the change was open (the 4340 and 4334 entries above; its row 4292 -> 4334); the
  // same two sections arrive on top of it, 1955 bytes as before. 17335 -> 19290 bytes -> 4823
  // tokens, pinned AT the measurement: the row is `main`'s 4334 plus the 489 the move brings.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(19290 / 4)
  // 4823 -> 4902 (objectstack#38963): the delete bullet said what widens `allowDelete` on a
  // `private` object and left `public_read_write` to one clause, and the Three axes gloss read
  // Modify All as "super-user, bypass sharing"; two scenario rounds built a role with
  // `allowDelete` and Modify All on a `public_read_write` object, refused 403 on every seeded
  // row. The bullet now names where `writeScope: 'org'` / Modify All lift the floor (`private`
  // or `public_read`, `ownership: 'user'`), that neither does on `public_read_write`, and the
  // authored `delete` row policy that does, one example each; the gloss names the exception.
  // Standing ruling, verbatim and untranslated: 「A:先削重复,余额按实测提高」 (record
  // 6513306068). DELETED: the old bullet's clauses on the `private` case and "elsewhere"
  // (replaced, not kept beside the new ones) and the gloss's "super-user"; nothing else in the
  // file restates this teaching, so there was no more to cut. 19290 -> 19607 bytes -> 4902
  // tokens, zero headroom before, ceiling +79, the measured remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(19607 / 4)
  // 4902 -> 4949 (objectstack#38964): § Field visibility taught a `fields` row for a
  // position-dependent field and never said the object grant stays; two scenario builds hid a
  // department's budget from a role by leaving `department` out of its set. One clause on the
  // Position-dependent bullet: keep `allowRead`, add the `readable: false` row, never drop the
  // object. No sentence in the file said it, so nothing is deleted for it; same standing ruling
  // (record 6513306068) and the maintainer's choice on the seat's decision card for this pair of
  // cards, verbatim: 「按实测抬上限」 (2026-12-02). 19607 -> 19793 bytes -> 4949 tokens, ceiling
  // +47, the measured remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(19793 / 4)
  // 4949 -> 4959 (objectstack#38963, same PR): a scratch build that followed the new bullet
  // (authored `delete` policy on a `public_read_write` parent) was still refused 403, measured
  // on the cascade leg: each `cascade` child is authorized as the caller, so a child without
  // `allowDelete`, or a `public_read_write` child without its own policy, refuses the parent's
  // delete. One sentence says so. DELETED to pay for most of it: "on others' rows" and "a ...
  // object" in the same bullet, and "never ... which ... with it" in the #38964 clause (same
  // meaning, fewer words). Same ruling and choice as the two blocks above. 19793 -> 19834
  // bytes -> 4959 tokens, ceiling +10, the measured remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(19834 / 4)
  // 4959 -> 4967 (objectstack#38963, same PR): the cascade sentence said a `controlled_by_parent`
  // child needs "`allowDelete` only". Measured wrong on the next scratch build and a second
  // probe: that child's delete asks edit access to its master row (`rules/relationships.md`, §
  // Writes under `controlled_by_parent`), so the sentence now says that. A correction of the
  // sentence above, nothing restated. 19834 -> 19868 bytes -> 4967 tokens, ceiling +8, pinned
  // AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(19868 / 4)
  // 4967 -> 4966 (the follow-up the ruling of record 7288570890 names): delete on an owned
  // `public_read_write` object now follows the record's owner, as on `private`, so the delete
  // bullet states one rule for the three owned models (owner, `writeScope` depth, Modify All,
  // an authored `delete` policy; a creator who no longer owns the row cannot) and keeps the
  // creator floor for an object with no owner field, where such a policy still widens; the Three axes gloss loses its
  // `public_read_write` exception. The `controlled_by_parent` clause now covers a detail
  // deleted directly. REPLACED, nothing kept beside it. 19868 -> 19861 bytes, pinned AT the
  // measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(19861 / 4)
  // 4966 -> 5163 (objectstack#39713): § Built from a description? Check every position's writes,
  // an ordered self-check (list each position's writes, find each in a set it names, confirm
  // with `security/explain` once published, for `update` / `delete` on a row another user owns
  // too, read by `record.visible`); five of nine haiku-built scenario apps denied a persona a
  // write its description gave it. The ruling of record that orders this text is the
  // maintainer's 「做」 on the eval seat's proposal (quoted in the card body, 2026-12-04), which
  // authorises its own measured delta; raise path also the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068). Nothing was paid down: the explain
  // paragraph under 'Grant looks inert?' (the route, the enforcing-path clause and the caller
  // gate) was RELOCATED into step 3, not restated, leaving a pointer, so the whole delta is the
  // new text. 19864 -> 20651 bytes, ceiling +197, the measured delta, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(20651 / 4)
  // 5163 -> 5346 (objectstack#40215, the Skills-docs follow-up owed by the change that put record
  // access beside an authored update policy; rulings of record 7403226966, 7403479935, 7403225870):
  // the Row-Level Security paragraph said "a row none admits is denied" and stopped, so an author
  // read an `update` policy as a way to stop owners or sharers from editing. It now says an
  // `update`/`delete` policy only adds rows to those the caller could write without it (on update
  // the owner, `writeScope` depth, an `edit` share, the record's queue, every internal member on
  // `public_read_write`, with no `using` stand-in); that on delete, and on update of a `private` or
  // `public_read` object, `modifyAllRecords` adds no row beside the policy, and its holder's update
  // still gets the stand-in (the stored row matches a `using` or stays one the holder owns or
  // created, so transferring away a row the holder did not create needs a matching `using`); that a
  // `controlled_by_parent` detail policy bounds every row; and the two settings that do restrict
  // edit. Standing ruling, verbatim and untranslated: 「A:先削重复,余额按实测提高」 (record
  // 6513306068). PAID DOWN FIRST, 15 bytes, word tightening inside the sentence the new text
  // follows, no sentence removed: "the policies" -> "they" (8 bytes) and " target" (7 bytes), same
  // meaning; nothing else in the file restates this teaching. 20651 -> 21383 bytes -> 5346 tokens,
  // zero headroom before, ceiling +183 over 5163, the measured remainder, pinned AT the
  // measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(21383 / 4)
  // 5346 -> 5374 (objectstack#40258, the text follow-up to objectstack#40216): the Row-Level
  // Security paragraph said a `modifyAllRecords` holder's `edit` share or queue "gives nothing"
  // beside an authored update policy; that stopped being true when the share and the record's
  // queue began to admit the holder as they admit any member. The parenthetical is REPLACED,
  // nothing kept beside it: on `update` an `edit` share or the queue admits the holder as any
  // member, with no stand-in; transferring a row only those give the holder needs `allowTransfer`;
  // the holder's other updates still get the stand-in. Standing ruling, verbatim and untranslated:
  // 「A:先削重复,余额按实测提高」 (record 6513306068). Nothing else was paid down: the replaced
  // parenthetical (40 bytes, 41 with its leading space) is the only text removed, and no other
  // sentence in the file restates this teaching (the word tightening this paragraph allowed is the
  // row above's).
  // 21383 -> 21496 bytes -> 5374 tokens, zero headroom before, ceiling +28 over 5346, the measured
  // remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(21496 / 4)
  // 5374 -> 5409 (2026-12-09, #40526): § Row-Level Security says a `select` policy only
  // narrows what `sharingModel` gives (others' rows come from `public_read*` narrowed, or
  // `private` widened by `readScope` / a sharing rule) and that persona scope reads
  // `current_user.*`, never a literal person id. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN FIRST in
  // this file: the replaced RLS bullet (138 bytes) and 51 bytes of restatement in
  // § Access depth. 21496 -> 21635 bytes -> 5409 tokens, the measured remainder, pinned AT
  // the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(21635 / 4)
  // 5409 -> 5412 (#39242): a queue claim's loser gets 409, 404 or 403; one owner; a transfer
  // grant's write wins. 「A:先削重复,余额按实测提高」 (record 6513306068, letter B). PAID DOWN
  // FIRST: the boot-log parenthetical (the re-point list beside it) and "sharing recipients".
  // 21634 -> 21647 bytes -> 5412 tokens, the measured remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(21647 / 4)
  // 5412 -> 5844 (#41987): § An installed app's access is adjusted in Setup, in place. The three
  // stored differences (default visibility, a set's cells, a position's sets) as shapes to read,
  // the Setup page and door of each, the read that shows who gains or loses, and what an agent
  // never does: write the row, clone or copy for the same effect, send a confirmation the person
  // did not give; a position's request carries its whole difference each time. The text is ordered into this skill by rulings of record on #41987: comment
  // 7867516071 (option 0, "This card is re-scoped") and 7885649651 (the default-visibility
  // teaching of #41993 folded in). Raise path the standing ruling 「A:先削重复,余额按实测提高」
  // (ruling record 6513306068, letter B). PAID DOWN FIRST: the RLS sentence saying `using` /
  // `check` is a string predicate (the example and "Predicates are canonical CEL" say it).
  // 21648 -> 23374 bytes -> 5844 tokens, the measured remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(23374 / 4)
  // 5844 -> 5842: § Multi-tenancy names one walled posture; re-locked at the measurement.
  // 5842 -> 6050 (#44220): § Access depth says a depth is read post by post, where a unit depth
  // applies, when a `writeScope` counts and the three ways to give a depth where it is needed. A
  // rule the file did not state. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068, letter B). PAID DOWN FIRST: "- **Ordinary:** nothing." is cut (§ Field
  // visibility opens "Write only exceptions"), and the new `writeScope` bullet says "never
  // another position's" once, not in a sentence of its own. CHECKED: the file was read whole; no
  // other sentence restates another of this file. 23367 -> 24200 bytes; the measured remainder,
  // pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(24200 / 4)
  // 6050 -> 6121 (#44503): § Positions says how a record without an owner is opened to an
  // `external` member: a row rule, with the recipe for a whole catalogue; no page taught it. PAID DOWN
  // FIRST: "rows reach it only through", which "owner-only for it" in the same sentence states. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068, letter B). 24483 bytes -> 6121 tokens, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(24483 / 4)
  // 6121 -> 6108 (#46190): LOWERED. § Access depth says who resolves the hierarchy depths now, in place
  // of the open-core boundary, the `defineStack` error and the two CLI reports that are gone.
  // Pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/security.md) / 4) == ceil(24431 / 4)
  ['skills/objectstack-data/rules/security.md', 6108],
  // 3024 -> 3109 (2026-08-31 app-repo-principles raise, see the block above).
  // Severity Levels listed the three values and left the CHOICE unstated: a
  // block rests on a judgement a person made, so a machine-inferred signal — a
  // score, a duplicate guess — warns and never errors, and an override flag
  // added to soften a block is evidence the block should have been a warning.
  // +85 tokens, no headroom to absorb any of it, ceiling +85.
  // 3109 -> 2756: RE-LOCK at the landed count (#19715, card item 4). A 5-line
  // table of contents (+155 tokens) landed inside the row's 508 tokens of
  // headroom, so no raise; pinned AT the measurement — zero headroom.
  // 2756 -> 2761 (#31155): the canonical `state_machine` example gains
  // `initialStates: ['draft']` so the example no longer undercuts the rule
  // SKILL.md § Validation Patterns teaches (ordered by the contract review on
  // PR #31223). Paid down first: the "(removed from the spec)" aside in the
  // no-`unique` list item, restated by § Uniqueness below it (-24 bytes).
  // Arithmetic in bytes: 10992 -> 11044 (+52 net) -> ceil(11044 / 4) = 2761;
  // headroom was 8 tokens, so the ceiling moves +5, pinned AT the
  // measurement. Same authority as the three rows above: cloud#3659 letter A
  // (ruling comment 6682024726); raise path 「A:先削重复,余额按实测提高」
  // (ruling record 6513306068).
  // 2761 -> 3466 (#34770): RECEIVES SKILL.md § Conditional Field Rules (the checked example and
  // its bullets, `showOnCreate` among them) and the run-time half of § Verify your work (what a
  // bare field ref does in each predicate), and into § State Machine Validation the clause of
  // the entry's Validation Patterns that `transitions` keys and values are option values, never
  // labels; no new teaching. PAID DOWN FIRST by restatement cut
  // on the way in: the invariant-or-transition-gate bullet is one line pointing at this file's
  // own Script Validation, Tool choice, which says the same; the `readonly: true` bullet keeps
  // only what the entry's bullet does not; the `visibleWhen` one-liner is gone. The file is
  // 11031 -> 13861 bytes (+2830) -> 3466 tokens, the row's 3 tokens of
  // headroom absorbed, ceiling +705, pinned AT the measurement. Authority as the
  // `references/examples-objects.md` row.
  //   ceil($(wc -c < skills/objectstack-data/rules/validation.md) / 4) == ceil(13861 / 4)
  // 3466 -> 3862 (#37405, ADR-0163): GAINS `## Locking a Field`, the section the ruling of
  // record on #36806 orders into this skill (ruling record 7180466652: the four spellings,
  // which one to use, the sales-order status example), with one checked example. PAID DOWN
  // FIRST inside the file: the two `readonly` / `readonlyWhen` bullets of § Conditional Field
  // Rules become one pointer at the new section, which says the same once (and corrects their
  // claim that an import is a system-context write); § Conditional Validation loses its first
  // example and the lead-in of the second, whose `when` / `then` / `otherwise` rule shows
  // everything the first did. -1035 bytes cut, +2622 added: 13861 -> 15448 bytes (+1587) ->
  // 3862 tokens, no headroom to absorb any of it, ceiling +396, the measured remainder, pinned
  // AT the measurement. Raise path 「A:先削重复,余额按实测提高」 (ruling record 6513306068).
  //   ceil($(wc -c < skills/objectstack-data/rules/validation.md) / 4) == ceil(15448 / 4)
  // 3862 -> 4097 (#37909, ruling P3 7239726323, currency ruling A 7277046538): GAINS
  // § Messages — Record Values in Holes, what a refused write's sentence does since rule
  // messages render (the two roots, the formatters, the tenant currency and its empty hole, the
  // field floor, translation first, plain text). PAID DOWN FIRST inside the file: § Incorrect vs
  // Correct and its table-of-contents entry are gone, since its one example (a rule with no
  // `events` runs on insert and update; scope it with `events: ['update']`) restates § Events.
  // -699 bytes cut, +1638 added: 15448 -> 16387 bytes (+939) -> 4097 tokens, no headroom to
  // absorb any of it, ceiling +235, the measured remainder, pinned AT the measurement. Raise path
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068).
  //   ceil($(wc -c < skills/objectstack-data/rules/validation.md) / 4) == ceil(16387 / 4)
  // 4097 -> 4079 (card #39720): § Expression Syntax says a choice field is compared with its
  // option `value`, that a label is refused (`validation-condition-option-label`) and the two
  // ways out for a stored rule. PAID DOWN FIRST inside the file: the two example comments
  // restating the paragraph that a `script` / `cross_field` predicate is the failure case, the
  // "prevent negative values" pattern and the second cross-field example, each the shape of the
  // example beside it. -469 bytes cut, +398 added: 16387 -> 16316 bytes; LOWERED to the
  // measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/validation.md) / 4) == ceil(16316 / 4)
  // 4079 -> 4162 (card #39730, ruling record 7411414171): § Validation Properties GAINS
  // "Rule Names on an Installed Package's Object": a rule a `.custom` package adds ends in
  // `__c`, never takes a package rule's name, the package's rule keeps running, and the doors
  // that refuse either. PAID DOWN FIRST inside the file: the two sentences of § Conditional
  // Field Rules restating § Script Validation's tool choice (the pointer stays). -113 bytes
  // cut, +445 added: 16316 -> 16648 bytes (+332) -> 4162 tokens, no headroom to absorb any of
  // it, ceiling +83, the measured remainder, pinned AT the measurement. Raise path
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068).
  //   ceil($(wc -c < skills/objectstack-data/rules/validation.md) / 4) == ceil(16648 / 4)
  // 4162 -> 4578 (card #38425, the owed teaching of the object key `closedStates`, ADR-0162):
  // GAINS § Closing a Record: the declaration with one fragment, what is refused and with
  // which code, the field and value rules, lines closed with their master, no tie to a state
  // machine, what a system context still writes and how a document is reopened, write order,
  // publishing closing stored records at once, and what the lock read tells every reader.
  // PAID DOWN FIRST inside the file: the insert note's second statement that an omitted field
  // reads as `null`, and the opening sentence of § Uniqueness restating its heading and the
  // "No `unique` type" bullet. -143 bytes cut, +1806 added: 16648 -> 18311 bytes (+1663) ->
  // 4578 tokens, no headroom to absorb any of it, ceiling +416, the measured remainder, pinned
  // AT the measurement. Raise path 「A:先削重复,余额按实测提高」 (ruling record 6513306068).
  //   ceil($(wc -c < skills/objectstack-data/rules/validation.md) / 4) == ceil(18311 / 4)
  // 4578 -> 4610 (the same PR's contract review, should-fix S1 of record 7621966264): the
  // "system context still writes" bullet of § Closing a Record says the script action's body
  // skips the caller's rights and that `requiredPermissions` declares who may run it; without
  // it the taught Reopen button reopens a closed document for every user. With it, § Rule
  // Names says the two CLI commands fail rather than answer a status, and § Uniqueness's
  // opening names its subject again. 18311 -> 18437 bytes (+126) -> 4610 tokens, ceiling +32,
  // pinned AT the measurement; nothing further in the file restates this clause, so the
  // remainder is the whole delta. Raise path 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068), the deletions being this PR's earlier commits to the same file.
  //   ceil($(wc -c < skills/objectstack-data/rules/validation.md) / 4) == ceil(18437 / 4)
  // 4610 -> 4746 (card #40293 item 3, the maintainer's ceiling ruling
  // objectstack-ai/objectstack#issuecomment-7720076103, option B): § Expression Syntax GAINS
  // "Option Values": every condition compares a choice field with its option value, the
  // positions where `os validate` and publish refuse a label, each with its rule id
  // (`validation-condition-option-label`, `field-rule-option-label`,
  // `display-rule-option-label`), and the positions that accept one with no finding. The
  // ruling puts these lists here so that the two entry files (`objectstack-data/SKILL.md`,
  // `objectstack-formula/SKILL.md`) carry one sentence each at zero net tokens; their rows do
  // not move. The section replaces the one paragraph on the validation-rule refusal, whose
  // text it keeps; nothing else in the file restates it. 18437 -> 18984 bytes (+547) -> 4746
  // tokens, no headroom to absorb any of it, ceiling +136, the measured amount, pinned AT the
  // measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/validation.md) / 4) == ceil(18984 / 4)
  // 4746 -> 4741: § Expression Syntax says the operator null guard covers a nullable field of
  // the referenced record and that `has(...)` is no guard, and the § Conditional Validation
  // example tests both operands. PAID DOWN FIRST inside the file: the note on what the example
  // gate skips and the example comment the new test replaces. 18982 -> 18961 bytes; LOWERED to
  // the measurement.
  //   ceil($(wc -c < skills/objectstack-data/rules/validation.md) / 4) == ceil(18961 / 4)
  ['skills/objectstack-data/rules/validation.md', 4741],

  // objectstack-platform
  ['skills/objectstack-platform/references/plugin-hooks.md', 2413], // -215 to the measurement (was 2628)
  ['skills/objectstack-platform/rules/plugin-lifecycle.md', 1788], // -620 to the measurement (was 2408)
  ['skills/objectstack-platform/rules/service-registry.md', 1808], // -523 to the measurement (was 2331)

  // objectstack-query
  // 2182 -> 2164 (#47836): LOWERED. The clause on how MongoDB and the in-memory driver
  // compute `count_distinct` goes, and MongoDB's `$dateToString` in the bucketing line.
  // 8727 -> 8654 bytes.
  //   ceil($(wc -c < skills/objectstack-query/rules/aggregation.md) / 4) == ceil(8654 / 4)
  // 2164 -> 2163 (#47172): § Ordering and paging groups, where `orderBy`, `offset` and
  // `limit` work on groups and when a `having` beside them is refused. PAID DOWN FIRST
  // inside the file: § DISTINCT Aggregation and two common mistakes, which restate the
  // function table and § HAVING Clause, and six wordings. 8654 -> 8651 bytes.
  //   ceil($(wc -c < skills/objectstack-query/rules/aggregation.md) / 4) == ceil(8651 / 4)
  ['skills/objectstack-query/rules/aggregation.md', 2163], // -11 to the measurement (was 2357), then -164 (was 2346)
  // 2149 -> 2482: the now-anchored comparand `{ $now: true, addDays }` — the
  // shape, the one example (overdue by each record's own grace days, the
  // offset column holding negative days), where it is accepted (the six scalar
  // comparisons on a date / datetime field) and what is refused — which the
  // file did not teach, so an author reached for a stored formula field and a
  // hook. +334 tokens on a landed 2148, 1 absorbed by headroom, ceiling +333.
  // Nothing duplicated in the file to cut first (measured: no passage of the
  // file restates another). Maintainer ruling 2026-10-27 on the decision card
  // 「skills 修复卡的教学和 eval 都撞 token 天花板,怎么付?」, tap A, verbatim and
  // untranslated: 「A:先削重复,余额按实测提高」.
  // 2482 -> 2473: re-locked AT the measurement after the no-value ordering
  // rule (a null or absent column fails `$gt` / `$gte` / `$lt` / `$lte` /
  // `$between`) was paid in-file by two restatements: the case-sensitivity
  // paragraph (home: SKILL.md, String Operators) and a second `$between` Date
  // example (home: the operator table's `$between` row). Arithmetic in bytes:
  // 9925 -> 9892 (-33 net) -> ceil(9892 / 4) = 2473; headroom 0 tokens.
  // 2473 -> 2596 (#35496): the `{current_iso_week}` period key in § Date Macros
  // (its `YYYY-Www` value, the text-field-only rule, the `INVALID_FILTER` / 400
  // refusal on date / datetime / time fields, the two date-only surfaces that
  // refuse it) and the client resolver that covers all three vocabularies.
  // Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068, letter B). PAID DOWN FIRST — five restatements cut in the same
  // section: the wrapper regex beside the prose that already says both
  // spellings parse, the code comment repeating the sentence above its block,
  // the second date-macro comparison in the session-token example (the week key
  // takes its place), the two per-vocabulary predicates (one predicate answers
  // for all three) and the driver sentence's list of value kinds. Arithmetic in
  // bytes: 9876 landed -> 10382, +506 -> 127 tokens, the row's 4 tokens of
  // headroom absorbed, ceiling +123, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-query/rules/filters.md) / 4) == ceil(10382 / 4)
  // 2596 -> 2591 (#34770): LOWERED. Two pointers named SKILL.md sections the router no longer
  // has. The line under the operator list said "Purpose, SQL equivalent, case sensitivity:
  // SKILL.md, Filter Operators"; it now names the contract (`data/filter.zod.ts`) for what
  // each operator does and the entry's trap 2 for case sensitivity. The sibling-keys note
  // drops its "(SKILL.md, Logical Operators)" parenthesis. No teaching moved in or out:
  // 10382 -> 10361 bytes (-21); the ceiling follows the file down to the measurement.
  //   ceil($(wc -c < skills/objectstack-query/rules/filters.md) / 4) == ceil(10361 / 4)
  // 2591 -> 2569 (#47836): LOWERED. `$like` / `$ilike` and relation filters no longer say how
  // MongoDB and the in-memory driver answer them.
  // 10361 -> 10276 bytes.
  //   ceil($(wc -c < skills/objectstack-query/rules/filters.md) / 4) == ceil(10276 / 4)
  // 2569 -> 2560 (#47878): the quoted refusal text goes; each face writes its own. 10274 -> 10240
  // bytes.
  //   ceil($(wc -c < skills/objectstack-query/rules/filters.md) / 4) == ceil(10240 / 4)
  ['skills/objectstack-query/rules/filters.md', 2560],
  // 1137 -> 1174 (#44474): § Keyset pagination says a sort by a single-value `select` / `radio`
  // field follows the declared option order while `$gt` / `$lt` compare the stored code, so that
  // sort is paged by offset, and that a multi-value field sorts by what it stores: the long form
  // of the entry's trap 5, kept out of the 9 KB entry. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN FIRST, the file read whole:
  // "Because the `cursor` property was removed (see above)" (the note above says it), "Explicit
  // ordering guarantees stable pages." (the sentence before), "is very slow on large tables:
  // performance degrades with large offsets" (the table's Cons) and ", with an `orderBy`" (§
  // Sorting with Pagination) are cut. 4548 -> 4694 bytes; the measured remainder, pinned AT the
  // measurement.
  //   ceil($(wc -c < skills/objectstack-query/rules/pagination.md) / 4) == ceil(4694 / 4)
  // 1174 -> 1173 (#47760): two examples name `sys_user` and a field it has. 4694 -> 4692 bytes.
  //   ceil($(wc -c < skills/objectstack-query/rules/pagination.md) / 4) == ceil(4692 / 4)
  ['skills/objectstack-query/rules/pagination.md', 1173], // -93 to the measurement (was 1382), then -152 (was 1289)

  // objectstack-ui `rules/` — the five files the #14296 item 1 split created.
  // Each row is an INITIAL measurement AT its landed count, so every one starts
  // with exactly zero headroom, on the same terms as the #12392 rows above: the
  // next token added to any of them is paid for by deleting one from the same
  // file. The split moves text only — it deleted the 234 tokens of restatement
  // the reassembly exposed (plus three cross-references the move killed) and
  // added nothing but five titles and five pointers,
  // so the package nets -58 (33,957 -> 33,899).
  // 2108 -> 2151 (#26295): the 18.2 teaching an AI author of actions was missing — the
  // `{{ }}` copy holes with their roots and refused shapes, and a flow action's `onSuccess`
  // reading `${result.output.NAME}` — is +141 tokens. PAID DOWN FIRST by 91 tokens of genuine
  // deletion in this file (five restatements of this file's own prose: the `openIn`
  // priority sentence, the print-status clause that pages.md's Print pages carries, the
  // params-callout remedy that restates the two mechanisms above it, the hooks-parity
  // clause the paragraph's last sentence already states, one code comment restating the
  // prose above it), then the row's 7 tokens of headroom absorb 7; the ceiling moves by the
  // remaining 43 and is pinned AT the measurement — zero headroom. Maintainer ruling 2026-10-27 (Warren, decision card 「skills 修复卡的教学和 eval 都撞 token 天花板,怎么付?」,
  // option A tapped at 01:21Z), verbatim and untranslated: 「A:先削重复,余额按实测提高」.
  // 2151 -> 2259: the `disabledReason` teaching beside `disabled` — one bullet (an I18nLabel,
  // display-only, never a predicate; omitted = the console's default reason, blank refused, the
  // four near-miss spellings refused naming it, the reason never in `description`) and the key on
  // the `disabled` line of the ReassignLead example. PAID DOWN FIRST by 122 bytes of true
  // duplicate in this file: two code comments in that example restating the bullets above it
  // (`// Greys out (stays visible) …` — the `disabled` bullet; `// success toast offers Undo;
  // Ctrl+Z works too` — the `undoable` bullet). The file is 8602 -> 9035 bytes -> 2259 tokens,
  // zero headroom to absorb any of it, ceiling +108, pinned AT the measurement. Same ruling as
  // the line above (2026-10-27, tap A: 「A:先削重复,余额按实测提高」).
  // 2259 -> 2453: the `preflight` teaching beside `submitText` — one bullet (the read's shape, its
  // closed hole set, `GET` only, `fields` rows as in `resultDialog.fields`, `seed` filling a
  // read-only param, the two places it is refused). PAID DOWN FIRST by 79 bytes of true
  // restatement in this file: the H2 "Opening in a New Tab" loses its key list (the two H3s right
  // below it name `openIn` and `opensInNewTab` + `newTabUrl`), and the `openIn` H3 loses its tail
  // "— simplest case (static `target`)" (the paragraph's first sentence says "A static `target`
  // URL on a `type: 'url'` action"). The file is 9028 -> 9810 bytes -> 2453 tokens, the row's 8
  // bytes of headroom absorbed, ceiling +194, pinned AT the measurement. Same ruling as the lines
  // above (2026-10-27, tap A): 「A:先削重复,余额按实测提高」.
  // 2453 -> 2777: an action that adds a child line sets the line's price — why a
  // body inserting the parent, the product and the quantity alone stores no `amount`
  // (`lookupAutofill` fills only the form and the grid, a stored `expression` reads only
  // its own row), one type-checked example whose body reads the product's price, the
  // `required` param where the persona sets prices, and the `beforeInsert` hook for lines
  // written past the action. PAID DOWN FIRST by 85 bytes of true restatement in this file:
  // the sentence "`locations` is an array of surfaces:" (the H2 above it names `locations`,
  // the table header right below says "Surface", every example writes the array); the
  // `opensInNewTab` H3's tail "— async / computed redirect" (its paragraph opens "A redirect
  // URL computed after a fetch"); ", holes in either" on the `helpText` bullet (the bullet
  // above it lists `description` and a param's `helpText` among the `{{ }}` copy holes).
  // The file is 9807 -> 11106 bytes -> 2777 tokens, the row's 1 token of headroom absorbed,
  // ceiling +324, pinned AT the measurement. Same ruling as the lines above (2026-10-27,
  // tap A): 「A:先削重复,余额按实测提高」.
  // 2777 -> 2808: that example gains `refreshAfter: true` (the line moves the invoice's
  // roll-up) and a guard for a product `findOne` does not return, and the closing sentence
  // says an import with automations off skips the hook. Nothing further in the file restates
  // another passage (the 85 bytes above were what there was), so the same ruling's second
  // half carries it: the file is 11106 -> 11231 bytes -> 2808 tokens, zero headroom before,
  // ceiling +31, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(11231 / 4)
  // 2808 -> 3031 (#34770 part 1): RECEIVES text the router split moved out of SKILL.md,
  // no new teaching: from § Actions the two-sentence intro (what an action is, where it is
  // registered, a link back to the Action Types table) and the placement / write detail
  // the entry's Actions section no longer spells (`objectName` folds the action into
  // record surfaces, `rowActions` / `bulkActions` name it, the two lint codes, why the
  // body is `js` and why it declares `api.write`); from § Verify your work one sentence
  // on the `disabled` bullet (a bare field ref in `visible` or `disabled`, `done` for
  // `record.done`, fails `os validate`); from the CRM blueprint's User actions row, that a
  // parameterized bulk mutation is `script`. The file is 11231 -> 12123 bytes (+892) ->
  // 3031 tokens, zero headroom before, ceiling +223, pinned AT the measurement. Authority: the ruling of record that
  // orders the entry file down to router size, decision record 6943107981 S3 = A (this
  // header: a ruling of record that orders text into a file authorises its own measured
  // delta), quoted in the PR body beside the standing 2026-10-27 ruling
  // 「A:先削重复,余额按实测提高」 (record 6513306068). The seven hand-authored
  // objectstack-ui files net -149 bytes across the move (100990 -> 100841).
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(12123 / 4)
  // 3031 -> 3180 (#34824): an action body refuses by code. One paragraph under the `ctx` section (which
  // action may declare `refusals`; that the catalogue, the throws and the checks are a hook's,
  // taught in objectstack-data and only pointed at here; the bundle key the sentence is translated
  // at; that an authored `errorMessage` replaces the sentence in the console's toast), and the
  // Add Line example declares one entry and throws its code where it threw a sentence. PAID DOWN
  // FIRST by 124 bytes of true restatement in this file, five cuts: the label line
  // "**Script-typed action**:" above the Add to Campaign example (26; the block's own
  // `type: 'script'` says it, under the H2 "Examples"); the label "**Flow-typed action**" and the
  // parentheses it held the `onSuccess` note in (19 net, the note now says "the flow run"; the
  // block's own `type: 'flow'` says it); "`openIn: 'new-tab'` opens it in a new tab," (35 net,
  // `'self'` now spelled `openIn: 'self'`; the H3 "`openIn: 'new-tab'`" under the H2 "Opening in
  // a New Tab" and the example's `openIn: 'new-tab'` line say it); " on success / failure" on
  // the `successMessage` / `errorMessage` bullet (21; the two key names, that bullet's
  // "Action completed" half and the refusals paragraph's "failure toast … `errorMessage`" say
  // it); "(`{ field: 'email' }`)" beside "field-backed params" (23; the `{ field: … }` params of
  // the Reassign Lead, Add to Campaign and Add Line examples show the shape). The same ruling's
  // second half carries the rest. Arithmetic: the text adds 721 bytes, the cuts remove 124, so
  // the file is 12123 -> 12720 bytes -> 3180 tokens, zero headroom before, ceiling +149, the
  // measured remainder only, pinned AT the measurement. RE-MEASURED on the merge with main after
  // the #34770 row above landed first (this entry was written as 2808 -> 2957 over 11231 ->
  // 11828 bytes; the delta is the same +597 bytes, +149 tokens, and none of the five cuts falls
  // in the text that row moved in). Same ruling as the lines above (2026-10-27, tap A):
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068).
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(12720 / 4)
  // 3180 -> 3333 (#35097): a script action writes a sentence in the organization's language.
  // One H3 after the refusals paragraph: declare it under `texts`, ask for it with `ctx.text`, the
  // missing-translation and unreadable-setting answers, when an undeclared key is refused, and the
  // `texts.<key>.message` key beside the refusals key the paragraph above spells (that key stays:
  // the bundle's evals grade `_actions` and the with-skill arm reads this bundle only). PAID DOWN
  // FIRST by 53 bytes of restatement in this file, each of an example right below its sentence:
  // " as `${result.output.NAME}`" in the `onSuccess` sentence (27; the Convert Lead block's
  // `${result.output.opportunity_id}` shows the spelling) and "`{recordId}` placeholder; " in the
  // `newTabUrl` sentence (26; the Open PDF block's `newTabUrl: '/api/v1/invoice/{recordId}/pdf'`
  // shows it). Nothing else in the file restates another passage (see the 2777 -> 2808 note
  // above), so the same ruling's second half carries the rest. Arithmetic: the text adds 663
  // bytes, the cuts remove 53, so the file is 12720 -> 13330 bytes -> 3333 tokens, zero headroom
  // before, ceiling +153, the measured remainder only, pinned AT the measurement. Same ruling
  // (2026-10-27, tap A): 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B).
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(13330 / 4)
  // 3333 -> 3711 (#34648, #34268): two bullets in the feedback list. `resultDialog`: its keys,
  // the `fields` row, the six formats, `table` with its required `columns`, and that a `text` or
  // `code-list` cell has no copy control while `secret` / `qrcode` keep theirs. The
  // `execution: 'aggregate'` bulk handler: it resolves `{ succeeded, failed }` and does not throw,
  // and how the console counts ids against `_selectedIds`. PAID DOWN FIRST by 28 bytes of
  // restatement in this file: "`{ path, label?, format? }` " on the `preflight` bullet (the
  // `resultDialog` bullet right below it now spells that row). Arithmetic: the text adds 1541
  // bytes, the cut removes 28, so the file is 13330 -> 14843 bytes -> 3711 tokens, zero headroom
  // before, ceiling +378, the measured remainder only, pinned AT the measurement. Same ruling
  // (2026-10-27, tap A): 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B).
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(14843 / 4)
  // 3711 -> 3880 (#36630): one section after the `locations` table, "Button Order
  // (`actionLayout`)": the object key's arms and parts, the limit of 3 pinned, which placements
  // each arm takes and where the `record` arm is drawn, the list page's `$import` / `$export` as
  // pinned-only built-ins, that `os validate` refuses a name the arm's scope does not place, and
  // that on an installed object only the paired `.custom` package's extension writes it. PAID
  // DOWN FIRST by 49 bytes of restatement in this file: " (`'Choose the new owner of
  // {{ record.name }}.'`)" beside `description` on the copy-holes bullet (the `helpText` bullet
  // right below it and the Reassign Lead block's `successMessage` show the `{{ record.name }}`
  // spelling). Nothing else in the file restates another passage (see the 2777 -> 2808 note
  // above), so the same ruling's second half carries the rest. Arithmetic: the text adds 726
  // bytes, the cut removes 49, so the file is 14842 -> 15519 bytes -> 3880 tokens, zero headroom
  // before, ceiling +169, the measured remainder only, pinned AT the measurement. Same ruling
  // (2026-10-27, tap A): 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B).
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(15519 / 4)
  // 3880 -> 3890 (objectstack#37762, from cloud#5080 item D): the `confirmText` bullet says it
  // gates no AI call and an `ai.exposed` action also sets `ai.requiresConfirmation: true` (three
  // door builds set `confirmText` alone and lost the confirm-gated check). PAID DOWN FIRST by 43
  // bytes of restatement: the intro's "A parameterized bulk mutation is `script`." (the bulk
  // bullet and the `crm_create_campaign` example show it). The text adds 84 bytes, the cut
  // removes 43: 15518 -> 15559 bytes -> 3890 tokens, headroom 0 before, ceiling +10, the
  // measured remainder only. Same ruling (2026-10-27, tap A): 「A:先削重复,余额按实测提高」
  // (ruling record 6513306068, letter B).
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(15559 / 4)
  // 3890 -> 3844: five checked examples drop their `locations` line (186 bytes), so each
  // compiles under both action location vocabularies; the row follows the measurement down.
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(15373 / 4)
  // 3844 -> 3918: the file teaches the protocol-19 action location vocabulary, which says what
  // an action acts on (`list`, `record`, and the narrow words `record_page`, `record_row`,
  // `record_related`, `record_section`). The location table's four page-part rows become four
  // rows in those words, one line under the table names what replaced each old word, the
  // `actionLayout` paragraph and the `defaultFromRow` sentence name the new words, and the five
  // checked examples declare a placement again (130 bytes; the 3890 -> 3844 note above is the
  // 186 they dropped). PAID DOWN FIRST by 62 bytes of restatement in this file: the opening
  // "Actions are user-triggered operations on an object or a view." (the paragraph under it
  // says how `objectName` binds an action to an object and how a view names one). Nothing else
  // in the file restates another passage, so the same ruling's second half carries the rest.
  // Arithmetic: the text adds 359 bytes, the cut removes 62, so the file is 15373 -> 15670
  // bytes -> 3918 tokens, headroom 0 before, ceiling +74, the measured remainder only, pinned
  // AT the measurement (28 above the 3890 the row held before the examples dropped their key).
  // Same ruling (2026-10-27, tap A): 「A:先削重复,余额按实测提高」 (ruling record 6513306068,
  // letter B).
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(15670 / 4)
  // 3918 -> 4062 (#39203): one bullet under "Visibility, Disable & Feedback" teaches the action
  // `notices` key: the named map and one spelled notice, the closed `severity` set, `title` /
  // `body` as plain I18nLabels with at least one, `visible` in the action's own shape and scope
  // (never the dialog's values), that it is display only, and that it is refused on an action
  // that opens no dialog. PAID DOWN FIRST by 20 bytes of restatement in this file: the second
  // " (Declared refusals)" pointer closing the "Refusing by code" paragraph (the same paragraph
  // names that section four lines up). Nothing else in the file restates another passage (see
  // the notes above), so the same ruling's second half carries the rest. Arithmetic: the file
  // was 15669 bytes; the text adds 598, the cut removes 20, so it is 16247 bytes -> 4062 tokens,
  // headroom 0 before, ceiling +144, the measured remainder only, pinned AT the measurement.
  // Same ruling (2026-10-27, tap A): 「A:先削重复,余额按实测提高」 (ruling record 6513306068,
  // letter B).
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(16247 / 4)
  // 4062 -> 4071: the selection bullet shows one `BulkActionResult` as the contract spells it,
  // `{ succeeded: [ids], failed: [{ id, message }] }`, both lists, the reason as `message` and
  // not `error`. The bullet named the type and showed no entry, and answers written from it put
  // the reason under `error` or pushed objects into `succeeded` (eval views 23: 0 of 3 with the
  // skill, 3 of 3 after). PAID DOWN FIRST in this file: "under the built-in key"
  // becomes "as the built-in", the "one list" example folds into "both lists", the "(as in
  // hooks, objectstack-data)" pointer after the organization read goes, and "the current
  // record" becomes "the record". 16247 -> 16284 bytes (+37) -> 4071 tokens, zero headroom,
  // the row moves +9, pinned AT the measurement. Raise path, for a remainder of at most 10 tokens: the standing note
  // 7216253348 on the ratchet card, the maintainer's words of 2026-11-27 05:20Z, verbatim and
  // untranslated: 「后续遇到这种问题，能适当放宽token 的限制」.
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(16284 / 4)
  // 4071 -> 4172 (PR #39773, maintainer ruling 2026-12-07 19:58Z 「你接手吧，我同意。」 on the
  // security seat's suggestion): the `ctx` section says a record id in an action's own params is
  // input, read as the caller only for `recordId` / `_selectedIds`, so the body reads that row
  // and refuses unless the app's rule for that object lets `ctx.user` use it. The page's own
  // examples now follow it: `crm_create_campaign` reads the campaign and refuses one the caller
  // does not own (a declared `NOT_OWNER` refusal), `crm_add_invoice_line` refuses an inactive
  // product, and `crm_convert_lead` keeps the `is_converted` guard and `successMessage` its eval
  // (views 3) is accepted against. PAID DOWN FIRST in this file: "server-side", "target" and
  // "scoped" in the `ctx` sentence, the `errorMessage` line of the reassign example (the
  // bullet above still teaches it), the `timeoutMs` line and `status` value of the campaign
  // example (`timeoutMs` is taught in objectstack-data, references/data-hooks.md), and
  // connecting words in the new-tab warning and the closing note on lines written past the
  // action. Nothing else in the file restates another passage (see the notes above).
  // Arithmetic: 16282 bytes on main; net of the cuts the file is 16688 bytes (+406) -> 4172
  // tokens, headroom 0 before, ceiling +101, the measured remainder only, pinned AT the
  // measurement. Ruling (2026-10-27, tap A): 「A:先削重复,余额按实测提高」
  // (ruling record 6513306068, letter B).
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(16688 / 4)
  // 4172 -> 4200 (#39632): the `resultDialog` bullet teaches the `datetime` format. PAID DOWN FIRST
  // in this file: restating words in that bullet ("that shows", "one row/cell", "every format but",
  // "draws the value with", "keeps its own"). 16688 -> 16800 bytes, ceiling +28, the measured
  // remainder only, pinned AT the measurement. Ruling 「A:先削重复,余额按实测提高」 (record 6513306068, letter B).
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(16800 / 4)
  // 4200 -> 4263 (#38892): the selection arm's menu, the list page's two-row threshold and the
  // `aggregate` refusal at `selection`. PAID DOWN FIRST: the `selection` table row's "once per
  // ticked row" (the selection bullet says it). 16800 -> 17050 bytes, ceiling +63, the measured
  // remainder only, pinned AT the measurement. Same ruling, record 6513306068, letter B.
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(17050 / 4)
  // 4263 -> 4296 (#41142): the sentence over the Examples says what `onSuccess.navigate` reads as
  // `${result.*}` after each executor: an `api` call's response (`${result.id}` after a data
  // create), a `script`'s return, a flow's `isOutput` variable. It named the flow read only, so a
  // "create and open" button had its binding guessed. PAID DOWN FIRST: the old sentence's "its URL
  // template reads" folds into the new one's subject; nothing else in the file states the read. 17050 -> 17182 bytes (+132), ceiling +33, the measured remainder only, pinned AT the
  // measurement. Same ruling, record 6513306068, letter B.
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(17182 / 4)
  // 4296 -> 4470 (#41168): a bullet teaches `outcomeSeverity` beside `outcomeMessages`, which
  // the file named only in passing: the toast's sentence and tone per handler outcome, the four
  // tones, the undeclared default (`success`), the refusal of any other value or of an entry
  // naming no `outcomeMessages` entry, and that the tone is style only. Its example is the
  // webhook Send Test action's three outcomes. PAID DOWN FIRST in this file: the `resultDialog`
  // bullet's "`outcomeMessages` is refused beside it" and the copy-holes bullet's
  // `resent: 'Invitation resent to {{ result.email }}'` example, both now said once by the new
  // bullet (the refusal for both keys, the `{{ result.* }}` hole in its own example). Nothing
  // else in the file states an outcome. 17182 -> 17880 bytes (+698), ceiling +174, the measured
  // remainder only, pinned AT the measurement. Ruling (2026-10-27, tap A):
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B).
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(17880 / 4)
  // 4470 -> 4530 (#43030, row 4 of a scenario-round list): § Action Parameter Patterns says
  // what a field-backed param costs a caller who may not read the borrowed field, or any field
  // the declaration names outside its labels and messages: the action is not shown, and a run
  // answers the `404` of an unknown name ("has no declaration"); a caller who should run it is
  // granted the field. An author who met that 404 re-declared an action that was already
  // declared. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068, letter B). PAID DOWN FIRST, same file: the `notices` bullet's "(no dialog
  // opens)", which the `submitText` bullet above it says of the same condition. 17878 -> 18117
  // bytes (+239), the measured remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(18117 / 4)
  // 4530 -> 4563 (#46075; the ruling recorded in 8124265067 on that card orders the changed
  // sentence into this file): § Action Parameter Patterns says that handler code is not one of
  // the places where naming a field withholds an action from a caller who may not read it ("any
  // field the declaration names outside its labels, messages and handler code"), and why: it
  // runs as the system, so who may press the action is decided with `requiredPermissions`, and
  // the handler returns nothing of a field some callers may not read. PAID DOWN FIRST, same
  // file: the quoted error text `("has no declaration")`, which restated "the `404` of an
  // unknown name" beside it. Raise path the standing ruling 「A:先削重复,余额按实测提高」
  // (ruling record 6513306068, letter B). 18119 -> 18250 bytes (+131), the measured remainder,
  // pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(18250 / 4)
  // 4563 -> 4601 (#46362): the `resultDialog` bullet teaches `recordLink` on a field and a column, and
  // the `onSuccess.navigate` sentence names its second exception. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN FIRST, same file: the
  // `texts` rules that objectstack-data `references/data-hooks.md` § Declared texts states (now a
  // pointer), the third `outcomeMessages` example entry, and two clauses of the `$record` sentence that
  // `rules/field-types.md` § Lookup states. 18250 -> 18401 bytes, the measured remainder, pinned AT the
  // measurement.
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(18401 / 4)
  // 4601 -> 4601 (#47662): `handlerReads`, and when to write it. PAID BY DELETION, same file:
  // restatement in `disabledReason`, `submitText`, `helpText`, `texts` and the sentence it joins.
  // 18404 -> 18404 bytes.
  //   ceil($(wc -c < skills/objectstack-ui/rules/actions.md) / 4) == ceil(18404 / 4)
  ['skills/objectstack-ui/rules/actions.md', 4601],
  // 6090 -> 6252 (#19715, card item 4): a 5-line table of contents at the top,
  // anchors to the file's existing headings, nothing else changed. +162 tokens,
  // zero headroom to absorb any of it, ceiling +162. Maintainer ruling
  // 2026-09-22 on decision batch #213 item 1, verbatim and untranslated:
  // 「1 2 4 同意」.
  // 6252 -> 6239 (#26295): LOWERED. The `duration` measure (+66 tokens, the time between two
  // `datetime` fields of a record, which the escalation advice sent to a hook-kept number)
  // is paid in full by deleting 78 tokens of restatement — the example's four-line comment
  // that restated the Dataset-Bound Widgets section — so the file nets -12 and the ceiling
  // follows it down to the new measurement, the ratchet's ordinary direction.
  // 6239 -> 6221 (#26602): LOWERED. The metric-widget bullet teaches the measure's `polarity`,
  // paid inside the file; the ceiling follows the file down to the measurement (24881 bytes).
  // 6221 -> 6262 (#27994): the dataset currency comment teaches the two `fixed` refusals
  // #27991 added, each fix, and the two not-judged cases. PAID DOWN FIRST: the metric
  // example's `colorVariant` comment no longer restates that the measure's `format` /
  // `currency` drive the number (Widget `options` says it), and the measure example in the
  // currency comment shrinks to its `currency` key (the dataset above shows the shape).
  // The file is 25047 bytes -> 6262 tokens, zero headroom, ceiling +41, pinned AT the
  // measurement. Standing ruling (2026-10-27, tap A, verbatim and untranslated):
  // 「A:先削重复,余额按实测提高」; recognised path per ruling record 6513306068.
  // 6262 -> 6232 (#30824): RE-LOCK at the landed count. The multi-value breakdown bullet
  // adds a `formula` as a refused dimension and `groupBy` (a dataset dimension over one is
  // `DATASET_INVALID` at compile); paid by the `compareTo` paragraph's restated "no second
  // widget-side vocabulary" sentence and the `DatasetSchema` source pointer that
  // `references/_index.md` already carries; 24926 bytes -> 6232 tokens, zero headroom.
  // 6232 -> 6274 (#34770 part 1): RECEIVES two clauses from SKILL.md, no new teaching.
  // From § Common Pitfalls 2: an omitted widget `layout` auto-flows, and `position` is not
  // a widget key (the closed schema refuses it by name, which is why the rest of that
  // pitfall left the skill). From § Verify your work: a widget naming a `dataset` /
  // `dimensions` / `values` that resolves to nothing declared (an empty chart) fails
  // `os validate`. The file is 24928 -> 25094 bytes (+166) -> 6274 tokens, zero headroom
  // before, ceiling +42, pinned AT the measurement. Authority as the `rules/actions.md`
  // row above.
  //   ceil($(wc -c < skills/objectstack-ui/rules/dashboards.md) / 4) == ceil(25094 / 4)
  // 6273 -> 6330 (#44628, the stock work's lines for this file): a widget's `emptyState`
  // and where it is refused; a filter on a `formula` field, refused in every analytics
  // filter; decimals in brackets in a measure's `format`; a report's `hideZeroRows`. Raise
  // path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter
  // B). PAID DOWN FIRST, four restatements: the second `compareTo` example block (the KPI
  // example above it has a metric with `previousPeriod` and a line with `previousYear`,
  // and the bullets name the bar), the Computed-column answer's list of what is not a
  // dataset and the filter answer's reshaping parameter (both in the Level A table's right
  // column), and the Drilldown bullet's second pointer to `table` / `pivot`. The text adds
  // 1232 bytes and the cuts remove 1005: 25091 -> 25318 bytes, the measured remainder,
  // pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-ui/rules/dashboards.md) / 4) == ceil(25318 / 4)
  // 6330 -> 6314 (the report answers for a stock summary): opening, movement and closing as
  // three measures (`balance`), a sum with the opposite sign (`reverseSign`), and the total
  // that is left empty over units or currencies (`notAdded`); `balance` also enters the
  // Level A table. PAID IN FULL BY DELETIONS, each a restatement or what the schema or the
  // output says itself: the sentence before the Level A table and the iron rule's first
  // clause (both restate the table), two of three header actions in the KPI example (their
  // `actionType` spellings stay as a comment), the
  // third `compareTo` widget (after the dataset example) and the bullet on its buckets, the
  // widget `options` example (the table's `limit` row says it), the bucket-label table
  // folded into one line, the cube section's opening sentence, and the list of keys the
  // closed widget schema refuses by name. The text adds 1419 bytes and the cuts remove
  // 1481: 25318 -> 25256 bytes, so the row follows the measurement down.
  //   ceil($(wc -c < skills/objectstack-ui/rules/dashboards.md) / 4) == ceil(25256 / 4)
  // 6314 -> 6434 (#46489): § Report Configuration teaches a report's reader filters
  // (`userFilters.dimensions`). Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068, letter B). PAID DOWN FIRST, same section: the `exportOptions` sentence on `joined`
  // folds into the new one, and words of the `rows`, `order` and `seriesBy` sentences. 25256 -> 25736
  // bytes, the measured remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-ui/rules/dashboards.md) / 4) == ceil(25736 / 4)
  // 6434 -> 6516 (#46886): § Report Configuration teaches `hideSubtotals`, with an example. Raise path the
  // standing ruling 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068, letter B). PAID DOWN FIRST, same section:
  // the two sentences on what a `joined` report sets per block fold into one, which names the new key
  // too. The measured remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-ui/rules/dashboards.md) / 4) == ceil(26063 / 4)
  ['skills/objectstack-ui/rules/dashboards.md', 6516],
  // 3011 -> 3141 (#19715, card item 4): a 5-line table of contents at the top,
  // anchors to the file's existing headings, nothing else changed. +132 tokens,
  // of which the row's 2 tokens of headroom absorb 2; the CEILING moves 130.
  // Maintainer ruling 2026-09-22 on decision batch #213 item 1, verbatim and
  // untranslated: 「1 2 4 同意」.
  // 3141 -> 3129 (#26295): LOWERED. List-view `grouping.fields[]` and `orderBy` (+127 tokens;
  // grouping was untaught, 0 hits) are paid in full by deleting 131 tokens of restatement —
  // the paragraph restating the allowed-set table above it, and the related-record search
  // prescription that objectstack-data → Search Fields carries whole — so the file nets -4
  // and the ceiling follows it down to the new measurement.
  // 3129 -> 3451 (#31155, the objectstack-ui port of the cloud#3659 ruling-A split): one new
  // section beside the kanban config — "add a kanban / calendar / gallery / gantt view" is a
  // NEW `listViews` entry whose key encodes its kind, the default `list` untouched, a kind
  // changed in place only on an explicit ask; and the board grouped by a field added in the
  // same change opens with every existing record in the trailing `Uncategorized` lane, with
  // the three-part hand-over (and the SQL-datasource literal-`defaultValue` exception the
  // driver's ADD COLUMN DEFAULT makes true). PAID DOWN FIRST by genuine deletion in this
  // file: the kanban example's `// required on every list view` comment (the sentence above
  // it), the `userFilters` bullet's "Need named presets? Add a listViews entry" restating the
  // bullet before it, "the saved-views switcher already covers presets" (same bullet), the
  // search example's `searchableFields: []` comment restating the table row above it, the
  // narrowing sentence's "refuses the request" clause restating the ⛔ section below it, the
  // two Data Source code comments restating the blockquote under them, the `summary`
  // comment's "footer aggregation" restating the Column Features row. `main` base 12503
  // bytes -> 13802 -> 3451 tokens, pinned AT the measurement, zero headroom. Authority as the
  // SKILL.md row above: cloud#3659 letter A (6682024726) via record 6513306068, quoted
  // verbatim in the PR body.
  //   ceil($(wc -c < skills/objectstack-ui/rules/list-views.md) / 4) == ceil(13802 / 4)
  // 3451 -> 4448 (#34770 part 1): RECEIVES the form half of SKILL.md § View Types, moved
  // whole and no new teaching: `## Form Views` (the three-type table, the long-form
  // paragraph, the public-form row of the CRM blueprint as one sentence), `## Master-Detail
  // Forms (parent + child line items)` and `## Field Conditional Rules in Forms`, each
  // under its SKILL.md heading text; one table-of-contents line for them; and Common
  // Pitfalls 1 as one sentence under Column Features. This file already teaches the
  // `defineView` container the form views live in, so they did not need a file of their
  // own. The list half stays in SKILL.md under `### List Views`, the section the hosted
  // cloud serves by that heading. Dropped on the way, with a home: the "Read side" pointer
  // (the entry's routing table names Record Page). The file is 13776 -> 17790 bytes
  // (+4014) -> 4448 tokens, the row's 7 tokens of headroom absorbed, ceiling +997, pinned
  // AT the measurement. Authority as the `rules/actions.md` row above.
  //   ceil($(wc -c < skills/objectstack-ui/rules/list-views.md) / 4) == ceil(17790 / 4)
  // 4448 -> 4510 (#37406): one sentence under Column Features — a `select` badge is coloured
  // only when its option declares `color` (the nine palette families the renderer's
  // `BADGE_COLOR_MAP` keys, or a `#` hex), any other option renders neutral. Colour on a
  // select option was untaught in this skill (0 hits), so no text here restates it and
  // nothing was cut to fund it. Authority: the ruling of record on #36882 (record
  // 7178358629, maintainer verbatim 「A 全部去掉，没配就灰」), whose term (5) orders this
  // line into `skills/objectstack-ui`; it authorises its own measured delta and no more.
  // 17790 -> 18039 bytes (+249) -> 4510 tokens, ceiling +62, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-ui/rules/list-views.md) / 4) == ceil(18039 / 4)
  // 4510 -> 4509 (#37105, ADR-0159 card 4, the skill): `## Form Views` becomes `## Forms` and
  // teaches the `form` item: one checked `defineForm` example, the top-level body, the two
  // refusals an author meets, the `forms` translation family, and one sentence on a form
  // found inside a view. The container example loses its form member. PAID BY DELETION in
  // this file: `## Field Conditional Rules in Forms` folds into one clause of the Forms
  // paragraph, the third copy of the container scaffold (the `userActions: { search: false }`
  // example) becomes its one key inline, and Master-Detail item 1 drops the sentence
  // SKILL.md Trap 2 states word for word. 18039 -> 18035 bytes -> 4509 tokens; net shrink,
  // so the row follows the measurement down.
  //   ceil($(wc -c < skills/objectstack-ui/rules/list-views.md) / 4) == ceil(18035 / 4)
  // 4509 -> 4517: one bullet under the New and Edit paragraph of `## Forms` says a "stepped"
  // form is the object's field groups in order (on a `form` item, `type: 'wizard'`), before any
  // `kind: 'react'` wizard page. Nothing tied the request's word to the sections, and half the
  // answers to eval views 6 built a React wizard page. PAID DOWN FIRST in this
  // file: "Two providers:" above the two-line block that shows them, the "Rules:" lead-in, "and
  // it is the whole rule", "Both are **errors**" (now "Both fail `os validate`") and the
  // `cardFooter` comment the paragraph under the example restates. 18035 -> 18065 bytes (+30)
  // -> 4517 tokens, zero headroom, the row moves +8, pinned AT the measurement. Raise path, for a remainder of at most 10 tokens: the standing note
  // 7216253348 on the ratchet card, the maintainer's words of 2026-11-27 05:20Z, verbatim and
  // untranslated: 「后续遇到这种问题，能适当放宽token 的限制」.
  //   ceil($(wc -c < skills/objectstack-ui/rules/list-views.md) / 4) == ceil(18065 / 4)
  // 4517 -> 4569 (#44474): § Sorting says a single-value `select` / `radio` field sorts in its
  // declared option order, with unlisted and empty values last, and that a multi-value field
  // sorts by what it stores. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068, letter B). PAID DOWN FIRST: "(declare stages in pipeline order)" left §
  // Grouping; § Sorting says it once for both. CHECKED: the file was read whole; no other
  // sentence restates another of this file. 18066 -> 18273 bytes; the measured remainder, pinned
  // AT the measurement.
  //   ceil($(wc -c < skills/objectstack-ui/rules/list-views.md) / 4) == ceil(18273 / 4)
  // 4569 -> 4562 (#44628, the rest of the stock work's lines): LOWERED. § Filtering teaches a
  // rule that compares two stored fields of the record (`value: { $field: … }`). PAID IN FULL
  // inside the file, no raise: the table of the object's allowed search set and the sentence
  // on `searchable: false` (objectstack-data § Search Fields says both, and the file points
  // there), and the mirror for a related record's title (the same section, and trap 2 of the
  // data SKILL.md). 18273 -> 18247 bytes; pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-ui/rules/list-views.md) / 4) == ceil(18247 / 4)
  ['skills/objectstack-ui/rules/list-views.md', 4562],
  // 2273 -> 2196 (#27059): LOWERED. The Surface bullet points at `rules/record-page.md`,
  // says create / edit is a modal or the `editMode: 'page'` route, and the Overlay-width
  // bullet moved there whole (the `size` bucket, the deprecated pixel keys); the ceiling
  // follows the file down to the measurement (8784 bytes).
  // 2196 -> 2184 (#31155): LOWERED. The two Chinese fragments in the interface-page signal
  // list are English (the shipped skill text is English-only), and the bullet's repeated
  // objectui ADR-0055 citation (the section heading carries it) is gone; the ceiling follows
  // the file down to the measurement (8734 bytes).
  // 2184 -> 2564 (#34770 part 1): RECEIVES SKILL.md § App Navigation, no new teaching:
  // the `App.create` / `defineStack({ apps })` sentence, the one-App-per-package paragraph
  // whole, the Navigation Item Types table's Properties column as one keys-by-type
  // sentence (`label` and `icon` on every type but `separator`, as that column had it)
  // with the `componentRef` registry-key gloss (the type and purpose columns stay
  // in SKILL.md, where the Leg 2 binding reads them), the `requiresObject` /
  // `requiresService` callout, and the `AppContextSelector` bullet of § Date Macros. The
  // file is 8727 -> 10255 bytes (+1528) -> 2564 tokens, the row's 2 tokens of headroom
  // absorbed, ceiling +380, pinned AT the measurement. Authority as the `rules/actions.md`
  // row above.
  //   ceil($(wc -c < skills/objectstack-ui/rules/navigation.md) / 4) == ceil(10255 / 4)
  // 2559 -> 2556 (#37105): Record Presentation says `form` item where it said form view,
  // and its link follows the list-views heading that card renames to Forms. 10235 -> 10222
  // bytes -> 2556 tokens; the row follows the measurement down.
  //   ceil($(wc -c < skills/objectstack-ui/rules/navigation.md) / 4) == ceil(10222 / 4)
  ['skills/objectstack-ui/rules/navigation.md', 2556], // -3 to the measurement (was 2559)
  // 5501 -> 5692 (#19715, card item 4): a 5-line table of contents at the top,
  // anchors to the file's existing headings, nothing else changed. +191 tokens,
  // zero headroom to absorb any of it, ceiling +191. Maintainer ruling
  // 2026-09-22 on decision batch #213 item 1, verbatim and untranslated:
  // 「1 2 4 同意」.
  // 5692 -> 5669 (#27059): LOWERED. The `tabs`-slot sentence is a one-line pointer at
  // `rules/record-page.md`; the ceiling follows the file down to the measurement (22673 bytes).
  // 5669 -> 5661 (#34770 part 1): LOWERED. The variable-substitution note points at the
  // owner of the relative-date vocabulary (objectstack-query `rules/filters.md`) in place
  // of the SKILL.md § Date Macros anchor the router no longer has; the ceiling follows the
  // file down to the measurement (22644 bytes).
  // 5661 -> 5678 (card #40221): the `element:button` row names `onSuccess` on its action.
  // Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068,
  // letter B); PAID DOWN FIRST by the intro's and `record:highlights` row's Salesforce
  // restatements, ceiling at the measurement (22712 bytes).
  // 5677 -> 5674 (#44628, line 17): LOWERED. § Print pages teaches `imageSize: 'large'` on a
  // `record:details` section and `hideEmpty` on a read-only `record:line_items`. PAID IN FULL
  // inside the file, no raise, each cut keeping its other home: "the page's own blocks are the
  // document" ("an ordinary page", one phrase before it), the `flex` row's "workhorse" and the
  // aside on `page:card` (the bullet "Compose from generic styleable blocks"), "no
  // interactivity" on the `html` row (its "JS runs?" cell), `md:` variant classes and why a
  // hand-rolled overlay fails (the ban on Tailwind in `className`, § Styling), "using
  // `hsl(var(--token))` theme colors" (the sentence after its three examples), "travels inside
  // the package artifact" ("shipped as metadata"), and two words of the opening sentence.
  // 22708 -> 22696 bytes; pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-ui/rules/pages.md) / 4) == ceil(22696 / 4)
  ['skills/objectstack-ui/rules/pages.md', 5674],
  // objectstack-ui `rules/record-page.md` — the sixth rules file, ordered by card #27059
  // (record-page epic #26676 child 8, dispatched by ui seat 1 2026-11-01, with the seat's
  // ruling that the record page gets its own rules file rather than rows in the files
  // PR #28488 holds open). INITIAL measurement AT its landed count, on the same terms as
  // the #14296 rows above: zero headroom, the next token added here is paid for by
  // deleting one from this file. What it teaches, in order: the object's declarations
  // produce the page, the relationship flags shape the related column, a slotted page
  // overrides one of six slots (no `tabs`), `kind: 'full'` is the escape hatch, the
  // drawer unless the object declares `page`, and the reader's own choices are not
  // metadata. PAID DOWN FIRST by the 404 tokens the three rows above gave up (the tab
  // strip the record page no longer has, SKILL.md 307 + navigation.md 77 + pages.md 20, its
  // ceiling 23);
  // the card's binding budget is the package's hand-authored LINE count, +40 at most,
  // landed at +39 (1876 -> 1915), so the package nets +592 tokens, every one of them
  // teaching the surface `main` ships today and none of it restating a sibling file.
  //   ceil($(wc -c < skills/objectstack-ui/rules/record-page.md) / 4) == ceil(3981 / 4)
  // 996 -> 991 (#31155): LOWERED. The record page's second tab is named as the console
  // labels it (Activity) in place of the Chinese word, and step 5's "(one page at two
  // widths)" aside — step 1 already says layout follows the surface's width — is gone; the
  // ceiling follows the file down to the measurement (3961 bytes).
  // 991 -> 990: -1 to the measurement.
  // 990 -> 1244 (card #38680): step 1 teaches the two object keys that re-arrange the
  // standard record page, `pinOverview` and the object-level `fieldTabs` (what each does on
  // the desktop full page, the surfaces that do not read them, the object-extension refusal,
  // the four `fieldTabs` parse refusals and the form-level `FormSchema.fieldTabs` it is not),
  // and the one checked example declares both. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN FIRST, 81
  // bytes of restatement beside the 13 of step 1's false clause "never a key": step 1's "the
  // Console synthesizes it from the object alone" (the title and the step's own heading say it), step 2's "nothing changes"
  // (the default it introduces follows it), and step 4's second "is `kind: 'full'`" (its
  // heading says it). Arithmetic against `main`'s 3959 bytes (headroom 0): the file is
  // 3959 -> 4974 bytes, so the row moves +254, the measured remainder only. Pinned AT the
  // measurement.
  //   ceil($(wc -c < skills/objectstack-ui/rules/record-page.md) / 4) == ceil(4974 / 4)
  ['skills/objectstack-ui/rules/record-page.md', 1244],

  // ── 2026-09-22 the #19715 split — decision batch #213 item 1 ─────────────
  // The maintainer ruled the four over-500-line published SKILL.md files split
  // into routing + rules, every moved paragraph and code block landing
  // VERBATIM under that skill's `references/` with a one-line pointer left in
  // place; verbatim and untranslated: 「1 2 4 同意」 on item 1 「四个超长 SKILL.md 按 500 行切,整段示例与 platform 的运维尾段下沉 references/,零删内容;同卡顺手:data 的 description 压到约 700 字符、长参考文件加目录」.
  // Each row below is a NEW FILE holding text that moved out of its SKILL.md
  // (whose row is RE-LOCKED above), pinned AT its landed count — no headroom,
  // because a split that arrives with budget is a raise wearing a new path.
  // The package deltas are the pointer lines and the four new file titles only.
  // 1436 -> 1494 (card #31155, the objectstack-automation port of cloud's private
  // authoring rules): a wall-clock hour the request names is written as said
  // with its IANA `timezone` on the start node's `config.schedule`, never
  // converted to UTC by hand (a bare expression runs in UTC and records no
  // zone) — the schedule example and the time-relative cadence comment carry
  // one. Paid down first, one restatement cut: the `requires: ['automation',
  // 'triggers']` / always-on `job` sentence (SKILL.md § Prerequisite's table
  // says it), now a pointer. 5685 -> 5976 bytes (+291 net) -> ceil(5976 / 4)
  // = 1494; headroom was 14 tokens, so the ceiling moves +58, pinned AT the
  // measurement. Same authority as the SKILL.md row above: cloud#3659 letter A
  // (ruling comment 6682024726) orders the text in; the raise path is the
  // standing 2026-10-27 ruling (record 6513306068), quoted in the PR body.
  // 1494 -> 1543 (#34771): the time-relative section gains its start node as JSON
  // beside the TypeScript flow, whose `type` / `runAs` lines the hosted door replaces
  // and which therefore stay byte for byte, and its window filter becomes JSON
  // (#34691 S3 = A). Raise path: ruling record 6513306068, letter B, 「A:先削重复,余额按实测提高」. Paid down first: two clauses restating the
  // paragraph and the block above them (the daily sweep never missing a threshold;
  // each bound being a CEL envelope). 5957 -> 6170 bytes; the row moves +49, the
  // measured remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-automation/references/examples-flows.md) / 4) == ceil(6170 / 4)
  // 1543 -> 6551 (#34770): RECEIVES what the router split moved out of SKILL.md, no new
  // teaching: the CEL-envelope note, `## Flow Types`, `## A flow an installed package ships`,
  // `## Flow Node Types` (the Control Flow table whole; of the External Integration rows only
  // what the entry's rows no longer say), the remainder of § notify, § Failure routing & runAs,
  // § Filter operands and § Valid-but-silently-wrong under `… — the rest` headings, `## Flow
  // Variables`, `## Triggers — Event-Driven Automation` (the prerequisite table whole; the
  // trigger-type table as one sentence) and `## Assignment rules`. The two existing examples sit
  // under a new `## Long examples`, byte-identical, the hosted-served `### Time-relative
  // triggers — scheduled per-record date sweep` among them. PAID DOWN FIRST: each moved section
  // was cut to the complement of its SKILL.md section before it landed, so nothing is stated
  // twice (the full-section copies measured 29784 bytes). The file is 6170 -> 26203 bytes
  // (+20033) -> 6551 tokens, zero headroom before, ceiling +5008, pinned AT the measurement; the
  // three objectstack-automation files this change touches are 3899 bytes larger together (44755
  // -> 48654), the cost of the entry's first checks and routing table and of what ruling record
  // 7168461386 orders back into the entry.
  // Authority: the ruling of record that orders the entry file down to router size, decision
  // record 6943107981 S3 = A (this header: a ruling of record that orders text into a file
  // authorises its own measured delta), and the maintainer's ruling of 2026-11-24 on the seven
  // receiving rows of this change (ruling record 7128031203, fork 4 = A): a ceiling raised
  // because text MOVED between files is accepted when each raised row equals the measured bytes
  // moved in, with zero headroom, and the sum of ceilings does not rise. Both hold here: every
  // row is pinned AT its measurement, and the nine rows this change moves sum to 34386,
  // under the 34426 before it, the +430 ruling record 7168461386 orders into the
  // objectstack-automation entry set aside. Beside the standing 2026-10-27 ruling 「A:先削重复,余额按实测提高」 (record 6513306068);
  // as the objectstack-ui rows of part 1.
  //   ceil($(wc -c < skills/objectstack-automation/references/examples-flows.md) / 4) == ceil(26203 / 4)
  // 6551 -> 6409 (#34770, ruling record 7168461386, letter A): LOWERED. What the ruling moves
  // back into SKILL.md leaves this file where it stood here in the same words: the option-label
  // sentence of `## notify — the rest`, `## Flow Variables`, and the refusal clause of the
  // value-slot item, which keeps the CEL spellings a refused token is given and shows them
  // without the token. 26203 -> 25633 bytes (-570) -> 6409 tokens, pinned AT the measurement.
  // Accounting for ruling record 7128031203, fork 4 = A, over this change: its rows other than
  // `skills/objectstack-automation/SKILL.md` sum 112 under their sum before the ruling (this row
  // -142, `skills/objectstack-data/SKILL.md` +18, `rules/field-types.md` +12); that one row rises
  // 431 on ruling record 7168461386.
  //   ceil($(wc -c < skills/objectstack-automation/references/examples-flows.md) / 4) == ceil(25633 / 4)
  // 6409 -> 6433 (#34770, the merge of `main`): while the change was open `main` corrected
  // item 4 of the entry's § Valid-but-silently-wrong (a label in a start or edge `condition`, a
  // `filter` or `fields` is refused at publish where the options are inline; a filter for rows
  // still holding the label takes a CEL envelope operand). The detail of that item lives here
  // now, as item 3 of `## Value slots and the other silent traps — the rest`, so `main`'s
  // sentence replaces it here, verbatim: +96 bytes of text `main` had already landed in the
  // entry. 25633 -> 25729 bytes -> 6433 tokens, pinned AT the measurement.
  // Accounting for ruling record 7128031203, fork 4 = A, on this tree: the rows this change
  // moves, `skills/objectstack-automation/SKILL.md` set aside, sum 40 under their sum on the
  // `main` it merges (34386 against 34426); that one row is 430 over its router size on ruling
  // record 7168461386. `references/state-machines-and-approvals.md` keeps `main`'s row: its one
  // re-pointed reference is paid inside the file.
  //   ceil($(wc -c < skills/objectstack-automation/references/examples-flows.md) / 4) == ceil(25729 / 4)
  // 6433 -> 6627 (#34770, the entry is cut back to the router budget): RAISED by text that
  // MOVED in from `skills/objectstack-automation/SKILL.md`, which had no other home: the
  // notify `message` example with its formatter and the `sourceObject` / `sourceId` /
  // `actionUrl` example (`## notify — the rest`), "Route around the node with a `decision`; to
  // match an empty field, write the literal `null`" (`## Filter operands — the rest`), the
  // three doors that refuse a `{…}` token and the empty-field spelling (item 1 of `## Value
  // slots and the other silent traps — the rest`) and the `update_record` node that persists
  // a `script` node's `outputVariable` (item 2 there). Authority: ruling record 7128031203,
  // fork 4 = A, which covers later moves of the same kind: the row equals the measured bytes
  // moved in, with zero headroom, and the sum of ceilings does not rise (this row +194, the
  // entry's row -455). 25729 -> 26505 bytes (+776) -> 6627 tokens, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-automation/references/examples-flows.md) / 4) == ceil(26505 / 4)
  // 6627 -> 6665 (the three things a `script` step runs): RAISED on the recognised path,
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). Item 2 of `## Value slots
  // and the other silent traps — the rest` said that `config.function` is required; a step
  // runs one of `body`, `handler` and `function`, and the item now carries what the entry's
  // rule 3 has no room for under its 9 KB router target: the refusal of two or none, the two
  // capabilities a `body` may name, the `handler` form of a syncable package and where
  // `function` still fits. Deleted from this file as restatement: "A flow `function` does NOT
  // read/write the database." (rule 3 of the entry says pure compute, and item 2 keeps what a
  // function with `effect: 'writes'` reports). 26508 -> 26658 bytes (+150) -> 6665 tokens
  // (26508: this file after the action-button text of the same day, which did not move the row);
  // the row moves +38, the measured remainder only, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-automation/references/examples-flows.md) / 4) == ceil(26658 / 4)
  ['skills/objectstack-automation/references/examples-flows.md', 6665],
  // NEW FILE (card #27223): one recipe per integration archetype — OpenAPI with
  // a static key, remote MCP with a static header, plain REST, the vendor
  // callback, a hand-written document for a spec-less vendor — plus the two
  // "not yet" entries (OAuth, request signing) and the author / administrator
  // credential hand-off. Pinned AT its landed count, no headroom. Re-measured
  // in the same PR's contract-review patch round: recipe 1's `$ref` wording
  // widened from "no `$ref` into other files" to "dereference every `$ref`
  // offline, in-document ones included" (the loader skips a `$ref` parameter,
  // request body or response, so the derived schema silently loses it):
  // 8705 -> 8814 bytes, 2177 -> 2204.
  //   ceil($(wc -c < skills/objectstack-automation/references/integration-recipes.md) / 4) == ceil(8814 / 4)
  // 8814 -> 8942 (card #27982): the "Holds on every recipe" input bullet
  // re-teaches `connectorConfig.input` as an evaluated value-slot map, with a
  // record-field example and the not-yet-judged-at-`os validate` note, and
  // recipe 1's closing sentence teaches `providerConfig.include` (the `mcp`
  // allowlist meaning, a non-array or unknown entry fatal) instead of denying
  // the key. Paid down first, three restatements each with a surviving home:
  // recipe 1's comment "3.x only, … every `$ref` dereferenced offline" (the
  // same comment says "OpenAPI 3.x document"; the paragraph under the recipe
  // says to dereference every `$ref` offline), recipe 5's comment ", written
  // from the vendor's docs" (its heading says write the document by hand),
  // and the OAuth bullet's "four variants and" (the Holds `auth` bullet lists
  // them). Arithmetic: 8814 -> 8942 (+128 net) -> ceil(8942 / 4) = 2236;
  // headroom was 0 tokens, so the ceiling moves +32, pinned AT the
  // measurement. Maintainer ruling 2026-10-27 on the seat's decision card
  // 「skills 修复卡的教学和 eval 都撞 token 天花板,怎么付?」, tap A verbatim
  // and untranslated: 「A:先削重复,余额按实测提高」 — the standing path of
  // ruling record 6513306068 on #27847.
  //   ceil($(wc -c < skills/objectstack-automation/references/integration-recipes.md) / 4) == ceil(8942 / 4)
  // 8938 -> 10089 (card #28299; the file had shrunk 4 bytes under the row
  // since, headroom 1 token): the "Not yet" OAuth bullet becomes recipe 6 —
  // `oauth2` / `app-credential` are served on `rest`, `openapi` and `mcp` now
  // that the built-in providers ask the credential handle: the three `auth`
  // shapes, the per-organization connect (`POST …/connectors/:name/connection`,
  // the callback, status, revoke) and the kept `bearer`-ref warning. Paid down
  // first, two restatements each with a surviving home: recipe 3's agent
  // exposure example (its pointer to objectstack-ai § Actions as AI Tools
  // stays, and that skill teaches the shape), and recipe 5's "Each
  // `operationId` is a named action in the flow palette and to agents" (the
  // Holds bullet says actions come from the upstream's `operationId`s).
  // Arithmetic after the contract-review patch round (the vendor token
  // placements, the token lifecycle clause and the status triple restated
  // the connectors page and are gone; the Holds `auth` bullet points at
  // recipe 6; the delta round restored the three `vendor` values in the
  // app-credential comment): 8938 -> 9949 (+1011 net: -308 cut, +1319 added) ->
  // ceil(9949 / 4) = 2488; the ceiling moves +252, pinned AT the
  // measurement. Maintainer ruling 2026-10-27 on the seat's decision card
  // 「skills 修复卡的教学和 eval 都撞 token 天花板,怎么付?」, tap A verbatim
  // and untranslated: 「A:先削重复,余额按实测提高」 — the standing path of
  // ruling record 6513306068 on #27847.
  //   ceil($(wc -c < skills/objectstack-automation/references/integration-recipes.md) / 4) == ceil(9949 / 4)
  // 9926 -> 10377 (card #29255; the file had shrunk 23 bytes under the row
  // since, headroom 6 tokens): recipe 6 teaches `clientSource: 'installer'`
  // beside the declared client — when to use which, the administrator's
  // `{ clientId, clientSecret }` connect body against the status read's
  // `redirectUri`, and the connection's `client: { source, clientId,
  // hasSecret }` read — from content/docs/automation/connectors.mdx and the
  // merged connector-auth schema. Paid down first, two restatements each with
  // a surviving home: the authorization_code comment's "A user grants access
  // once" (the paragraph under the block says an administrator connects it,
  // once per organization), and "`client_credentials` and `app-credential`
  // dispatch once the ref is set." (the file's opening paragraph says an unset
  // ref leaves its instance degraded until set). The contract-review round
  // reworded the reconnect clause ("naming no client") and paid for it inside
  // the new text: the code comment's "each deployment's own client" restated
  // the when-to-use sentence below the block. Arithmetic: 9926 -> 10377
  // (+451 net: -100 cut, +551 added) -> ceil(10377 / 4) = 2595; the ceiling
  // moves +107, pinned AT the measurement. Maintainer ruling 2026-10-27 on the
  // seat's decision card 「skills 修复卡的教学和 eval 都撞 token 天花板,怎么付?」,
  // tap A verbatim and untranslated: 「A:先削重复,余额按实测提高」 — the
  // standing path of ruling record 6513306068 on #27847.
  //   ceil($(wc -c < skills/objectstack-automation/references/integration-recipes.md) / 4) == ceil(10377 / 4)
  // 2595 -> 3056 (#34770): RECEIVES, no new teaching, SKILL.md § Inbound webhook (`api`)
  // triggers whole (the section recipe 4 already leaned on; its pointer to the Signature bullet
  // now stays inside this file) and the platform-code list of § Integrations are declared, not
  // coded, as `## When the answer is platform code`. The file is 10379 -> 12222 bytes (+1843) -> 3056 tokens, zero headroom before, ceiling +461, pinned AT the
  // measurement. Authority as the `references/examples-objects.md` row.
  //   ceil($(wc -c < skills/objectstack-automation/references/integration-recipes.md) / 4) == ceil(12222 / 4)
  ['skills/objectstack-automation/references/integration-recipes.md', 3056],
  // 5569 -> 5587 (card #26298, audit #26184 row A2): the approval config table
  // gains `excludeSubmitter` (refused beside `onEmptyApprovers: 'auto_approve'`),
  // +105 tokens. Paid down first: Best Practices 1 and 4 restated the Branching
  // section's "Conditional step" and "Roll back on reject" / "Hard reject"
  // bullets and were deleted (~73 tokens). Landed 5555 -> 5587: +32 net, 14
  // absorbed by headroom, ceiling +18. Same maintainer ruling as the SKILL.md
  // row above (2026-10-27, verbatim and untranslated): 「A:先削重复,余额按实测提高」.
  // 5587 -> 5730 (card #26362): one short section, "Reading the lock" — the
  // record-anchored approval lock read every reader may ask (the route, the
  // SDK call, `locked` alone with request content behind
  // `approvalsVisibleToReaders`, an unreadable record answered as a missing
  // one), +782 bytes. Paid down first, two genuine restatements of the
  // Send-back section cut to pointers: the config table's `maxRevisions` row
  // (-76 bytes) and the Branching section's send-back bullet (-134 bytes).
  // 22346 -> 22918 bytes (+572 net) -> ceil(22918 / 4) = 5730; headroom was 2
  // bytes, 0 tokens, so the ceiling moves +143, pinned AT the measurement.
  // Same maintainer ruling as the SKILL.md row above (2026-10-27, verbatim and
  // untranslated): 「A:先削重复,余额按实测提高」.
  // 5730 -> 5838 (card #31155, the objectstack-automation port of cloud's private
  // authoring rules): Approval Best Practices gains item 4 — a flow reacting
  // to the mirrored `approvalStatusField` runs as the person who acted and
  // stays `runAs: 'user'`; only the SLA auto-decision and the dead-run release
  // carry no user, so a flow that must react to those declares
  // `runAs: 'system'` (the approval service's attributed mirror write on
  // `main`, which corrects the hosted corpus's blanket "declare system").
  // Paid down first: the discount-approval example's four-line trigger comment
  // (a restatement of SKILL.md § Trigger Configuration) is one pointer line;
  // the three Chinese glosses left the file — the shipped skill text is
  // English-only (the approver's review on #31223); and the three legacy
  // "(the old …)" glosses in § Branching, side-effects & rejection, naming
  // approval-process keys that have no author since ADR-0019, are gone. Two
  // one-word corrections ride along: the mirrored statuses list `returned`
  // (send-back writes it), and the dynamic-approval example's condition reads
  // `record.status`. Base is `main`'s 22908 — #31322 had added 24 bytes to
  // this file (`record.amount != null && `) under the first pin, which CI
  // measured on the merge result as 5844 against a 5838 row. 22908 -> 23299
  // bytes (+391 net) -> ceil(23299 / 4) = 5825; headroom was 3 tokens, so the
  // ceiling moves +95, pinned AT the measurement. Same authority as the
  // SKILL.md row above: cloud#3659 letter A (ruling comment 6682024726) orders
  // the text in; the raise path is the standing 2026-10-27 ruling (record
  // 6513306068), quoted in the PR body.
  // 5825 -> 5916 (card #31853, the ADR-0150 D3 skills follow-up of #31790):
  // the Approver Types `queue` row points to a new paragraph — a packaged
  // flow's `queue` approver resolves from the package whose flow body runs,
  // and a refusal (`outside-closure` / `ambiguous-in-closure`) leaves the node
  // unopened with `APPROVER_DIRECTORY_UNREADABLE`, `retryable: false`; a
  // deployment-authored flow or `.custom` override reads environment-wide.
  // Same raise path (ruling record 6513306068, letter B, 「A:先削重复,余额按实测提高」).
  // PAID DOWN FIRST — four restatements cut, each keeping its other home
  // (listed in the PR body). Arithmetic against `main`'s 23237 bytes (headroom
  // 15 tokens): the text adds 690, the cuts remove 266, so the LANDED text is
  // 23661 bytes -> ceil(23661 / 4) = 5916; the ceiling moves +91, the measured
  // remainder only. Pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-automation/references/state-machines-and-approvals.md) / 4) == ceil(23661 / 4)
  // 5916 -> 5936 (#34771): `### Approvals (Flow Nodes)` gives its flow as JSON, with
  // the block's comments as three list items above it (#34691 S3 = A). Raise path:
  // ruling record 6513306068, letter B, 「A:先削重复,余额按实测提高」. Paid down first: the import line, the `defineFlow` wrapper and the check
  // marker went with the TypeScript block. 23652 -> 23744 bytes; the row moves +20,
  // the measured remainder (main carried 3 of headroom), pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-automation/references/state-machines-and-approvals.md) / 4) == ceil(23744 / 4)
  // 5927 -> 6153 (card #40400 item 2, ADR-0019 amendment Execution item 4 "the words"): the
  // `Roll back on reject` bullet, which taught a `reject` back-edge for revision (that is send-back,
  // ADR-0044), becomes what a reject leaves on the record — the restore (`restorePriorValues`,
  // default on, #40399) and what stays the author's — plus the `requested_<field>` recipe the card
  // asks for, and the key's Node Config row. Raise path: ruling record 6513306068, letter B,
  // 「A:先削重复,余额按实测提高」. Paid down first: the send-back lint note no longer restates the
  // two refusals steps 1 and 2 above it explain, and Best Practice 3 no longer restates the
  // `approve` / `reject` downstream-node bullet. 23705 -> 24610 bytes; main carried 3 bytes of
  // headroom, the row moves +226, the measured remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-automation/references/state-machines-and-approvals.md) / 4) == ceil(24610 / 4)
  // 6153 -> 6241 (the same card, the contract review's S1 and nits on #41093): the requested-value
  // recipe holds on a flow with a `revise` edge (the start condition also excludes the `returned`
  // status; a `get_record` reads the live value before the copy), the restore bullet names the
  // revise-window fields and `not_landed`, and who the approve branch writes as is completed. Same
  // raise path, ruling record 6513306068, letter B. 24610 -> 24961 bytes, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-automation/references/state-machines-and-approvals.md) / 4) == ceil(24961 / 4)
  // 6241 -> 6275 (the same card, the delta review's S2 and N7): the recipe states its start condition as
  // a change of the requested field, so the status mirror's own writes and the approve branch's clear
  // start no run, and says the status field must declare `returned`. Same raise path, ruling record
  // 6513306068, letter B. 24961 -> 25098 bytes, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-automation/references/state-machines-and-approvals.md) / 4) == ceil(25098 / 4)
  // 6275 -> 6314 (#41116): the main approval example starts on a change of `amount`, so the status
  // mirror's own writes open no second request (a real-engine run opened one on approve and on reject
  // under the old condition), and a list item says why. Raise path: ruling record 6513306068, letter B,
  // 「A:先削重复,余额按实测提高」. Paid down first: the recipe's "the mirror's writes" clause, which the
  // new list item now says once. 25098 -> 25254 bytes, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-automation/references/state-machines-and-approvals.md) / 4) == ceil(25254 / 4)
  // 6314 -> 6357 (#41084): the restore bullet says what the reject or recall answer's `restore`
  // reads (its four `status` values, `refusal`, absent where nothing is restored, the key off
  // included), per the `ApprovalRestoreOutcome` docblock merged in #41079. Raise path: ruling record
  // 6513306068, letter B, 「A:先削重复,余额按实测提高」. Paid down first: the refusal sentence now
  // rides the `refused` value instead of standing alone. (This step also cut "the answer's `restore`
  // name each", which restated nothing; the contract review's S1 put it back, see 6398 -> 6436.)
  // 25254 -> 25426 bytes, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-automation/references/state-machines-and-approvals.md) / 4) == ceil(25426 / 4)
  // 6357 -> 6398 (#38961, ADR-0162 D9): § Reading the lock points a page at the data layer's lock
  // read (`client.data.getRecordLock` / `getRecordLocks`, the record page's `dataLock` part), which
  // answers a closed state and an approval alike, and keeps the approvals read as the pending-request
  // answer that calls a closed record unlocked. Raise path: ruling record 6513306068, letter B,
  // 「A:先削重复,余额按实测提高」. Withdrawn as superseded, not as restatement: the approvals read's
  // REST path and envelope, and "the same judgement the lock hook applies". (This step also cut the
  // `approvalsVisibleToReaders` clause, which restated nothing; S2 put it back, see 6398 -> 6436.)
  // 25426 -> 25591 bytes, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-automation/references/state-machines-and-approvals.md) / 4) == ceil(25591 / 4)
  // 6398 -> 6436 (#41116/#41084/#38961, os-tesla's contract review 7664115233 S1, S2, N1, N4): the
  // restore bullet again says the answer's `restored` and `skipped` name each field, and that
  // `restored` means some field went back; § Reading the lock again teaches
  // `enable.approvalsVisibleToReaders`, the pack's only mention of the key; "on each decision".
  // Neither restored clause restates anything, so this step pays nothing down: same raise path,
  // ruling record 6513306068, letter B, 「A:先削重复,余额按实测提高」, the measured remainder only.
  // 25591 -> 25743 bytes, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-automation/references/state-machines-and-approvals.md) / 4) == ceil(25743 / 4)
  // 6436 -> 6445 (the same fold, os-tesla's delta review 7664411306 and L1-a's nit): `restored` is
  // glossed as the `ApprovalRestoreOutcome` docblock does ("a field holds its value from before the
  // triggering save"), and the restore bullet is re-flowed to 76 columns. Nothing paid down: same
  // raise path, ruling record 6513306068, letter B, 「A:先削重复,余额按实测提高」, the measured
  // remainder only. 25743 -> 25780 bytes, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-automation/references/state-machines-and-approvals.md) / 4) == ceil(25780 / 4)
  ['skills/objectstack-automation/references/state-machines-and-approvals.md', 6445],
  // 1779 -> 1769 (#26297): RE-LOCK at the landed count after a net cut — two
  // stale `{ type: 'lookup', reference: 'user' }` fields (an object that does
  // not exist) became `type: 'user'`; -10 tokens, the row follows the
  // measurement down, zero headroom.
  // 1756 -> 1728: RE-LOCK at the landed count after two net cuts — the Field
  // Groups section now names a group's `visibleWhen` and `requiresFeature`
  // (lowered into `visibleWhen` at parse, unknown flag refused, AND-composed
  // after an authored predicate) with the `sys_organization` example, paid by
  // deleting restatement in the same file (-5), on top of the hook-example
  // rename that dropped its intro line (-14) and left headroom, then the
  // review's module pointer paid by the custom-Page aside (the ui skill's
  // rule); the row follows the measurement down, zero headroom.
  // 1728 -> 3585 (#34770): RECEIVES what the router split moved out of SKILL.md, no new
  // teaching: `## Object keys` (of the optional-properties table the rows the entry's Object
  // Definition no longer carries: `color`, `highlightFields`, `nameField`, `ownership`; of the
  // `enable` table `fieldHistory`, `trackHistory`, `apiMethods`, `feeds`, `activities`,
  // `aiReadable`), `## Search Fields (searchableFields)` and `## Object Extension Model`
  // (`place` and the paired `.custom` package's arrangement among it), each whole but for the
  // one sentence the entry's trap 2 and trap 3 now state. Not carried over, each a row the
  // contract `data/object.zod.ts` states and the section now points at: `label`, `datasource`,
  // `displayNameField`, `enable`, `fieldGroups`, `lifecycle`, `searchable`, `apiEnabled`,
  // `files`, `clone`; and `titleFormat`, which a save and `os validate` refuse by name. The file
  // is 6892 -> 14338 bytes (+7446) -> 3585 tokens, the row's 5 tokens of headroom absorbed,
  // ceiling +1857, pinned AT the measurement; the six objectstack-data files this change touches
  // are 2344 bytes smaller together (92992 -> 90648).
  // Authority: the ruling of record that orders the entry file down to router size, decision
  // record 6943107981 S3 = A (this header: a ruling of record that orders text into a file
  // authorises its own measured delta), and the maintainer's ruling of 2026-11-24 on the seven
  // receiving rows of this change (ruling record 7128031203, fork 4 = A): a ceiling raised
  // because text MOVED between files is accepted when each raised row equals the measured bytes
  // moved in, with zero headroom, and the sum of ceilings does not rise. Both hold here: every
  // row is pinned AT its measurement, and the nine rows this change moves sum to 34386,
  // under the 34426 before it, the +430 ruling record 7168461386 orders into the
  // objectstack-automation entry set aside. Beside the standing 2026-10-27 ruling 「A:先削重复,余额按实测提高」 (record 6513306068);
  // as the objectstack-ui rows of part 1.
  //   ceil($(wc -c < skills/objectstack-data/references/examples-objects.md) / 4) == ceil(14338 / 4)
  // 3585 -> 3611 (#34770, the merge of `main`): while the change was open `main` rewrote the
  // entry's sentence on what the paired `.custom` extension alone writes (`actionLayout` beside
  // `fieldGroups` and `relatedLists`, and where an action's own `locations` and `order` go). That
  // sentence lives here now, in § Object Extension Model, so `main`'s words replace it here,
  // verbatim: +103 bytes of text `main` had already landed in the entry. 14338 -> 14441 bytes ->
  // 3611 tokens, pinned AT the measurement; authority as the block above.
  //   ceil($(wc -c < skills/objectstack-data/references/examples-objects.md) / 4) == ceil(14441 / 4)
  // 3611 -> 3623 (2026-12-09, #40526): the Quick-Start `sharingModel: 'private'` comment
  // says when `private` is right instead of `// required in practice` (per-role readers
  // then need a sharing rule or `readScope`, not a select policy). Raise path the
  // standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B);
  // the deletion is the replaced comment itself. 14441 -> 14490 bytes -> 3623 tokens,
  // pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/references/examples-objects.md) / 4) == ceil(14490 / 4)
  // 3623 -> 3714 (2026-12-11, #39693): § Object Extension Model teaches the stored
  // `picklist_extension` item of a base's paired `.custom` package: its body, the `__c`
  // suffix every value it adds carries, and the `400 VALIDATION_ERROR` an unsuffixed value
  // is refused with. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068, letter B); the deletion is the `protection` excerpt's comment on
  // `lock`, which the table under it states. Measured after the merge of `main`, whose own
  // change to this file left it at 14492 bytes: 14492 -> 14855 bytes -> 3714 tokens, pinned
  // AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/references/examples-objects.md) / 4) == ceil(14855 / 4)
  // 3714 -> 3747: § Object Extension Model says `os validate` / `os build` accept a child list
  // on another app package's object only in one artifact (`composeStacks` under
  // `manifest: 'preserve'`), not through `dependencies`; the `place` example above it showed
  // that shape and named no route that builds. The two doors are named because the sentence
  // is about the project build: the publish doors do not judge a lookup. Raise path the
  // standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID
  // DOWN FIRST, same section: "The suffix is reserved to the pair, so", which the refusal it
  // introduced states. Measured after the merge of `main`, whose own change to this file
  // left it at 14855 bytes: 14855 -> 14987 bytes -> 3747 tokens, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/references/examples-objects.md) / 4) == ceil(14987 / 4)
  // 3747 -> 3823: § Object Extension Model names the kernel-object exception: an
  // `object_extension` item of any package, a pair included, whose target a package of scope
  // `system` or `cloud` owns (`sys_user`, not `sys_task`) is refused `400 VALIDATION_ERROR` at
  // `extend` on save, publish, restore and a pair's install (which `os validate` / `os build` do
  // not foresee), with the route the refusal prescribes. The section
  // ended on Studio's **Add field** writing that item, with no exception. Raise path the
  // standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID
  // DOWN FIRST, same file, § Metadata Protection: its opening line ("Package authors can lock
  // shipped metadata against edits / deletes.", which the `lock` table's Edit and Delete columns
  // state) and the words of its closing "Default to **no** `protection` block for
  // tenant-authored metadata." that the table's `none` (default) row states. The guidance the
  // table does not state is kept, as one sentence: the block is for a code package's source,
  // and tenant-authored metadata leaves it off. 14987 -> 15290 bytes -> 3823 tokens, pinned AT
  // the measurement.
  //   ceil($(wc -c < skills/objectstack-data/references/examples-objects.md) / 4) == ceil(15290 / 4)
  // 3823 -> 3837: the `apiMethods` row of § Object Capabilities says what leaving `bulk` out
  // costs (no atomic parent-and-lines save, no related-tab Add) and points at
  // `rules/relationships.md`, where both are taught; the row listed the primitives with no
  // consequence. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068, letter B). PAID DOWN FIRST, same file: the "Record-title field:" lead of the
  // `nameField` row, which the rest of its sentence states, and the Quick-Start template's
  // `feeds: true` / `activities: true`, the defaults the § Object Capabilities table states.
  // 15290 -> 15345 bytes -> 3837 tokens, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/references/examples-objects.md) / 4) == ceil(15345 / 4)
  // 3837 -> 3820: the search paragraph no longer says that `fields` / `sort` / `filters`
  // resolve a dotted path. 15348 -> 15278 bytes; LOWERED to the measurement.
  //   ceil($(wc -c < skills/objectstack-data/references/examples-objects.md) / 4) == ceil(15278 / 4)
  // 3820 -> 3832 (#44503): the `ownership` row names the three values without an `owner_id`
  // and the sharing model refused with them. PAID DOWN FIRST: "a different axis from `sharingModel`",
  // a correction rather than a restatement: it read as if the two could be combined freely. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068, letter B). 15328 bytes -> 3832 tokens, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/references/examples-objects.md) / 4) == ceil(15328 / 4)
  ['skills/objectstack-data/references/examples-objects.md', 3832],
  // 970 -> 934: one row for `relationship/inline-edit-needs-bulk`, and the closing "target a
  // lint-clean model" paragraph cut — it restated the table's rows one by one. 3829 -> 3735
  // bytes -> ceil(3735 / 4) = 934; the row follows the measurement down, zero headroom.
  // 934 -> 1028: one row for `flow-decider-write-ungranted`, the flow twin of the
  // `action-caller-write-ungranted` row above it, which the table lacked: an approval flow
  // running `runAs: 'user'` whose step writes what the person it runs as may not write, the
  // two remedies, and the `os explain` pointer (+509 bytes). Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN FIRST, same
  // file (-132 bytes): the note under the table said three times that `code` satisfies
  // `object/missing-name-field`, which that rule's row states by listing `code`; it says so
  // once now, by the rule's id in place of the "R9" label no row carries, and its two
  // "asks ..." framings are gone. What only the note holds is kept: title derivation reads
  // the list without `code`, the tier that then derives the title, the `Record #<id>` floor,
  // and `nameField`. 3735 -> 4112 bytes -> 1028 tokens, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/references/lint-rules.md) / 4) == ceil(4112 / 4)
  ['skills/objectstack-data/references/lint-rules.md', 1028],
  // 1299 -> 1566 (#26297): the `columns` dataset key and `applyOn: 'create'`
  // — a column a job or an admin owns after the first load is written on
  // create and left alone on every `upsert` replay; which modes it touches,
  // the refused key, the cross-link to the import door's `applyOn` — which
  // the option table lacked, so a replay reverted the app's own writes. +267
  // tokens at headroom 0, ceiling +267. No repeated passage to cut first
  // (measured: no sentence repeats). Maintainer ruling 2026-10-27 on the decision card 「skills 修复卡的教学和 eval 都撞 token 天
  // 花板,怎么付?」, tap A, verbatim and untranslated: 「A:先削重复,余额按实测提高」.
  // 1566 -> 1747 (#31155, card 1 of the cloud#3659 ruling-A split): one
  // paragraph under Seed best practices — a seed row passes the same field
  // validation as a user's insert, so a masked or placeholder value never
  // lands and the table loads short; `os validate` / `os build` refuse it
  // first, at the record's field; invent a well-formed fictional value,
  // never downgrade the field type. No repeated passage to cut first
  // (measured: the file said nothing about seed values). Arithmetic in bytes:
  // 6240 -> 6985 (+745) -> ceil(6985 / 4) = 1747; headroom was 6 tokens, so
  // the ceiling moves +181, pinned AT the measurement. Authorised by the ruling
  // of record that orders this text into the published skills:
  // objectstack-ai/cloud#3659, letter A, maintainer 「A」 (ruling comment
  // 6682024726); raise path the 2026-10-27 ruling 「A:先削重复,余额按实测提高」
  // (ruling record 6513306068).
  // 1747 -> 1746 (#34771): RE-LOCK at the landed count; the `defineSeed()` row of
  // `### Seed best practices` says it is the TypeScript form. 6985 -> 6984 bytes.
  // 1746 -> 1759 (#34798, #35070, #34277): the retired seed modes `insert` /
  // `replace` leave the mode table and best practices, replaced by their
  // conversion (a composite `externalId`, or `'id'`); the field table names
  // `locale`, `fallback` and `dependsOn`; array order is no longer taught as
  // load order — lookups order the load, and `dependsOn` covers a hook that
  // reads a seeded object no lookup links to. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN
  // FIRST — restatement cut in the same file: three best-practice rows that
  // restated the `externalId`, mode and `env` passages, the `upsert`
  // re-assert clause the mode table states, "no other mode updates a matched
  // row", and "Natural keys remain the portable default". Arithmetic in bytes:
  // 6984 -> 6570 after the cuts (-414); the teaching nets +466 -> 7036 ->
  // ceil(7036 / 4) = 1759; headroom was 0, so the ceiling moves +13, the
  // measured remainder only. Pinned AT the measurement.
  // 1759 -> 1812: `### externalId selection` says every record carries a value
  // for each `externalId` field and that a blank one is refused at load, and the
  // `externalId` row points at it. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN
  // FIRST — restatement cut in the same file: the `columns` row's shape literal
  // (its own section shows it), the one-row best-practices table (a sentence
  // now) and the second telling of what a refused seed value leaves behind.
  // Arithmetic in bytes: 7033 -> 6905 after the cuts (-128); the teaching nets
  // +340 -> 7245 -> ceil(7245 / 4) = 1812; headroom was 0, so the ceiling moves
  // +53, the measured remainder only. Pinned AT the measurement.
  // 1812 -> 1898: the note under the field table says a `seed` saved at runtime
  // names an object that exists or the save answers `422 INVALID_METADATA` at
  // `object`, and that a draft object is enough for a draft seed; the `object`
  // row points at it in place of "never write manually". Same raise path and
  // the same paydown as the step above (one PR, the cuts are its deletion):
  // 7245 -> 7590 bytes (+345) -> ceil(7590 / 4) = 1898; headroom was 0, so the
  // ceiling moves +86, the measured remainder only. Pinned AT the measurement.
  // 1895 -> 1931 (#44791): § Relationship references names the four reference types that take a
  // natural key, `tree` among them, and says a tree parent may come after its child (it said
  // `lookup` only). Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068,
  // letter B). PAID DOWN FIRST: the old sentence is replaced. CHECKED: the file was read whole;
  // no sentence restates another of this file. 7578 -> 7722 bytes; the measured remainder,
  // pinned AT the measurement.
  // 1931 -> 2192 (#44628, lines 14 and 15): a new last section, "A file that keeps arriving:
  // a named import mapping": one type-checked `defineMapping` example, where it is registered and
  // which request applies it, and one bullet each for `children`, `absentLines` and
  // `blankKeyFields`. No skill taught a named import mapping. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN FIRST: the Quick
  // start's second seed (its `env` is a row of the field table) and the `applyOn` example block
  // (its one new line, `columns: { status: { applyOn: 'create' } }`, moved into the sentence
  // above it). The section is 1438 bytes and the cuts take 393 net; 7722 -> 8767 bytes; the measured
  // remainder (+261), pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/references/seeds.md) / 4) == ceil(8767 / 4)
  // 2192 -> 2414 (#48307): a new section, "Rows the app needs", teaches the seed key `sample: false`: when
  // to set it, what a purge of the sample data does to every other set, and its three limits. Raise
  // path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID
  // DOWN FIRST, 132 bytes: in the field and mode tables the words that a later section or row
  // says again, the lead sentence of the paragraph on well-formed sample values, and in the
  // sentence on deleted rows a clause that was wrong for a package install.
  // 8766 -> 9655 bytes; the measured remainder, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-data/references/seeds.md) / 4) == ceil(9655 / 4)
  ['skills/objectstack-data/references/seeds.md', 2414], // was 2192 (#44628), 1931 before it
  // 1351 -> 1343: the body-pin values left the count (#31115, ruling B; see
  // BODY_PIN_REPIN); the file's count fell by the same 8, headroom unchanged.
  // 1340 -> 4389 (#34770): RECEIVES from SKILL.md, no new teaching: `### Strict Validation`,
  // `### Manifest`, `### Project Structure Conventions`, the template paragraph under
  // Scaffolding Command, `## Runtime Boot Sequence`, `### requires: in detail`, `### onEnable`,
  // `## Customizing an installed package`, `## Demo accounts` and `## App or platform`. PAID
  // DOWN FIRST: the manifest, `requires:` and demo-account sections arrive as the complement of
  // what the entry still states, and the template paragraph without its three counts. The file
  // is 5425 -> 17621 bytes (+12196; 5360 -> 17556 priced, the five body pins excluded) -> 4389
  // tokens, zero headroom before, ceiling +3049, pinned AT the measurement.
  // Authority: the decision record that orders the entry file down to router size (as the
  // `skills/objectstack-data/SKILL.md` row) and the maintainer's ruling of 2026-11-24 (ruling
  // record 7128031203, fork 4 = A), which names "later moves of the same kind": a ceiling
  // raised because text MOVED between files is accepted when each raised row equals the
  // measured bytes moved in, with zero headroom, and the sum of ceilings does not rise. Both
  // hold: the four objectstack-platform rows this change moves are each pinned AT their
  // measurement and sum to 13498, under the 14014 before it (-3908 entry, +3049 here, +630
  // `references/operations.md`, -287 `references/plugin-development.md`); the sum of all
  // ceilings goes 200510 -> 199994.
  //   ceil(($(wc -c < skills/objectstack-platform/references/bootstrap.md) - 65) / 4) == ceil(17556 / 4)
  // 4389 -> 4439 (2026-12-11, #39693): § Customizing an installed package names the four
  // body keys `PATCH /api/v1/packages/:id` reads and its `400 VALIDATION_ERROR` for any
  // other, and where a package's metadata is saved instead. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B); the deletion is the
  // array half of the Map Format example, which the Minimal Example above it shows.
  // 17586 -> 17783 bytes (17753 priced, the five body pin values excluded) -> 4439 tokens,
  // pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/references/bootstrap.md) - 30) / 4) == ceil(17753 / 4)
  // 4439 -> 4407 (#46190): LOWERED. § `requires:` in detail no longer lists `hierarchy-security` among
  // the tokens with no provider here: record sharing applies the depths.
  // Pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/references/bootstrap.md) - 30) / 4) == ceil(17627 / 4)
  // 4407 -> 4433 (#46485, syncable packages): `PATCH /api/v1/packages/:id` reads a fifth
  // body key, `syncable` (ADR-0171 D6), which the sentence naming the keys left out, so an
  // agent read it as refused; it now names the key, what `true` means and where the two
  // commands are taught. Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068, letter B); the text itself is ordered by the claim that widens the
  // card (8151956911). PAID DOWN FIRST: the Map Format example's comment
  // "Map format —", which its heading and the sentence above it say (-15 B). CHECKED: the file
  // was read whole; no other sentence restates another of this file. 17657 -> 17762 bytes
  // (+105 net: -15 cut, +120 added; 17732 priced, the five body pin values excluded), the
  // measured remainder, +26, pinned AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/references/bootstrap.md) - 30) / 4) == ceil(17732 / 4)
  // 4433 holds (#47621): the programmatic boot builds `SqlDriver` on SQLite `:memory:`, the starter
  // package.json lists no driver (one of its five body pins goes with the line) and the boot
  // tree names no database. 17762 -> 17754 bytes (17732 -> 17730 priced), still AT the measurement.
  //   ceil(($(wc -c < skills/objectstack-platform/references/bootstrap.md) - 24) / 4) == ceil(17730 / 4)
  ['skills/objectstack-platform/references/bootstrap.md', 4433],
  // 3108 -> 3287: `os deploy`, the managed-package dev loop — when to deploy
  // rather than publish a release, its entry points, how it picks the
  // environment, its flags, and how to read its exit 1 (refusal before any
  // write, the environment's build failure, the wait timeout). Paid first by
  // deleting restatement in the same file (the `os dev` row's platform-admin
  // sentence, homed in the Setup / Studio pitfall; the `os validate` row's
  // gate summary and the "Both run the same gates:" lead-in, homed in Verify
  // your work; the Docker row's list of the image's three variables, homed in
  // the image pitfall row); the remainder, +179 measured, raises the row,
  // pinned at the measurement. Maintainer ruling 2026-10-27 on the decision card 「skills 修复卡的教学和 eval 都撞 token 天
  // 花板,怎么付?」, tap A, verbatim and untranslated: 「A:先削重复,余额按实测提高」.
  // 3287 -> 3340: `os environments use-runtime` (a self-hosted runtime as the
  // deploy target: key tried first, `--no-verify`, kept in cloud.json across
  // cloud login/logout, `--forget` / `os environments switch` back to the
  // cloud), the self-hosted `os deploy` sequence and `--confirm-access-upgrade`,
  // `os package install`'s fallback with no `-u`, and `os mcp connect`. Paid
  // first by deleting restatement in the same file (-594 bytes): the `os dev`
  // row's "idempotent, never overwrites" clause (home: the same row, whose
  // "on an empty DB only" now reads "with no login yet", as `os dev` seeds); Verify your work's bare-`field` sentence (home: its
  // intro) and its `os lint` parenthesis (homes: the `os lint` row and the
  // rule of thumb); the Production port row's list of what a shifted port
  // breaks and "Don't rely on the 3000 default" (home: Production guidance);
  // Testing's "a full bootstrap is cheap" (home: its intro); and two rows that
  // misstated `os login` / `os register` (home: content/docs/deployment/cli.mdx
  // § Authentication). 13140 -> 13360 bytes (+220 net: -594 cut, +814 added)
  // -> ceil(13360 / 4) = 3340; headroom was 2 tokens, so the remainder, +53
  // measured, raises the row, pinned at the measurement. Same maintainer
  // ruling, verbatim and untranslated: 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068 on #27847).
  // 3340 -> 3375: the `os deploy` exit-1 paragraph is scoped to the cloud and
  // a `use-runtime` target's own paragraph follows: no cloud login, and its
  // exit 1 (a failed build; a dry run refused, unserved or ignored; an install
  // refusal with `--confirm-access-upgrade` / `--confirm-upgrade`; installed
  // but not loaded). Paid first by deleting restatement in the same file
  // (-262 bytes): the `os deploy` row's use-runtime tail (home: the new
  // paragraph, which carries each of its facts) and the Common ops pitfalls
  // row on a declared permission set that grants nobody anything (home:
  // objectstack-data rules/security.md § Assigning a permission set to a
  // user). 13360 -> 13500 bytes (+140 net: -262 cut, +402 added)
  // -> ceil(13500 / 4) = 3375; headroom was 0, so
  // the remainder, +35 measured, raises the row, pinned at the measurement.
  // Same maintainer ruling, verbatim and untranslated:
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068 on #27847).
  // 3375 -> 3394: the `use-runtime` paragraph's install refusal also names the
  // installation-wide uniques stop: rerun with `--confirm-global-uniques` when
  // those `unique` constraints are meant platform-wide, else set them
  // `unique: 'organization'`. Paid first by deleting restatement in the same
  // file (-67 bytes): the Logs bullet's `{ level: 'info', format: 'json' }`
  // example (home: references/plugin-development.md § ObjectKernel
  // Configuration) and the Metrics bullet's "(per-plugin startup durations)"
  // (home: the same file's § Health Monitoring, `Map<name, startup ms>`).
  // 13500 -> 13574 bytes (+74 net: -67 cut, +141 added) -> ceil(13574 / 4) =
  // 3394; headroom was 0, so the remainder, +19 measured, raises the row,
  // pinned at the measurement. Same maintainer ruling, verbatim and
  // untranslated: 「A:先削重复,余额按实测提高」 (ruling record 6513306068 on
  // #27847).
  // 3389 -> 4019 (#34770): RECEIVES from SKILL.md, no new teaching: `## Driver Selection
  // Guide` (the table whole; of the wiring section only what the entry's trap no longer says),
  // `## HTTP Layer (Hono)` (the two-package table whole, the remainder in three sentences, the
  // usage block cut) and the compile / alias paragraph above Verify your work. The file is
  // 13556 -> 16075 bytes (+2519) -> 4019 tokens, zero headroom before, ceiling +630, pinned AT
  // the measurement. Authority and the sum as the `references/bootstrap.md` row.
  //   ceil($(wc -c < skills/objectstack-platform/references/operations.md) / 4) == ceil(16075 / 4)
  // 4019 -> 4021 (#40329): RAISED by the enumeration row's own measured delta, +7 B for `form`
  // in the `os generate <kind>` row (the scaffold kind the CLI now ships); 16074 (measured; the
  // 16075 above was off by one) -> 16081 bytes, pinned AT the measurement. Nothing else in the
  // file is cut. Authority: ruling A on #32584 (record 6819475461), standing by 6840575378.
  //   ceil($(wc -c < skills/objectstack-platform/references/operations.md) / 4) == ceil(16081 / 4)
  // 4021 -> 4033 (#41179): the `os generate <kind>` row says the agent kind is retired and that an
  // agent is written by hand with `defineAgent` (ADR-0164), which eval 19 of this bundle now
  // asks for. 16081 -> 16129 bytes (+48 net: -19 cut, the `os build` comment in Verify your
  // work restating the artifact path the file names four more times; +67 added); headroom was 0,
  // so the remainder, +12 measured, raises the row, pinned AT the measurement. Maintainer
  // ruling, verbatim and untranslated: 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068 on #27847, letter B).
  //   ceil($(wc -c < skills/objectstack-platform/references/operations.md) / 4) == ceil(16129 / 4)
  // 4033 -> 4125 (#42208): a public-origin mismatch now fails the boot (#40836, PR #42200): the
  // port-sync list adds an approvals `publicBaseUrl` beside `OS_AUTH_URL`, and a pitfalls row
  // names the printed message, `PublicOriginRegistrationError`, the two settings and the fix,
  // which eval 25 of this bundle asks for. 16129 -> 16497 bytes (+368 net: -94 cut, the Setup /
  // Studio row's `usr_system` sentence restating "only to the first registered **human**" the
  // same row says (-72), and the Edge deployment row's "(**cloud / EE only**)" restating the
  // Turso driver row's note (-22); +462 added); headroom was 0, so the remainder, +92 measured,
  // raises the row, pinned
  // AT the measurement. Maintainer ruling, verbatim and untranslated: 「A:先削重复,余额按实测提高」
  // (ruling record 6513306068 on #27847, letter B).
  //   ceil($(wc -c < skills/objectstack-platform/references/operations.md) / 4) == ceil(16497 / 4)
  // 4125 -> 4704 (#46485, syncable packages): § Syncable packages teaches `os pull` and
  // `os push` (ADR-0171), which the skill did not name: when a package is one and what stays
  // in `src/`, the `syncable: true` mark that `defineStack` refuses, the file rules the two
  // commands hold (one definition per file, its export line, literal values only), the
  // working order and how the server is named, the conflict marks, which questions `--yes`
  // does not answer (ADR-0171 D4) and what exit 1 means. Without it an agent writes such a
  // package with constants and imports, loads it from `objectstack.config.ts`, or passes
  // `--replace` to get past a push that stopped on a change not pulled, or reads every exit 1
  // as "pull and push again". The detail stays on the docs site, linked. Raise path the
  // standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B); the
  // text itself is ordered by the claim that widens the card (8151956911). PAID DOWN FIRST:
  // the `os compile` row's "(for runtime hydration)", which the paragraph under
  // the table says ("boots from it") (-24 B). CHECKED: the file was read whole; no other
  // sentence restates another of this file. 16499 -> 18814 bytes (+2315 net: -24 cut, +2339
  // added), the measured remainder, +579, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-platform/references/operations.md) / 4) == ceil(18814 / 4)
  // 4704 -> 4803 (#46561, datasets, reports and dashboards): § Syncable packages names the
  // three types `os pull` / `os push` now carry, their files, that each is a typed constant
  // (`UI.Dataset`, `UI.Report`, `UI.Dashboard`) and never `defineDataset` / `defineReport`,
  // which an agent reaches for because `os generate dataset` writes one in `src/`, and what
  // each may read: a dataset an object of the package, a report or dashboard widget its
  // datasets, the menu its reports and dashboards. Without it the list of types is false and
  // the first push of such a file is refused. NO DELETION PAYS FOR IT: the file was read whole
  // and no sentence restates another. 18814 -> 19209 bytes (+395, all added), the measured
  // +99, pinned AT the measurement, by the standing ruling 「A:先削重复,余额按实测提高」
  // (record 6513306068).
  //   ceil($(wc -c < skills/objectstack-platform/references/operations.md) / 4) == ceil(19209 / 4)
  // 4803 -> 4984 (#47044, hooks, actions and `logic/` functions): § Syncable packages said
  // that hooks stay in `src/`, which is false since `os pull` / `os push` carry hooks and
  // actions. It now names the two types, their files and typed constants (`Data.Hook`,
  // `UI.Action`), that a hook's `object` and an action's `objectName` name objects of the
  // package, and the two forms of a script: text in `body`, or `handler` naming a function
  // imported from the package's own `logic/`, which a push bundles and a pull never writes.
  // Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068,
  // letter B). PAID DOWN FIRST: the replaced false clause ("hooks and code stay in `src/`");
  // the file was read whole and no sentence restates another. 19210 -> 19935 bytes (+725
  // net), the measured remainder, +181, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-platform/references/operations.md) / 4) == ceil(19935 / 4)
  // 4984 -> 5004 (#47044, the server order of `os pull` / `os push`): the same section said
  // "else `use-runtime`'s", which is no longer the order: after `--url` / `OS_RUNTIME_URL`
  // comes the server the project keeps from its first sync, then `use-runtime`'s, then the one
  // of `os login`. Without it an agent passes `--url` on every run or expects the machine's
  // server where the project's own is taken. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN FIRST: the
  // replaced clause itself; nothing else in the file restates it. 19935 -> 20014 bytes (+79
  // net), the measured remainder, +20, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-platform/references/operations.md) / 4) == ceil(20014 / 4)
  // 5004 -> 5030 (#47044, `os validate` on a syncable package): one clause in the same
  // section's order of commands. `os validate` now finds what a push would refuse, with no
  // server and no key, and `os build` leaves such a package out; without it an agent learns
  // of a refused file only from the push. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). NO DELETION PAYS FOR
  // IT: the file was read whole and no sentence restates another. 20014 -> 20119 bytes (+105,
  // all added), the measured +26, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-platform/references/operations.md) / 4) == ceil(20119 / 4)
  // 5030 -> 5033 (#47044, the same clause, narrowed): "in the files". `os validate` runs the
  // check of the files alone; what only the server knows (an unpulled change, a loss of data,
  // a key without the rights) is still said by the push, and the clause read as every refusal.
  // Same raise path, the standing ruling 「A:先削重复,余额按实测提高」 (ruling record
  // 6513306068, letter B). NO DELETION PAYS FOR IT. 20119 -> 20132 bytes (+13, all added),
  // the measured +3, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-platform/references/operations.md) / 4) == ceil(20132 / 4)
  // 5027 -> 5167 (#47292, flows, pages, permission sets, positions and script steps): the
  // row stood at 5027, the measurement of 20108 bytes. § Syncable packages said that flows and
  // pages stay in `src/` and that a permission set goes in a second package, both false now.
  // It names the four types with their files and typed constants, what a page and a
  // permission set may name, that an `html` page leaves `requires` out, the two forms of a
  // flow's `script` step with the one that is refused (`config.function`), and
  // `os generate TYPE NAME --package ID`. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN FIRST: the
  // two false clauses ("Flows, pages, ... stay in `src/`", "where a permission set gives
  // rights on this package's objects"); the file was read whole and no sentence restates
  // another. 20108 -> 20666 bytes (+558 net), the measured remainder, +140, pinned AT the
  // measurement.
  //   ceil($(wc -c < skills/objectstack-platform/references/operations.md) / 4) == ceil(20666 / 4)
  // 5167 -> 5197 (#47592, forms): § Syncable packages lists forms among what `os pull` /
  // `os push` carry, with the file `forms/OBJECT.KEY.form.ts`, the typed constant `UI.Form`,
  // that a form's `object` names an object of the package, and that the plan of a push names
  // each public form address it opens or closes. Without it the list of types is one short
  // and an agent keeps a form out of the package. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). NO DELETION PAYS FOR
  // IT: the file was read whole and no sentence restates another. 20666 -> 20787 bytes
  // (+121, all added), the measured +30, pinned AT the measurement.
  //   ceil($(wc -c < skills/objectstack-platform/references/operations.md) / 4) == ceil(20787 / 4)
  // 5197 -> 5195 (#47621): LOWERED. § Driver Selection Guide loses two rows and its lead sentence, and
  // the serverless row one driver; § Testing pattern gains the table and pool lines; the guide's one
  // sentence on the 19.2 removal is paid by the second link to Programmatic Bootstrap and the row's
  // "tests" clause. 20787 -> 20777 bytes.
  //   ceil($(wc -c < skills/objectstack-platform/references/operations.md) / 4) == ceil(20777 / 4)
  ['skills/objectstack-platform/references/operations.md', 5195],
  // 3127 -> 2840 (#34770): LOWERED, the deletion that pays part of the two rows above. Two
  // blocks restated a sibling file and are now one pointer each: the `Plugin` interface
  // (`rules/plugin-lifecycle.md` § Plugin Interface carries the same block) and the hook
  // example with its event list (`references/plugin-hooks.md`); the `data:*` warning keeps the
  // silent failure and links the rest. 12505 -> 11360 bytes (-1145) -> 2840 tokens.
  //   ceil($(wc -c < skills/objectstack-platform/references/plugin-development.md) / 4) == ceil(11360 / 4)
  // 2840 -> 2835 (#47621): LOWERED. § A third answer drops its pointer to a deleted example and the
  // clause its heading says; § Using Plugins builds `SqlDriver`. 11357 -> 11338 bytes.
  //   ceil($(wc -c < skills/objectstack-platform/references/plugin-development.md) / 4) == ceil(11338 / 4)
  ['skills/objectstack-platform/references/plugin-development.md', 2835],
  // 1193 -> 5044 (#34770): RECEIVES from SKILL.md, no new teaching: `## 0 · Preflight`,
  // `## 1 · Mechanical layer`, `## 2 · Semantic residue` (2.1, 2.2, 2.4 to 2.6 around the worked
  // R1 already here), `## 3 · Acceptance` (3.1 to 3.3, 3.5, 3.6 around the report template
  // already here) and `## Failure modes`. PAID DOWN FIRST: each section was cut to the complement
  // of what the entry still says, the `os migrate meta` form list is one pointer at
  // `os migrate meta --help` (the CLI prints the same forms and every flag), and two Failure
  // modes rows are gone: one whose symptom is entry trap 1 and whose fix is that trap's last
  // sentence, and one that restated the control. The three blocks that were
  // here are byte-identical. The file is 4772 -> 20174 bytes (+15402) -> 5044 tokens, zero
  // headroom before, ceiling +3851, pinned AT the measurement; the entry row above falls 3926,
  // so both conditions of ruling 7128031203 fork 4 = A hold (moved text at the measurement, and
  // the sum of ceilings does not rise). The skill's two authored files are 305 bytes smaller
  // together (29479 -> 29174).
  //   ceil($(wc -c < skills/objectstack-upgrade/references/examples-upgrade.md) / 4) == ceil(20174 / 4)
  // 5044 -> 5039 (stored rows that name a withdrawn field): the section `### A withdrawn
  // field` says what the stored pass lists, that no run rewrites it, the order and whose
  // decision each place is. PAID IN FULL BY DELETIONS: the three bullets on what
  // `os migrate meta` prints (the run prints them; the one that feeds Layer 2 stays as a
  // sentence), the stored pass's command block (entry trap 3 has the commands; `--type`
  // stays as a sentence), the note on keeping `.upgrade/`, and the paragraph on a project
  // several majors late (the paragraph above it says every later step replays, Failure
  // modes has the floor). 20176 -> 20154 bytes. The entry file pays for its own pointer
  // (the `--yes` parenthetical, which the refusal says, and half a sentence of rationale):
  // 8994 -> 8996 bytes, its row unchanged at 2244 with headroom 0.
  // 5039 -> 5034 (#46674): § A withdrawn field names the two ways to edit a listed row
  // (Studio; the metadata `PUT`, with `?mode=draft` for a draft). PAID IN FULL inside the file: "(a removed package left the
  // row)", which no run says; "the review of who can do what" after the matrix diff; and the
  // sentence that the scaffold's `'^18'` names no minor, which source 2 says; and "Measured against the
  // published file list" in 2.1, which states no rule. 20154 -> 20136 bytes; the row is
  // AT the measurement.
  //   ceil($(wc -c < skills/objectstack-upgrade/references/examples-upgrade.md) / 4) == ceil(20136 / 4)
  ['skills/objectstack-upgrade/references/examples-upgrade.md', 5034],
  // NEW FILE, pinned AT the measurement: the context pack (`ai_context`, ADR-0160)
  // is a metadata kind no published skill taught beyond its key name. Card #37177
  // (the `Skills-docs: follow-up` of the PR that admitted the kind) asks for the
  // teaching "in references where the ceiling binds", and both SKILL.md rows were
  // at 14 and 0 tokens of headroom, so the keys, bounds, body outline, pack names
  // and `os validate` rules live here and each SKILL.md carries a pointer paid by
  // deleting restatement in the same file (neither SKILL.md row moves). The row is
  // the seat's claim amendment 7179788843 on that card: one new row for this file.
  // 5813 bytes -> ceil(5813 / 4) = 1454; zero headroom.
  ['skills/objectstack-ai/references/context-packs.md', 1453], // -1 to the measurement (was 1454)
  // NEW FILE, pinned AT the measurement (#38610): `source.affinity` and `source.expand`
  // (`window`, `follow`) had no published teaching, and the entry above sits at the 9 KB router
  // target, so their example, rules and refusals live here. Route: the card's Ask item 1 ("the
  // reference file it routes knowledge sources to") and claim 7662677894, whose file surface lists
  // `skills/objectstack-ai/references/`. About 206 bytes are the `documentBy` sentence moved in
  // from the entry; about 1750 are new. No ratchet ruling covers a new file (there is no
  // restatement to delete in one): the sum of ceilings rises by 477 (this row 490, the entry -13),
  // and the pricing act is the maintainer's approval of PR #41121, which asks for it by name.
  //   ceil($(wc -c < skills/objectstack-ai/references/knowledge-sources.md) / 4) == ceil(1959 / 4)
  ['skills/objectstack-ai/references/knowledge-sources.md', 490],
  // NEW FILE, pinned AT the measurement (#40967): a customer package's own agent (ADR-0164) had
  // no published teaching, and the entry above sits at the 9 KB router target, so the example,
  // `description`, the optional `role`, `writeBack` with its three refusals and the bounds on a
  // package's agent live here. Route: claim 7665001604 as widened by 7665030270, which adds this
  // path. All 2214 bytes are new. No ratchet ruling covers a new file (there is no restatement
  // to delete in one): the sum of ceilings rises by this row's 554 (the entry's row does not
  // move), and the pricing act is the maintainer's approval of the PR for #40967, which asks
  // for it by name, as PR #41121 did for the row above.
  // RAISED 554 -> 629 (#41205): `access` and `permissions` left the `agent-authoring-withdrawn`
  // list when PR #41161 retired both keys, so the page now says what main does: the parse refuses
  // each with its own message, `os migrate meta --from 18 --write` deletes them, and a package
  // whose `engines.protocol` floor is below 19.1.0 installs with both deleted from its top-level
  // `agents`. The sentence "An agent holds no authority of its own, and no key names who may run it or a user to run as" is
  // reworded into the new bullet, not kept beside it. Nothing else on the page restates another
  // line (every bullet states a rule no other bullet states), so there was no restatement to cut
  // and the whole +302 bytes is raised at the measurement under ruling 6513306068 letter B
  // 「A:先削重复,余额按实测提高」.
  //   ceil($(wc -c < skills/objectstack-ai/references/agents.md) / 4) == ceil(2516 / 4)
  // RAISED 629 -> 924 (#41472): the page teaches the agent `trigger` key (ADR-0165 D1) as main
  // ships it: `on` and the object it watches, `condition`, the two refusals at build, publish and
  // install, the update of the write-back field alone that starts no run, that no other chain
  // bound exists yet, what the open edition does with a trigger, and the identity of a triggered
  // run ("it acts as the person who runs it" was true only of a run a person starts). PAID DOWN
  // FIRST in this file: the last bullet's lead "**Not a chat agent.** It is not offered in chat,"
  // is now "**Not offered in chat**:" (-21 bytes; home: the opening paragraph's "It is a job, not
  // a chat persona"), and the two trigger refusals join the `agent-authoring-withdrawn` bullet
  // instead of restating its three doors and its rule id. No other line on the page restates
  // another, so the remainder is raised at the measurement under ruling 6513306068 letter B
  // 「A:先削重复,余额按实测提高」: 2516 -> 3694 bytes (+1178) -> 924 tokens, zero headroom.
  //   ceil($(wc -c < skills/objectstack-ai/references/agents.md) / 4) == ceil(3694 / 4)
  // RAISED 924 -> 1062 (#41531): the page said "No other chain bound exists yet", which stopped
  // being true when the chain bounds of ADR-0165 D6 landed. It now names what main ships: a run's
  // write, directly or through a hook, flow or approval step, does not start that agent again; a
  // chain holds at most five runs; a save that a bound stops is handed to the host as a refusal; a
  // decision that names a person (signed-in session or action link) ends the chain and one by API
  // key keeps it; the cap is per chain and a person's edit starts a chain for each agent it
  // triggers, so two agents on one object answer each other for up to ten runs on each edit (the
  // count D6 gives; the bullet first said "up to that cap on each edit", which read as five); and
  // what still needs a `condition` (those two agents, and a chain that spreads across records,
  // which no bound here covers). PAID DOWN FIRST in this file: the replaced sentence itself
  // (-183 bytes; its `condition` advice closes the new bullet), and "Every other key may be
  // omitted." (-34 bytes; home: the same bullet's "**Required**: `name`, `label` and
  // `instructions`", which says it by listing the three). No other line on the page restates
  // another, so the remainder is raised at the measurement under ruling 6513306068 letter B
  // 「A:先削重复,余额按实测提高」: the new bullet is 771 bytes against those 217, 3694 -> 4248
  // bytes (+554) -> 1062 tokens, zero headroom.
  //   ceil($(wc -c < skills/objectstack-ai/references/agents.md) / 4) == ceil(4248 / 4)
  // RAISED 1062 -> 1317 (#41616): the page taught the trigger but not what a background run
  // needs once the agent's Background tab and its route contract landed (ADR-0165 D3, D4, D6).
  // Two new bullets, both cloud-marked: where the host serves
  // `GET` / `PUT /api/v1/ai/agents/:agentName/background`, an organization administrator binds
  // an AI service account of kind `agent` and turns the switch on (it starts off, a save made
  // while it is off never runs, the binding grants nothing), and `notRunningReason` names one
  // blocker from a closed list in fixing order (`not_configured` also where the route is not
  // served, `no_trigger` also when none is published, `free_plan` and `no_seat` the host's);
  // and the Runs tab tells a background run by its `trigger`, a run a check stopped by `skipped`
  // with its `skipReason`, and a run a chain bound stopped (`same_agent`, `chain_cap`, `rate`)
  // by its `chainRootRunId`. PAID DOWN FIRST in this file: the `access` / `permissions`
  // bullet's "the AI service account its host binds to the agent" is now "the AI service
  // account bound to the agent" (-4 bytes; who binds it is the new bullet's to say, so the two
  // no longer read as a contradiction). No other line on the page restates another, so the
  // remainder is raised at the measurement under ruling 6513306068 letter B
  // 「A:先削重复,余额按实测提高」: 4248 -> 5267 bytes (+1019) -> 1317 tokens, zero headroom.
  //   ceil($(wc -c < skills/objectstack-ai/references/agents.md) / 4) == ceil(5267 / 4)
  // LOWERED 1317 -> 1312 (#42580): the `writeBack` bullet now teaches `fields` (1 to 5, the
  // six field types, `allowedValues`, the publish refusals by `agent-write-back-*` id) in
  // place of the one-text-field rule; its refusal list names only what the type rules above
  // it do not already say. Paid for by deleting restatement on the same page: the
  // `access` / `permissions` bullet's "with its own message", the chat bullet's "skills still
  // extend those two" (SKILL.md's "Skills extend chat" says it), and the trigger bullet's
  // "With no trigger, only a person runs the agent" (SKILL.md: "by hand or by `trigger`").
  // Contract review 7921780497 kept "for an object they can see" and made the hosted note
  // name the one text-like `field` a hosted run writes; paid by shortening the `description`
  // and "Never overridden" bullets. 5267 -> 5248 bytes.
  //   ceil($(wc -c < skills/objectstack-ai/references/agents.md) / 4) == ceil(5248 / 4)
  ['skills/objectstack-ai/references/agents.md', 1312],

  // ── 2026-10-26 the objectui bundle joins the catalog — decision C, #25832 ──
  // The maintainer ruled (decision C, 2026-10-25, recorded as item 17d of the
  // cutover card #25752) that objectui's published skill bundle moves from
  // `ui/skills/objectui` into this catalog, so one `@objectstack/skills` package
  // serves both products. The 27 files arrived from the objectui repository,
  // where they shipped unpriced by this gate. Each row is an INITIAL
  // measurement of the moved file on the PR that moves it, after that PR's own
  // edits (the reserved-word rewrite, the `visibleWhen` key, the stamped
  // `metadata.version`, whose line is not priced), pinned AT it — zero
  // headroom, on the same terms as the #12392 extension rows.
  // No existing row moves. Adding the rows is the pricing act the header
  // reserves to the maintainer; the PR that adds them is Tier H and lands only
  // on the maintainer's approval, which is that word.
  ['skills/objectui/README.md', 733], // -2 to the measurement (was 735)
  ['skills/objectui/SKILL.md', 1852],
  ['skills/objectui/guides/app-composition.md', 1078], // -1 to the measurement (was 1079)
  ['skills/objectui/guides/architecture.md', 1045],
  ['skills/objectui/guides/auth-permissions.md', 3864], // -2 to the measurement (was 3866)
  ['skills/objectui/guides/data-integration.md', 4328], // -123 to the measurement (was 4451)
  ['skills/objectui/guides/i18n.md', 1411], // -2 to the measurement (was 1413)
  ['skills/objectui/guides/mobile.md', 1348], // -1 to the measurement (was 1349)
  ['skills/objectui/guides/page-builder.md', 3409], // -2 to the measurement (was 3411)
  ['skills/objectui/guides/plugin-development.md', 4178], // -6 to the measurement (was 4184)
  ['skills/objectui/guides/project-setup.md', 2726], // -1 to the measurement (was 2727)
  ['skills/objectui/guides/schema-expressions.md', 6569], // -2 to the measurement (was 6571)
  ['skills/objectui/guides/testing.md', 3101],
  ['skills/objectui/rules/composition.md', 1623], // -1 to the measurement (was 1624)
  ['skills/objectui/rules/protocol.md', 4353], // -15 to the measurement (was 4368)
  ['skills/objectui/rules/styling.md', 2685], // -14 to the measurement (was 2699)

  // ── the objectstack-ask skill joins the catalog — epic ruling 6940528935 (D5 A) ──
  // A new published skill for a client that answers a business question over
  // MCP: the governed-metric procedure (`list_datasets` -> `query_dataset` ->
  // labelled fallback), which until now was written only in a tool description
  // and the served `/mcp/skill` page. The row is an INITIAL measurement of the
  // new file on the PR that adds it, pinned AT it — zero headroom, on the same
  // terms as the objectui rows above. Its evals are unpriced (population 1b).
  // No existing row moves: the two pointer lines to it land inside the
  // headroom of `objectstack-ai/SKILL.md` and `objectstack-query/rules/aggregation.md`.
  // Adding the row is the pricing act the header reserves to the maintainer;
  // the PR that adds it is Tier H and lands only on the maintainer's approval.
  //   ceil(($(wc -c < skills/objectstack-ask/SKILL.md) - 20) / 4) == ceil(6085 / 4)
  // 1457 -> 1522, re-measured on the same PR before it landed, after its
  // contract review (record 6947390250) asked for three wording fixes in the
  // step 2 table: rows 1 and 2 are judged per word, so a two-metric question
  // computes both instead of asking back (ADR-0149 D3 rule 3, "answer to the
  // word"); the `membersWithheld` row says members (measures or groupings),
  // which is what the flag reports; the fallback row says one near form is not
  // a match either. 5848 -> 6105 bytes (+257), less the 20-byte stamp line:
  // 5828 -> 6085 priced bytes, ceil(6085 / 4) = 1522 (+65). Still the new
  // file's own measurement, pinned AT it, zero headroom; no other row moves.
  // 1522 -> 1491, a LOWERING, re-measured on the PR that makes step 2 read the
  // answer's `candidates` (ADR-0149 D3 amendment note): a word with no match
  // and a candidate listed is a question for the user, a lone candidate
  // included, and no match with no candidate is the labelled fallback. Cut:
  // the two loose-form rows and the paragraph that defined a loose form over
  // the catalogue, since the server's `candidates` replaces the client's own
  // check. Added: one step 1 bullet naming `candidates`, and the two rows that
  // read it. 6105 -> 5981 bytes (-124), less the 20-byte stamp line:
  //   ceil(($(wc -c < skills/objectstack-ask/SKILL.md) - 20) / 4) == ceil(5961 / 4)
  // = 1491 (-31). Pinned AT the measurement, zero headroom; no other row moves.
  // 1491 -> 1740, the ask-skill iteration loop's first kept change set
  // (Part of #34996), measured on the travel_expense ask round before it was
  // kept: the description triggers on every question answered from the app's
  // records ("so far", 「一共」); a term is the user's noun phrase kept whole; an
  // asked-back reply states no figure of its own, quotes each description as
  // written and asks only about the user's own words; step 4 declines a record kind no listed object shows instead of
  // answering from a linked one. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN
  // FIRST — two restatements cut from step 2's `candidates` row, each keeping
  // its other home: ", and never treat a candidate as a match" (step 1's "A
  // candidate is not a match.") and "Compute nothing yet." (the paragraph under
  // the table: "no figure, and no tool call until the user answers"). Text
  // +1057 bytes, cuts -61, the reviewed narrowing of the ask-back sentence +2
  // (re-measured before it was kept): 5981 -> 6979 bytes, less the 20-byte
  // stamp line:
  //   ceil(($(wc -c < skills/objectstack-ask/SKILL.md) - 20) / 4) == ceil(6959 / 4)
  // = 1740 (+249), the measured remainder only. Pinned AT the measurement, zero
  // headroom; no other row moves.
  // 1740 -> 1750, the card that makes the dataset tools answer `nextStep` and
  // `sourceLine` (ruling #34894 = A): one line under the step 2 table says to
  // follow `nextStep` (its `decision` and `note`), and step 3's citation bullet
  // says to cite `sourceLine` as given and to build the source from
  // `provenance` only without one (one citation instruction, in the step that
  // cites). Raise path the standing ruling 「A:先削重复,余额按实测提高」 (ruling
  // record 6513306068, letter B). PAID DOWN FIRST — two restatements cut, each
  // keeping its other home: the fallback row's ", and say in the answer that no
  // governed metric was used" (step 4: "Open the answer with one line saying it
  // is not from a governed metric") and "no figure, and " in the paragraph under
  // the table (its next sentence: "State no figure of your own in it"). Text
  // +111 bytes, cuts -71: 6979 -> 7019 bytes, less the 20-byte stamp line:
  //   ceil(($(wc -c < skills/objectstack-ask/SKILL.md) - 20) / 4) == ceil(6999 / 4)
  // = 1750 (+10), the measured remainder only. Pinned AT the measurement, zero
  // headroom; no other row moves.
  // 1750 -> 1779, re-measured on the same PR before it landed, after its
  // contract review (record 6969596617, S1) found the `nextStep` line and the
  // question-alone paragraph under it giving opposite orders for a note that
  // answers one measure and leaves a word with candidates out. The note wins:
  // one sentence says to do both and to use none of that word's candidates
  // until the user answers, and the paragraph now opens "When you only ask".
  // Same raise path (ruling record 6513306068, letter B). PAID DOWN FIRST — one
  // restatement cut from the left cell of step 2's `candidates` row, keeping
  // its other home: ", one or several" (the same row's right cell: "with one
  // candidate, ask whether it is the one meant"). Text +133 bytes, cut -17:
  // 7019 -> 7135 bytes, less the 20-byte stamp line:
  //   ceil(($(wc -c < skills/objectstack-ask/SKILL.md) - 20) / 4) == ceil(7115 / 4)
  // = 1779 (+29), the measured remainder only. Pinned AT the measurement, zero
  // headroom; no other row moves.
  // 1779 -> 1873, the cards that teach the object tools' new members: step 4
  // says `withheldFields` names fields that exist but are hidden (never empty),
  // and how to ask `aggregate_records` for a top or bottom N; one shared
  // `truncated` bullet in step 6 answers "how many" from `totalGroups` for
  // `query_dataset` and `aggregate_records` alike, and says the total is
  // unknown without it. Same raise path (ruling record 6513306068, letter B).
  // PAID DOWN FIRST — the per-tool `truncated` restatements cut, the shared
  // bullet keeping their one home: step 3's "`truncated: true`: more rows
  // existed than came back. Say the result is partial." and step 4's
  // "`truncated: true` on its answer means groups were cut off: say so."
  // Cuts -151 bytes, net +377: 7135 -> 7512 bytes, less the 20-byte stamp line:
  //   ceil(($(wc -c < skills/objectstack-ask/SKILL.md) - 20) / 4) == ceil(7492 / 4)
  // = 1873 (+94), the measured remainder only. Pinned AT the measurement, zero
  // headroom; no other row moves.
  // 1873 -> 1877, re-measured on the same PR before it landed, after its
  // contract review (record 6997032414, M1) found the shared bullet telling the
  // agent a total is unknown on a capped `query_records` page, which states
  // its own `total`. The bullet now cites `totalGroups` as the pre-cut count and
  // scopes "unknown" to a `query_dataset` answer without it (`aggregate_records`
  // always answers it). Same raise path (ruling record 6513306068, letter B);
  // the restatements were cut on the row's previous measurement and nothing
  // else in the file restates it. Bullet 215 -> 230 bytes: 7512 -> 7527 bytes,
  // less the 20-byte stamp line:
  //   ceil(($(wc -c < skills/objectstack-ask/SKILL.md) - 20) / 4) == ceil(7507 / 4)
  // = 1877 (+4), the measured remainder only. Pinned AT the measurement, zero
  // headroom; no other row moves.
  // 1875 -> 1873 (#34996): the step-1 rewrite (terms copied whole as the user
  // wrote them, one worked example, the re-send sentence before a question)
  // paid for itself inside the file and freed 9 bytes; lowered to the new
  // measurement, shrink-only, no ruling needed. 7516 bytes less the 27-byte
  // stamp line:
  //   ceil(($(wc -c < skills/objectstack-ask/SKILL.md) - 27) / 4) == ceil(7489 / 4)
  // = 1873 (-2, was 1875).
  // 1873 -> 2040, the card that brings steps 1 and 2 to the ADR-0149 D3
  // amendment note of 2026-12-01 (ruling record 7301332152), in the words
  // `list_datasets`' description and the `initialize` selection rule carry: a
  // measure that carries a filter and aggregates a field the word names is not
  // offered for that word, the field answers it (step 4) and the measure is
  // mentioned as a narrower declared metric; and, once each, what is offered
  // as before (no filter, a relationship path, a word naming different fields
  // through different candidates), that another measure candidate left is
  // asked about first, and that a host reading no field labels tests the name
  // only. One step 1 bullet (+385 bytes) and one step 2 row (+337). Raise path
  // the standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068,
  // letter B). PAID DOWN FIRST — the listing instruction was said twice, in the
  // several-measures row ("List each candidate's label, its dataset's label
  // and its description.") and in the paragraph under the table (": name each
  // option by its label in a bullet, and quote its description as written").
  // It keeps one home, the row, which gains " as written, one bullet each"
  // (+28); the paragraph's half is cut (-81). Net +669: 7516 -> 8185 bytes,
  // less the 27-byte stamp line:
  //   ceil(($(wc -c < skills/objectstack-ask/SKILL.md) - 27) / 4) == ceil(8158 / 4)
  // = 2040 (+167), the measured remainder only. Pinned AT the measurement, zero
  // headroom; no other row moves.
  // 2040 -> 2153, the card that gives metric queries the stored-value rule
  // and names the `notAnOption` note of `query_dataset`, `query_records` and
  // `aggregate_records`, together with one row of a scenario-round list: an
  // answer taken from another place. Step 3 gains one bullet (the rule for
  // both steps, and the note); step 4 says that a `sys_` object which
  // records another thing answers for no app record, sends a field the question names and the object
  // does not list to step 5, names `aggregate_records` beside the two reads
  // that carry `withheldFields`, and forbids another field in its place;
  // step 5 says the missing thing may be hidden. Raise path the standing
  // ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B).
  // PAID DOWN FIRST: step 4 said the stored-value rule for object queries
  // only ("Read its fields before you filter: a field with `options` is
  // filtered by the option's `value`, never its label.", -114 bytes with
  // its leading space and line wrap); it
  // keeps one home, the step 3 bullet, which both steps read. The missing
  // field is sent to step 5 instead of being taught a second time. No other
  // restatement is left outside step 2, which this card does not touch.
  // Re-measured on the same PR before it landed, after its review asked that
  // the missing-field sentence judge a field by what it records, not by its
  // label: a fallback sums a field whose label is not the user's word.
  // Re-measured once more after its contract review (record 8077374485): tasks
  // and notes are answered from `sys_task`/`sys_note` unless the app lists a
  // task or note object of its own, since an app built by the book names
  // those two instead of declaring its own; and no other field is put "in
  // their place", the condition the hidden-field sentence had dropped. Net
  // +452: 8180 -> 8632 bytes, less the 20-byte stamp line:
  //   ceil(($(wc -c < skills/objectstack-ask/SKILL.md) - 20) / 4) == ceil(8612 / 4)
  // = 2153 (+113), the measured remainder only. Pinned AT the measurement, zero
  // headroom; no other row moves.
  ['skills/objectstack-ask/SKILL.md', 2153],

  // ── the objectstack-mcp-build skill joins the catalog — ruling #34691 S3 = A ──
  // (decision record: comment 6943107981 on #34691, "one copy of the shape
  // knowledge, two thin procedures"). A new published process skill for a
  // client that builds through the open MCP draft door: the order of work
  // (read what exists, load the type's domain skill, save a draft, read the
  // publish verdict, repair, hand the Studio review route to a person). It
  // names the door's five tools, restates none of their arguments, and points
  // to the domain skills for every shape. The row is an INITIAL measurement of
  // the new file on the PR that adds it, pinned AT it — zero headroom, on the
  // same terms as the objectstack-ask row above and the objectstack-project row
  // below. Its evals are unpriced (population 1b). No existing row moves: no
  // other skill file is edited. The PR that adds the row is Tier H and lands
  // only on an authorized approval, which is the pricing act the header
  // reserves to the maintainer.
  // Re-measured before landing, on that same PR and under the same ruling: its
  // contract review (record 7024514720) had the file say what stands in for a
  // contract a client with no file tool cannot read, what one
  // `PERMISSION_DENIED` refuses, whose drafts `list_drafts` lists, and which
  // package serves the door. 4622 -> 4921 bytes, less the 20-byte stamp line:
  // 1151 -> 1226 (+75), the measured remainder only, still zero headroom.
  //   ceil(($(wc -c < skills/objectstack-mcp-build/SKILL.md) - 20) / 4) == ceil(4901 / 4)
  // Raised once more for the rename repair: a save repaired under a new
  // `name` leaves the old-name draft, which blocks the package's publish, so
  // the agent discards it or says it remains, and the hand-over reports each
  // draft as the closing `list_drafts` judges it, never as a save's reply did.
  // One sentence in the § 4 refusals row (+150 bytes) and the § 5 report
  // bullet rewritten (+85). Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID
  // DOWN FIRST, each a restatement: "the whole item" in that row (§ 2 already
  // says save the whole item, -15); the `list_drafts` bullet's gloss of its
  // reply and `delete_metadata_draft`'s scope (the tools' own descriptions,
  // which the file names the authority, -122); the `verdict: null` row's "do
  // not call it publishable" (the new § 5 bullet says publishable only where
  // the verdict says so, -32); the `review` bullet's "Console routes where a
  // person reviews and publishes" (the opening paragraph, -53). Net +13:
  // 4929 -> 4942 bytes, less the 27-byte stamp line:
  //   ceil(($(wc -c < skills/objectstack-mcp-build/SKILL.md) - 27) / 4) == ceil(4915 / 4)
  // = 1229 (+3), the measured remainder only. Pinned AT the measurement, zero
  // headroom; no other row moves.
  // 1229 -> 1269 (objectstack#39713): one § 4 bullet before the hand-over pointing a session
  // that wrote permission sets at the objectstack-data `rules/security.md` write self-check,
  // and handing its explain step to the person for after publishing (the door has no explain
  // tool and explain reads published metadata). Same ruling of record (the maintainer's 「做」)
  // and standing ruling 「A:先削重复,余额按实测提高」 (ruling record 6513306068) as the
  // security.md row; nothing in the file restates it, and nothing is paid down here or there
  // (the security.md paragraph was relocated, not cut). 4942 -> 5100 bytes, less the 27-byte stamp line:
  //   ceil(($(wc -c < skills/objectstack-mcp-build/SKILL.md) - 27) / 4) == ceil(5073 / 4)
  // = 1269 (+40), the measured remainder only. Pinned AT the measurement, zero headroom.
  // Raised for `describe_object_access` (objectstack#41790): the door gained the access
  // read, and the file named a closed tool list without it, so a client on this skill
  // answered "who can delete accounts?" from documentation or a set-by-set walk. Added:
  // the tool's name in the frontmatter list and in § 1, a trigger clause for a permission
  // question, and a closing section of three bullets (call it on the first ask; a
  // `baseline` set is held beside what its row shows; every `notRead` part is said as not
  // read). The section restates nothing else the tool's own description says. Raise path the standing ruling
  // 「A:先削重复,余额按实测提高」 (ruling record 6513306068, letter B). PAID DOWN FIRST,
  // each a restatement of `save_metadata_draft`'s own description, which the file names
  // the authority: the opening paragraph's "it has no publish tool" (-27 bytes; § 5 still
  // says never look for another way to publish); § 4's "parsed, and its reply says what a
  // publish would answer" (-19); the refusals row's "For each one read `rule`, `path` and
  // `hint`" (-43). 5093 -> 5652 bytes, less the 20-byte stamp line:
  //   ceil(($(wc -c < skills/objectstack-mcp-build/SKILL.md) - 20) / 4) == ceil(5632 / 4)
  // = 1408 (+139), the measured remainder only. Pinned AT the measurement, zero headroom.
  ['skills/objectstack-mcp-build/SKILL.md', 1408],

  // ── the objectstack-project skill joins the catalog ──
  // A new published process skill: how a change moves through a metadata-app
  // project (app or platform, what to write per stage, what the app tests
  // against what `os validate` / `os lint` / `os verify` already check,
  // platform gaps, customer-facing changesets, pin bumps and backfills). The
  // maintainer ordered it into the catalog — 「这个skills是整个元数据项目的核心指引」
  // and, on its decision card, 「p1，放进专题现在派」 (2026-11-18). The row is an
  // INITIAL measurement of the new file on the PR that adds it, pinned AT it —
  // zero headroom, on the same terms as the objectstack-ask row above. Its
  // evals are unpriced (population 1b). No existing row moves: the pointer
  // to it, in `objectstack-platform/references/operations.md`, lands inside that
  // row's headroom (3388 -> 3389 of 3394), and the one in
  // `objectstack-data/references/data-hooks.md` inside its own (9996 -> 10001 of
  // 10011). The PR that adds the row is Tier H and lands only on an authorized
  // approval, which is the pricing act the header reserves to the maintainer.
  //   ceil(($(wc -c < skills/objectstack-project/SKILL.md) - 20) / 4) == ceil(11603 / 4)
  // 2901 -> 2990 (2026-11-19): §0 gains its third question — check the generated
  // platform catalog before adding an object, a field or a flow; use what the
  // platform ships; a missing capability a second app would copy is a platform
  // card, built meanwhile under a `PLATFORM-CANDIDATE` marker — and §5 step 4
  // sweeps those markers beside the `PLATFORM-GAP` tests. The SCOPE is the
  // card's — the maintainer graded it 「立卡 p1」 (2026-11-19) after the skills
  // platform-first analysis; no ruling orders the wording, and none is cited
  // for it. The AUTHORITY for the raise is the standing path alone, on its own
  // form: PAID DOWN FIRST by two same-file cuts, 142 bytes — §2's "Unsure
  // whether a check exists? Inject the defect and run the command: if it fails,
  // the platform checks it." (its technique survives in §2's retire sentence;
  // the aside for an author unsure a check exists does not) and §0's "and read
  // it from there afterwards" (restated by the same sentence's "Record the
  // answer ... once") — then the measured remainder: `wc -c` = 11978 bytes,
  // stamp line 20 -> ceil(11958 / 4) = 2990 tokens, zero headroom, ceiling +89,
  // pinned AT the measurement. Raise path: the standing ruling (2026-10-27,
  // verbatim and untranslated) 「A:先削重复,余额按实测提高」, recognised per
  // ruling record 6513306068.
  // 2990 -> 2244 (#34770): the entry becomes a router. It keeps the three questions asked
  // before any work (app or platform, own use or product, does the platform ship it), what is
  // written at each stage, the four checks with what each platform command covers, one
  // `bootStack` test, the platform-gap rules, the customer changeset and release rules, the
  // bump steps, the backfill rules and the list of which skill teaches which kind of change.
  // This skill has no hand-authored reference file (its one reference, the platform catalog,
  // is generator-owned), so nothing MOVED: the rest is CUT. Behind a pointer: the per-command
  // check lists (the published CLI page), the rest of the
  // `bootStack` handle (the README `@objectstack/verify` ships), the schema-change table
  // (objectstack-data `rules/field-types.md`). Restated inside the entry or by its own
  // frontmatter: the stage-table rows that only named a later section, the sweep step's
  // parentheticals, the objectstack-upgrade routing row. With no other home, each a convention,
  // an example or a rationale and none a trap: the requirement-file template, the stale-bot
  // note, the changesets set-up command, the `os explain` caveat; and the two routing rows for
  // work outside the metadata project (objectstack-ask, objectui), which each skill's own
  // description still routes. No row rises and no row is added. The file is
  // 11987 bytes (11960 priced) -> 9000 (8973 priced) -> 2244 tokens, pinned AT the
  // measurement; the sum of all ceilings falls by the same 746.
  // Authority: the ruling of record that orders the entry file down to router size, decision
  // record #34691 S3 = A.
  //   ceil(($(wc -c < skills/objectstack-project/SKILL.md) - 27) / 4) == ceil(8973 / 4)
  // 2244 -> 2244 (#48300): one bullet of section 4 names the two parts of the release notes, the key
  // `releaseNotesPath` and the one rule to learn; the form is in `references/release-notes.md` (row
  // below). PAID IN FULL BY DELETION, same file: six `tags`, and words in sections 0, 2, 4, 5 and 6
  // that another line of the file says. 8996 -> 8993 bytes.
  //   ceil(($(wc -c < skills/objectstack-project/SKILL.md) - 20) / 4) == ceil(8973 / 4)
  ['skills/objectstack-project/SKILL.md', 2244],
  // NEW FILE, pinned AT the measurement (#48300): release notes with a part for administrators and
  // one for developers had no published teaching, and the entry above sits at the 9 KB router
  // target, so the form, its example in two languages and its rules live here. No ratchet ruling
  // covers a new file (there is no restatement to delete in one): the sum of ceilings rises by this
  // row's 360 (the entry's row does not move), and the pricing act is the maintainer's approval of
  // the PR for #48307 and #48300, which asks for it by name, as PR #41121 did for
  // `objectstack-ai/references/knowledge-sources.md`.
  //   ceil($(wc -c < skills/objectstack-project/references/release-notes.md) / 4) == ceil(1439 / 4)
  ['skills/objectstack-project/references/release-notes.md', 360],
]);

/**
 * The catalog's token count for one file's text.
 *
 * @param {string} text
 * @returns {number}
 */
export function countTokens(text) {
  if (text.length === 0) return 0;
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 4);
}

/**
 * The workspace the stamp writer is handed to FIND the stamp: every package it
 * asks about answers with one probe version, so this file never restates which
 * package anchors the stamp. The probe has no numeric major, so the writer
 * leaves every `compatibility:` pin alone (it repins those only to a numeric
 * major) and rewrites exactly one line; no release carries it, so on any tree
 * the version gate passes, the stamp differs from it.
 *
 * @param {string} version
 */
const writerAnswering = (version) => ({ get: () => ({ version }) });
const STAMP_PROBE = writerAnswering('unpriced-stamp-probe');

/** The probe the body writer is handed: every package answers with one value no release carries. */
const BODY_PIN_PROBE_VALUE = 'body-pin-probe';
const BODY_PIN_PROBE = writerAnswering(BODY_PIN_PROBE_VALUE);

/**
 * The body pin values of a file — the version values the body writer
 * (`deriveBodyVersions`, the `--fix` leg of the version script) rewrites —
 * as their count and their UTF-8 bytes. See "SECOND EXCLUSION".
 *
 * Read off the writer's own output, never a second parser: on each line the
 * probe moved, the bytes it replaced are the old line's bytes less the new
 * line's, plus one probe's bytes for each value it wrote. The writer keeps the
 * line count, so lines pair by index.
 *
 * @param {string} text
 * @returns {{count: number, bytes: number}}
 */
export function bodyPinValues(text) {
  const before = text.split('\n');
  const after = deriveBodyVersions(text, BODY_PIN_PROBE).text.split('\n');
  if (after.length !== before.length) {
    throw new Error(
      `check-skills-token-ratchet: the body writer turned ${before.length} lines into ${after.length} for one probe, `
        + 'so which bytes are pin values has no line-by-line answer — refusing to guess which bytes to leave unpriced.',
    );
  }
  const probes = (line) => line.split(BODY_PIN_PROBE_VALUE).length - 1;
  const probeBytes = Buffer.byteLength(BODY_PIN_PROBE_VALUE, 'utf8');
  let count = 0;
  let bytes = 0;
  before.forEach((line, i) => {
    if (line === after[i]) return;
    const wrote = probes(after[i]) - probes(line);
    count += wrote;
    bytes += Buffer.byteLength(line, 'utf8') - Buffer.byteLength(after[i], 'utf8') + wrote * probeBytes;
  });
  return { count, bytes };
}

/**
 * The release-stamp line of a file — the one line the stamp writer
 * (`deriveFrontmatter`, the `--fix` leg of the version script) rewrites — or
 * null when the writer finds none to rewrite. See "ONE EXCLUSION".
 *
 * @param {string} text
 * @returns {{index: number, line: string} | null}
 */
export function stampLine(text) {
  const before = text.split('\n');
  const after = deriveFrontmatter(text, STAMP_PROBE).text.split('\n');
  const moved = before.flatMap((line, index) => (line === after[index] ? [] : [{ index, line }]));
  if (moved.length > 1) {
    throw new Error(
      `check-skills-token-ratchet: the stamp writer rewrote ${moved.length} lines for one probe stamp `
        + `(lines ${moved.map((m) => m.index + 1).join(', ')}), so which line is the release stamp has no `
        + 'single answer — refusing to guess which bytes to leave unpriced.',
    );
  }
  return moved[0] ?? null;
}

/**
 * The count the gate judges: `countTokens`, less the whole release-stamp line
 * (and its newline) when the file is one the version script stamps, and less
 * its body pin values when it is one whose body the version script writes.
 * Every other file prices byte-for-byte as `countTokens`.
 *
 * @param {string} text
 * @param {{stamped?: boolean, bodyPinned?: boolean}} [options] is this file in
 *   `stampedSkillPaths()`, and in `bodyPinnedPaths()`?
 * @returns {number}
 */
export function pricedTokens(text, { stamped = false, bodyPinned = false } = {}) {
  if (text.length === 0) return 0;
  const stamp = stamped ? stampLine(text) : null;
  const stampBytes = stamp ? Buffer.byteLength(`${stamp.line}\n`, 'utf8') : 0;
  const pinBytes = bodyPinned ? bodyPinValues(text).bytes : 0;
  return Math.ceil((Buffer.byteLength(text, 'utf8') - stampBytes - pinBytes) / 4);
}

/**
 * Every file that ships inside a published skill — read off the filesystem,
 * never a hand list, walked RECURSIVELY (#12392).
 *
 * A directory under `skills/` carrying no SKILL.md is not a published skill and
 * is skipped whole; `skills/README.md` is not inside a skill directory and never
 * appears (population 3 in the header). The walk is what makes a twelfth FILE
 * inside an existing skill as impossible to land unpriced as a twelfth skill.
 *
 * @param {string} [root]
 * @returns {string[]} repo-relative paths, sorted
 */
export function discoverBundleFiles(root = REPO_ROOT) {
  const skillsDir = root === REPO_ROOT ? SKILLS_DIR : join(root, 'skills');
  const found = [];

  /** @param {string} rel */
  const walk = (rel) => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile()) found.push(child);
    }
  };

  for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const rel = `skills/${entry.name}`;
    if (!existsSync(join(root, rel, 'SKILL.md'))) continue;
    walk(rel);
  }
  return found.sort();
}

/**
 * Is this bundle path a generator's output? The register's row, or null.
 *
 * A thin, DELIBERATE pass-through: the reason it exists is to be the single
 * place this gate touches the boundary, so a reader (and the self-test) can see
 * that the answer comes from `check-governed-merges.mjs` and from nowhere else.
 * ⛔ Never replace this with a local regexp — see the header's "one definition".
 *
 * @param {string} rel
 * @returns {{id: string, generator: string} | null}
 */
export function generatorOwning(rel) {
  return generatedExceptionFor(rel);
}

/**
 * Is this bundle path an eval fixture (population 1b)? `evals/` directly under
 * a published skill directory, by path alone — the layout `skills/README.md`
 * documents, and the directory the eval scorer reads. Measured, never
 * ratcheted (ruling record 6513306068 on #27847, letter B).
 *
 * @param {string} rel
 * @returns {boolean}
 */
export function isEvalFixture(rel) {
  return /^skills\/[^/]+\/evals\//.test(rel);
}

/**
 * @param {string} rel
 * @param {number} tokens
 * @param {number | undefined} ceiling
 * @param {{id: string, generator: string} | null} [generated] the register row owning this path
 * @returns {{ok: boolean, msg: string}}
 */
export function verdict(rel, tokens, ceiling, generated = null) {
  if (tokens === 0) {
    return { ok: false, msg: `${rel} read as empty — refusing to treat a missing/empty input as a pass (#4690).` };
  }
  if (generated) {
    // A ceiling on a generator's output is a contradiction, not a stricter
    // setting: it reds on the next regeneration and the author it stops cannot
    // pay by deleting text, because they did not write the bytes. Caught here
    // rather than left to be discovered by the regeneration that trips it.
    if (ceiling !== undefined) {
      return {
        ok: false,
        msg:
          `${rel} carries a CEILINGS row but is a GENERATOR-OWNED output (\`${generated.generator}\`, register row `
          + `\`${generated.id}\`). Generated files are measured, never ratcheted: a ceiling here reds on a legitimate `
          + 'regeneration, and the author that red lands on did not write the bytes and cannot pay by deleting them. '
          + 'Remove the row — the file stays in the printed bundle total either way.',
      };
    }
    return {
      ok: true,
      msg: `${rel} is ${tokens} tokens — generator-owned (\`${generated.generator}\`), measured but not ratcheted.`,
    };
  }
  if (isEvalFixture(rel)) {
    // Same shape as the generated-file guard: a row here prices bytes no
    // customer session loads, and reds the eval #26369 B says a protocol
    // addition owes. The row is the error.
    if (ceiling !== undefined) {
      return {
        ok: false,
        msg:
          `${rel} carries a CEILINGS row but is an EVAL FIXTURE. Eval fixtures are measured, never ratcheted `
          + '(ruling record 6513306068 on #27847, letter B): they score the skill for its maintainers and are '
          + 'inert in a consumer install, so no customer session pays for their bytes. Remove the row — the '
          + 'file stays in the printed bundle total either way.',
      };
    }
    return { ok: true, msg: `${rel} is ${tokens} tokens — eval fixture, measured but not ratcheted.` };
  }
  if (ceiling === undefined) {
    return {
      ok: false,
      msg:
        `${rel} is a hand-authored published bundle file carrying no ceiling, measured now at ${tokens} tokens. `
        + 'Every authored file in the catalog is priced, because an unpriced file is unpriced growth — the '
        + 'bundle grows by a whole file while every existing ceiling stays green. That hole is what #12392 '
        + 'measured: a file inside an existing skill used to land unpriced even though a whole new skill could not. '
        + 'If this path is in fact a generator output, it belongs in the register in '
        + '`scripts/pm/check-governed-merges.mjs` (#11705) — never in a second list here. '
        + `${RATCHET_AUTHORITY_MARKER}: adding a CEILINGS row prices new text into the bundle `
        + 'that ships to every customer project, which is the maintainer ruling this ratchet '
        + 'implements — not a step an author takes while landing the file.',
    };
  }
  if (tokens > ceiling) {
    return {
      ok: false,
      msg:
        `${rel} is ${tokens} tokens; the ratchet ceiling is ${ceiling} (over by ${tokens - ceiling}). `
        + 'The published catalog is loaded whole into every customer agent context window, so its '
        + 'length is a per-token cost paid again in every customer session. New text is paid for by '
        + 'deleting text IN THE SAME FILE — genuine deletion, never a re-wrap, which moves no tokens '
        + 'and pays nothing. Loosening a ceiling to fit new text is not the fix: these ceilings are '
        + 'shrink-only. The other direction has one gate-recognised path (ruling record 6513306068, letter B): '
        + 'a PR whose diff shows deletion of restatement in the same file and whose body quotes the standing '
        + 'maintainer ruling 2026-10-27 「A:先削重复,余额按实测提高」 may move the row by the measured '
        + 'remainder, pinned AT the measurement. A raise with no deletion shown and no ruling quoted stays '
        + `red. ${RATCHET_AUTHORITY_MARKER}`,
    };
  }
  if (tokens < ceiling) {
    // The other half of "pinned AT the measurement": a row a later shrink left
    // standing above its file. Green here, the freed tokens sat in the row as
    // budget nobody had paid for, and the next author spent them with no
    // deletion shown. Lowering is the author's own act, so no authority token.
    return {
      ok: false,
      msg:
        `${rel} is ${tokens} tokens; its ratchet ceiling is ${ceiling}, above the measurement by ${ceiling - tokens}. `
        + 'A ceiling is pinned AT its file\'s measurement — every path that moves a row pins it there (ruling records '
        + '6513306068, 6819475461, 6840575378) — so tokens a shrink frees are banked, never left as budget the next '
        + 'author spends with no deletion shown. '
        + `Lower the row to ${tokens} in this PR: lowering is shrink-only and is every author's to make, no ruling needed.`,
    };
  }
  return { ok: true, msg: `${rel} is ${tokens} tokens (ceiling ${ceiling}; headroom ${ceiling - tokens}).` };
}

/**
 * The price tag, printed on SUCCESS AND FAILURE alike (#10473 direction 2).
 *
 * The visibility half of the mechanism package: every PR's CI log carries the
 * bundle's current cost and each file's distance from its ceiling, so growth is
 * legible in review even in the runs where nothing crosses a line.
 *
 * @param {Array<{rel: string, tokens: number, ceiling: number | undefined}>} rows
 */
export function reportLines(rows) {
  const out = [`── published skills bundle — price tag (convention: ${TOKEN_CONVENTION})`];
  let pricedTokens = 0;
  let pricedCeiling = 0;
  let generatedTokens = 0;
  let evalTokens = 0;
  for (const { rel, tokens, ceiling, generated } of rows) {
    if (generated) {
      generatedTokens += tokens;
      out.push(`   ${rel.padEnd(58)} ${String(tokens).padStart(6)} /      —   (generated)`);
      continue;
    }
    if (isEvalFixture(rel)) {
      evalTokens += tokens;
      out.push(`   ${rel.padEnd(58)} ${String(tokens).padStart(6)} /      —   (eval fixture)`);
      continue;
    }
    pricedTokens += tokens;
    pricedCeiling += ceiling ?? 0;
    const delta = ceiling === undefined ? 'unpriced' : `${tokens - ceiling >= 0 ? '+' : ''}${tokens - ceiling}`;
    const shown = ceiling === undefined ? 'none' : String(ceiling);
    out.push(`   ${rel.padEnd(58)} ${String(tokens).padStart(6)} / ${shown.padStart(6)}   (${delta})`);
  }
  const net = pricedTokens - pricedCeiling;
  // Three lines, because #12392's complaint was that this gate could not
  // produce a whole-tree `skills/**` delta: its reading was byte-identical
  // before and after a PR that changed three published files. The generated
  // subtotal is what makes the last line a real bundle number rather than the
  // ratcheted subset wearing that name.
  out.push(
    `   ${'ratcheted (authored)'.padEnd(58)} ${String(pricedTokens).padStart(6)} / ${String(pricedCeiling).padStart(6)}`
    + `   (${net >= 0 ? '+' : ''}${net})`,
  );
  out.push(`   ${'generator-owned (measured, not ratcheted)'.padEnd(58)} ${String(generatedTokens).padStart(6)} /      —`);
  out.push(`   ${'eval fixtures (measured, not ratcheted)'.padEnd(58)} ${String(evalTokens).padStart(6)} /      —`);
  out.push(`   ${'bundle total (repository tree; evals/ do not ship)'.padEnd(58)} ${String(pricedTokens + generatedTokens + evalTokens).padStart(6)}`);
  return out;
}

function run() {
  const covered = [...new Set([...discoverBundleFiles(), ...CEILINGS.keys()])].sort();
  const stampedSet = new Set(stampedSkillPaths());
  const bodyPinnedSet = new Set(bodyPinnedPaths());
  const rows = [];
  let failed = 0;

  for (const rel of covered) {
    let text;
    try {
      text = readFileSync(join(REPO_ROOT, rel), 'utf8');
    } catch {
      console.error(`✗ check-skills-token-ratchet: cannot read ${rel} — red, not a skip (#4690).`);
      failed++;
      continue;
    }
    const stamped = stampedSet.has(rel);
    const bodyPinned = bodyPinnedSet.has(rel);
    const tokens = pricedTokens(text, { stamped, bodyPinned });
    const stamp = stamped ? stampLine(text) : null;
    const pins = bodyPinned ? bodyPinValues(text) : null;
    const note = (stamp
      ? ` Its release-stamp line (\`${stamp.line.trim()}\`, ${Buffer.byteLength(`${stamp.line}\n`, 'utf8')} bytes) `
        + 'is written by the version script, not an author, and is not priced.'
      : '')
      + (pins && pins.count > 0
        ? ` Its ${pins.count} body pin value(s) (${pins.bytes} bytes) are written by the version script, not an author, `
          + 'and are not priced.'
        : '');
    const ceiling = CEILINGS.get(rel);
    const generated = generatorOwning(rel);
    rows.push({ rel, tokens, ceiling, generated });
    const v = verdict(rel, tokens, ceiling, generated);
    if (!v.ok) {
      failed++;
      console.error(`✗ check-skills-token-ratchet: ${v.msg}${note}`);
      continue;
    }
    console.log(`✓ check-skills-token-ratchet: ${v.msg}${note}`);
  }

  const ratcheted = rows.filter((r) => !r.generated && !isEvalFixture(r.rel)).length;
  const evalFixtures = rows.filter((r) => isEvalFixture(r.rel)).length;

  console.log('');
  for (const line of reportLines(rows)) console.log(line);

  if (failed) {
    console.error(`\n✗ check-skills-token-ratchet: ${failed} of ${covered.length} published bundle file(s) failed their check.`);
    process.exit(1);
  }
  console.log(
    `\n✓ check-skills-token-ratchet: ${ratcheted} authored bundle file(s) within their ceilings; `
    + `${covered.length - ratcheted - evalFixtures} generator-owned file(s) and ${evalFixtures} eval fixture(s) `
    + 'measured, not ratcheted.',
  );
}

/**
 * A throwaway skills tree, so the WALK itself is pinned against something whose
 * shape this test controls. Without it the enumeration cases can only ask the
 * real tree, and a walk that quietly stopped recursing would still satisfy
 * every one of them by returning the SKILL.md files it did find.
 *
 * @returns {{root: string, cleanup: () => void}}
 */
function fixtureTree() {
  const root = mkdtempSync(join(tmpdir(), 'skills-ratchet-'));
  const write = (rel, text) => {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  };
  write('skills/README.md', '# catalog front page\n');
  write('skills/demo/SKILL.md', '# demo\n');
  write('skills/demo/rules/nested.md', '# nested rule\n');
  write('skills/demo/evals/deep/deeper/case.md', '# deep case\n');
  write('skills/demo/references/_index.md', '# generated index\n');
  write('skills/not-a-skill/notes.md', '# a directory with no SKILL.md\n');
  return { root, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

// Returned by `selfTest()` only after its verdict is printed. The dispatch
// refuses anything else: a `return` that leaves the function above that line
// prints nothing and still exits 0 — a self-test that never finished, reported
// as one that passed (#13798).
const SELF_TEST_VERDICT = 'check-skills-token-ratchet self-test reached its verdict';

// ── The self-test's own battery roster and floor (#13489) ──────────────────
//
// A zero failure count used to be this self-test's ONLY success condition, so
// "every case held" and "the cases never ran" printed the same line. Closed the
// PR #13487 way: what is pinned is the registered NAMES, not a number.
//
// This self-test is TABLE-DRIVEN — one literal `cases` table, one loop over it,
// and a sink (`failed++`) that writes only when a case FAILS. Routing THAT
// sink through `registerCase()` would register a case only when it fails: a
// fully green run would register 0 and every battery would read DID NOT RUN, the
// floor inverted rather than installed. So the roster is the table's own rows.
// Each row's first column (its label) is a declared battery, verbatim, with a floor of 1, and
// `registerCase()` is the FIRST statement of the driving loop body — so the case
// is attributed to the row actually being run, whatever that row asserts
// afterwards. It stays first even where the body carries `continue`: the floor
// asserts REACH, and placing it after a guard reintroduces the very inversion
// this shape exists to avoid. There is no `battery()` opener: for a table-driven
// self-test the ROW is the battery, so attribution is the loop variable rather
// than a most-recently-opened section.
//
// ⛔ A pinned TOTAL is not the repair, and neither is a roster DERIVED from the
// table: `cases.length` moves with the table, so a deleted row would delete its
// own floor. The roster below is a LITERAL the table is checked against, which
// is what lets a deleted or renamed row name ITSELF in the refusal.
//
// The counts are a FLOOR, not an equality — a row that grows into several
// registrations must not red. 1 is the honest floor for a table row: the loop
// reaches it exactly once per run.
const SELF_TEST_BATTERIES = Object.freeze({
  'under the ceiling -> red (a ceiling above its measurement)': 1,
  'at the ceiling -> green': 1,
  'over the ceiling -> red': 1,
  'empty read -> red, not a skip (#4690)': 1,
  'the red names the file': 1,
  'the red names the measured count': 1,
  'the red names the ceiling': 1,
  'the red names the rule: deletion in the same file': 1,
  'the red rejects a re-wrap as payment': 1,
  'shrink direction — a shrunk file is red until its row is lowered to the measurement': 1,
  'the above-measurement red names the row': 1,
  'the above-measurement red names the measured count': 1,
  'the above-measurement red names the ceiling': 1,
  'the above-measurement red names the gap': 1,
  'the above-measurement red tells the author to lower the row to the measurement': 1,
  'the above-measurement red is not the over-ceiling red': 1,
  'one token above the measurement is red (the reading that was missed)': 1,
  'the gate declares its registry shrink-only in author-facing text': 1,
  'the over-ceiling remedy carries the authority token': 1,
  'the unpriced-file remedy carries the authority token': 1,
  'no remedy tells the author to raise a ceiling': 1,
  'the raise is bound to a quoted maintainer ruling': 1,
  'the standing path names its ruling of record': 1,
  'the standing path requires deletion of restatement in the same file': 1,
  'the standing path pins the row AT the measurement': 1,
  'a raise with no deletion shown and no ruling quoted stays red': 1,
  'four ASCII bytes are one token': 1,
  'five ASCII bytes round up to two': 1,
  'the unit is UTF-8 BYTES, not JS characters (a 3-byte CJK char is not free)': 1,
  'empty text counts zero, which the verdict turns red': 1,
  'the unpriced line is the one the stamp writer rewrites': 1,
  'the writer\'s probe moves only the stamp line, never a compatibility pin': 1,
  'a stamp change of any width moves no count (17.7.0 -> 18.10.0-next.12)': 1,
  'a zero-headroom file stays green at every stamp width': 1,
  'priced whole, the widest stamp reds that same file (the rows above are not vacuous)': 1,
  'one authored byte over a zero-headroom ceiling is red at every stamp width': 1,
  'a version-shaped string outside the stamp is priced': 1,
  'a file the version script does not stamp is priced whole': 1,
  'a stamped file whose writer finds no stamp is priced whole': 1,
  'the stamped set is the version script\'s: exactly the real SKILL.md files': 1,
  'on every real stamped file the unpriced line is its metadata.version stamp': 1,
  'the header\'s hand audit reproduces every real stamped count': 1,
  'real bundle: each stamped file reads exactly the re-pin below its basis-stamp count, nothing else moves': 1,
  'the stamp-line re-pin is recorded': 1,
  'the unpriced body bytes are exactly the version values the writer owns, never a range, name or history version': 1,
  'a body pin change of any width moves no count (18.3.0 -> 18.10.0-next.12)': 1,
  'one authored byte over a zero-headroom body-pinned ceiling is red at every pin width': 1,
  'a file the version script does not body-pin is priced whole': 1,
  'on every real body-pinned file the unpriced bytes are exactly the non-history versions the reader finds': 1,
  'the header\'s hand audit reproduces every real body-pinned count': 1,
  'the body-pin re-pin is recorded': 1,
  'the catalog is discovered from disk': 1,
  'every discovered file lives under a published skill directory': 1,
  'a discovered file with no ceiling is RED': 1,
  'the unpriced red names the file and its measured count': 1,
  'every discovered AUTHORED file carries a ceiling today': 1,
  'every ceiling names a file the enumeration finds': 1,
  'every ceiling is a positive integer': 1,
  'the walk descends past SKILL.md into rules/': 1,
  'the walk descends arbitrarily deep': 1,
  'a directory carrying no SKILL.md is skipped whole': 1,
  'skills/README.md is outside the population (population 3)': 1,
  'the fixture walk finds exactly its four in-skill files': 1,
  'the real population is more than one file per skill': 1,
  'the real population reaches rules/ and hand-authored references/': 1,
  'a generated _index.md is recognised as generator-owned': 1,
  'the react-blocks contract is recognised as generator-owned': 1,
  'a hand-authored reference is NOT generator-owned': 1,
  'a hand-authored rule is NOT generator-owned': 1,
  'a SKILL.md is NOT generator-owned': 1,
  'a generator-owned file with no ceiling is GREEN, not an unpriced red': 1,
  'its green names the generator that owns it': 1,
  'its green says measured-but-not-ratcheted': 1,
  'a CEILINGS row on a generator-owned file is RED': 1,
  'that red explains the wrong-actor reason': 1,
  'no ceiling names a generator-owned path': 1,
  'the boundary does not swallow the population': 1,
  'the boundary excludes something (it is not inert)': 1,
  'the excluded set is exactly these generator-owned paths': 1,
  'the unpriced red covers a file INSIDE a skill, not just a new skill': 1,
  'the unpriced red routes a genuine generator output to the register, not to a second list': 1,
  'the main basis sha is recorded': 1,
  'the pending-#10402 basis sha is recorded': 1,
  'exactly the two #10402 files are pinned on the second basis': 1,
  'both second-basis files carry a ceiling': 1,
  'the internal-id-strip basis sha is recorded': 1,
  'the re-measure lowered the SKILL.md subtotal': 1,
  'the #12392 extension basis sha is recorded': 1,
  'the extension priced more than the SKILL.md files alone': 1,
  'every SKILL.md still carries its own ceiling': 1,
  'the catalog has SKILL.md files to price, so the pin above is not vacuous': 1,
  'the report prints a whole-bundle total': 1,
  'the report prints a per-file net delta against the ceiling': 1,
  'the report names the counting convention': 1,
  'a generator-owned file is counted in the bundle total': 1,
  'a generator-owned file is NOT counted into the ratcheted subtotal': 1,
  'the report separates the generator-owned subtotal': 1,
  'an evals/** path is an eval fixture': 1,
  'a nested evals/** path is an eval fixture': 1,
  'a SKILL.md, a rule and a hand-authored reference are NOT eval fixtures': 1,
  'an evals/ directory outside a skill directory is NOT an eval fixture': 1,
  'an eval fixture with no ceiling is GREEN, not an unpriced red': 1,
  'its green says eval fixture, measured but not ratcheted': 1,
  'a CEILINGS row on an eval fixture is RED': 1,
  'that red names the ruling that took evals out of the priced population': 1,
  'no ceiling names an eval fixture': 1,
  'the real tree has eval fixtures (the population is not inert)': 1,
  'the walk still finds eval fixtures, so they are measured': 1,
  'an eval fixture is counted in the bundle total': 1,
  'an eval fixture is NOT counted into the ratcheted subtotal': 1,
  'the report separates the eval-fixture subtotal': 1,
});

// DELETING an entry silences that battery's floor exactly as effectively as
// zeroing it, so the roster's own size is pinned too. This pin is also half of
// the duplicate-label refusal: two rows sharing a label collapse to ONE key in
// the literal above, so the roster falls below this number; the table
// cross-check in the floor block is the other half, and names WHICH label
// collided.
const SELF_TEST_BATTERY_FLOOR = 111;

function selfTest() {
  const rel = 'skills/objectstack-ui/SKILL.md';
  const over = verdict(rel, 26000, 25154).msg;
  // Each above-measurement case reads the verdict AND its text, so none of
  // them can hold on a green message that happens to carry the same numbers.
  const underVerdict = verdict(rel, 20000, 25154);
  const under = underVerdict.msg;
  const underSays = (text) => [underVerdict.ok, under.includes(text)];
  const unpriced = verdict('skills/objectstack-new/SKILL.md', 4000, undefined).msg;
  const discovered = discoverBundleFiles();
  const authored = discovered.filter((p) => !generatorOwning(p) && !isEvalFixture(p));
  const generated = discovered.filter((p) => generatorOwning(p));
  const evalFixtures = discovered.filter((p) => isEvalFixture(p));

  // The population-1b fixtures (ruling record 6513306068, letter B), real paths.
  const evalReal = 'skills/objectstack-ui/evals/README.md';
  const evalGreen = verdict(evalReal, 335, undefined);
  const evalPriced = verdict(evalReal, 335, 335);

  // The #12392 boundary fixtures, all real paths on this tree.
  const genIndex = 'skills/objectstack-ai/references/_index.md';
  const genContract = 'skills/objectstack-ui/references/react-blocks.md';
  const authoredRef = 'skills/objectstack-data/references/data-hooks.md';
  const authoredRule = 'skills/objectstack-data/rules/relationships.md';
  const genGreen = verdict(genIndex, 754, undefined, generatorOwning(genIndex));
  const genPriced = verdict(genIndex, 754, 754, generatorOwning(genIndex));
  const unpricedNested = verdict(authoredRule, 3778, undefined, null).msg;

  const fixture = fixtureTree();
  let walked;
  try {
    walked = discoverBundleFiles(fixture.root);
  } finally {
    fixture.cleanup();
  }

  const skillMdCeilings = [...CEILINGS.entries()].filter(([p]) => p.endsWith('/SKILL.md'));
  // The catalog's SKILL.md population, read off the REAL tree the way the gate
  // reads it — never a typed count. A literal here (it was 11) turns a skill
  // deleted by ruling into a self-test red that names no file, and a skill
  // added without a row into a green: the walk is what says how many there are,
  // and the case below asks only that every one of them is priced.
  const skillMdOnDisk = discoverBundleFiles().filter((p) => /^skills\/[^/]+\/SKILL\.md$/.test(p)).length;

  // The release-stamp fixtures ("ONE EXCLUSION" in the header). The head carries
  // a `compatibility:` pin because the writer rewrites those too, and padded so
  // the BASIS spelling is a whole number of tokens both priced whole and with
  // its 20-byte stamp line out: a ceiling set at its count has zero headroom, so
  // one more authored byte is red — the row that proves the padding is right is
  // "one authored byte over" below.
  const stampHead = (v) => '---\nname: x\ncompatibility: Requires @objectstack/spec 17.x\nmetadata:\n'
    + `  author: objectstack-ai\n  version: "${v}"\n---\n\n# body\n`;
  const stampPad = '.'.repeat((4 - (Buffer.byteLength(stampHead(STAMP_LINE_REPIN.stamp), 'utf8') % 4)) % 4);
  const stampFixture = (v, extra = '') => `${stampHead(v)}${stampPad}${extra}`;
  const priced = (text) => pricedTokens(text, { stamped: true });
  const basisStamp = stampFixture(STAMP_LINE_REPIN.stamp);
  const zeroHeadroom = priced(basisStamp);
  // Widths a release has produced or plausibly will: stable, first prerelease, a
  // minor gaining a digit, a two-digit prerelease counter, a three-digit major.
  const stampWidths = [STAMP_LINE_REPIN.stamp, '18.0.0-next.0', '18.9.0', '18.10.0', '18.10.0-next.12', '100.0.0'];
  // A version-shaped string in prose and a `version:` line in a code block —
  // both priced. Padded to whole tokens so its price is exactly its length / 4.
  const proseRaw = 'pin 18.10.0-next.12 in prose\n```yaml\nmetadata:\n  version: "18.10.0"\n```\n';
  const prose = `${proseRaw}${'.'.repeat((4 - (Buffer.byteLength(proseRaw, 'utf8') % 4)) % 4)}`;
  const probeMoves = (text) => {
    const after = deriveFrontmatter(text, STAMP_PROBE).text.split('\n');
    return text.split('\n').filter((line, i) => line !== after[i]);
  };
  // The one counterfactual the re-pin needs: this file as the basis tree would
  // have stamped it. Only the stamp line is re-spelled — by the writer, at the
  // index `stampLine` names — so nothing else in the file is touched.
  const atBasisStamp = (text) => {
    const at = stampLine(text);
    if (!at) return text;
    const lines = text.split('\n');
    lines[at.index] = deriveFrontmatter(text, writerAnswering(STAMP_LINE_REPIN.stamp)).text.split('\n')[at.index];
    return lines.join('\n');
  };
  const stampedOnDisk = new Set(stampedSkillPaths());
  const realStamped = discovered.filter((p) => stampedOnDisk.has(p))
    .map((p) => ({ p, text: readFileSync(join(REPO_ROOT, p), 'utf8') }));
  const notTheStamp = realStamped.filter(({ text }) => {
    const at = stampLine(text);
    const read = extractMetadataVersion(text);
    return !(at && read.ok && /^\s+version:/.test(at.line) && at.line.includes(read.value));
  }).map(({ p }) => p);
  // `grep -m1 -E '^[[:space:]]+version:' FILE | wc -c`, as the header spells it.
  const handAudit = (text) => {
    const first = text.split('\n').find((l) => /^\s+version:/.test(l));
    const minus = first === undefined ? 0 : Buffer.byteLength(`${first}\n`, 'utf8');
    return Math.ceil((Buffer.byteLength(text, 'utf8') - minus) / 4);
  };
  const handAuditMisses = realStamped.filter(({ text }) => handAudit(text) !== priced(text)).map(({ p }) => p);
  // Old reading (everything priced, at the stamp the old ceilings were measured
  // with) minus new reading must be the re-pin on every stamped file: the rows
  // moved by exactly that, so the headroom is the same number. Every other file
  // must read exactly as it did.
  const repinMisses = discovered.filter((p) => {
    const text = readFileSync(join(REPO_ROOT, p), 'utf8');
    if (!stampedOnDisk.has(p)) return pricedTokens(text) !== countTokens(text);
    return countTokens(atBasisStamp(text)) - priced(text) !== STAMP_LINE_REPIN.tokens;
  });

  // The body-pin fixtures ("SECOND EXCLUSION" in the header): two install pins
  // the writer owns (one with a range), a history sentence it leaves alone, and
  // padding so the basis spelling is a whole number of tokens priced either way.
  const pinBody = (v) => '# Bootstrap\n\n```json\n{\n  "@objectstack/spec": "' + v + '",\n  "@objectstack/cli": "^' + v
    + '"\n}\n```\n\nRemoved in @objectstack/spec 16.0.0.\n';
  const pinPad = '.'.repeat((4 - (Buffer.byteLength(pinBody(BODY_PIN_REPIN.value), 'utf8') % 4)) % 4);
  const pinFixture = (v, extra = '') => `${pinBody(v)}${pinPad}${extra}`;
  const pinPriced = (text) => pricedTokens(text, { bodyPinned: true });
  const pinZeroHeadroom = pinPriced(pinFixture(BODY_PIN_REPIN.value));
  const bodyOnDisk = new Set(bodyPinnedPaths());
  const realBodyPinned = discovered.filter((p) => bodyOnDisk.has(p))
    .map((p) => ({ p, text: readFileSync(join(REPO_ROOT, p), 'utf8') }));
  const readerBytes = (text) => extractBodyVersions(text).filter((v) => !v.history)
    .reduce((n, v) => n + Buffer.byteLength(v.version, 'utf8'), 0);
  const pinValueMisses = realBodyPinned.filter(({ text }) => bodyPinValues(text).bytes !== readerBytes(text)).map(({ p }) => p);
  // The header's grep | sed | tr | wc, in JS, on files whose owned versions are all install pins.
  const pinHandAudit = (text) => {
    const values = [...text.matchAll(/"@objectstack\/[a-z0-9-]+"\s*:\s*"[~^]?([0-9][^"]*)"/g)].map((m) => m[1]);
    return Math.ceil((Buffer.byteLength(text, 'utf8') - Buffer.byteLength(values.join(''), 'utf8')) / 4);
  };
  const allInstall = ({ text }) => extractBodyVersions(text).filter((v) => !v.history).every((v) => v.shape === 'install');
  const pinHandAuditMisses = realBodyPinned.filter((f) => !allInstall(f) || pinHandAudit(f.text) !== pinPriced(f.text))
    .map(({ p }) => p);

  const cases = [
    // ── ratchet semantics ────────────────────────────────────────────────
    ['under the ceiling -> red (a ceiling above its measurement)', verdict(rel, 25000, 25154).ok, false],
    ['at the ceiling -> green', verdict(rel, 25154, 25154).ok, true],
    ['over the ceiling -> red', verdict(rel, 25155, 25154).ok, false],
    ['empty read -> red, not a skip (#4690)', verdict(rel, 0, 25154).ok, false],
    ['the red names the file', over.includes(rel), true],
    ['the red names the measured count', over.includes('26000'), true],
    ['the red names the ceiling', over.includes('25154'), true],
    ['the red names the rule: deletion in the same file', over.includes('IN THE SAME FILE'), true],
    ['the red rejects a re-wrap as payment', over.includes('never a re-wrap'), true],
    // Shrink-only, pinned in the DIRECTION it runs: a file measured below its
    // ceiling is red until the PR that shrank it lowers its row, and the red
    // carries all three numbers. Green, the freed tokens were budget a later
    // raise spent with no deletion shown. Nothing here rewrites a ceiling —
    // the map is edited by a person, in a PR, in one direction.
    ['shrink direction — a shrunk file is red until its row is lowered to the measurement',
      [verdict(rel, 20000, 25154).ok, verdict(rel, 20000, 20000).ok], [false, true]],
    ['the above-measurement red names the row', underSays(rel), [false, true]],
    ['the above-measurement red names the measured count', underSays('20000 tokens'), [false, true]],
    ['the above-measurement red names the ceiling', underSays('ceiling is 25154'), [false, true]],
    ['the above-measurement red names the gap', underSays('above the measurement by 5154'), [false, true]],
    ['the above-measurement red tells the author to lower the row to the measurement',
      underSays('Lower the row to 20000'), [false, true]],
    ['the above-measurement red is not the over-ceiling red',
      [underVerdict.ok, under.includes('over by'), under === over, under.includes(RATCHET_AUTHORITY_MARKER)],
      [false, false, false, false]],
    ['one token above the measurement is red (the reading that was missed)', verdict(rel, 6273, 6274).ok, false],
    ['the gate declares its registry shrink-only in author-facing text', over.includes('shrink-only'), true],

    // ── remedy authority (#8435) ─────────────────────────────────────────
    ['the over-ceiling remedy carries the authority token', over.includes(RATCHET_AUTHORITY_MARKER), true],
    ['the unpriced-file remedy carries the authority token', unpriced.includes(RATCHET_AUTHORITY_MARKER), true],
    // The convention's actual content: the author is never handed the steps for
    // loosening the ratchet. Pinned as an ABSENCE, because that is the shape
    // the failure takes — a helpful sentence appended a year from now.
    ['no remedy tells the author to raise a ceiling', /raise (?:the |a |its )?ceiling to|bump the ceiling|update the ceiling to/i.test(`${over} ${unpriced} ${under}`), false],
    ['the raise is bound to a quoted maintainer ruling', over.includes('quotes the standing maintainer ruling'), true],
    // The standing path (ruling record 6513306068, letter B): both conditions
    // and the pin are in the author-facing text, because the script cannot
    // read a diff or a PR body — the seat's contract-review record checks
    // them, and this text is what it checks against.
    ['the standing path names its ruling of record', over.includes('6513306068'), true],
    ['the standing path requires deletion of restatement in the same file',
      over.includes('deletion of restatement in the same file'), true],
    ['the standing path pins the row AT the measurement', over.includes('pinned AT the measurement'), true],
    ['a raise with no deletion shown and no ruling quoted stays red',
      over.includes('no deletion shown and no ruling quoted stays red'), true],

    // ── the counting convention ──────────────────────────────────────────
    ['four ASCII bytes are one token', countTokens('abcd'), 1],
    ['five ASCII bytes round up to two', countTokens('abcde'), 2],
    ['the unit is UTF-8 BYTES, not JS characters (a 3-byte CJK char is not free)', countTokens('中'), 1],
    ['empty text counts zero, which the verdict turns red', countTokens(''), 0],

    // ── the release-stamp line (ruling record 6139629628 item 2, A2′) ─────
    ['the unpriced line is the one the stamp writer rewrites',
      stampLine(basisStamp)?.line, `  version: "${STAMP_LINE_REPIN.stamp}"`],
    ['the writer\'s probe moves only the stamp line, never a compatibility pin',
      probeMoves(basisStamp), [`  version: "${STAMP_LINE_REPIN.stamp}"`]],
    ['a stamp change of any width moves no count (17.7.0 -> 18.10.0-next.12)',
      [...new Set(stampWidths.map((v) => priced(stampFixture(v))))], [zeroHeadroom]],
    ['a zero-headroom file stays green at every stamp width',
      stampWidths.every((v) => verdict(rel, priced(stampFixture(v)), zeroHeadroom).ok), true],
    ['priced whole, the widest stamp reds that same file (the rows above are not vacuous)',
      verdict(rel, countTokens(stampFixture('18.10.0-next.12')), countTokens(basisStamp)).ok, false],
    ['one authored byte over a zero-headroom ceiling is red at every stamp width',
      stampWidths.map((v) => verdict(rel, priced(stampFixture(v, 'x')), zeroHeadroom).ok), stampWidths.map(() => false)],
    ['a version-shaped string outside the stamp is priced',
      priced(stampFixture(STAMP_LINE_REPIN.stamp, prose)) - zeroHeadroom, Buffer.byteLength(prose, 'utf8') / 4],
    ['a file the version script does not stamp is priced whole',
      pricedTokens(basisStamp, { stamped: false }), countTokens(basisStamp)],
    ['a stamped file whose writer finds no stamp is priced whole',
      priced('# no frontmatter, so no stamp\n'), countTokens('# no frontmatter, so no stamp\n')],
    ['the stamped set is the version script\'s: exactly the real SKILL.md files',
      [...stampedOnDisk], discovered.filter((p) => /^skills\/[^/]+\/SKILL\.md$/.test(p))],
    ['on every real stamped file the unpriced line is its metadata.version stamp', notTheStamp, []],
    ['the header\'s hand audit reproduces every real stamped count', handAuditMisses, []],
    ['real bundle: each stamped file reads exactly the re-pin below its basis-stamp count, nothing else moves',
      repinMisses, []],
    // Same reason as the basis pins below: nothing else reads these, so a record
    // drifting from the rows it explains would do so in silence.
    ['the stamp-line re-pin is recorded', { ...STAMP_LINE_REPIN }, { basis: 'd4aaeaf0e', stamp: '17.7.0', tokens: 5 }],

    // ── the body pin values (#31115, ruling B) ───────────────────────────
    ['the unpriced body bytes are exactly the version values the writer owns, never a range, name or history version',
      bodyPinValues(pinFixture(BODY_PIN_REPIN.value)), { count: 2, bytes: 2 * Buffer.byteLength(BODY_PIN_REPIN.value, 'utf8') }],
    ['a body pin change of any width moves no count (18.3.0 -> 18.10.0-next.12)',
      [...new Set([BODY_PIN_REPIN.value, ...stampWidths].map((v) => pinPriced(pinFixture(v))))], [pinZeroHeadroom]],
    ['one authored byte over a zero-headroom body-pinned ceiling is red at every pin width',
      stampWidths.map((v) => verdict(rel, pinPriced(pinFixture(v, 'x')), pinZeroHeadroom).ok), stampWidths.map(() => false)],
    ['a file the version script does not body-pin is priced whole',
      pricedTokens(pinFixture(BODY_PIN_REPIN.value), { bodyPinned: false }), countTokens(pinFixture(BODY_PIN_REPIN.value))],
    ['on every real body-pinned file the unpriced bytes are exactly the non-history versions the reader finds',
      [realBodyPinned.length > 0, pinValueMisses], [true, []]],
    ['the header\'s hand audit reproduces every real body-pinned count', pinHandAuditMisses, []],
    ['the body-pin re-pin is recorded', { ...BODY_PIN_REPIN },
      { basis: 'f2abd476', file: 'skills/objectstack-platform/references/bootstrap.md', pins: 5, value: '18.3.0', tokens: 8 }],

    // ── enumeration, never a hand list ───────────────────────────────────
    ['the catalog is discovered from disk', discovered.length > 0, true],
    ['every discovered file lives under a published skill directory',
      discovered.every((p) => /^skills\/[^/]+\/.+/.test(p)), true],
    // The hole the enumeration exists to close: a twelfth published skill must
    // not land unpriced. A hand list would simply not mention it.
    ['a discovered file with no ceiling is RED', verdict('skills/objectstack-new/SKILL.md', 4000, undefined).ok, false],
    ['the unpriced red names the file and its measured count',
      unpriced.includes('skills/objectstack-new/SKILL.md') && unpriced.includes('4000'), true],
    ['every discovered AUTHORED file carries a ceiling today', authored.filter((p) => !CEILINGS.has(p)), []],
    ['every ceiling names a file the enumeration finds', [...CEILINGS.keys()].filter((p) => !discovered.includes(p)), []],
    ['every ceiling is a positive integer',
      [...CEILINGS.values()].every((n) => Number.isInteger(n) && n > 0), true],

    // ── #12392: the walk actually recurses ───────────────────────────────
    // The vacuity direction, pinned on a tree this test built: a walk that
    // stopped at SKILL.md would pass every real-tree case above by returning
    // the 11 files it still found. These fail loudly instead.
    ['the walk descends past SKILL.md into rules/', walked.includes('skills/demo/rules/nested.md'), true],
    ['the walk descends arbitrarily deep', walked.includes('skills/demo/evals/deep/deeper/case.md'), true],
    ['a directory carrying no SKILL.md is skipped whole',
      walked.some((p) => p.startsWith('skills/not-a-skill/')), false],
    ['skills/README.md is outside the population (population 3)', walked.includes('skills/README.md'), false],
    ['the fixture walk finds exactly its four in-skill files', walked.length, 4],
    // The same non-vacuity, asserted against the REAL tree: the population must
    // be strictly larger than the SKILL.md set it used to be, or #12392's
    // extension has silently reverted to what it replaced.
    ['the real population is more than one file per skill', authored.length > skillMdCeilings.length, true],
    ['the real population reaches rules/ and hand-authored references/',
      authored.includes(authoredRule) && authored.includes(authoredRef), true],

    // ── #12392: the authored/generated boundary ──────────────────────────
    // The boundary is the register's answer, never a local regexp. These pin
    // that the reuse is wired and pointing the right way in BOTH directions.
    ['a generated _index.md is recognised as generator-owned', generatorOwning(genIndex)?.id, 'spec-skill-refs'],
    ['the react-blocks contract is recognised as generator-owned', generatorOwning(genContract)?.id, 'spec-react-blocks'],
    ['a hand-authored reference is NOT generator-owned', generatorOwning(authoredRef), null],
    ['a hand-authored rule is NOT generator-owned', generatorOwning(authoredRule), null],
    ['a SKILL.md is NOT generator-owned', generatorOwning(rel), null],
    // Generated files are measured, never ratcheted — and the green says so.
    ['a generator-owned file with no ceiling is GREEN, not an unpriced red', genGreen.ok, true],
    ['its green names the generator that owns it', genGreen.msg.includes('gen:skill-refs'), true],
    ['its green says measured-but-not-ratcheted', genGreen.msg.includes('not ratcheted'), true],
    // The contradiction guard: pricing a generated file reds on regeneration,
    // so the row itself is the error, caught here rather than by the regen.
    ['a CEILINGS row on a generator-owned file is RED', genPriced.ok, false],
    ['that red explains the wrong-actor reason', genPriced.msg.includes('regeneration'), true],
    ['no ceiling names a generator-owned path', [...CEILINGS.keys()].filter((p) => generatorOwning(p)), []],
    // The vacuity direction for the boundary predicate itself: a predicate that
    // answered "generated" for everything would price NOTHING and stay green.
    ['the boundary does not swallow the population', authored.length > 0, true],
    ['the boundary excludes something (it is not inert)', generated.length > 0, true],
    // THE TRIPWIRE (see the header's "known limit of the reuse"). The excluded
    // set is pinned by name, so a hand-authored file that happens to match a
    // generated spelling cannot slip out of pricing unnoticed — it changes this
    // list, reds here, and gets a human's eyes.
    ['the excluded set is exactly these generator-owned paths', generated, [
      'skills/objectstack-ai/references/_index.md',
      'skills/objectstack-api/references/_index.md',
      'skills/objectstack-automation/references/_index.md',
      'skills/objectstack-data/references/_index.md',
      'skills/objectstack-formula/references/_index.md',
      'skills/objectstack-i18n/references/_index.md',
      'skills/objectstack-platform/references/_index.md',
      'skills/objectstack-project/references/platform-catalog.md',
      'skills/objectstack-query/references/_index.md',
      'skills/objectstack-ui/references/_index.md',
      'skills/objectstack-ui/references/react-blocks.md',
    ]],
    // The extension's own red, on a real newly-priced path: the message has to
    // name the authored-bundle rule, not the old SKILL.md-only one.
    ['the unpriced red covers a file INSIDE a skill, not just a new skill',
      unpricedNested.includes('hand-authored published bundle file'), true],
    ['the unpriced red routes a genuine generator output to the register, not to a second list',
      unpricedNested.includes('check-governed-merges.mjs') && unpricedNested.includes('never in a second list'), true],

    // ── the two-basis pin (#10402) ───────────────────────────────────────
    // Enforcement cannot hold this: both shas run perfectly green whatever they
    // say, because the gate never reads them. Without these cases the recorded
    // provenance drifts from the numbers it explains, silently.
    ['the main basis sha is recorded', CEILING_BASIS.main, '465bfce90'],
    ['the pending-#10402 basis sha is recorded', CEILING_BASIS.pending10402, '7228d6c25'],
    ['exactly the two #10402 files are pinned on the second basis',
      CEILING_BASIS.from10402.join(','),
      'skills/objectstack-data/SKILL.md,skills/objectstack-platform/SKILL.md'],
    ['both second-basis files carry a ceiling', CEILING_BASIS.from10402.every((p) => CEILINGS.has(p)), true],

    // ── the internal-id strip re-measure ─────────────────────────────────
    // Same reason as the two pins above: the gate never reads this sha, so a
    // recorded provenance that drifts from the numbers it explains does so in
    // silence. Pinned here, it moves only when someone means to move it.
    ['the internal-id-strip basis sha is recorded', CEILING_BASIS.strippedInternalIds, '3f571a6d2'],
    // The direction, asserted rather than assumed: this re-measure LOWERED the
    // bundle. A future edit that re-measures upward has to change this number
    // and meet the maintainer-ruling bar in the header while doing it.
    // ⚠️ Scoped to the SKILL.md rows since #12392 widened the map: summing ALL
    // ceilings would compare this re-measure's subtotal against a total that
    // now includes 27 rows it never touched, which is a different claim.
    // 117943 -> 118095: shifted by exactly the +152 ruling-authorized raise on
    // the pm-dispatch row (2026-08-27 「tong y 4」, see that row), so the strip's
    // lowering claim keeps its original slack instead of being silently eaten.
    // 118095 -> 118910: same operation for the 2026-08-31 app-repo-principles
    // raise (see the block above the map), which lands on FOUR SKILL.md rows —
    // platform +279, ui +302, data +109, automation +125 = +815. The fifth row
    // of that raise, `objectstack-data/rules/validation.md`, is not a SKILL.md
    // and correctly does not shift this pin. Subtotal after: 118830, i.e. the
    // same 80 tokens of slack the strip's claim had before either raise — which
    // is the point of shifting rather than widening.
    // 118910 -> 119068: same operation for the 2026-09-01 axis-weighting raise
    // on the pm-dispatch row (+158, see that row) — one SKILL.md row, so the
    // shift equals the raise exactly, and the strip's claim keeps the same 80
    // tokens of slack it has carried since before any of the three raises.
    ['the re-measure lowered the SKILL.md subtotal',
      skillMdCeilings.reduce((a, [, n]) => a + n, 0) < 119068, true],

    // ── the #12392 extension basis ───────────────────────────────────────
    // Same reasoning as the pins above: the gate never reads this sha, so it
    // drifts from the rows it explains in silence unless something pins it.
    ['the #12392 extension basis sha is recorded', CEILING_BASIS.bundleExtension, 'c026b0d2d'],
    // The extension's whole point, as a number: the priced population is no
    // longer one file per skill. If a future edit collapses it back, this is
    // the case that says so out loud.
    ['the extension priced more than the SKILL.md files alone', CEILINGS.size > skillMdCeilings.length, true],
    ['every SKILL.md still carries its own ceiling', skillMdCeilings.length, skillMdOnDisk],
    ['the catalog has SKILL.md files to price, so the pin above is not vacuous', skillMdOnDisk > 0, true],

    // ── the report line ──────────────────────────────────────────────────
    ['the report prints a whole-bundle total',
      reportLines([{ rel, tokens: 10, ceiling: 20 }]).some((l) => l.includes('bundle total (repository tree; evals/ do not ship)')), true],
    ['the report prints a per-file net delta against the ceiling',
      reportLines([{ rel, tokens: 30, ceiling: 20 }]).some((l) => l.includes('(+10)')), true],
    ['the report names the counting convention',
      reportLines([]).some((l) => l.includes(TOKEN_CONVENTION)), true],
    // #12392's headline complaint was that this gate could not produce a
    // whole-tree delta — its number was byte-identical across a PR that changed
    // three published files. A generated file must therefore move the bundle
    // total even though it moves no ceiling.
    ['a generator-owned file is counted in the bundle total',
      reportLines([{ rel: genIndex, tokens: 754, ceiling: undefined, generated: generatorOwning(genIndex) }])
        .some((l) => l.includes('bundle total (repository tree; evals/ do not ship)') && l.includes('754')), true],
    ['a generator-owned file is NOT counted into the ratcheted subtotal',
      reportLines([{ rel: genIndex, tokens: 754, ceiling: undefined, generated: generatorOwning(genIndex) }])
        .some((l) => l.includes('ratcheted (authored)') && / 0 \/ +0/.test(l)), true],
    ['the report separates the generator-owned subtotal',
      reportLines([]).some((l) => l.includes('generator-owned (measured, not ratcheted)')), true],

    // ── #27847: eval fixtures leave the priced population (ruling 6513306068 B) ──
    // Membership is the path alone — `evals/` directly under a skill directory —
    // pinned in both directions, and the walk still measures them.
    ['an evals/** path is an eval fixture', isEvalFixture(evalReal), true],
    ['a nested evals/** path is an eval fixture', isEvalFixture('skills/demo/evals/deep/deeper/case.md'), true],
    ['a SKILL.md, a rule and a hand-authored reference are NOT eval fixtures',
      [rel, authoredRule, authoredRef].map(isEvalFixture), [false, false, false]],
    ['an evals/ directory outside a skill directory is NOT an eval fixture',
      [isEvalFixture('evals/x.json'), isEvalFixture('skills/README.md'), isEvalFixture('skills/demo/rules/evals/x.md')],
      [false, false, false]],
    // Leg one of the ruling: an eval file is not priced, but it is still printed.
    ['an eval fixture with no ceiling is GREEN, not an unpriced red', evalGreen.ok, true],
    ['its green says eval fixture, measured but not ratcheted',
      evalGreen.msg.includes('eval fixture') && evalGreen.msg.includes('not ratcheted'), true],
    ['a CEILINGS row on an eval fixture is RED', evalPriced.ok, false],
    ['that red names the ruling that took evals out of the priced population', evalPriced.msg.includes('6513306068'), true],
    ['no ceiling names an eval fixture', [...CEILINGS.keys()].filter(isEvalFixture), []],
    ['the real tree has eval fixtures (the population is not inert)', evalFixtures.length > 0, true],
    ['the walk still finds eval fixtures, so they are measured', walked.includes('skills/demo/evals/deep/deeper/case.md'), true],
    ['an eval fixture is counted in the bundle total',
      reportLines([{ rel: evalReal, tokens: 335, ceiling: undefined }])
        .some((l) => l.includes('bundle total (repository tree; evals/ do not ship)') && l.includes('335')), true],
    ['an eval fixture is NOT counted into the ratcheted subtotal',
      reportLines([{ rel: evalReal, tokens: 335, ceiling: undefined }])
        .some((l) => l.includes('ratcheted (authored)') && / 0 \/ +0/.test(l)), true],
    ['the report separates the eval-fixture subtotal',
      reportLines([]).some((l) => l.includes('eval fixtures (measured, not ratcheted)')), true],
  ];

  // The ledger this self-test's floor is evaluated against (#13489).
  const batterySeen = new Map();
  const registerCase = (name) => {
    batterySeen.set(name, (batterySeen.get(name) ?? 0) + 1);
  };

  let failed = 0;
  for (const [name, actual, expected] of cases) {
    registerCase(name);
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) failed++;
    console.log(`  ${ok ? '✓' : '✗'} ${name}${ok ? '' : `  (got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)})`}`);
  }
  // ── The floor: every declared row RAN, and ran its case (#13489) ───────
  //
  // Evaluated after every row has had its chance and BEFORE the verdict, so the
  // success line below can only be printed by a run in which the set of rows
  // that registered EQUALS the set declared. A set difference names WHICH row
  // stopped; a count says only that something did.
  const floorFailure = (message) => {
    console.error(`✗ self-test floor: ${message}`);
    failed++;
  };
  const declaredBatteries = Object.keys(SELF_TEST_BATTERIES);
  let floorBreached = false;
  if (declaredBatteries.length < SELF_TEST_BATTERY_FLOOR) {
    floorBreached = true;
    floorFailure(
      `SELF_TEST_BATTERIES declares ${declaredBatteries.length} batteries, below the pinned ` +
        `${SELF_TEST_BATTERY_FLOOR} — a battery deleted from the roster takes its own floor with it.`,
    );
  }
  const rowLabels = cases.map(([name]) => name);
  const duplicated = [...new Set(rowLabels.filter((name, i) => rowLabels.indexOf(name) !== i))];
  if (duplicated.length > 0) {
    floorBreached = true;
    floorFailure(
      `the cases table uses ${duplicated.map((n) => JSON.stringify(n)).join(', ')} as a row label more than once — ` +
        'two rows sharing a label are ONE battery, so the second can stop running while the first keeps the floor met.',
    );
  }
  for (const [name, count] of batterySeen) {
    if (declaredBatteries.includes(name)) continue;
    floorBreached = true;
    floorFailure(
      `self-test battery "${name}" registered ${count} case(s) but is not declared in ` +
        'SELF_TEST_BATTERIES — a case attributed to no declared battery is one nothing floors.',
    );
  }
  for (const name of declaredBatteries) {
    const count = batterySeen.get(name) ?? 0;
    if (count >= SELF_TEST_BATTERIES[name]) continue;
    floorBreached = true;
    floorFailure(
      count === 0
        ? `self-test battery "${name}" DID NOT RUN — 0 cases registered, ${SELF_TEST_BATTERIES[name]} pinned. ` +
          'The verdict below would have claimed that case holds.'
        : `self-test battery "${name}" registered ${count} case(s), below its pinned floor of ` +
          `${SELF_TEST_BATTERIES[name]} — cases that used to run no longer do.`,
    );
  }
  if (floorBreached) {
    floorFailure(
      'A battery at or below its floor means cases STOPPED RUNNING — the battery is the bug, not the ' +
        'number. Find what stopped registering (a deleted row, a renamed label, a loop that no longer ' +
        'reaches it) and restore it.',
    );
  }

  if (failed) {
    console.error(`✗ check-skills-token-ratchet self-test: ${failed} failure(s) (cases and floor).`);
    process.exit(1);
  }
  console.log(`✓ check-skills-token-ratchet self-test: ${cases.length} cases pass.`);

  return SELF_TEST_VERDICT;
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
    if (selfTest() !== SELF_TEST_VERDICT) {
      console.error(
        '\n✗ check-skills-token-ratchet self-test: selfTest() returned without reaching its verdict,\n'
          + 'so no success line was printed. Exiting 0 here would report a self-test\n'
          + 'that never finished as a self-test that passed.\n',
      );
      process.exit(1);
    }
  } else run();
}
