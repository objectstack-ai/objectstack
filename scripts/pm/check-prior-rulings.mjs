#!/usr/bin/env node
// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * check-prior-rulings — the MECHANICAL half of the governing-text step: given a
 * decision card, list the ADR decisions that already rule on its terms (#17009)
 * AND the ruling comments already standing on the card's OWN thread (#18993).
 *
 *   node scripts/pm/check-prior-rulings.mjs --card 16934
 *   node scripts/pm/check-prior-rulings.mjs --card 16934 --terms single,posture,tenant
 *   node scripts/pm/check-prior-rulings.mjs --terms single,posture,tenant
 *   node scripts/pm/check-prior-rulings.mjs --card 16934 --json
 *   node scripts/pm/check-prior-rulings.mjs --card 16934 --paths 'scripts/pm/**,packages/core/src/x.ts'
 *   node scripts/pm/check-prior-rulings.mjs --paths 'scripts/pm/**'
 *   node scripts/pm/check-prior-rulings.mjs --self-test
 *
 * `--card` reads the card AND its comment thread from the board (a token, and
 * in an agent container the proxy route below). `--terms` alone reads nothing
 * from the board, so its line says the thread was NOT read rather than
 * pretending it was empty. `--card N --terms …` keeps the override for the
 * tree-corpus terms and still reads the thread: the thread half is about the
 * card, not about the terms.
 *
 * The board the card is read from is `PM_SWEEP_REPO`, resolved the way
 * `check-half-states.mjs` resolves it. ⛔ There is no `--repo` flag, for the
 * reason that file gives and one more of this file's own: the tree CORPORA are
 * always THIS checkout (`docs/adr/**`, `AGENTS.md`, `packages/spec/src/**` are
 * objectstack paths), so a flag naming a different board would read a card from
 * one repo and answer it out of another repo's rulings, with nothing in the
 * output saying so. The thread corpus is the one corpus that lives on the
 * board, and it is read from the same board the card is.
 *
 * `--paths` adds the PRE-DISPATCH PREMISE READINGS over a declared file surface
 * (pm-dispatch `references/execution-duties.md`'s ruling-area and staleness
 * steps, which a seat typed as three command families per candidate card):
 *
 *   ① the surface ruling grep — `SURFACE_RULING_PATTERNS` (`ruling`,
 *      `Ruling-ref`, `maintainer`, `⛔`) over the paths at the revision, each
 *      hit `file:line`, the count per pattern, and per file the READING OWED
 *      (`READING_OWED`): whether a hit cites a ruling is a reading of the hit,
 *      so ⛔ this file never classifies it and never prints the count outcome.
 *      A ruling is as often cited by name, date or card number (`ruling A′,
 *      2026-09-13`, `ruling A+, #31491`) as by an id, so an id-shape match
 *      (`ID_SHAPE_HINT_RE`) is printed as a hint only. The one verdict printed
 *      is 「零命中 → 无裁决」, and only when every declared path matched a file
 *      at the revision: a path that matched none is named and the clean verdict
 *      withheld, because zero files read is not zero hits. A word whose hits
 *      pass `SURFACE_HIT_NAME_CAP` names the rest by count and prints the exact
 *      `git grep` that lists them;
 *   ② the action face — `git log -20` on the paths, and the same-day churn
 *      line verbatim (`SAME_DAY_LINE`, pinned to `dispatch-runbook.md`) when one
 *      of them is dated today (UTC);
 *   ③ the card-ref face — every `#N` / `owner/repo#N` the card body and its
 *      thread name (needs `--card`; without it the face says `not read`, ⛔
 *      never `none`), scoped to the swept repository: a ref in it is read NOW
 *      for its state, merge, assignees and title; a ref in another repository
 *      of the same owner is read for open/closed and assignees only, no title;
 *      a ref outside that owner is listed by number only and never fetched; an
 *      `owner/repo` that is not a plain name (`.`, `..`, anything else outside
 *      `isPlainRepoName`) is rejected and never fetched;
 *   ④ the faces this file does NOT read, named under every run (`UNREAD_FACES`):
 *      the work-item face, a GitHub URL in the card or thread (listed by number),
 *      and a card a ruling hit in the tree names (listed by number, not followed).
 *
 * `--paths` alone runs ① and ② and skips the term search; with `--card` or
 * `--terms` the term search runs as before and the readings follow it. A git
 * read that fails is exit 3; a ref whose row cannot be read is `unresolved` on
 * its row and the run exits 3 — never a state it did not read.
 *
 * ## Why this file exists at all
 *
 * `references/lanes/director.md:45` already prescribes the search, in as many
 * words: 「呈报前逐卡逐仓重跑 `git grep -n -iE 'TERMS' origin/main -- AGENTS.md
 * docs/adr packages/spec/src`」. Until this file that step was a human reading,
 * and it failed twice in four days at the two points where it applies — once at
 * FILING (#16934's `Governing text:` line named ADR-0105, ADR-0021 D-C, two code
 * symbols and a maintainer ruling, and did not name ADR-0131, whose D8 answers
 * the card's question verbatim) and once at PRESENTATION (the presenting seat
 * re-ran the card's own `re-check` commands and one targeted grep, not the
 * charter's). #15929 is the same class, and its remedy was text — which is
 * exactly the remedy this file exists because it was tried.
 *
 * The class has a shape worth stating: a card's own `re-check` commands are
 * authored by the filer to re-verify the filer's PREMISES, so they confirm the
 * code still looks as described and say nothing about whether the QUESTION is
 * still open. A premise pass is not a prior-ruling pass, and no amount of care
 * inside one converts it into the other.
 *
 * ## What it decides: nothing
 *
 * Report-only, and structurally so — this file has no write path to GitHub in
 * any mode, no label, no title, no comment. It ranks candidates and prints
 * them; WHICH candidate governs is the seat's reading and the maintainer's
 * ruling. Exit 0 is "the read completed", 0 candidates or 400 alike.
 *
 * ## Exit codes (the `check-half-states.mjs` convention, deliberately identical)
 *
 *   0  the read completed — 0 or 400 candidates alike (report-only, see above).
 *   1  `--self-test` failed.
 *   3  PREREQUISITE NOT MET — a classified failure to read the card or the
 *      corpus. Nothing was searched, and the report prints `unresolved`
 *      instead of the `none` that would read as "searched, found nothing".
 *   2  the run could not complete for a reason this file cannot classify.
 *
 * 3 vs `none` is the whole point of the split. `none` is a finding; `unresolved`
 * is the absence of one, and a seat pasting `none` into a card because a token
 * was missing would record a search that never ran.
 *
 * ## Measured on `7aae0050`, and the measurements that SHAPED the design
 *
 * **The corpus.** 139 ADR files → 463 decision units (399 headings + 64
 * bullets); `AGENTS.md` 1074 lines; `packages/spec/src/**` 1381 TypeScript
 * files, 16.8 MB, carrying 11,380 docblocks. Whole-corpus read: ~600 ms via one
 * `git cat-file --batch` per corpus. So RUNTIME never needed bounding — the
 * thing that needed bounding was OUTPUT, and only for one corpus:
 *
 *     corpus                      units    hit by #16934's 13 title terms
 *     docs/adr/** decisions         463    166  → nameable, ranked, top-N
 *     AGENTS.md lines              1074     32  → nameable, ranked, top-N
 *     packages/spec/src docblocks 11,380  1967  → COUNT only
 *
 * 1,967 named docblocks is not a reading a seat can act on, so that corpus is
 * reported as a count with its top-N named and the rest counted. ⛔ The count is
 * never suppressed: a corpus that was searched and is merely too broad to name
 * must still say how broad, or "not named" and "not searched" render alike.
 *
 * **Term derivation, and the population it has to work on.** Of the 27 open
 * `needs-user-decision` cards on the live board, FOUR carry a governing-text
 * carrier at all — one inline (`**Governing text:**`), three as a `## Governing
 * text` section — and 23 carry none. A derivation resting on that line would
 * therefore produce an empty term set on 85% of the real population and print
 * `0 hits; none`, which is the very false-green this card was filed against. So
 * the TITLE is the primary and always-present source, the governing-text
 * carrier is additive in both its measured shapes, and an absent carrier is
 * announced (`governing-text: absent`) rather than passed over.
 *
 * **Matching is word-boundary, not substring.** The charter's `git grep -iE`
 * is substring, and substring lets `data` match `metadata`/`database`: over the
 * decision corpus that term alone hits 110 units instead of 38. Measured on the
 * #16934 term set, word-boundary cut the candidate set 215 → 166 AND moved the
 * card's own omitted ruling UP the ranking, rank 3 → rank 2. Less noise and a
 * better answer are not a trade here, so there is nothing to trade off.
 *
 * **The fixture ranks.** #16934's terms surface ADR-0131 D8 at rank 2 of 166
 * from the title alone, and rank 1 of 275 with its governing-text line folded
 * in. Both are inside any usable `--top`.
 *
 * ## The two decision shapes, and why the bullet one needs a separator rule
 *
 * A HEADING is structural on its own: `### D8 — One predicate, computed once`,
 * but also `### D7 (durable) — …`, `### D3 wave 1 — …`, `### D1/D2 carry the
 * identical error`, `#### D9.1 — …`, and the Chinese ones that separate with
 * `：` rather than a dash. Requiring a dash after the number drops 26 of 399
 * real headings, so the rule is just "a level-3 or level-4 heading whose title
 * starts with a D-number".
 *
 * A BULLET is not structural — `- **D3 is the only structural cost.**` and
 * `- **D4's conflict-freedom argument does not survive co-ownership
 * unexamined.**` are prose ABOUT a decision, not the decision. So the bullet
 * rule requires the D-number to be followed by a separator (the closing `**`, a
 * dash, or a parenthetical qualifier then one of those), which admits all 64
 * real decision bullets and rejects exactly those 3 prose ones.
 *
 * ## Status classification, and why the raw line is always printed
 *
 * `**Status**:` is written eight different ways in the corpus (`Accepted`,
 * `Accepted (2026-07-30)`, `**Status:** accepted`, `Accepted — implemented`,
 * `Superseded by v4 …`, `Revised (…) — supersedes the original`, `Proposed —
 * partially implemented`, `The DECISION is Accepted — it is …`). The classifier
 * reads them in retirement-first order (superseded/withdrawn beat accepted beats
 * revised beats proposed) and everything it cannot place lands in `unknown` —
 * loudly, and counted. ⛔ `unknown` is never folded into `proposed`: a decision
 * this file mis-files as unaccepted is a decision it hides, which is the failure
 * it exists to prevent. The raw status text is printed beside every candidate so
 * the classification is checkable without opening the ADR.
 *
 * Only `accepted` decisions are named in the paste line, because 〈升级与决策〉③
 * (⛔ 不推翻既有维护者裁决) binds on accepted rulings; the rest are printed in the
 * body, flagged, so a `proposed` near-miss is visible rather than silently
 * dropped.
 *
 * ## The card's own thread — the fourth corpus, and why its face is a SHAPE
 *
 * The three tree corpora above cannot see the cheapest ruling there is: the
 * one already written on the card being checked. Measured on #17518: a
 * director-seat ruling (comment 5651572469, 2026-09-13, maintainer verbatim
 * 「其他同意」) was followed four days later by a `pm:retriage` that moved the
 * card back to `needs-user-decision` without citing it; the maintainer ruled
 * again (5716259259, 2026-09-17, 「同意」) with a different prescription, and a
 * whole dispatch round ended with zero diff between the two. This file, run on
 * that card, could not have said so — the thread was in no corpus. So the
 * thread is one now, and `Prior rulings read:` carries a `thread:` clause.
 *
 * **What counts as a ruling comment is a SHAPE, not an author.** Measured over
 * 1,100 comments in two windows of the live board (REST, reads only):
 *
 *     window (UTC)                     first content line              n   authors
 *     2026-09-11T06 → 09-13T21 (600)   `## Ruling recorded — …`       22   os-tesla 19 · claude[bot] 3
 *                                      `Ruling: batch #n item k …`     4   os-tesla 2 · claude[bot] 2
 *     2026-09-18T04 → 11 (500)         `Ruling: batch #n item k …`    26   hotlong 26
 *                                      `Ruling addendum …`             2   hotlong 2
 *
 * The charter pins the first-line shape (`references/lanes/director.md`:
 * 「裁决评论首行固定一条:`Ruling: batch #<n> item <k> · letter <X> · maintainer
 * 「<verbatim>」 <UTC>`」, landed 2026-09-13T11:27Z); the `Ruling recorded`
 * heading is the same seat's shape from before that line, and 5651572469 — the
 * ruling this corpus was added for — is written in it. So both are read, plus
 * the addendum, and every hit prints its shape so the reading stays checkable.
 * ⛔ Not an author predicate: the director seat wrote as three logins in five
 * days, and `GOVERNED_APPROVERS` would have missed every 2026-09-13 ruling,
 * 5651572469 included. ⛔ Not a quoted-「同意」/「agreed」 predicate: 63 of the 500
 * recent comments carry one — claims, ledgers and dev reports quote rulings —
 * so it names nothing. Two measured NEAR-MISSES are pinned OUT:
 * `**Ruling C landing step** — …` (a skills-seat landing note, six of them) and
 * `## Ruling A's `patch` is falsified …` (an objection). Both open with the
 * word and neither is a ruling; the report lists them, uncounted, so a drift in
 * the seats' spelling shows up as a near-miss rather than as an empty thread.
 *
 * **The seats' record shapes — a second census, and four shapes added.** Once the
 * director seat stopped writing records, the seats wrote them in their own
 * spellings, and the three shapes above read almost none of them. Measured over
 * every issue comment created 2026-11-24T00:00Z → 2026-12-08T18:53Z (23,406
 * comments, REST list endpoint, reads only), first content line after the
 * signature, opening with `Ruled`, `Ruling` or `Maintainer ruling`:
 *
 *     first content line                    shape               all   fleet bot   read before
 *     `## Ruled: X · recorded UTC` · `Ruled · UTC · …`
 *                                           ruled-record        123      119      0
 *     `Maintainer ruling: UTC (recorded) · …` · `**Maintainer ruling** · recorded UTC`
 *                                           maintainer-ruling    88       86      0
 *     `Ruling · UTC · the maintainer answered …`
 *                                           ruling-dot           38       38      0
 *     `Ruling record · posted UTC` · `## Ruling record of witness · …`
 *                                           ruling-record        13        5      0
 *     `Ruling: …`                           ruling-line          43       41     43
 *     `## Ruling recorded — …`              ruling-recorded      35       35     35
 *     `Ruling-ref: …` (`isRulingRefComment`, its own reader)   26   —   —
 *     one-offs, left as near-misses                            13   —   —
 *
 * 379 family lines: 78 read before the four shapes, 340 after, and no line that
 * read before changed shape. The 13 one-offs stay near-misses on purpose, each
 * seen once: `Ruling carried`, `Ruling confirmed`, `Ruling corroboration`,
 * `Ruling follow-on`, `Ruling correction`, `Ruling reversed by …`, `Ruling text of
 * record`, `Ruling + verdict`, `Ruling B → closed completed`, `Ruling A execution
 * cards: …`, `Ruled → pm:queue`, `Ruled (record N): …` (an exit citing a record) and
 * `**Ruled.**`. Every newly read line was read by hand and is a record. Each new
 * shape is anchored on a delimiter or a whole word, never on the bare word, so
 * `Ruled out …`, `Maintainer rulings read: none` and `Ruling records …` stay out,
 * and a near-miss now opens with `Ruled` as well as `Ruling`.
 *
 * **The cost is a fixed cost on every read, and it is measured, not assumed.**
 * One paged `GET …/issues/{n}/comments?per_page=100&page=P`, page numbers
 * walked to a short page (`references/rest-channel.md`: never `Link: rel=next`),
 * the count reconciled against the card's own `comments` field:
 *
 *     thread                         comments  pages      bytes   thread read   whole run
 *     #17518 (the incident)                17      1    141,623      ~0.35 s      ~2.4 s
 *     #12708 (director seat post)         372      4  2,212,674      ~2.0 s      ~3.7 s
 *     #6015  (longest on the board)       962     10  7,365,556      ~4.4 s      ~6.3 s
 *
 * (This file's own meter, node `fetch` on the re-exec'd route, pages serial,
 * 2026-09-18; the whole run includes the re-exec, the card read and the ~0.6 s
 * tree-corpus read. `curl` on the same pages reads ~10% more bytes — GitHub
 * pretty-prints for it and minifies for this reader; the count is what THIS
 * route pays.) The incident card costs one page and a third of a second; the
 * longest thread on the board costs ten pages and under five. #12708 and #6015
 * are the negative controls: hundreds of ledger comments quoting rulings, zero
 * rulings, zero near-misses.
 *
 * Bounded at `MAX_THREAD_PAGES`; a thread that fills the bound is `unresolved`,
 * never a clean read of its first pages. A thread that could not be read at all
 * is `unresolved` exactly as an unreadable corpus is — exit 3, the WHOLE line —
 * and ⛔ never `none`: that split is the one this file exists for.
 */

import process from 'node:process';
import { Buffer } from 'node:buffer';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { isEntrypoint } from '../invoked-as.mjs';
// ⛔ Not copied. The board resolver and the proxy-rearm plan are ONE source in
// `check-half-states.mjs`, so this reader and the patrol cannot come to
// disagree about which board is being read or whether this container's fetch
// reaches it.
import { DEFAULT_SWEEP_REPO, resolveSweepRepo, proxyRearmPlan, PROXY_FLAG, PROXY_REARM_GUARD, RULING_COMMENT_SHAPES, firstContentLine, classifyRulingComment } from './check-half-states.mjs';

export const EXIT_OK = 0;
export const EXIT_SELF_TEST_FAILED = 1;
export const EXIT_UNCLASSIFIED = 2;
export const EXIT_PREREQUISITE_NOT_MET = 3;

export const DEFAULT_REV = 'origin/main';
export const DEFAULT_TOP = 10;
export const MIN_TERM_LENGTH = 4;
/** How many terms the pasted line spells out before it starts counting. */
export const MAX_PASTE_TERMS = 12;

/** This file, resolved for the proxy re-exec below. */
const SELF_PATH = fileURLToPath(import.meta.url);

/**
 * This file's OWN re-exec guard. It is deliberately not the patrol's: sharing
 * one variable would let a re-exec of that script suppress the re-exec of this
 * one, and the symptom would be a silent 401 on a container where the proxy
 * supplies the credential — which is exactly the bypass this exists to close.
 */
export const OWN_PROXY_REARM_GUARD = 'OS_PRIOR_RULINGS_PROXY_REARMED';

/**
 * Route this process's `fetch` through `HTTPS_PROXY` before asking it anything.
 *
 * MEASURED in the seat's container: `GITHUB_TOKEN` and `GH_TOKEN` both hold the
 * literal `proxy-injected` — the proxy supplies the real credential — and node's
 * `fetch` does not read `HTTPS_PROXY`, so an unrouted request sends that
 * placeholder and gets a 401. `curl` on the same container gets a 200. The
 * failure is therefore a ROUTE, and a reader that reported it as a credential
 * problem would send a seat hunting for a secret that does not exist.
 *
 * The PLAN is imported, never restated; only the guard variable is this file's.
 */
function rearmThroughProxy(args) {
  const plan = proxyRearmPlan({
    // Map this file's guard onto the name the shared plan reads, so the logic
    // stays single-sourced while the guards stay independent.
    env: { ...process.env, [PROXY_REARM_GUARD]: process.env[OWN_PROXY_REARM_GUARD] },
    execArgv: process.execArgv,
    flagSupported: process.allowedNodeEnvironmentFlags.has(PROXY_FLAG),
  });
  if (plan.hint) {
    console.error(`ℹ️  ${plan.reason}. A refusal below may be about the route, not this container — the verdict says which.`);
    return null;
  }
  if (!plan.rearm) return null;
  console.error(`ℹ️  re-exec with ${plan.flag}: ${plan.reason}.`);
  const quiet = process.allowedNodeEnvironmentFlags.has('--disable-warning') ? ['--disable-warning=UNDICI-EHPA'] : [];
  const child = spawnSync(process.execPath, [plan.flag, ...quiet, SELF_PATH, ...args], {
    stdio: 'inherit',
    env: { ...process.env, [OWN_PROXY_REARM_GUARD]: '1' },
  });
  if (typeof child.status === 'number') return child.status;
  console.error(
    `⚠️  could not re-exec with ${plan.flag} (${child.error?.message ?? 'no exit status'}); ` +
      'continuing in-process — every request will bypass the proxy.',
  );
  return null;
}

/**
 * The tree corpora, declared once so the report, the JSON and
 * `dispatch-gates.mjs` cannot come to disagree about what was searched. The
 * fourth corpus — the card's own thread — is `THREAD_CORPUS` below: it lives on
 * the board, not in the tree, so it has its own loader and no `--rev`.
 *
 * `named` is whether a hit in this corpus can be reported as an identified
 * thing. It is a property of the corpus's STRUCTURE, not of its size: ADR
 * decisions have a `D<n>` identity, `AGENTS.md` lines have a line number under
 * a heading, and a docblock has neither once you leave the file it sits in.
 */
export const CORPORA = Object.freeze([
  Object.freeze({ id: 'adr', path: 'docs/adr', what: 'ADR decisions (`### D<n>` headings and `- **D<n>** —` bullets, each with its first paragraph; a file with neither falls back to its `## Decision` section\'s parts)', named: true }),
  Object.freeze({ id: 'agents', path: 'AGENTS.md', what: 'AGENTS.md lines', named: true }),
  Object.freeze({ id: 'spec', path: 'packages/spec/src', what: 'packages/spec/src docblocks', named: false }),
]);

/** The fourth corpus (see the header): a ruling comment has a comment id, so it is named. */
export const THREAD_CORPUS = Object.freeze({
  id: 'thread',
  what: "the card's own comment thread (ruling comments, by first-line shape)",
  named: true,
});

/** GitHub's page-size ceiling for the comments listing — the shared page size. */
export const THREAD_PAGE_SIZE = 100;
/**
 * The most pages one thread read walks: 5,000 comments. Measured: the longest
 * thread on the board (#6015) is 962 comments, 10 pages. A thread that fills
 * the bound is reported `unresolved`, ⛔ never as a clean read of its first
 * pages.
 */
export const MAX_THREAD_PAGES = 50;
/** How many near-miss comment ids the report names before it counts the rest. */
export const THREAD_NEAR_MISS_CAP = 5;

// The ruling-comment reader (`RULING_COMMENT_SHAPES`, `firstContentLine`, `classifyRulingComment`) is ONE copy in
// `check-half-states.mjs`, re-exported here under the names it always had: H73 reads the same shapes there, and that
// module cannot import this one (this one imports it, and neither direction back runs — its H62 writer-pin note).
export { RULING_COMMENT_SHAPES, firstContentLine, classifyRulingComment };

/**
 * A comment that opens with the word `Ruling` or `Ruled` and matches no shape —
 * listed so a drift in the seats' spelling is visible as a near-miss instead of
 * as a thread that reads empty. Measured instances: `**Ruling C landing step** — …`,
 * `## Ruling A's `patch` is falsified …` and `**Ruled → `pm:queue`** · …`; none is
 * a ruling.
 */
export function isRulingNearMiss(body) {
  return /^(?:Ruling|Ruled)\b/.test(firstContentLine(body)) && classifyRulingComment(body) === null;
}

/**
 * The thread half of the search — pure over already-read comment rows, the way
 * `search` is pure over the tree corpora. Rows keep thread order (the API's
 * ascending `created_at`), so two rulings print oldest first and the later one
 * is never mistaken for the only one.
 */
export function readThreadRulings(comments) {
  const rows = Array.isArray(comments) ? comments : [];
  const rulings = [];
  const nearMisses = [];
  for (const c of rows) {
    const hit = classifyRulingComment(c?.body);
    if (hit) rulings.push({ id: c.id, author: c.author ?? '', at: c.at ?? '', shape: hit.shape, line: hit.line });
    else if (isRulingNearMiss(c?.body)) nearMisses.push(c.id);
  }
  return { comments: rows.length, rulings, nearMisses };
}

/** One page of the thread, by page NUMBER — walked to a short page, never by `Link:`. */
export function threadPagePath(repo, number, page) {
  return `/repos/${repo}/issues/${number}/comments?per_page=${THREAD_PAGE_SIZE}&page=${page}`;
}

/**
 * Stopwords — dropped from a derived term set, never from an explicit `--terms`.
 *
 * The list is deliberately about ENGLISH FUNCTION WORDS and the card-writing
 * vocabulary that every card shares (`decision`, `finding`, `platform`), not
 * about the domain. A domain word that turns out to be too broad is the seat's
 * problem to fix with `--terms`, and it can see the term set to know to.
 * ⛔ Never grow this list with a word that carries meaning on some cards — a
 * silently-dropped term is a silently-missed ruling.
 */
export const STOPWORDS = new Set([
  'about', 'after', 'again', 'against', 'also', 'always', 'another', 'because', 'been', 'before',
  'being', 'both', 'card', 'cards', 'case', 'cases', 'cannot', 'could', 'decision', 'decisions',
  'does', 'done', 'down', 'each', 'either', 'else', 'even', 'ever', 'every', 'finding', 'findings',
  'from', 'further', 'have', 'having', 'here', 'however', 'into', 'issue', 'issues', 'just',
  'keep', 'kept', 'like', 'made', 'make', 'many', 'more', 'most', 'much', 'must', 'need', 'needs',
  'never', 'none', 'once', 'only', 'onto', 'other', 'others', 'over', 'platform', 'proposal',
  'proposed', 'rather', 'really', 'same', 'shall', 'should', 'since', 'some', 'still', 'such',
  'take', 'taken', 'than', 'that', 'their', 'them', 'then', 'there', 'these', 'they', 'thing',
  'things', 'this', 'those', 'through', 'thus', 'under', 'until', 'upon', 'used', 'uses', 'using',
  'very', 'want', 'well', 'were', 'what', 'when', 'where', 'which', 'while', 'with', 'within',
  'without', 'would', 'your',
]);

// ---------------------------------------------------------------------------
// Term derivation
// ---------------------------------------------------------------------------

/**
 * A term is admissible when it is long enough to discriminate and is not a
 * function word. The length floor is measured, not aesthetic: at 3 characters
 * the derived set picks up `sql`, `org`, `api`, `all`, each of which matches a
 * majority of the corpus and flattens the ranking that does the actual work.
 */
export function admissibleTerm(word) {
  if (typeof word !== 'string') return false;
  const lo = word.toLowerCase();
  if (lo.length < MIN_TERM_LENGTH) return false;
  if (STOPWORDS.has(lo)) return false;
  if (/^[0-9]+$/.test(lo)) return false;
  // A bare date or an issue-number-shaped token is provenance, not a subject.
  if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(lo)) return false;
  return true;
}

/**
 * Derive terms from one piece of card text.
 *
 * Backticked code spans are read FIRST and split on non-identifier characters,
 * because a card's identifiers are its sharpest terms and its prose is its
 * blurriest — `computeTenantLayer0Verdict` names one thing, `platform` names
 * everything. Splitting a span keeps both the whole identifier and its parts
 * (`DriverOptions.tenantId` yields the dotted form and `DriverOptions` and
 * `tenantId`), so a corpus that spells it either way is reached.
 */
export function deriveTerms(text, source, into = new Map()) {
  if (typeof text !== 'string' || text === '') return into;
  const add = (word) => {
    // A term is ONE token. Leading/trailing punctuation is trimmed (a route
    // written `/data` searches for `data`), and anything still carrying a space
    // or a separator is a phrase, not a term — measured on #16934, whose
    // governing line put whole clauses inside backticks and, unguarded, turned
    // 「, boot log 「tenancy posture 'single' — layer 0 is inert」) ·」 into a
    // "term" that can never match and cannot be pasted into a card either.
    const token = String(word).trim().replace(/^[^A-Za-z0-9_]+/, '').replace(/[^A-Za-z0-9_]+$/, '');
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(token)) return;
    if (!admissibleTerm(token)) return;
    const lo = token.toLowerCase();
    if (!into.has(lo)) into.set(lo, source);
  };
  for (const m of text.matchAll(/`([^`]+)`/g)) {
    add(m[1]);
    for (const part of m[1].split(/[^A-Za-z0-9_.-]+/)) {
      add(part);
      // A dotted identifier also yields its segments.
      if (part.includes('.')) for (const seg of part.split('.')) add(seg);
    }
  }
  for (const word of text.replace(/`[^`]*`/g, ' ').split(/[^A-Za-z0-9_-]+/)) add(word);
  return into;
}

/**
 * The governing-text carrier, in the two shapes the live board actually uses.
 *
 * Measured over the 27 open `needs-user-decision` cards: one inline
 * (`**Governing text:** …`, and #16934 spells the label inside backticks), three
 * as a `## Governing text` section, 23 with no carrier at all. The label is read
 * through surrounding markdown emphasis because the carrier is free prose that
 * no schema pins — that is reading ONE carrier written loosely, not aliasing two
 * contracts, and the shape found is reported so the reading stays checkable.
 *
 * Returns `null` when there is no carrier — which the caller must announce.
 */
export function extractGoverningText(body) {
  if (typeof body !== 'string' || body === '') return null;
  const lines = body.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const heading = lines[i].match(/^#{1,6}\s+[`*_]*\s*Governing\s+text\b/i);
    if (heading) {
      const out = [];
      for (let j = i + 1; j < lines.length && !/^#{1,6}\s/.test(lines[j]); j++) out.push(lines[j]);
      const text = out.join('\n').trim();
      if (text) return { shape: 'section', text };
      continue;
    }
    const inline = lines[i].match(/^[\s>*_`-]*Governing\s+text[`*_]*\s*[:：]\s*(.*)$/i);
    if (inline && inline[1].trim()) {
      // The inline carrier can wrap onto continuation lines; take them until a
      // blank line, the way the cards that use it are actually written.
      const out = [inline[1]];
      for (let j = i + 1; j < lines.length && lines[j].trim() !== '' && !/^#{1,6}\s/.test(lines[j]); j++) out.push(lines[j]);
      return { shape: 'inline', text: out.join('\n').trim() };
    }
  }
  return null;
}

/**
 * The full term set for a card, with each term's provenance.
 *
 * `--terms` REPLACES the derivation rather than extending it: a seat passing
 * terms has read the card and is narrowing on purpose, and quietly folding a
 * derived set back in would hand back the noise they just removed.
 */
export function buildTermSet({ title, body, override }) {
  if (Array.isArray(override) && override.length > 0) {
    const map = new Map();
    for (const raw of override) {
      const t = String(raw).trim().toLowerCase();
      if (t) map.set(t, 'override');
    }
    return { terms: [...map.keys()], sources: map, governing: null, governingAbsent: false };
  }
  const map = new Map();
  deriveTerms(title ?? '', 'title', map);
  const governing = extractGoverningText(body ?? '');
  if (governing) deriveTerms(governing.text, 'governing', map);
  return { terms: [...map.keys()], sources: map, governing, governingAbsent: !governing };
}

// ---------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Word-boundary, case-insensitive. JavaScript's `\b` is wrong here — it treats
 * `-` and `.` as boundaries, so `driver-sql` would match inside `driver-sqlite`
 * and `tenantId` inside `x.tenantId.y` in ways the charter's grep does not.
 * The class spelled out is "identifier character", which is what a term is.
 */
export function termMatcher(term) {
  const re = new RegExp(`(^|[^A-Za-z0-9_])${escapeRe(term)}($|[^A-Za-z0-9_])`, 'i');
  return (text) => re.test(text);
}

export function matchTerms(text, terms) {
  const lower = typeof text === 'string' ? text : '';
  return terms.filter((t) => termMatcher(t)(lower));
}

// ---------------------------------------------------------------------------
// ADR corpus: parsing decision units
// ---------------------------------------------------------------------------

/**
 * Two shapes, measured on the tree; see the header for why the bullet one
 * carries a separator requirement and the heading one does not.
 */
export const ADR_HEADING_RE = /^(#{3,4})\s+(D\d+(?:\.\d+)?(?:\/D\d+)*)\b\s*(?:[—–:：-]\s*)?(.*)$/;
export const ADR_BULLET_RE = /^-\s+\*\*(D\d+(?:\/D\d+)*)\s*(?:\([^)]*\))?\s*(?:\*\*\s*)?(?:[—–-]\s*)?(.*)$/;

/** Does a bullet line carry a decision, or prose about one? */
export function isDecisionBullet(line) {
  if (!/^-\s+\*\*D\d+/.test(line)) return false;
  return /^-\s+\*\*D\d+(?:\/D\d+)*\s*(?:\([^)]*\))?\s*(?:\*\*|[—–-])/.test(line);
}

/** The `**Status**:` / `**Status:**` line of an ADR, raw. */
export function extractStatusLine(text) {
  const m = String(text ?? '').match(/^\s*\*\*Status\*?\*?:?\*?\*?\s*:?\s*(.+)$/mi);
  return m ? m[1].trim() : null;
}

export const STATUS_WORDS = Object.freeze(['superseded', 'withdrawn', 'rejected', 'accepted', 'revised', 'proposed']);

/**
 * POSITIONAL-FIRST, and `unknown` is its own bucket.
 *
 * ⚠️ The obvious rule — retirement-first precedence, scanning the whole line —
 * is WRONG, and the live corpus proves it. ADR-0076's status opens `Accepted —
 * D1/D2/D4/D5/D6/D8/D9 implemented; D10/D12 partially landed…` and mentions a
 * supersession of one sub-part much later; ADR-0105's opens `Accepted
 * (2026-07-27…) — Phase 0/1 implemented. Amended…` and says `withdrawn` of a
 * withdrawn proposal further along. Under precedence-scanning both ADRs
 * classify as retired and their accepted decisions vanish from the paste line
 * — the reader silently hiding a standing ruling, which is the exact failure it
 * exists to prevent.
 *
 * Every measured shape STATES its verdict first (`Accepted (…)`, `Superseded by
 * v4 …`, `Revised (…) — supersedes the original`, `Proposed — partially
 * implemented`, `The DECISION is Accepted — it is …`), so the FIRST status word
 * in the line is the verdict and everything after it is commentary. Reading
 * position instead of precedence also makes `supersedes`≠`superseded` moot.
 */
export function classifyStatus(statusLine) {
  if (!statusLine) return 'unknown';
  const s = String(statusLine).toLowerCase();
  let best = null;
  for (const word of STATUS_WORDS) {
    const m = s.match(new RegExp(`(^|[^a-z])${word}([^a-z]|$)`));
    if (!m) continue;
    if (best === null || m.index < best.index) best = { index: m.index, word };
  }
  return best ? best.word : 'unknown';
}

/** `docs/adr/0131-total-…md` → `ADR-0131`. */
export function adrIdOf(path) {
  const m = String(path).match(/(?:^|\/)(\d{4})-/);
  return m ? `ADR-${m[1]}` : null;
}

/**
 * The THIRD shape — a FALLBACK, deliberately not a widening.
 *
 * Measured at `origin/main` (#19132): objectui's ten ADRs carry ZERO `D<n>`
 * headings and ZERO decision bullets, so the two shapes above parse them to
 * nothing and this reader refuses — no objectui card can cite a prior ruling.
 * The same census over THIS repo's 139 ADRs finds 79 with zero D-units, 59 of
 * them heading a `## Decision` section: 57% of the objectstack corpus is in
 * the same blind spot, so this is not a foreign dialect. What those files
 * carry is a level-2 `## Decision` / `## Decisions` / `## Decision detail` /
 * `## Decision: <title>` section whose parts are level-3 headings
 * (`### C1 — Idempotent, direct triggers`) or numbered bold items.
 *
 * Three guards keep it off prose, and they are why it is a fallback:
 *   · it runs ONLY on a file the two D-shapes parsed to zero units, so the 53
 *     D-carrying ADRs that ALSO head a `## Decision` section cannot double-
 *     count and no rank under them moves (measured: 0 of 139 files changed);
 *   · it needs the STRUCTURAL anchor — a level-2 heading whose title OPENS
 *     with the word — never a sentence that mentions a decision;
 *   · the section-LEAD unit needs a non-empty first paragraph, so a bare
 *     anchor yields nothing and an empty `docs/adr` still refuses (exit 3,
 *     the control this card was filed on). A structural PART carries its own
 *     line instead, so a one-line item (ADR-0050) is not dropped for it.
 *
 * The id is positional: this shape has no D-number to BE an identity, and the
 * author's own label (`C1 — …`) rides in the heading beside it.
 */
const ADR_DECISION_SECTION_RE = /^##\s+Decisions?\b(?:\s+detail\b)?\s*(?:[\u2014\u2013:\uff1a-]\s*)?(.*)$/i;
const ADR_DECISION_PART_RE = /^(?:#{3,4}\s+|\d+[.)]\s+(?=\*\*))(.+)$/;

function parseAdrDecisionSectionUnits(path, lines, { adr, status, statusLine }) {
  if (!adr) return [];
  // A bare `## Decision` has no title of its own, so its lead unit takes the H1.
  const h1 = (lines.find((l) => /^#\s+/.test(l)) ?? '').replace(/^#\s+/, '').trim();
  const units = [];
  let inSection = false;
  let open = null;
  const start = (heading, i, lead) => ({ heading: heading.trim(), line: i + 1, body: [], done: false, lead });
  const flush = () => {
    if (open && (!open.lead || open.body.some((l) => l.trim() !== ''))) {
      units.push({
        corpus: 'adr', adr, id: `Decision \u00a7${units.length + 1}`, file: path, line: open.line, status, statusLine,
        heading: open.heading.replace(/\*\*/g, '').trim() || h1,
        text: `${open.heading}\n${open.body.join('\n')}`,
      });
    }
    open = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const section = line.match(ADR_DECISION_SECTION_RE);
    if (section) { flush(); inSection = true; open = start(section[1], i, true); continue; }
    if (!inSection) continue;
    // Any other level-2 heading ends the section — `## Consequences` is not a decision.
    if (/^##\s/.test(line)) { flush(); inSection = false; continue; }
    const part = line.match(ADR_DECISION_PART_RE);
    if (part) { flush(); open = start(part[1], i, false); continue; }
    if (!open || open.done) continue;
    if (line.trim() === '') { if (open.body.length > 0) open.done = true; continue; }
    open.body.push(line);
  }
  flush();
  return units;
}

/**
 * Parse one ADR file into decision units. A unit is a heading (or decision
 * bullet) plus its first paragraph — the scope the card asked for, and the
 * scope that keeps a term hit attributable to a DECISION rather than to an ADR.
 * A file carrying neither D-shape falls back to the section shape above.
 */
export function parseAdrUnits(path, text) {
  const lines = String(text ?? '').split('\n');
  const statusLine = extractStatusLine(text);
  const status = classifyStatus(statusLine);
  const adr = adrIdOf(path);
  const units = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let id = null;
    let heading = '';
    let body = [];

    const h = line.match(ADR_HEADING_RE);
    if (h) {
      id = h[2];
      heading = h[3].trim();
      let j = i + 1;
      while (j < lines.length && lines[j].trim() === '') j++;
      while (j < lines.length && lines[j].trim() !== '' && !/^#{1,6}\s/.test(lines[j])) {
        body.push(lines[j]);
        j++;
      }
    } else if (isDecisionBullet(line)) {
      const b = line.match(ADR_BULLET_RE);
      id = b[1];
      heading = b[2].trim();
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s+\S/.test(lines[j])) body.push(lines[j]);
        else break;
      }
    } else {
      continue;
    }

    units.push({
      corpus: 'adr',
      adr,
      id,
      heading: heading.replace(/\*\*/g, '').trim(),
      file: path,
      line: i + 1,
      status,
      statusLine,
      text: `${heading}\n${body.join('\n')}`,
    });
  }
  if (units.length === 0) return parseAdrDecisionSectionUnits(path, lines, { adr, status, statusLine });
  return units;
}

// ---------------------------------------------------------------------------
// Corpus loading
// ---------------------------------------------------------------------------

function git(args, opts = {}) {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 512 * 1024 * 1024, ...opts });
}

/**
 * Read many blobs in ONE child process. Reading 1,381 spec files as 1,381
 * `git show` spawns is the difference between ~600 ms and half a minute, and a
 * check nobody waits for is a check nobody runs.
 */
export function readBlobsAtRev(rev, paths) {
  if (paths.length === 0) return [];
  const input = paths.map((p) => `${rev}:${p}`).join('\n') + '\n';
  const out = execFileSync('git', ['cat-file', '--batch'], {
    input,
    maxBuffer: 512 * 1024 * 1024,
  });
  const files = [];
  let off = 0;
  let i = 0;
  while (off < out.length && i < paths.length) {
    const nl = out.indexOf(10, off);
    if (nl < 0) break;
    const header = out.toString('utf8', off, nl);
    const size = Number.parseInt(header.split(' ')[2], 10);
    if (!Number.isFinite(size)) {
      // `<oid> missing` — a path that is not in the tree. Skip its record; the
      // caller's own count check is what notices a corpus that went absent.
      off = nl + 1;
      i++;
      continue;
    }
    files.push({ path: paths[i], text: out.toString('utf8', nl + 1, nl + 1 + size) });
    off = nl + 1 + size + 1;
    i++;
  }
  return files;
}

/**
 * The repository whose `docs/adr` this run reads, as `owner/name`, from THIS
 * checkout's `origin` — never `PM_SWEEP_REPO`. The two diverge in exactly the
 * case this exists for (#19132, both readings in one act): run in an objectui
 * checkout the reader refuses; run in the objectstack checkout against an
 * objectui card it answers out of objectstack's rulings with nothing in the
 * line saying so — six objectui cards were corrected in place for that.
 * ⛔ Still no `--repo`: the corpus is reported, never redirected. An
 * unresolvable origin prints `unknown`, never nothing — a line omitting the
 * repo reads like one that agrees with the board.
 */
function readCorpusRepo() {
  try {
    const url = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim();
    const m = url.match(/[:/]([^/:]+)\/([^/]+?)(?:\.git)?\/?$/);
    return m ? `${m[1]}/${m[2]}` : null;
  } catch {
    return null;
  }
}

export function listAtRev(rev, path) {
  const out = git(['ls-tree', '-r', '--name-only', rev, '--', path]).trim();
  return out === '' ? [] : out.split('\n');
}

/** Read the ADR corpus from a plain directory — the `--self-test` fixture path. */
export function readDirAdrCorpus(dir) {
  const files = [];
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith('.md')) continue;
    files.push({ path: `docs/adr/${name}`, text: readFileSync(join(dir, name), 'utf8') });
  }
  return files;
}

/** Extract `/** … *\/` docblocks with their starting line numbers. */
export function extractDocblocks(path, text) {
  const out = [];
  const src = String(text ?? '');
  for (const m of src.matchAll(/\/\*\*[\s\S]*?\*\//g)) {
    out.push({ path, line: src.slice(0, m.index).split('\n').length, text: m[0] });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

/**
 * Rank by DISTINCT-TERM COVERAGE, descending. A unit matching five of the
 * card's terms is more likely to be about the card than one matching a single
 * broad term forty times, and counting occurrences instead would rank a long
 * ADR above a short decision for being long.
 */
export function rankUnits(units, terms) {
  return units
    .map((u) => ({ unit: u, matched: matchTerms(u.text, terms) }))
    .filter((r) => r.matched.length > 0)
    .sort(
      (a, b) =>
        b.matched.length - a.matched.length ||
        String(a.unit.adr ?? a.unit.file).localeCompare(String(b.unit.adr ?? b.unit.file)) ||
        String(a.unit.id ?? a.unit.line).localeCompare(String(b.unit.id ?? b.unit.line)),
    );
}

export function tierHistogram(ranked) {
  const hist = {};
  for (const r of ranked) hist[r.matched.length] = (hist[r.matched.length] ?? 0) + 1;
  return hist;
}

/**
 * The line a seat pastes into the four-facet block. Pinned here so the block's
 * shape has exactly one author; `references/decision-analysis.md` states the
 * same shape for a human and this function is what produces it.
 *
 * `<n>` counts ADR DECISION CANDIDATES, not raw grep lines: the line records a
 * prior-ruling reading, and "2,214 matching lines" is not one.
 */
/**
 * The `thread:` clause of the paste line. Three spellings, kept apart on
 * purpose: `none` is a thread that was READ and carries no ruling; `not read
 * (no --card)` is a `--terms`-only run, which never touched the board — pasted,
 * it records that the thread half was not taken, which is the honest record;
 * and a thread that could not be read never reaches this function at all: the
 * WHOLE line is `unresolved` (exit 3), exactly as for an unreadable corpus.
 */
export function formatThreadClause(thread) {
  if (!thread) return 'thread: not read (no --card)';
  if (thread.rulings.length === 0) return 'thread: none';
  return `thread: ${thread.rulings.length} ruling(s) (${thread.rulings.map((r) => r.id).join(', ')})`;
}

export function formatPasteLine({ terms, candidateCount, accepted, unresolved = false, thread = null, corpusRepo = null }) {
  // Named in BOTH arms: a refusal that does not say whose `docs/adr` it just
  // failed to parse leaves the wrong-corpus case invisible in the line itself.
  const repo = `repo: ${corpusRepo ?? 'unknown'}`;
  if (unresolved) return `Prior rulings read: unresolved (${repo})`;
  const named = accepted.length > 0 ? accepted.join(', ') : 'none';
  // The term list is BOUNDED. Measured on #16934: title plus governing text
  // derives 42 admissible terms, and a 42-term line is not a reading anybody
  // can act on — the card carries a record, the report above it carries the
  // evidence. Terms are listed in derivation order, so the card's own TITLE
  // terms (its question) come first, and the remainder is COUNTED rather than
  // dropped: a truncation that hides its own size is a lie about the search.
  const head = terms.slice(0, MAX_PASTE_TERMS);
  const rest = terms.length - head.length;
  const shown = rest > 0 ? `${head.join(',')} (+${rest} more)` : head.join(',');
  return `Prior rulings read: ${shown} → ${candidateCount} hits; ${named}; ${formatThreadClause(thread)}; ${repo}`;
}

/**
 * The whole search, pure over already-loaded corpora. `thread` is the result of
 * `readThreadRulings` (plus its read cost) or null when no card was named —
 * the paste line spells the two apart.
 */
export function search({ terms, adrUnits, agentsLines, docblocks, top = DEFAULT_TOP, thread = null, corpusRepo = null }) {
  const adr = rankUnits(adrUnits, terms);
  const agents = rankUnits(agentsLines, terms);
  const spec = rankUnits(docblocks, terms);
  const shown = adr.slice(0, top);
  const accepted = [];
  for (const r of shown) {
    if (r.unit.status !== 'accepted') continue;
    const name = `${r.unit.adr} ${r.unit.id}`;
    if (!accepted.includes(name)) accepted.push(name);
  }
  return {
    terms,
    counts: {
      adr: { scanned: adrUnits.length, hit: adr.length },
      agents: { scanned: agentsLines.length, hit: agents.length },
      spec: { scanned: docblocks.length, hit: spec.length },
    },
    tiers: tierHistogram(adr),
    adr,
    agents,
    spec,
    shown,
    accepted,
    thread,
    pasteLine: formatPasteLine({ terms, candidateCount: adr.length, accepted, thread, corpusRepo }),
  };
}

// ---------------------------------------------------------------------------
// Premise readings — `--paths` (execution-duties.md's ruling-area and staleness steps)
// ---------------------------------------------------------------------------

/** The words the ruling-area step greps a declared surface for, exactly as the rule spells them. */
export const SURFACE_RULING_PATTERNS = Object.freeze(['ruling', 'Ruling-ref', 'maintainer', '⛔']);
/**
 * An id SHAPE on a hit line: `ADR-NNN` or a 9 to 11 digit record id. ⚠ A HINT, never the classifier. A ruling is
 * as often cited by name, date or card number (`ruling A′, 2026-09-13`, `ruling A+, #31491`), which carries no id
 * shape, and a line that carries one may cite no ruling at all. Whether a hit cites a ruling is the seat's reading.
 */
export const ID_SHAPE_HINT_RE = /\bADR-\d{3,4}\b|\b\d{9,11}\b/u;
/** How many hits per pattern the report names before it counts the rest and prints the grep that lists them. */
export const SURFACE_HIT_NAME_CAP = 12;
export const LOG_DEPTH = 20;
/** How many card refs one run reads; the rest are counted as not read, ⛔ never as clean. */
export const MAX_REF_READS = 60;
export const ZERO_HIT_VERDICT = '零命中 → 无裁决';
/** The reading every hit is owed. ⛔ This file prints it and never its outcome: the seat reads the hit. */
export const READING_OWED = '逐行读:引裁决 ⇒ id+原句入裁决区;不引 ⇒ 计数';
/** `dispatch-runbook.md`'s same-day churn line, verbatim — the self-test pins it present there. */
export const SAME_DAY_LINE = '基于合并后的代码工作,issue 引用的片段可能已变,先核对当前 main。';
export const SAME_DAY_RULE_PATH = '.claude/skills/pm-dispatch/references/dispatch-runbook.md';
export const PREMISE_RULE_PATH = '.claude/skills/pm-dispatch/references/execution-duties.md';
export const PREMISE_RULE_PHRASES = Object.freeze([
  '`check-prior-rulings.mjs --card <n> --paths <面>`',
  '零命中才写无裁决,命中无裁决写命中数',
]);
/** The premise faces this file does not read, printed under every `--paths` run so an absent face never reads as clean. */
export const UNREAD_FACES = Object.freeze([
  'the work-item face (工作项面): each work item the card, a ruling or a triage comment lists, checked against the tree',
  'a GitHub URL in the card or its thread: listed by number below, never read',
  'a card a ruling hit in the tree names: listed by number below, never followed',
]);

/** A declared path as a git pathspec: `**` needs the glob magic; one already carrying magic is left alone. Pure. */
export function pathspecOf(path) {
  const p = String(path).trim();
  return p.startsWith(':') ? p : `:(glob)${p}`;
}

/** `--paths a,b` split, empties dropped. Pure. */
export function parsePaths(text) {
  return String(text ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** One argument quoted for a POSIX shell, so a printed command can be pasted as it stands. Pure. */
export function shellQuote(s) {
  const v = String(s);
  return /^[A-Za-z0-9_./:@=-]+$/.test(v) ? v : `'${v.replace(/'/g, `'\\''`)}'`;
}

/** The exact `git grep` that lists every hit of one word over the paths. Pure. */
export function grepCommandOf(pat, rev, specs) {
  return ['git', 'grep', '-n', '-I', '-F', '-e', pat, rev, '--', ...specs].map(shellQuote).join(' ');
}

/**
 * `git grep -n` output at a revision (`REV:file:line:text`) as hits. Pure.
 * The revision prefix is stripped by its known length, so a `:` inside a path or a line survives.
 */
export function parseGrepAtRev(out, rev) {
  const hits = [];
  for (const raw of String(out ?? '').split('\n')) {
    if (!raw) continue;
    const rest = raw.startsWith(`${rev}:`) ? raw.slice(rev.length + 1) : raw;
    const m = /^(.*?):(\d+):(.*)$/.exec(rest);
    if (m) hits.push({ file: m[1], line: Number(m[2]), text: m[3] });
  }
  return hits;
}

/**
 * The ruling-area reading from the hits. Pure.
 * ⛔ It never classifies a hit as citing a ruling or not, and never states the count outcome: every hit line is
 * listed under the reading it is owed (`READING_OWED`), grouped by file, an id-shape match flagged as a hint. The
 * one verdict is `ZERO_HIT_VERDICT`, withheld while a declared path matched no file (`unmatchedPaths`).
 */
export function surfaceVerdict(byPattern, unmatchedPaths = []) {
  const lines = new Map();
  for (const [pat, hits] of Object.entries(byPattern)) {
    for (const h of hits) {
      const key = `${h.file}:${h.line}`;
      const seen = lines.get(key) ?? { ...h, words: [], hint: ID_SHAPE_HINT_RE.test(h.text) };
      seen.words.push(pat);
      lines.set(key, seen);
    }
  }
  const all = [...lines.values()];
  const byFile = new Map();
  for (const h of all) byFile.set(h.file, [...(byFile.get(h.file) ?? []), h]);
  const files = [...byFile].map(([file, hits]) => ({ file, hits: hits.sort((a, b) => a.line - b.line) }));
  const hinted = all.filter((h) => h.hint);
  const unread = unmatchedPaths.length
    ? `${unmatchedPaths.length} declared path(s) matched no file at the revision (${unmatchedPaths.join(', ')}) — not read; correct or drop them and re-run`
    : '';
  if (all.length === 0) {
    if (unread) return { lines: 0, files, hinted, clean: false, text: `零命中 on the paths that matched, ⛔ 无裁决 WITHHELD: ${unread}` };
    return { lines: 0, files, hinted, clean: true, text: ZERO_HIT_VERDICT };
  }
  const hint = hinted.length
    ? `; an id shape (ADR-NNN or a record id) is on ${hinted.length} of them — a hint, ⛔ not the reading`
    : '; none carries an id shape, which says nothing: a ruling cited by name, date or card number has none';
  return {
    lines: all.length,
    files,
    hinted,
    clean: false,
    text: `${all.length} hit line(s) in ${files.length} file(s), each owed the reading, no verdict drawn here: ${READING_OWED}${hint}${unread ? `; and ${unread}` : ''}`,
  };
}

/** `git log --format=%h%x09%cI%x09%s` lines, and which were committed on `todayUtc` (YYYY-MM-DD, UTC). Pure. */
export function parseLog(out, todayUtc) {
  const commits = String(out ?? '')
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [sha, at, ...subject] = l.split('\t');
      const ms = Date.parse(at);
      return { sha, at, day: Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : null, subject: subject.join('\t') };
    });
  return { commits, sameDay: commits.filter((c) => c.day === todayUtc) };
}

const OWNER_NAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/u;
const REPO_NAME_RE = /^(?!\.+$)[A-Za-z0-9_.-]+$/u;

/** `owner/repo` as two plain names: an account name, and a repo name that is not dot-only (`.`, `..`). Pure. */
export function isPlainRepoName(text) {
  const parts = String(text ?? '').split('/');
  return parts.length === 2 && OWNER_NAME_RE.test(parts[0]) && REPO_NAME_RE.test(parts[1]);
}

const ownerOf = (repo) => String(repo).split('/')[0].toLowerCase();

/**
 * Every issue or PR a card's body and thread name, in order, deduplicated, the card itself left out. A bare `#N`
 * must not touch a word character on its left, so a seat signature's `LANE#N` and a `repo:x#5` name nothing; a
 * seat named by its account, `LANE@ACCOUNT`, carries no `#N` and names nothing either (an epic seat's
 * `epic:#N@ACCOUNT` names its epic, as `epic:#N#k` does). Each
 * ref carries its scope against the swept repository: `local` (that repository), `sameOwner` (another repository of
 * its owner), `foreign` (any other owner) or `rejected` (an `owner/repo` that is not two plain names). Pure.
 */
export function cardRefs(texts, repo, self) {
  const out = [];
  const seen = new Set();
  const re = /(?<![\w/.#-])(?:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+))?#(\d+)\b/gu;
  const home = String(repo).toLowerCase();
  for (const text of texts) {
    for (const m of String(text ?? '').matchAll(re)) {
      const r = m[1] ?? repo;
      const number = Number(m[2]);
      const scope = m[1] !== undefined && !isPlainRepoName(m[1])
        ? 'rejected'
        : r.toLowerCase() === home ? 'local' : ownerOf(r) === ownerOf(repo) ? 'sameOwner' : 'foreign';
      if (scope === 'local' && number === self) continue;
      const key = scope === 'local' ? `${repo}#${number}` : `${r}#${number}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ repo: r, number, key, scope, local: scope === 'local' });
    }
  }
  return out;
}

/** GitHub issue and pull URLs in the texts, by number only — this file never reads them. Pure. */
export function urlRefNumbers(texts) {
  const out = new Set();
  const re = /https?:\/\/github\.com\/[^\s/]+\/[^\s/]+\/(?:issues|pull)\/(\d+)/gu;
  for (const text of texts) for (const m of String(text ?? '').matchAll(re)) out.add(Number(m[1]));
  return [...out];
}

/** `#N` named on the ruling-grep hit lines, by number only — this file never follows them. Pure. */
export function hitRefNumbers(byPattern) {
  const out = new Set();
  for (const hits of Object.values(byPattern)) {
    for (const h of hits) for (const m of String(h.text ?? '').matchAll(/(?<![\w/.#-])#(\d+)\b/gu)) out.add(Number(m[1]));
  }
  return [...out].sort((a, b) => a - b);
}

/** One issue row as the card-ref face prints it. Pure. */
export function refStateOf(row) {
  const pr = row?.pull_request != null;
  const merged = pr && Boolean(row.pull_request.merged_at);
  const state = row?.state === 'closed' ? (pr ? (merged ? 'merged' : 'closed unmerged') : 'closed') : 'open';
  const who = (row?.assignees ?? []).map((a) => a?.login).filter(Boolean);
  return { kind: pr ? 'PR' : 'issue', state, assignees: who, title: row?.title ?? '' };
}

/**
 * The readings. `git` and `getRow` are injected so the self-test drives every branch offline:
 * `git(args)` returns stdout or throws (an exit 1 from `git grep` is "no match" and must be passed as `''`);
 * `getRow(ref)` answers `{ ok, row }`, `{ ok: false, notFound: true }` or `{ ok: false, error }`, and is called
 * only for a `local` or `sameOwner` ref.
 */
export async function premiseReadings({ paths, rev, todayUtc, card = null, thread = null, repo, git: gitImpl, getRow }) {
  const specs = paths.map(pathspecOf);
  const emptyTree = gitImpl(['hash-object', '-t', 'tree', '/dev/null']).trim();
  const unmatchedPaths = paths.filter((p) => gitImpl(['diff', '--no-renames', '--name-only', emptyTree, rev, '--', pathspecOf(p)]).trim() === '');
  const byPattern = {};
  for (const pat of SURFACE_RULING_PATTERNS) {
    byPattern[pat] = parseGrepAtRev(gitImpl(['grep', '-n', '-I', '-F', '-e', pat, rev, '--', ...specs]), rev);
  }
  const verdict = surfaceVerdict(byPattern, unmatchedPaths);
  const log = parseLog(gitImpl(['log', `-${LOG_DEPTH}`, '--format=%h%x09%cI%x09%s', rev, '--', ...specs]), todayUtc);
  const texts = card ? [card.body, ...(thread?.comments ?? []).map((c) => c.body)] : [];
  const unreadFaces = { urlRefs: card ? urlRefNumbers(texts) : null, hitRefs: hitRefNumbers(byPattern) };
  let refs = null;
  if (card) {
    const found = cardRefs(texts, repo, card.number);
    const toRead = found.filter((r) => r.scope === 'local' || r.scope === 'sameOwner');
    refs = { total: found.length, rows: [], notRead: Math.max(0, toRead.length - MAX_REF_READS), unresolved: 0 };
    const reading = new Set(toRead.slice(0, MAX_REF_READS).map((r) => r.key));
    for (const ref of found) {
      if (ref.scope === 'rejected') {
        refs.rows.push({ ...ref, kind: '-', state: 'rejected — not a plain owner/repo name; not read', assignees: [], title: '' });
        continue;
      }
      if (ref.scope === 'foreign') {
        refs.rows.push({ ...ref, kind: '-', state: 'outside the swept repository\'s owner — listed by number, not read', assignees: [], title: '' });
        continue;
      }
      if (!reading.has(ref.key)) continue;
      const r = await getRow(ref);
      if (r.ok) {
        const s = refStateOf(r.row);
        refs.rows.push(ref.scope === 'local'
          ? { ...ref, ...s }
          : { ...ref, kind: '-', state: s.state === 'open' ? 'open' : 'closed', assignees: s.assignees, title: '' });
      } else if (r.notFound) refs.rows.push({ ...ref, kind: '-', state: 'no such issue (404)', assignees: [], title: '' });
      else {
        refs.unresolved += 1;
        refs.rows.push({ ...ref, kind: '-', state: `unresolved (${r.error})`, assignees: [], title: '' });
      }
    }
  }
  return { paths, specs, rev, todayUtc, byPattern, unmatchedPaths, verdict, log, refs, unreadFaces };
}

/** How the card-ref face names a ref: in full inside the swept repository's owner, by number only outside it. */
const refName = (r) => (r.scope === 'local' ? `#${r.number}` : r.scope === 'sameOwner' ? r.key : `#${r.number}`);

export function renderPremise(p) {
  const L = [];
  const specs = p.specs ?? p.paths.map(pathspecOf);
  L.push(`  Premise readings (--paths ${p.paths.join(',')}) at ${p.rev}:`);
  L.push(`  ① surface ruling grep — ${SURFACE_RULING_PATTERNS.map((pat) => `\`${pat}\` ${p.byPattern[pat].length}`).join(' · ')}`);
  for (const path of p.unmatchedPaths ?? []) L.push(`      ⚠️ declared path \`${path}\` matched NO file at ${p.rev} — nothing under it was read`);
  for (const pat of SURFACE_RULING_PATTERNS) {
    const hits = p.byPattern[pat];
    for (const h of hits.slice(0, SURFACE_HIT_NAME_CAP)) {
      L.push(`      [${pat}] ${h.file}:${h.line}  ${truncate(h.text, 96)}${ID_SHAPE_HINT_RE.test(h.text) ? '  (id-shape hint)' : ''}`);
    }
    if (hits.length > SURFACE_HIT_NAME_CAP) {
      L.push(`      [${pat}] +${hits.length - SURFACE_HIT_NAME_CAP} more, owed the same reading — list them all: ${grepCommandOf(pat, p.rev, specs)}`);
    }
  }
  for (const f of p.verdict.files) L.push(`     read ${f.file} — ${f.hits.length} hit line(s): ${READING_OWED}`);
  L.push(`     reading: ${p.verdict.text}`);
  L.push(`  ② action face — git log -${LOG_DEPTH} -- the paths: ${p.log.commits.length} commit(s)`);
  for (const c of p.log.commits) L.push(`      ${c.sha} ${c.at.slice(0, 16)}  ${truncate(c.subject, 90)}`);
  if (p.log.sameDay.length > 0) {
    L.push(`     same-day churn (${p.todayUtc} UTC): ${p.log.sameDay.map((c) => c.sha).join(', ')} — paste this line:`);
    L.push(`       ${SAME_DAY_LINE}`);
  } else L.push(`     same-day churn (${p.todayUtc} UTC): none on these paths — no line owed`);
  if (p.refs === null) L.push('  ③ card-ref face: not read — no --card names a card; ⛔ not `none`');
  else {
    L.push(`  ③ card-ref face — ${p.refs.total} ref(s) named by the body and thread, read now (cite the state, ⛔ never an old account):`);
    for (const r of p.refs.rows) {
      const who = r.assignees.length ? ` · assignee ${r.assignees.join(', ')}` : r.state === 'open' ? ' · unassigned' : '';
      L.push(`      ${refName(r)}  ${r.kind === '-' ? '' : `${r.kind} `}${r.state}${who}${r.title ? `  — ${truncate(r.title, 70)}` : ''}`);
    }
    if (p.refs.notRead > 0) L.push(`      +${p.refs.notRead} ref(s) NOT read (cap ${MAX_REF_READS}) — read them by hand`);
    if (p.refs.unresolved > 0) L.push(`     ⚠️ ${p.refs.unresolved} ref(s) unresolved — their state was NOT read; exit ${EXIT_PREREQUISITE_NOT_MET}`);
  }
  L.push('  ④ not read by this reader — the seat reads these itself (⛔ an absent face is not a clean one):');
  for (const face of UNREAD_FACES) L.push(`      · ${face}`);
  const u = p.unreadFaces ?? { urlRefs: null, hitRefs: [] };
  L.push(`      URL refs: ${u.urlRefs === null ? 'not looked for — no --card' : u.urlRefs.length ? u.urlRefs.map((n) => `#${n}`).join(', ') : 'none in the card or thread'}`);
  L.push(`      refs on ruling-hit lines: ${u.hitRefs.length ? u.hitRefs.map((n) => `#${n}`).join(', ') : 'none'}`);
  return L.join('\n');
}

// ---------------------------------------------------------------------------
// Card read — ONE request, no retry loop
// ---------------------------------------------------------------------------

/**
 * Classify a card read into the exit register. ⛔ No retry loop, on any status:
 * the fleet runs on ONE shared identity, and a reader that retries a 403 spends
 * somebody else's quota to learn the same thing twice.
 */
export function classifyCardRead({ status, networkError, hasToken, what = 'the card' }) {
  if (!hasToken) return { kind: 'no-token', headline: 'no GITHUB_TOKEN / GH_TOKEN in the environment' };
  if (networkError) return { kind: 'network', headline: `the request for ${what} did not complete (${networkError})` };
  if (status === 200) return { kind: 'ok', headline: `${what} was read` };
  if (status === 401) return { kind: 'unauthorized', headline: `the token was rejected (401) reading ${what}` };
  if (status === 403) return { kind: 'forbidden', headline: `the read of ${what} was refused (403) — quota, or the token cannot see this board` };
  if (status === 429) return { kind: 'rate-limited', headline: `the read of ${what} was rate-limited (429)` };
  if (status === 404) return { kind: 'not-found', headline: 'no such card on this board (404) — check PM_SWEEP_REPO' };
  return { kind: 'unclassified-status', headline: `the read of ${what} answered ${status}` };
}

function boardHeaders(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'objectstack-check-prior-rulings',
  };
}

async function readCard(number, repo, env) {
  const token = env.GITHUB_TOKEN || env.GH_TOKEN || '';
  if (!token) return { verdict: classifyCardRead({ hasToken: false }) };
  let res;
  try {
    res = await fetch(`https://api.github.com/repos/${repo}/issues/${number}`, { headers: boardHeaders(token) });
  } catch (err) {
    return { verdict: classifyCardRead({ hasToken: true, networkError: err?.message ?? 'unknown' }) };
  }
  const verdict = classifyCardRead({ hasToken: true, status: res.status });
  if (verdict.kind !== 'ok') return { verdict };
  const json = await res.json();
  // `comments` is the card's own count of its thread — the total the paged
  // read below is reconciled against (an unreconciled enumeration is not a
  // reading, `references/rest-channel.md`).
  const comments = Number.isInteger(json.comments) ? json.comments : null;
  return { verdict, card: { number: json.number, title: json.title ?? '', body: json.body ?? '', state: json.state, comments } };
}

// ---------------------------------------------------------------------------
// Thread read — paged by page NUMBER to a short page, cost measured, no retry
// ---------------------------------------------------------------------------

/**
 * The card's own thread. Page numbers are walked until a short page — never a
 * `Link:` header, whose cursor walk stops short on this board — with bytes and
 * wall time measured on the way, and ⛔ no retry on any status (the fleet's one
 * shared identity; see `classifyCardRead`). `fetchImpl` is injectable so the
 * self-test can serve a fixture thread, a refusal and a bound-filling thread
 * offline; a live run passes nothing and gets the global `fetch` on the
 * re-exec'd route.
 *
 * Returns `{ verdict, thread }` on a complete read and `{ verdict, partial }`
 * otherwise; `partial` says how far the read got, for the refusal report.
 */
export async function readThread(number, repo, env, fetchImpl = fetch) {
  const token = env.GITHUB_TOKEN || env.GH_TOKEN || '';
  if (!token) return { verdict: classifyCardRead({ hasToken: false }) };
  const what = 'the thread';
  const started = performance.now();
  const comments = [];
  let bytes = 0;
  let pages = 0;
  let lastPageFull = false;
  for (let page = 1; page <= MAX_THREAD_PAGES; page++) {
    let res;
    try {
      res = await fetchImpl(`https://api.github.com${threadPagePath(repo, number, page)}`, { headers: boardHeaders(token) });
    } catch (err) {
      return { verdict: classifyCardRead({ hasToken: true, networkError: err?.message ?? 'unknown', what }), partial: { pages, comments: comments.length } };
    }
    const verdict = classifyCardRead({ hasToken: true, status: res.status, what });
    if (verdict.kind !== 'ok') return { verdict, partial: { pages, comments: comments.length } };
    const text = await res.text();
    bytes += Buffer.byteLength(text, 'utf8');
    pages++;
    let rows;
    try {
      rows = JSON.parse(text);
    } catch {
      rows = null;
    }
    if (!Array.isArray(rows)) {
      return { verdict: { kind: 'malformed', headline: `page ${page} of the thread was not a JSON array` }, partial: { pages, comments: comments.length } };
    }
    for (const r of rows) comments.push({ id: r?.id, author: r?.user?.login ?? '', at: r?.created_at ?? '', body: r?.body ?? '' });
    lastPageFull = rows.length >= THREAD_PAGE_SIZE;
    if (!lastPageFull) break;
  }
  const ms = Math.round(performance.now() - started);
  if (lastPageFull) {
    return {
      verdict: { kind: 'truncated', headline: `the thread did not end within ${MAX_THREAD_PAGES} pages (${comments.length} comments read) — a bound, not a reading` },
      partial: { pages, comments: comments.length },
    };
  }
  return { verdict: classifyCardRead({ hasToken: true, status: 200, what }), thread: { comments, pages, bytes, ms } };
}

/**
 * One ref's row for the card-ref face: a single GET in the ref's own repo, no retry (see `classifyCardRead`).
 * `premiseReadings` asks only for a ref inside the swept repository's owner; the name is checked again here, so a
 * ref that is not two plain names never becomes a request path whatever the caller passes.
 */
export async function readRefRow(ref, env, fetchImpl = fetch) {
  if (!isPlainRepoName(ref?.repo) || !Number.isSafeInteger(ref?.number)) return { ok: false, error: 'not a plain owner/repo#N' };
  const token = env.GITHUB_TOKEN || env.GH_TOKEN || '';
  if (!token) return { ok: false, error: 'no token' };
  let res;
  try {
    res = await fetchImpl(`https://api.github.com/repos/${ref.repo}/issues/${ref.number}`, { headers: boardHeaders(token) });
  } catch (err) {
    return { ok: false, error: err?.message ?? 'network' };
  }
  if (res.status === 404) return { ok: false, notFound: true };
  if (res.status !== 200) return { ok: false, error: `HTTP ${res.status}` };
  return { ok: true, row: await res.json() };
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

function truncate(s, n) {
  const one = String(s ?? '').replace(/\s+/g, ' ').trim();
  return one.length <= n ? one : `${one.slice(0, n - 1)}…`;
}

export function renderReport(result, meta) {
  const L = [];
  L.push(`check-prior-rulings: ${meta.corpusRepo ?? 'an unresolved repo'} corpus read at ${meta.rev} (${meta.tip})`);
  if (meta.card) L.push(`  card: ${meta.repo}#${meta.card.number} — ${truncate(meta.card.title, 100)}`);
  if (meta.card && meta.corpusRepo && meta.repo !== meta.corpusRepo) {
    L.push(`  ⚠️ WRONG CORPUS: the card is ${meta.repo}'s and the tree corpora are ${meta.corpusRepo}'s, so this`);
    L.push(`     answers it out of the OTHER repo's rulings. Re-run in a ${meta.repo} checkout; ⛔ do not paste this.`);
  }
  L.push('');
  L.push(`  terms (${result.terms.length}):`);
  for (const t of result.terms) L.push(`    ${t}  [${meta.sources.get(t) ?? 'derived'}]`);
  if (meta.governing) L.push(`  governing-text: present (${meta.governing.shape} form)`);
  else if (meta.governingAbsent) {
    L.push('  governing-text: absent — terms come from the TITLE alone.');
    L.push('    (Measured on the live board: 23 of 27 open decision cards carry no such carrier,');
    L.push('     so this is the ordinary case, not a defect. Narrow with --terms if the title is broad.)');
  }
  L.push('');
  for (const c of CORPORA) {
    const k = result.counts[c.id];
    L.push(`  ${c.path}: ${k.hit} hit of ${k.scanned} ${c.named ? 'searched' : 'searched (not named — see below)'}`);
  }
  const th = result.thread;
  if (th) {
    L.push(`  ${THREAD_CORPUS.what}: ${th.rulings.length} ruling(s) of ${th.comments} comment(s) — read in ${th.pages} page(s), ${commas(th.bytes)} bytes, ${th.ms} ms`);
    if (Number.isInteger(meta.card?.comments) && meta.card.comments !== th.comments) {
      L.push(`    ⚠️ the card's metadata says ${meta.card.comments} comment(s) and ${th.comments} were read — one landed between the two reads; re-run before pasting.`);
    }
    for (const r of th.rulings) L.push(`      ${r.id}  ${r.author}  ${r.at}  [${r.shape}]  ${truncate(r.line, 88)}`);
    if (th.nearMisses.length > 0) {
      const named = th.nearMisses.slice(0, THREAD_NEAR_MISS_CAP).join(', ');
      const more = th.nearMisses.length - Math.min(th.nearMisses.length, THREAD_NEAR_MISS_CAP);
      L.push(`    near-miss (opens with \`Ruling\`, matches no shape — read it, it is NOT counted): ${named}${more > 0 ? ` (+${more} more)` : ''}`);
    }
  } else {
    L.push(`  ${THREAD_CORPUS.what}: not read — no --card names a thread; the paste line says so.`);
  }
  L.push('');
  L.push(`  ADR decision candidates: ${result.adr.length}; distinct-term tiers ${JSON.stringify(result.tiers)}`);
  if (result.adr.length === 0) {
    L.push('    (none — no ADR decision mentions these terms)');
  } else {
    L.push(`    showing the top ${result.shown.length}${result.adr.length > result.shown.length ? ` of ${result.adr.length} (raise with --top)` : ''}:`);
    for (const r of result.shown) {
      const u = r.unit;
      const flag = u.status === 'accepted' ? '' : `  ⚠️ status: ${u.status}`;
      L.push(`      ${u.adr} ${u.id} — ${truncate(u.heading, 78)}`);
      L.push(`        ${u.file}:${u.line}   terms: ${r.matched.join(',')}${flag}`);
      L.push(`        status: ${truncate(u.statusLine ?? '(no Status line)', 96)}`);
    }
  }
  if (result.agents.length > 0) {
    L.push('');
    L.push(`  AGENTS.md: ${result.agents.length} line(s) mention these terms; top ${Math.min(5, result.agents.length)}:`);
    for (const r of result.agents.slice(0, 5)) {
      L.push(`      AGENTS.md:${r.unit.line}   terms: ${r.matched.join(',')}`);
      L.push(`        ${truncate(r.unit.text, 96)}`);
    }
  }
  if (result.spec.length > 0) {
    L.push('');
    L.push(`  packages/spec/src docblocks: ${result.spec.length} mention these terms — NOT named (a docblock`);
    L.push('    carries no decision identity, and this count runs to four figures on a broad term set).');
    L.push(`    top ${Math.min(3, result.spec.length)} by term coverage, as a pointer only:`);
    for (const r of result.spec.slice(0, 3)) {
      L.push(`      ${r.unit.file}:${r.unit.line}   terms: ${r.matched.join(',')}`);
    }
  }
  L.push('');
  L.push('  Paste into the four-facet block (edit the named set if you read further):');
  L.push('');
  L.push(`    ${result.pasteLine}`);
  L.push('');
  if (result.accepted.length > 0) {
    L.push('  ⚠️ An ACCEPTED ADR decision is named above. Under SKILL.md 〈升级与决策〉③');
    L.push('     (⛔ 不推翻既有维护者裁决) a card whose question that decision already answers is');
    L.push('     EXECUTION, not a decision: it leaves the box for `pm:blocked` behind the ADR\'s');
    L.push('     gate, or `pm:queue`. Read the decision before presenting the card.');
    L.push('');
  }
  if (th && th.rulings.length > 0) {
    L.push(`  ⚠️ A ruling ALREADY STANDS on this card's own thread (${th.rulings.map((r) => r.id).join(', ')}).`);
    L.push('     Under SKILL.md 〈升级与决策〉③ (⛔ 不推翻既有维护者裁决) the card is EXECUTION, not a');
    L.push('     decision: cite the ruling by comment id on a `Ruling-ref:` line, and ⛔ never re-present');
    L.push('     the card as unruled.');
    if (th.rulings.length > 1) {
      L.push(`     ${th.rulings.length} rulings on one thread: read every one before acting — the later is not the`);
      L.push('     governing one by date alone, and two prescriptions that disagree go back to the director');
      L.push('     seat as a conflict, ⛔ not to a dev as a choice.');
    }
    L.push('');
  }
  L.push('  Report-only: this file writes nothing and decides nothing.');
  return L.join('\n');
}

/** `8228490` → `8,228,490`, locale-free. */
function commas(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function reportPrerequisiteNotMet(verdict, extra = [], corpusRepo = null) {
  const L = [
    '',
    `check-prior-rulings: PREREQUISITE NOT MET — ${verdict.headline}.`,
    '',
    '  Nothing was searched. The paste line is:',
    '',
    `    ${formatPasteLine({ unresolved: true, terms: [], candidateCount: 0, accepted: [], corpusRepo })}`,
    '',
    '  ⛔ Do NOT paste `none` — `none` says the search ran and found nothing, and this',
    '     run did not search. ⛔ Do not retry a 403 or a 429: the fleet shares one identity,',
    '     so a retry spends somebody else\'s quota to learn the same thing again.',
    ...extra,
    '',
    `  (Exit code ${EXIT_PREREQUISITE_NOT_MET}, distinct from the unclassified failure's ${EXIT_UNCLASSIFIED} — capture it BEFORE any pipe.)`,
    '',
  ];
  console.error(L.join('\n'));
  return EXIT_PREREQUISITE_NOT_MET;
}

// ---------------------------------------------------------------------------
// Argument parsing
// ---------------------------------------------------------------------------

export function parseArgs(argv) {
  const opts = { card: null, terms: null, paths: null, rev: DEFAULT_REV, top: DEFAULT_TOP, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--self-test') continue;
    if (a === '--json') { opts.json = true; continue; }
    const take = () => argv[++i];
    if (a === '--card') {
      const v = take();
      if (!/^[0-9]+$/.test(String(v ?? ''))) return { error: `--card wants an issue number, got ${JSON.stringify(v)}` };
      opts.card = Number.parseInt(v, 10);
      continue;
    }
    if (a === '--terms') {
      const v = take();
      if (!v || String(v).trim() === '') return { error: '--terms wants a comma-separated list' };
      opts.terms = String(v).split(',').map((s) => s.trim()).filter(Boolean);
      if (opts.terms.length === 0) return { error: '--terms wants at least one term' };
      continue;
    }
    if (a === '--paths') {
      const v = take();
      opts.paths = parsePaths(v);
      if (opts.paths.length === 0) return { error: '--paths wants a comma-separated list of the declared file surface' };
      continue;
    }
    if (a === '--rev') {
      const v = take();
      if (!v) return { error: '--rev wants a revision' };
      opts.rev = String(v);
      continue;
    }
    if (a === '--top') {
      const v = take();
      if (!/^[0-9]+$/.test(String(v ?? '')) || Number.parseInt(v, 10) < 1) return { error: `--top wants a positive integer, got ${JSON.stringify(v)}` };
      opts.top = Number.parseInt(v, 10);
      continue;
    }
    return { error: `unknown argument ${JSON.stringify(a)}` };
  }
  if (opts.card === null && opts.terms === null && opts.paths === null) {
    return { error: 'nothing to search for — pass --card <n>, --terms a,b,c, or --paths a/**,b.ts' };
  }
  return { opts };
}

// ---------------------------------------------------------------------------
// Live run
// ---------------------------------------------------------------------------

async function run(argv) {
  const parsed = parseArgs(argv);
  if (parsed.error) {
    console.error(`check-prior-rulings: ${parsed.error}`);
    return EXIT_UNCLASSIFIED;
  }
  const { opts } = parsed;
  const corpusRepo = readCorpusRepo();
  const sweep = resolveSweepRepo(process.env);
  if (opts.card !== null && !sweep.valid) {
    console.error(
      `check-prior-rulings: ${sweep.source}=${JSON.stringify(sweep.repo)} is not an \`owner/name\` ` +
        'repository. Refusing to fall back to a different board — a card read from the wrong repo ' +
        'reads exactly like one read from this one.',
    );
    return EXIT_UNCLASSIFIED;
  }

  // The corpus is read FIRST and its tip printed, because the seat's checkout can
  // be behind: an answer computed from a stale `origin/main` is wrong in exactly
  // the direction that matters here — it cannot see the ruling that just landed.
  let tip;
  try {
    tip = git(['rev-parse', '--short', opts.rev]).trim();
  } catch (err) {
    return reportPrerequisiteNotMet(
      { kind: 'no-rev', headline: `\`${opts.rev}\` does not resolve in this checkout (${err?.message ?? 'unknown'})` },
      ['  Run `git fetch origin main`, or name another revision with --rev.'],
      corpusRepo,
    );
  }

  let card = null;
  let thread = null;
  if (opts.card !== null) {
    // Transport before questions about it: a board read taken on the BYPASSED
    // route answers about the wrong route. Re-exec first, then ask. Placed
    // after argument validation so a bad-usage run never pays for a child, and
    // after the corpus tip read so a `--rev` typo is not diagnosed twice. Every
    // board read of this run — the card and its thread — rides the re-exec.
    const rearmed = rearmThroughProxy(argv);
    if (rearmed !== null) return rearmed;
    const read = await readCard(opts.card, sweep.repo, process.env);
    if (read.verdict.kind !== 'ok') {
      return reportPrerequisiteNotMet(read.verdict, [
        `  Board: ${sweep.repo} (${sweep.source}); card: ${opts.card}.`,
        '  You can still search the tree corpora by hand: --terms a,b,c needs no card and no',
        '  token — and its line says the thread was not read.',
      ], corpusRepo);
    }
    card = read.card;
    // The card's own thread — the corpus that was missing (see the header).
    // Read BEFORE the tree corpora, so an exit 3 here still means "nothing was
    // searched", the sentence the card-read refusal prints.
    const th = await readThread(opts.card, sweep.repo, process.env);
    if (th.verdict.kind !== 'ok') {
      return reportPrerequisiteNotMet(th.verdict, [
        `  Board: ${sweep.repo} (${sweep.source}); card: ${opts.card}; the CARD was read, its THREAD was not` +
          ` (${th.partial?.pages ?? 0} page(s), ${th.partial?.comments ?? 0} comment(s) before the failure).`,
        '  ⛔ A line without the thread half is not a reading of this card: the thread is where the',
        '     cheapest ruling lives, and the one this corpus was added for.',
      ], corpusRepo);
    }
    thread = { ...readThreadRulings(th.thread.comments), pages: th.thread.pages, bytes: th.thread.bytes, ms: th.thread.ms, commentRows: th.thread.comments };
  }

  // The premise readings (`--paths`), taken before the term search so a git
  // failure here is exit 3 with nothing searched, like every refusal above.
  let premise = null;
  if (opts.paths !== null) {
    const premiseGit = (args) => {
      try {
        return git(args);
      } catch (err) {
        if (args[0] === 'grep' && err?.status === 1) return '';
        throw err;
      }
    };
    try {
      premise = await premiseReadings({
        paths: opts.paths,
        rev: opts.rev,
        todayUtc: new Date().toISOString().slice(0, 10),
        card,
        thread: card ? { comments: thread?.commentRows ?? [] } : null,
        repo: sweep.repo,
        git: premiseGit,
        getRow: (ref) => readRefRow(ref, process.env),
      });
      premise.shallow = git(['rev-parse', '--is-shallow-repository']).trim() === 'true';
    } catch (err) {
      return reportPrerequisiteNotMet(
        { kind: 'premise-git', headline: `the premise readings could not read git at ${opts.rev} (${err?.message ?? 'unknown'})` },
        [],
        corpusRepo,
      );
    }
  }
  const premiseExit = premise?.refs?.unresolved > 0 ? EXIT_PREREQUISITE_NOT_MET : EXIT_OK;
  const premiseText = () => {
    if (!premise) return '';
    const text = renderPremise(premise);
    return premise.shallow ? `${text}\n     ⚠️ shallow checkout: the log above may stop short of ${LOG_DEPTH} — deepen before reading it as complete` : text;
  };
  if (premise && opts.card === null && opts.terms === null) {
    if (opts.json) console.log(JSON.stringify({ rev: opts.rev, tip, corpusRepo, premise }, null, 2));
    else console.log(`check-prior-rulings: ${corpusRepo ?? 'an unresolved repo'} at ${opts.rev} (${tip})\n\n${premiseText()}\n\n  Report-only: this file writes nothing and decides nothing.`);
    return premiseExit;
  }

  const built = buildTermSet({ title: card?.title ?? '', body: card?.body ?? '', override: opts.terms });
  if (built.terms.length === 0) {
    return reportPrerequisiteNotMet(
      { kind: 'no-terms', headline: 'the card yielded no admissible search term' },
      ['  Every word was shorter than the length floor or a stopword. Pass --terms explicitly.'],
      corpusRepo,
    );
  }

  const adrFiles = readBlobsAtRev(opts.rev, listAtRev(opts.rev, CORPORA[0].path).filter((f) => f.endsWith('.md')));
  const adrUnits = adrFiles.flatMap((f) => parseAdrUnits(f.path, f.text));
  if (adrUnits.length === 0) {
    // A corpus that reads as empty is a broken read, never a clean board.
    return reportPrerequisiteNotMet(
      { kind: 'empty-corpus', headline: `\`${CORPORA[0].path}\` in ${corpusRepo ?? 'this checkout (repo unknown)'} parsed to zero decision units at ${opts.rev}` },
      ['  Either the path moved or the decision shapes drifted; the reader must be corrected, not trusted.'],
      corpusRepo,
    );
  }
  const agentsText = readBlobsAtRev(opts.rev, [CORPORA[1].path])[0]?.text ?? '';
  const agentsLines = agentsText
    .split('\n')
    .map((text, i) => ({ corpus: 'agents', file: CORPORA[1].path, line: i + 1, text }))
    .filter((l) => l.text.trim() !== '');
  const specFiles = readBlobsAtRev(opts.rev, listAtRev(opts.rev, CORPORA[2].path).filter((f) => /\.(ts|tsx|mts|cts)$/.test(f)));
  const docblocks = specFiles.flatMap((f) =>
    extractDocblocks(f.path, f.text).map((d) => ({ corpus: 'spec', file: d.path, line: d.line, text: d.text })),
  );

  const result = search({ terms: built.terms, adrUnits, agentsLines, docblocks, top: opts.top, thread, corpusRepo });
  const meta = { rev: opts.rev, tip, repo: sweep.repo, corpusRepo, card, sources: built.sources, governing: built.governing, governingAbsent: built.governingAbsent };

  if (opts.json) {
    console.log(JSON.stringify({
      rev: opts.rev,
      tip,
      repo: sweep.repo,
      corpusRepo,
      card: card ? { number: card.number, title: card.title, comments: card.comments } : null,
      thread: thread
        ? { comments: thread.comments, pages: thread.pages, bytes: thread.bytes, ms: thread.ms, rulings: thread.rulings, nearMisses: thread.nearMisses }
        : null,
      terms: built.terms.map((t) => ({ term: t, source: built.sources.get(t) })),
      governingText: built.governing ? { shape: built.governing.shape } : null,
      counts: result.counts,
      tiers: result.tiers,
      candidates: result.shown.map((r) => ({
        adr: r.unit.adr, decision: r.unit.id, heading: r.unit.heading,
        file: r.unit.file, line: r.unit.line, status: r.unit.status, statusLine: r.unit.statusLine,
        matched: r.matched,
      })),
      accepted: result.accepted,
      pasteLine: result.pasteLine,
      premise,
    }, null, 2));
  } else {
    console.log(renderReport(result, meta));
    if (premise) console.log(`\n${premiseText()}`);
  }
  return premiseExit;
}

// ---------------------------------------------------------------------------
// Self-test
// ---------------------------------------------------------------------------

const SELF_TEST_VERDICT = 'check-prior-rulings-self-test-reached-its-verdict';

/**
 * The fixture corpus. ⛔ NOT the live tree: a self-test that reads `docs/adr/**`
 * passes or fails on what somebody merged this morning, and a fixture that
 * drifts with the corpus is not a fixture. The ONE live-tree assertion is the
 * existence pin below, which is a pin ON the live tree by design — its whole
 * job is to red when the real heading shape drifts away from this reader.
 */
function writeFixtureCorpus(dir) {
  // The case the card was filed on, cut down to the shape the reader parses.
  writeFileSync(join(dir, '0131-total-organization-ownership.md'), [
    '# ADR-0131: Organization ownership is total',
    '',
    '**Status**: Accepted (2026-09-04) — accepted by the merge that landed it on `main`.',
    '',
    '### D8 — One predicate, computed once',
    '',
    'The engine computes the tenant read scope from posture and context — `organization_id = :tenant`',
    'under `isolated`, `IN accessible_org_ids` under `group`, nothing under `single` — and threads the',
    '**same** value to Layer 0 and to every driver. No layer has a NULL arm.',
    '',
    '### D9 — A missing stamp is a refused write',
    '',
    'Unrelated paragraph about stamps and writes.',
    '',
  ].join('\n'));
  // The older bullet shape, plus the two prose bullets the separator rule must reject.
  writeFileSync(join(dir, '0093-tenancy-mode.md'), [
    '# ADR-0093: Tenancy mode',
    '',
    '**Status:** Accepted',
    '',
    '- **D4** — A **`tenancy` kernel service** becomes the single source of truth:',
    '  `{ mode, isolationActive, defaultOrgId() }`. plugin-auth registers the baseline.',
    '- **D3 (P0, ships regardless)** — stop stripping *authored* RLS policies on the',
    '  posture ladder.',
    '- **D3 is the only structural cost.** Write side: reference-row maintenance prose.',
    "- **D4's conflict-freedom argument does not survive co-ownership unexamined.** Prose.",
    '',
  ].join('\n'));
  // A superseded ADR whose decision matches — must be found but NOT named.
  writeFileSync(join(dir, '0006-project-environment-split.md'), [
    '# ADR-0006: Project/environment split',
    '',
    '**Status**: Superseded by v4 (`0006-project-environment-split.v4.md`) — 2026-05-20',
    '',
    '### D1 — A posture is carried per environment',
    '',
    'Every environment declares its own posture and tenant wall.',
    '',
  ].join('\n'));
  // Noise: a metadata ADR that substring-matching would drag in on `data`.
  writeFileSync(join(dir, '0028-metadata-naming.md'), [
    '# ADR-0028: Metadata naming',
    '',
    '**Status**: Accepted (2026-07-30)',
    '',
    '### D4 — Apps are sandboxed',
    '',
    'Metadata in a database is namespaced per app; no cross-app references.',
    '',
  ].join('\n'));
}

export async function selfTest() {
  const cases = [];
  const t = (name, actual, expected) => cases.push({ name, actual, expected, ok: Object.is(actual, expected) });

  // ---- term derivation ---------------------------------------------------
  // #16934's title, VERBATIM. ⛔ Not paraphrased and not trimmed: a fixture cut
  // down to the terms that make it pass is a fixture that proves the trimming.
  const t16934 = '[Decision] Under `single` posture, which tenant wall is the platform\'s? '
    + 'driver-sql\'s posture-independent `tenantId` auto-scope answers a platform admin 0/0/0/0 '
    + 'on `/data` while the engine path, analytics and the memory driver answer 12/30/40/14';
  const d1 = deriveTerms(t16934, 'title');
  t('a backticked identifier becomes a term', d1.has('tenantid'), true);
  t('a hyphenated prose token survives whole', d1.has('driver-sql'), true);
  t('the length floor drops a 3-letter word', deriveTerms('the sql api org all', 'title').size, 0);
  t('a stopword is dropped even at length', d1.has('platform'), false);
  t('a bare number is not a term', deriveTerms('answers 12/30/40/14', 'title').has('12'), false);
  t('a bare date is not a term', deriveTerms('maintainer ruling 2026-09-08', 'title').has('2026-09-08'), false);
  t('a dotted identifier also yields its segments', deriveTerms('`DriverOptions.tenantId`', 'title').has('driveroptions'), true);
  t('…and keeps the dotted form too', deriveTerms('`DriverOptions.tenantId`', 'title').has('driveroptions.tenantid'), true);
  // Measured on #16934's governing line, which backticks whole CLAUSES. An
  // unguarded whole-span add turned each into a "term" that can never match and
  // cannot be pasted into a card either.
  const clause = deriveTerms('`, boot log 「tenancy posture \'single\' — layer 0 is inert」) ·`', 'governing');
  t('a backticked CLAUSE does not become a term', [...clause.keys()].some((k) => /[\s·「」]/.test(k)), false);
  t('…but its words still do', clause.has('tenancy') && clause.has('posture') && clause.has('inert'), true);
  t('a route keeps no leading slash', deriveTerms('`/data`', 'title').has('/data'), false);
  t('…and yields the bare segment', deriveTerms('`/data`', 'title').has('data'), true);
  t('a trailing paren is trimmed off a term', deriveTerms('`getReadScope` threading) ·', 'governing').has('threading'), true);
  t('…leaving no punctuated variant behind', [...deriveTerms('`getReadScope` threading) ·', 'governing').keys()].some((k) => /[)·]/.test(k)), false);

  // ---- governing-text carrier, both measured shapes -----------------------
  const inlineCard = 'Intro paragraph.\n\n`Governing text:` ADR-0105 (tenancy postures) · ADR-0021 D-C\nsecond line of the same carrier.\n\nNext paragraph.';
  const gInline = extractGoverningText(inlineCard);
  t('the inline carrier is found through backticks', gInline?.shape, 'inline');
  t('…and its continuation line is taken', /second line/.test(gInline?.text ?? ''), true);
  t('…and the following paragraph is not', /Next paragraph/.test(gInline?.text ?? ''), false);
  const boldCard = 'x\n\n**Governing text:** `AGENTS.md` Prime Directive 12\n\ny';
  t('the bold inline carrier is found', extractGoverningText(boldCard)?.shape, 'inline');
  const sectionCard = '# Card\n\n## Governing text\n\n- ADR-0087 §D2 vs §D3.\n- more\n\n## Options\n\nA / B';
  const gSection = extractGoverningText(sectionCard);
  t('the section carrier is found', gSection?.shape, 'section');
  t('…and stops at the next heading', /Options/.test(gSection?.text ?? ''), false);
  t('a card with no carrier answers null', extractGoverningText('# Card\n\nJust a question.'), null);
  // ⛔ The absent case is 23 of 27 on the live board — it must be reportable,
  // not merely survivable.
  const bare = buildTermSet({ title: 'Under `single` posture, which tenant wall?', body: 'No carrier here.', override: null });
  t('an absent carrier is flagged, not swallowed', bare.governingAbsent, true);
  t('…and the title still yields terms', bare.terms.includes('single'), true);
  t('--terms replaces the derivation rather than extending it', buildTermSet({ title: 'posture tenant', body: '', override: ['single'] }).terms.join(','), 'single');
  t('…and an overridden term keeps its provenance', buildTermSet({ title: '', body: '', override: ['single'] }).sources.get('single'), 'override');
  t('an override is exempt from the length floor', buildTermSet({ title: '', body: '', override: ['sql'] }).terms.join(','), 'sql');

  // ---- matching ----------------------------------------------------------
  t('word-boundary: `data` does not match inside `metadata`', termMatcher('data')('Metadata in a database'), false);
  t('…but does match the bare word', termMatcher('data')('the data plane'), true);
  t('word-boundary treats a hyphen as a boundary character, not an identifier one', termMatcher('driver-sql')('the driver-sqlite adapter'), false);
  t('…and matches the exact hyphenated term', termMatcher('driver-sql')('the driver-sql adapter'), true);
  t('matching is case-insensitive', termMatcher('tenantid')('DriverOptions.tenantId is set'), true);
  t('a regex metacharacter in a term is a literal', termMatcher('a.b')('axb'), false);

  // ---- decision-shape parsing -------------------------------------------
  t('a decision bullet is recognised', isDecisionBullet('- **D4** — A `tenancy` kernel service'), true);
  t('…with a parenthetical qualifier too', isDecisionBullet('- **D3 (P0, ships regardless)** — stop stripping'), true);
  t('…and with the dash inside the bold', isDecisionBullet('- **D1 — implemented, with OQ2 unexecuted.** Body'), true);
  t('…and a slash-joined group', isDecisionBullet('- **D4/D5/D6/D8 — ratifications, all still true.** Body'), true);
  t('prose ABOUT a decision is not a decision bullet', isDecisionBullet('- **D3 is the only structural cost.** Write side'), false);
  t('…nor is a possessive', isDecisionBullet("- **D4's conflict-freedom argument does not survive.** It is"), false);
  t('a level-3 heading needs no dash', ADR_HEADING_RE.test('### D3 is untouched, and the pairing is why'), true);
  t('a level-4 sub-decision parses', ADR_HEADING_RE.test('#### D9.1 — a third contributor kind'), true);
  t('a Chinese heading separated by a full-width colon parses', ADR_HEADING_RE.test('### D2 盖章策略：按对象声明'), true);
  t('a level-2 heading is not a decision heading', ADR_HEADING_RE.test('## Decision'), false);

  // ---- the THIRD shape: the structure objectui's ADRs actually carry -----
  // Measured at objectui@0c2eb5e: ten ADRs, zero D-units, `## Decision` parts.
  const UI = '# ADR-0053: List-view navigation\n\n**Status**: Accepted (2026-06-18)\n\n## Decision detail\n\n1. **Two orthogonal fields, no `mode` discriminator.** Context is the source\n   of truth for the mode.\n\n2. **Correct-by-construction via field removal.** Delete the fields that let\n   an author express a conflict, so it is untypable.\n\n## Consequences\n\nProse that is not a decision.\n';
  const ui = parseAdrUnits('docs/adr/0053-list-view-navigation-modes.md', UI);
  t('a file carrying NEITHER D-shape falls back to its `## Decision` section', ui.length, 2);
  t('…keeping the filename\'s ADR id and the status objectui does carry', `${ui[0].adr}/${ui[0].status}`, 'ADR-0053/accepted');
  t('…with the item body in the unit text, so a term can match it', termMatcher('untypable')(ui[1].text), true);
  t('…and the next level-2 section contributes nothing', ui.some((u) => /not a decision/.test(u.text)), false);
  // ⛔ The three controls that keep the fallback off prose.
  t('a `## Decision` anchor with an EMPTY body yields no unit', parseAdrUnits('docs/adr/0099-b.md', '# ADR-0099: B\n\n**Status**: Accepted\n\n## Decision\n\n## Consequences\n\nProse.\n').length, 0);
  t('a sentence MENTIONING a decision is not a section anchor', parseAdrUnits('docs/adr/0098-x.md', '# ADR-0098: X\n\n**Status**: Accepted\n\n## Context\n\nThe decision we took was to ship.\n').length, 0);
  t('a file that HAS a D-unit ignores its `## Decision` section — ⛔ no double count', parseAdrUnits('docs/adr/0097-c.md', '# ADR-0097: C\n\n**Status**: Accepted\n\n## Decision\n\nLead paragraph.\n\n### D1 — The real decision\n\nBody.\n').map((u) => u.id).join(','), 'D1');
  t('a path with no ADR number yields nothing, anchor or not', parseAdrUnits('docs/notes.md', '# Notes\n\n## Decision\n\nWe shipped.\n').length, 0);

  // ---- the corpus repo, named in BOTH arms of the paste line -------------
  t('the resolved line names the repo the corpus came from', formatPasteLine({ terms: ['gate'], candidateCount: 11, accepted: [], corpusRepo: 'objectstack-ai/objectui' }).endsWith('; repo: objectstack-ai/objectui'), true);
  t('…and so does the REFUSAL, which is where a wrong corpus shows', formatPasteLine({ unresolved: true, terms: [], candidateCount: 0, accepted: [], corpusRepo: 'objectstack-ai/objectui' }), 'Prior rulings read: unresolved (repo: objectstack-ai/objectui)');
  t('an unresolvable origin reads `unknown`, ⛔ never a dropped clause', formatPasteLine({ unresolved: true, terms: [], candidateCount: 0, accepted: [] }).includes('repo: unknown'), true);

  // ---- status classification --------------------------------------------
  t('accepted', classifyStatus('Accepted (2026-09-04) — accepted by the merge'), 'accepted');
  t('accepted, colon inside the bold', extractStatusLine('**Status:** Accepted'), 'Accepted');
  t('a status that OPENS superseded is superseded', classifyStatus('Superseded by v4 — was Accepted 2026-05-20'), 'superseded');
  t('`supersedes` is not `superseded`', classifyStatus('Revised (2026-06-13) — supersedes the original'), 'revised');
  // ⚠️ The two live shapes that break precedence-scanning. Both are ACCEPTED
  // ADRs whose long status lines mention a retirement of some sub-part later
  // on; classifying either as retired hides a standing ruling from the paste
  // line, which is the one failure this reader may not have.
  t(
    'an accepted ADR that mentions a supersession later stays accepted',
    classifyStatus('Accepted — D1/D2/D4/D5/D6/D8/D9 implemented; D10/D12 partially landed; **D11 implemented on the ladder**, and the v2 draft it superseded is gone'),
    'accepted',
  );
  t(
    'an accepted ADR that mentions a withdrawal later stays accepted',
    classifyStatus('Accepted (2026-07-27; proposed 2026-07-25) — Phase 0/1 implemented. Amended 2026-07-27: the group-template proposal is withdrawn'),
    'accepted',
  );
  t('proposed', classifyStatus('Proposed (2026-06-25)'), 'proposed');
  t('a status naming acceptance in a sentence still reads accepted', classifyStatus('The DECISION is Accepted — it is cloud ADR-0024'), 'accepted');
  // ⛔ The one classification this file may not get wrong in the lenient direction.
  t('an unreadable status is `unknown`, never `proposed`', classifyStatus('Under discussion, see the thread'), 'unknown');
  t('a missing status line is `unknown`', classifyStatus(null), 'unknown');
  t('the ADR id comes from the filename', adrIdOf('docs/adr/0131-total-organization-ownership.md'), 'ADR-0131');

  // ---- the fixture corpus, end to end ------------------------------------
  const dir = mkdtempSync(join(tmpdir(), 'check-prior-rulings-'));
  let fixtureVerdict = 'not-run';
  try {
    writeFixtureCorpus(dir);
    const units = readDirAdrCorpus(dir).flatMap((f) => parseAdrUnits(f.path, f.text));
    t('the fixture corpus parses the two shapes', units.length, 6);
    t('…rejecting both prose bullets', units.filter((u) => u.corpus === 'adr' && /structural cost|conflict-freedom/.test(u.heading)).length, 0);

    // THE fixture: #16934's real terms must surface the ruling its card omitted.
    const terms = [...buildTermSet({ title: t16934, body: '', override: null }).terms];
    const found = search({ terms, adrUnits: units, agentsLines: [], docblocks: [], top: 10 });
    t('the omitted ruling is surfaced', found.shown.some((r) => r.unit.adr === 'ADR-0131' && r.unit.id === 'D8'), true);
    t('…at rank 1 on the fixture', `${found.shown[0].unit.adr} ${found.shown[0].unit.id}`, 'ADR-0131 D8');
    t('…and is named in the paste line', found.pasteLine.includes('ADR-0131 D8'), true);
    t('…because it is ACCEPTED', found.shown.find((r) => r.unit.id === 'D8').unit.status, 'accepted');
    // A superseded decision matching the same terms is found but NOT named:
    // naming it would send a seat to a ruling that no longer stands.
    t('a superseded decision is a candidate…', found.adr.some((r) => r.unit.adr === 'ADR-0006'), true);
    t('…but is never named in the paste line', found.pasteLine.includes('ADR-0006'), false);
    // The noise control: `metadata`/`database` must not be dragged in by `data`.
    t('the substring-noise ADR is not a candidate', found.adr.some((r) => r.unit.adr === 'ADR-0028'), false);

    // NEGATIVE case — terms that hit nothing must say `none`, not a false hit.
    const nil = search({ terms: ['websocket', 'graphql', 'kubernetes'], adrUnits: units, agentsLines: [], docblocks: [], top: 10 });
    t('a term set that hits nothing finds no candidate', nil.adr.length, 0);
    t('…and its paste line says `none`', nil.pasteLine, 'Prior rulings read: websocket,graphql,kubernetes → 0 hits; none; thread: not read (no --card); repo: unknown');
    t('…and `none` is NOT `unresolved`', nil.pasteLine.includes('unresolved'), false);
    t('an unresolved read is spelled differently from `none`', formatPasteLine({ unresolved: true, terms: [], candidateCount: 0, accepted: [] }), 'Prior rulings read: unresolved (repo: unknown)');

    // STOPWORD / noise case — a card written entirely in card-vocabulary
    // derives nothing, and that must refuse rather than search for junk.
    const noisy = buildTermSet({ title: '[Decision] This decision is about what the platform should do under these cases', body: '', override: null });
    t('an all-stopword title derives no term', noisy.terms.length, 0);

    // The paste line's shape, pinned exactly as `decision-analysis.md` states it.
    t('the paste line is pinned', formatPasteLine({ terms: ['single', 'posture'], candidateCount: 4, accepted: ['ADR-0131 D8'] }), 'Prior rulings read: single,posture → 4 hits; ADR-0131 D8; thread: not read (no --card); repo: unknown');
    t('the paste line is extractable by a literal grep', /^Prior rulings read: /.test(found.pasteLine), true);
    // A long term set is BOUNDED and says how much it bounded. Measured: the
    // real #16934 run derives 42 terms, and the unbounded line was unusable.
    const long = Array.from({ length: 20 }, (_, i) => `term${i}`);
    const bounded = formatPasteLine({ terms: long, candidateCount: 7, accepted: [] });
    t('a long term list is truncated', bounded.includes('term12'), false);
    t('…and counts what it truncated', bounded.includes('(+8 more)'), true);
    t('…and still parses as the pinned shape', /^Prior rulings read: .+ → 7 hits; none; thread: not read \(no --card\); repo: unknown$/.test(bounded), true);
    t('a term list at the cap is not annotated', formatPasteLine({ terms: long.slice(0, MAX_PASTE_TERMS), candidateCount: 1, accepted: [] }).includes('more)'), false);

    // Corpus counting: a corpus that is searched reports how much, always.
    const counted = search({ terms: ['posture'], adrUnits: units, agentsLines: [{ corpus: 'agents', file: 'AGENTS.md', line: 1, text: 'posture is named here' }], docblocks: [{ corpus: 'spec', file: 'packages/spec/src/a.ts', line: 2, text: '/** posture */' }], top: 10 });
    t('every corpus reports a scanned count', `${counted.counts.adr.scanned}/${counted.counts.agents.scanned}/${counted.counts.spec.scanned}`, '6/1/1');
    t('…and a hit count', `${counted.counts.agents.hit}/${counted.counts.spec.hit}`, '1/1');
    fixtureVerdict = 'ran';
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  t('the fixture corpus leg ran', fixtureVerdict, 'ran');

  // ---- exit register -----------------------------------------------------
  t('a completed read exits 0', EXIT_OK, 0);
  t('a classified prerequisite failure exits 3', EXIT_PREREQUISITE_NOT_MET, 3);
  t('an unclassified failure exits 2', EXIT_UNCLASSIFIED, 2);
  t('no token is a prerequisite failure, not an empty search', classifyCardRead({ hasToken: false }).kind, 'no-token');
  t('a 403 classifies', classifyCardRead({ hasToken: true, status: 403 }).kind, 'forbidden');
  t('a 429 classifies', classifyCardRead({ hasToken: true, status: 429 }).kind, 'rate-limited');
  t('a 404 sends the reader to PM_SWEEP_REPO', classifyCardRead({ hasToken: true, status: 404 }).headline.includes('PM_SWEEP_REPO'), true);
  t('a network failure classifies', classifyCardRead({ hasToken: true, networkError: 'ECONNREFUSED' }).kind, 'network');
  t('a 200 is the only ok', classifyCardRead({ hasToken: true, status: 200 }).kind, 'ok');
  t('bad usage is refused before any request', parseArgs(['--card', 'abc']).error !== undefined, true);
  t('a run with neither a card nor terms is refused', parseArgs([]).error !== undefined, true);
  t('--terms alone is a legal run (no card, no token)', parseArgs(['--terms', 'a,b']).opts.terms.join(','), 'a,b');
  t('an unknown flag is refused rather than ignored', parseArgs(['--repo', 'o/n']).error !== undefined, true);
  // The imported board resolver, pinned at the contract this file relies on —
  // not re-tested, but held, so a change there cannot silently move this reader
  // onto another board.
  t('the default board is objectstack', resolveSweepRepo({}).repo, DEFAULT_SWEEP_REPO);
  t('PM_SWEEP_REPO overrides it', resolveSweepRepo({ PM_SWEEP_REPO: 'objectstack-ai/objectui' }).repo, 'objectstack-ai/objectui');
  t('a malformed board is refused', resolveSweepRepo({ PM_SWEEP_REPO: 'not-a-repo' }).valid, false);

  // ---- the card's own thread: the director-era shapes ---------------------
  // First lines VERBATIM from the board (the header's census), not paraphrased:
  // a fixture cut to the words that make it pass is a fixture that proves the cut.
  const CHARTER = 'Ruling: batch #149 item 1 · letter B (artifact-stage JSON-only variants of `FlowFunctionEntrySchema` / `HookSchema`) · maintainer 「同意」 2026-09-17T14:41Z\n\nDirector seat, summon #24.';
  const RECORDED = '## Ruling recorded — B: `packages/spec` declares the inert-JSON artifact stage; the read API\'s two `z.unknown()` keys are rebound to it (director seat, decision batch #127 item 4, 2026-09-13)\n\nMaintainer, verbatim: 「其他同意」';
  const ADDENDUM = 'Ruling addendum (batch #157 item 1, on #18885 并 — the clause-② content limb is narrowed to the protocol) · maintainer 「同意」';
  t('the charter first-line shape is a ruling', classifyRulingComment(CHARTER)?.shape, 'ruling-line');
  t('the pre-charter heading shape is a ruling — the incident\'s own comment is written in it', classifyRulingComment(RECORDED)?.shape, 'ruling-recorded');
  t('a director addendum is a ruling', classifyRulingComment(ADDENDUM)?.shape, 'ruling-addendum');
  t('a full-width colon spells the charter shape too', classifyRulingComment('Ruling：batch #1 item 1 · letter A')?.shape, 'ruling-line');
  t('leading blank lines and a blockquote marker are stripped first', classifyRulingComment('\n\n> Ruling: batch #2 item 3 · letter A')?.shape, 'ruling-line');
  t('bold around the shape is decoration, not a different shape', classifyRulingComment('**Ruling: batch #3 item 1 · letter B**')?.shape, 'ruling-line');
  // The two measured near-misses, verbatim — read, ⛔ never counted.
  t('a landing-step note that opens with the word is NOT a ruling', classifyRulingComment('**Ruling C landing step** — skills seat (session `session_x`), 2026-09-13T10:18Z. Authorized approval'), null);
  t('…but is listed as a near-miss', isRulingNearMiss('**Ruling C landing step** — skills seat'), true);
  t('an objection headed with the word is NOT a ruling', classifyRulingComment("## Ruling A's `patch` is falsified by the precedent Ruling A names — the six rename cards grade `minor`, not `patch`"), null);
  t('…and is a near-miss too', isRulingNearMiss("## Ruling A's `patch` is falsified"), true);
  t('a claim whose Ruling-ref points at a ruling is neither', classifyRulingComment('Claim: PM loop round 4\nRuling-ref: 5651572469') === null && isRulingNearMiss('Claim: PM loop round 4\nRuling-ref: 5651572469') === false, true);
  t('a report QUOTING a ruling mid-body is not a ruling — the first content line decides', classifyRulingComment('os-dev-report\n\nThe ruling reads 「Ruling: batch #149 item 1 · letter B」 and the dev measured it.'), null);
  t('a lowercase `ruling:` heading a paragraph of prose is not the seat\'s record', classifyRulingComment('ruling: I think we should do B'), null);
  t('a triage comment is nothing', classifyRulingComment('**Triage 定级(深读档)** · 2026-09-18T11:02Z') === null && isRulingNearMiss('**Triage 定级(深读档)**') === false, true);
  t('an empty body is nothing', classifyRulingComment('') === null && isRulingNearMiss(undefined) === false, true);
  // ---- the seats' record shapes (census 2026-11-24 → 2026-12-08, header) ----
  // First lines VERBATIM from the board, behind the seat signature line that carries them; each id is the comment
  // the line was read from. One positive per shape, every one null on the reader before the widening.
  const SIG = 'repo:objectstack@os-example · os-example · session_01RulingShapeFixture9Qx';
  const SEAT_RECORDS = [
    ['7520317234', '## Ruled: build only the rescue row action (Asked 2); Asked 3 is not built · recorded 2026-12-08T14:35Z', 'ruled-record'],
    ['7511834794', '## Ruled: A1+ (re-ground pin 3c, slice runtime with the CLI at 4, widen Test Core 12 → 14) · recorded 2026-12-08T09:06Z', 'ruled-record'],
    ['7131539862', '## Ruled · 2026-11-24T12:30Z · member baseline for `sys_task` / `sys_note` — option A', 'ruled-record'],
    ['7337578463', '**Ruled: option A** — one PR for the seven advisory fixes plus the patch-level refresh', 'ruled-record'],
    ['7512999414', 'Maintainer ruling: 2026-12-08T09:46Z (recorded) · item 1 of ruling 7460122054 · on at-tier analysis 7453294551', 'maintainer-ruling'],
    ['7513044480', 'Maintainer ruling: 2026-12-08T09:48Z (recorded) · item 1 of ruling 7460122054 · amends record 7512999414', 'maintainer-ruling'],
    ['7512754261', '**Maintainer ruling** · recorded 2026-12-08T09:37Z · on this card.', 'maintainer-ruling'],
    ['7473717085', '## Maintainer ruling A (item 5)', 'maintainer-ruling'],
    ['7517891785', '## Ruling record of witness · recorded 2026-12-08T13:06Z', 'ruling-record'],
    ['7510010766', 'Ruling record · posted 2026-12-08T07:47Z · for this card\'s body and its addition 7506899750.', 'ruling-record'],
    ['7299774840', 'Ruling · 2026-12-01T03:29Z · the maintainer answered the done-when question on a decision card in this seat\'s thread', 'ruling-dot'],
    ['7302969263', 'Ruling (part 1 of 2) · 2026-12-01T06:30Z · the maintainer answered on a decision card in this account\'s fleet project', 'ruling-dot'],
    ['7192063608', '## Ruling — #37304 Step 0 forks · 2026-11-26T12:28Z', 'ruling-dot'],
  ];
  for (const [id, first, shape] of SEAT_RECORDS) {
    t(`seat record ${id} reads as a ruling, shape ${shape}`, classifyRulingComment(`${SIG}\n\n${first}\n\nThe record's body.`)?.shape, shape);
  }
  t('every new shape has a verbatim positive above', [...new Set(SEAT_RECORDS.map((r) => r[2]))].join(','), 'ruled-record,maintainer-ruling,ruling-record,ruling-dot');
  // Negative controls: prose that opens with the word family, a ruling QUOTED mid-body, and the review/report shapes
  // that quote a ruling on a later line — none is the seat's record.
  t('⛔ `Ruled out …` is prose, not a record', classifyRulingComment(`${SIG}\nRuled out by the measurement — the reader stays as it is.`), null);
  t('⛔ a label-move note `Ruled → pm:queue` is an exit, not a record', classifyRulingComment('**Ruled → `pm:queue`** · 2026-12-05T14:17Z'), null);
  t('…and is listed as a near-miss, so the drift shows', isRulingNearMiss('**Ruled → `pm:queue`** · 2026-12-05T14:17Z'), true);
  t('⛔ an exit note `Ruled (record N): …` cites the record, it is not one', classifyRulingComment(`${SIG}\nRuled (record 7514472108): \`needs-user-decision\` → \`pm:queue\`.`), null);
  t('⛔ `Maintainer rulings read: none` is a claim line, not a record', classifyRulingComment('Maintainer rulings read: none on this surface.'), null);
  t('⛔ a lowercase `maintainer ruling` / `ruled:` in prose is not the seat\'s record', [classifyRulingComment('maintainer ruling: I think B'), classifyRulingComment('ruled: we go with A')].every((x) => x === null), true);
  t('⛔ `Ruling records …` (plural) and `Ruling A execution cards: …` are not records', [classifyRulingComment('Ruling records are read from the thread.'), classifyRulingComment('Ruling A execution cards: #40046 (step 1)')].every((x) => x === null), true);
  t('⛔ a `ruling:` word inside prose on the first line is not a record', classifyRulingComment(`${SIG}\nThe zone read the ruling: Maintainer ruling 7512999414 holds.`), null);
  t('⛔ a report QUOTING a seat record mid-body is not a ruling', classifyRulingComment(`${SIG}\nos-dev-report\n\nThe record reads 「## Ruled: A · recorded 2026-12-08T09:06Z」 and the dev built it.\nMaintainer ruling: 2026-12-08T09:46Z (recorded)`), null);
  t('⛔ an L1 review quoting a ruling on a later line is not a ruling', classifyRulingComment(`${SIG}\n## L1 review — PR #40425 · ACCEPT\n\nRuling record · posted 2026-12-08T07:47Z is the authority read.`), null);
  t('⛔ a contract review quoting a ruling on a later line is not a ruling', classifyRulingComment(`${SIG}\n## Contract review · PR #40425 · PASS\n\n> Ruling · 2026-12-01T03:29Z · the maintainer answered`), null);
  t('every shape is named, so the report can print it beside each hit', RULING_COMMENT_SHAPES.map((s) => s.shape).join(','), 'ruling-line,ruling-addendum,ruling-recorded,ruled-record,maintainer-ruling,ruling-record,ruling-dot');

  // ---- the thread fixture: one ruling and one non-ruling per shape --------
  const threadRows = [
    { id: 1, author: 'os-litant', at: '2026-09-10T19:27:42Z', body: 'Triage: lands in `packages/spec/src/stack.zod.ts` ⇒ **`domain:spec`**' },
    { id: 2, author: 'os-tesla', at: '2026-09-13T06:10:22Z', body: RECORDED },
    { id: 3, author: 'os-bill', at: '2026-09-17T00:55:23Z', body: '## `pm:retriage` —— 异议:本卡读起来是决策卡,不是可派发卡' },
    { id: 4, author: 'hotlong', at: '2026-09-17T14:41:18Z', body: CHARTER },
    { id: 5, author: 'claude[bot]', at: '2026-09-17T15:00:00Z', body: '**Ruling C landing step** — skills seat' },
    { id: 6, author: 'os-steve', at: '2026-09-18T09:51:33Z', body: 'Claim: PM loop round 4\nRuling-ref: 2' },
  ];
  const thr = readThreadRulings(threadRows);
  t('the fixture thread counts every comment it was handed', thr.comments, 6);
  t('…finds exactly the two rulings', thr.rulings.map((r) => r.id).join(','), '2,4');
  t('…oldest first — the later one is never mistaken for the only one', `${thr.rulings[0].shape}/${thr.rulings[1].shape}`, 'ruling-recorded/ruling-line');
  t('…keeps author and time so the report can print them', `${thr.rulings[1].author} ${thr.rulings[1].at}`, 'hotlong 2026-09-17T14:41:18Z');
  t('…and lists the near-miss, uncounted', thr.nearMisses.join(','), '5');
  t('the thread clause names the rulings by comment id', formatThreadClause(thr), 'thread: 2 ruling(s) (2, 4)');
  const emptyThread = readThreadRulings([threadRows[0], threadRows[2]]);
  t('a READ thread with no ruling says `none`', formatThreadClause(emptyThread), 'thread: none');
  t('an UNREAD thread (a --terms-only run) says so, ⛔ never `none`', formatThreadClause(null), 'thread: not read (no --card)');
  t('…and the two are different strings', formatThreadClause(null) === formatThreadClause(emptyThread), false);
  t('the full paste line carries the thread clause after the ADR half', formatPasteLine({ terms: ['single', 'posture'], candidateCount: 4, accepted: ['ADR-0131 D8'], thread: thr }), 'Prior rulings read: single,posture → 4 hits; ADR-0131 D8; thread: 2 ruling(s) (2, 4); repo: unknown');
  t('…and `search` threads it through', search({ terms: ['posture'], adrUnits: [], agentsLines: [], docblocks: [], thread: thr }).pasteLine.endsWith('; none; thread: 2 ruling(s) (2, 4); repo: unknown'), true);
  t('an unresolved read is the WHOLE line, thread included — no half-line', formatPasteLine({ unresolved: true, terms: [], candidateCount: 0, accepted: [], thread: thr }), 'Prior rulings read: unresolved (repo: unknown)');
  t('a non-array handed to the thread half is an empty read, not a crash', readThreadRulings(undefined).comments, 0);

  // ---- the thread READ, offline: a fake board -----------------------------
  // The page walk, the byte and time meters, the short-page stop, the refusal,
  // the bound and the network failure — each on a served fixture, no network.
  const servedPage = (rows) => ({ status: 200, text: async () => JSON.stringify(rows) });
  const servedRow = (id) => ({ id, user: { login: 'os-x' }, created_at: '2026-09-18T00:00:00Z', body: id === 7 ? CHARTER : 'noise' });
  const fullPage = () => Array.from({ length: THREAD_PAGE_SIZE }, (_, i) => servedRow(i + 1));
  const twoPages = async (url) => (/[?&]page=1$/.test(url) ? servedPage(fullPage()) : servedPage([servedRow(101), servedRow(102)]));
  const twoPagesRead = await readThread(17518, 'o/r', { GITHUB_TOKEN: 'x' }, twoPages);
  t('a two-page thread is walked to its short page', twoPagesRead.thread?.pages, 2);
  t('…and every row is kept', twoPagesRead.thread?.comments.length, 102);
  t('…with bytes counted off the wire, not guessed', twoPagesRead.thread?.bytes > 0, true);
  t('…and the wall time measured', Number.isFinite(twoPagesRead.thread?.ms), true);
  t('…and the ruling on page 1 found', readThreadRulings(twoPagesRead.thread?.comments).rulings.map((r) => r.id).join(','), '7');
  const oneShort = await readThread(17518, 'o/r', { GH_TOKEN: 'x' }, async () => servedPage([servedRow(1)]));
  t('a one-page thread stops after one request (GH_TOKEN is a token too)', oneShort.thread?.pages, 1);
  const refused = await readThread(17518, 'o/r', { GITHUB_TOKEN: 'x' }, async () => ({ status: 403, text: async () => '' }));
  t('a refused thread read classifies, ⛔ is not an empty thread', refused.verdict.kind, 'forbidden');
  t('…and names the thread, not the card', refused.verdict.headline.includes('the thread'), true);
  t('…and hands the caller no thread to mistake for one', refused.thread, undefined);
  const noToken = await readThread(17518, 'o/r', {}, async () => { throw new Error('must not be called'); });
  t('no token is a prerequisite failure before any request', noToken.verdict.kind, 'no-token');
  const bound = await readThread(17518, 'o/r', { GITHUB_TOKEN: 'x' }, async () => servedPage(fullPage()));
  t('a thread that fills the bound is `truncated`, ⛔ never a clean read of its first pages', bound.verdict.kind, 'truncated');
  t('…after exactly the bound', bound.partial?.pages, MAX_THREAD_PAGES);
  const netFail = await readThread(17518, 'o/r', { GITHUB_TOKEN: 'x' }, async () => { throw new Error('ECONNRESET'); });
  t('a network failure classifies as one', netFail.verdict.kind, 'network');
  const malformed = await readThread(17518, 'o/r', { GITHUB_TOKEN: 'x' }, async () => ({ status: 200, text: async () => '{"message":"not a list"}' }));
  t('a page that is not a JSON array is a failed read, not an empty thread', malformed.verdict.kind, 'malformed');
  t('the page path walks page NUMBERS at the shared page size', threadPagePath('o/r', 17518, 3), '/repos/o/r/issues/17518/comments?per_page=100&page=3');

  // ---- the proxy route ---------------------------------------------------
  // Measured in the seat's container: both token variables hold the literal
  // `proxy-injected`, so an unrouted fetch 401s while `curl` gets 200. The plan
  // is imported; what this file owns is the guard, and the guard must be its
  // own or a re-exec of the patrol suppresses this reader's.
  t('this file\'s re-exec guard is not the patrol\'s', OWN_PROXY_REARM_GUARD === PROXY_REARM_GUARD, false);
  t('a proxied environment plans a re-exec', proxyRearmPlan({ env: { HTTPS_PROXY: 'http://127.0.0.1:1' }, flagSupported: true }).rearm, true);
  t('…and having re-armed once, does not loop', proxyRearmPlan({ env: { HTTPS_PROXY: 'http://127.0.0.1:1', [PROXY_REARM_GUARD]: '1' }, flagSupported: true }).rearm, false);
  t('an unproxied environment plans nothing', proxyRearmPlan({ env: {}, flagSupported: true }).rearm, false);

  // ---- premise readings: --paths (execution-duties.md's ruling-area and staleness steps) ----
  {
    const J = (v) => JSON.stringify(v);
    const ROOT = new URL('../../', import.meta.url);
    t('--paths: the ruling-area rule still names this command and its verdict words (a reworded rule reds here)', PREMISE_RULE_PHRASES.every((ph) => readFileSync(new URL(PREMISE_RULE_PATH, ROOT), 'utf8').includes(ph)), true);
    t('--paths: the same-day churn line is dispatch-runbook.md\'s, verbatim', readFileSync(new URL(SAME_DAY_RULE_PATH, ROOT), 'utf8').includes(`该行原文:${SAME_DAY_LINE}`), true);
    t('--paths: the grep words are the rule\'s four', SURFACE_RULING_PATTERNS.join(' '), 'ruling Ruling-ref maintainer ⛔');
    t('--paths: a ** path becomes a glob pathspec; one carrying magic is left alone', J([pathspecOf('scripts/pm/**'), pathspecOf(':(top)x.ts')]), J([':(glob)scripts/pm/**', ':(top)x.ts']));
    t('--paths: a grep line at a revision keeps a colon inside the text', J(parseGrepAtRev('origin/main:a/b.ts:12:x: ruling 6181973363\n', 'origin/main')), J([{ file: 'a/b.ts', line: 12, text: 'x: ruling 6181973363' }]));
    t('--paths: ⭐ zero hits over paths that all matched read 零命中 → 无裁决', J([surfaceVerdict({ ruling: [], '⛔': [] }).text, surfaceVerdict({ ruling: [] }).clean]), J([ZERO_HIT_VERDICT, true]));

    // ⭐ The rule's own worked example: `screen-input-contract.ts` cites its rulings by name, date and card number,
    // never by an id shape. Every such hit is listed for the seat's reading and none gets a count verdict.
    const sic = 'packages/x/src/screen-input-contract.ts';
    const sicHits = {
      ruling: [
        { file: sic, line: 67, text: '// ruling A+, #31491 — the screen keeps its declared inputs' },
        { file: sic, line: 164, text: '// ruling A′, 2026-09-13: an undeclared input is refused at save' },
      ],
      maintainer: [{ file: sic, line: 164, text: '// ruling A′, 2026-09-13: an undeclared input is refused at save' }],
    };
    const sicVerdict = surfaceVerdict(sicHits);
    t('--paths: ⭐ hits citing a ruling by name, date or card number get NO count verdict and no 无裁决 (the reader never classifies a hit)', J([sicVerdict.text.includes('写命中数'), sicVerdict.text.includes('无裁决'), sicVerdict.clean, sicVerdict.text.includes(READING_OWED)]), J([false, false, false, true]));
    t('--paths: a line two words hit is one hit line, and both lines sit under their file for reading', J([sicVerdict.lines, sicVerdict.files.map((f) => [f.file, f.hits.map((h) => h.line)])]), J([2, [[sic, [67, 164]]]]));
    const sicText = renderPremise({ paths: ['packages/x/**'], rev: 'origin/main', todayUtc: '2000-01-01', byPattern: { ...sicHits, 'Ruling-ref': [], '⛔': [] }, unmatchedPaths: [], verdict: sicVerdict, log: { commits: [], sameDay: [] }, refs: null });
    t('--paths: ⭐ the render lists every hit line and prints the reading owed per file, never 写命中数', J([sicText.includes(`${sic}:67`), sicText.includes(`${sic}:164`), sicText.includes(`read ${sic} — 2 hit line(s): ${READING_OWED}`), sicText.includes('写命中数')]), J([true, true, true, false]));
    const h = (line, text) => ({ file: 'a.ts', line, text });
    const hinted = surfaceVerdict({ ruling: [h(1, 'ruling record 6181973363'), h(2, 'ruling')], '⛔': [h(3, '⛔ ADR-0131 D8')] });
    t('--paths: an id shape is a HINT on its line, the reading owed is the same for every hit', J([hinted.hinted.length, hinted.text.includes(READING_OWED), 'cited' in hinted]), J([2, true, false]));
    const log = parseLog('abc1234\t2026-11-19T10:03:00+00:00\tfeat: today\ndef5678\t2026-11-19T07:00:00+08:00\tfix: yesterday in UTC\n', '2026-11-19');
    t('--paths: ⭐ same-day is the UTC day of the commit, an offset date converted', J(log.sameDay.map((c) => c.sha)), J(['abc1234']));

    // A declared path that matches no file: zero files read is not zero hits.
    const unmatched = surfaceVerdict({ ruling: [] }, ['scripts/pmm/**']);
    t('--paths: ⭐ a declared path that matched no file withholds 零命中 → 无裁决 and names the path', J([unmatched.clean, unmatched.text === ZERO_HIT_VERDICT, unmatched.text.includes('WITHHELD'), unmatched.text.includes('scripts/pmm/**')]), J([false, false, true, true]));

    const asked = [];
    const fakeGit = (args) => {
      asked.push(args);
      if (args[0] === 'hash-object') return 'EMPTYTREE\n';
      if (args[0] === 'diff') return args.at(-1) === ':(glob)gone/**' ? '' : 'x/a.ts\n';
      if (args[0] === 'grep') return args[5] === 'ruling' ? 'origin/main:x.ts:3:a ruling (#31491)\n' : '';
      return 'abc1234\t2026-11-19T10:03:00Z\tfeat: today\n';
    };
    const fetched = [];
    const rows = {
      'o/r#12': { ok: true, row: { state: 'open', assignees: [], title: 'local title' } },
      'o/r#13': { ok: false, notFound: true },
      'o/r#14': { ok: false, error: 'HTTP 502' },
      'o/sib#15': { ok: true, row: { state: 'closed', pull_request: { merged_at: 'x' }, assignees: [{ login: 'os-bill' }], title: 'sibling title' } },
    };
    const card = { number: 500, body: 'needs #12 and #13, o/sib#15, evil/x#3, ../x#1 and https://github.com/evil/x/issues/77' };
    const pr = await premiseReadings({ paths: ['x/**', 'gone/**'], rev: 'origin/main', todayUtc: '2026-11-19', card, thread: { comments: [{ body: 'and #14' }] }, repo: 'o/r', git: fakeGit, getRow: (ref) => (fetched.push(ref.key), rows[ref.key]) });
    t('--paths: ⭐ the unmatched path is found against the revision\'s tree and its clean verdict withheld, the matched one is not named', J([pr.unmatchedPaths, pr.verdict.clean]), J([['gone/**'], false]));
    t('--paths: every word is grepped fixed-string over the glob pathspecs at the revision', J(asked.filter((a) => a[0] === 'grep').map((a) => [a[4], a[5], a.at(-1)])), J(SURFACE_RULING_PATTERNS.map((w) => ['-e', w, ':(glob)gone/**'])));
    t('--paths: the log is -20 at the revision on the same paths', J(asked.find((a) => a[0] === 'log').slice(0, 2).concat(asked.find((a) => a[0] === 'log').slice(-2))), J(['log', '-20', ':(glob)x/**', ':(glob)gone/**']));
    const text = renderPremise(pr);
    t('--paths: the render names the path that matched no file', text.includes('declared path `gone/**` matched NO file'), true);
    t('--paths: the same-day line is printed verbatim when one commit is today', text.includes(SAME_DAY_LINE), true);
    t('--paths: refs read from the body AND the thread; a 404 is a reading, an unreadable row is unresolved', J([pr.refs.rows.filter((r) => r.scope === 'local').map((r) => r.state), pr.refs.unresolved]), J([['open', 'no such issue (404)', 'unresolved (HTTP 502)'], 1]));
    t('--paths: ⭐ a ref outside the swept repository\'s owner is never fetched and is listed by number only', J([fetched.includes('evil/x#3'), pr.refs.rows.find((r) => r.number === 3)?.scope, text.includes('evil/x')]), J([false, 'foreign', false]));
    t('--paths: ⭐ a `../x#1` ref is rejected and never fetched', J([pr.refs.rows.find((r) => r.number === 1)?.scope, fetched.some((k) => k.includes('..'))]), J(['rejected', false]));
    t('--paths: a ref in another repository of the same owner is read for open/closed and assignees only, no title', J([fetched.includes('o/sib#15'), pr.refs.rows.find((r) => r.number === 15)?.state, text.includes('sibling title'), text.includes('local title')]), J([true, 'closed', false, true]));
    t('--paths: a plain owner/repo name is two plain names, never a dot-only segment', J(['o/.github', '../x', './x', 'o/..', 'o/.', 'o/r/x', 'a b/c'].map(isPlainRepoName)), J([true, false, false, false, false, false, false]));
    const calls = [];
    const refused = await readRefRow({ repo: '..', number: 1 }, { GITHUB_TOKEN: 't' }, (u) => (calls.push(u), Promise.reject(new Error('never'))));
    t('--paths: readRefRow refuses a name that is not plain without a request', J([refused.ok, calls.length]), J([false, 0]));
    t('--paths: ⭐ the unread faces are named under the run, URL refs and refs on ruling-hit lines by number', J([UNREAD_FACES.every((f) => text.includes(f)), text.includes('URL refs: #77'), text.includes('refs on ruling-hit lines: #31491')]), J([true, true, true]));
    t('--paths: card refs — a signature\'s LANE#N names nothing, dedup, scope per ref, the card itself out', J(cardRefs(['repo:objectstack#5 · os-bill · session_01ABCDEF\nsee #12 and #12, epic:#35205#1, objectstack-ai/cloud#7, PR #99 and #500 itself'], 'objectstack-ai/objectstack', 500).map((r) => [r.key, r.scope])), J([['objectstack-ai/objectstack#12', 'local'], ['objectstack-ai/objectstack#35205', 'local'], ['objectstack-ai/cloud#7', 'sameOwner'], ['objectstack-ai/objectstack#99', 'local']]));
    t('--paths: card refs — both seat marks name nothing: a signature\'s `LANE@ACCOUNT` like its `LANE#N`, an account with digits included; an epic seat names its epic once under either mark', J(cardRefs(['repo:objectstack@os-bill · os-bill · session_01ABCDEF\nrepo:objectstack#5 · os-bill · session_01ABCDEF\nTo: repo:cloud@user-42, by review@os-9 — see #12, epic:#35205@os-bill and epic:#35205#1'], 'objectstack-ai/objectstack', 500).map((r) => r.key)), J(['objectstack-ai/objectstack#12', 'objectstack-ai/objectstack#35205']));
    t('--paths: a PR is read as merged, closed unmerged or open; an issue names its assignees', J([refStateOf({ state: 'closed', pull_request: { merged_at: 'x' } }).state, refStateOf({ state: 'closed', pull_request: { merged_at: null } }).state, refStateOf({ state: 'open', assignees: [{ login: 'os-bill' }] }).assignees]), J(['merged', 'closed unmerged', ['os-bill']]));
    const cap = Array.from({ length: SURFACE_HIT_NAME_CAP + 3 }, (_, k) => h(k + 1, 'a ruling'));
    const capText = renderPremise({ paths: ['a/**'], rev: 'origin/main', todayUtc: '2000-01-01', byPattern: { ruling: cap, 'Ruling-ref': [], maintainer: [], '⛔': [] }, unmatchedPaths: [], verdict: surfaceVerdict({ ruling: cap }), log: { commits: [], sameDay: [] }, refs: null });
    t('--paths: past the per-word cap the rest are counted and the exact git grep that lists them is printed', capText.includes(`[ruling] +3 more, owed the same reading — list them all: git grep -n -I -F -e ruling origin/main -- ':(glob)a/**'`), true);
    const noCard = await premiseReadings({ paths: ['x'], rev: 'origin/main', todayUtc: '2000-01-01', repo: 'o/r', git: (a) => (a[0] === 'diff' ? 'x\n' : ''), getRow: () => ({ ok: false }) });
    t('--paths: without a card the ref face says not read, ⛔ never none; no hits over a matched path read 零命中', [noCard.refs, renderPremise(noCard).includes('③ card-ref face: not read'), renderPremise(noCard).includes(ZERO_HIT_VERDICT)].join('|'), '|true|true');
    t('--paths: alone is a legal run (no card, no terms)', J(parseArgs(['--paths', 'a/**,b.ts']).opts?.paths), J(['a/**', 'b.ts']));
    t('--paths: an empty list is refused', parseArgs(['--paths', ' , ']).error !== undefined, true);
  }

  // ---- structural: this file has no write path ---------------------------
  // The report-only property, held mechanically rather than promised. A `POST`
  // to the API from here would make it a tool that mutates the board, and the
  // whole ruling that admitted it is that it decides nothing.
  const ownSource = readFileSync(new URL(import.meta.url), 'utf8');
  const codeOnly = ownSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  t('no write method reaches the API from this file', /method:\s*['"](POST|PATCH|PUT|DELETE)['"]/i.test(codeOnly), false);
  t('no retry loop over a spent quota', /(while|for)\s*\([^)]*(retry|attempt|429|403)/i.test(codeOnly), false);
  // The thread walk goes by page NUMBER (rest-channel.md: the cursor walk stops
  // short on this board). The pattern is assembled so this line cannot match itself.
  t('the thread read never follows a `Link` header', new RegExp(['rel', '=', '"?', 'next'].join('')).test(codeOnly), false);

  // ---- the ONE live-tree pin --------------------------------------------
  // Everything above is offline. This leg is deliberately not: its job is to go
  // RED when the real corpus drifts away from the shapes this reader parses, so
  // that a heading-format change is caught here rather than by a silently
  // shrinking candidate set months later.
  let live = 'skipped';
  try {
    const head = execFileSync('git', ['ls-tree', '--name-only', DEFAULT_REV, '--', 'docs/adr/'], { encoding: 'utf8' }).trim();
    if (head !== '') {
      const path = head.split('\n').find((p) => /\/0131-/.test(p));
      if (path) {
        const text = execFileSync('git', ['show', `${DEFAULT_REV}:${path}`], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        const units = parseAdrUnits(path, text);
        const d8 = units.find((u) => u.id === 'D8');
        live = d8 && /(^|[^a-z])single([^a-z]|$)/i.test(d8.text) && classifyStatus(d8.statusLine) === 'accepted' ? 'pinned' : 'drifted';
      }
    }
  } catch {
    live = 'skipped';
  }
  // `skipped` is honest (a shallow clone or a detached CI checkout has no
  // `origin/main`), `drifted` is a failure. ⛔ They are not merged: a pin that
  // reports "could not check" as "checked and clean" is the shape this whole
  // file exists against.
  t('the live-tree D8 pin holds (or is honestly skipped)', live !== 'drifted', true);
  console.log(`  · live-tree existence pin: ${live}${live === 'skipped' ? ' (no origin/main in this checkout)' : ''}`);

  const failed = cases.filter((c) => !c.ok);
  for (const c of failed) console.error(`  ✗ ${c.name} (got ${JSON.stringify(c.actual)}, want ${JSON.stringify(c.expected)})`);
  if (failed.length) {
    console.error(`✗ check-prior-rulings self-test: ${failed.length} of ${cases.length} case(s) failed.`);
    return { code: EXIT_SELF_TEST_FAILED, verdict: SELF_TEST_VERDICT };
  }
  console.log(
    `✓ check-prior-rulings self-test: ${cases.length} cases pass (term derivation with its length floor, ` +
      'stopwords and code-span splitting; the governing-text carrier in both measured shapes plus the ' +
      'absent case that is 23 of 27 on the live board; the backticked-CLAUSE and leading-slash term ' +
      'guards; word-boundary matching with its substring-noise controls; the two decision shapes with ' +
      'the three prose bullets the separator rule rejects; POSITIONAL-first status classification with ' +
      'the two live accepted-ADR shapes precedence-scanning would have hidden, and `unknown` kept out ' +
      'of `proposed`; the #16934 fixture surfacing ADR-0131 D8 at rank 1 with a superseded near-miss ' +
      'found-but-unnamed; the NEGATIVE case reading `none` and the unresolved read reading differently; ' +
      'the all-stopword refusal; the pinned paste line with its counted truncation; the exit register; ' +
      'the imported board resolver and proxy plan with this file\'s own re-exec guard; the card\'s own ' +
      'thread — the seven measured ruling shapes (three director-era, four seat record shapes with a verbatim positive each) with the measured near-misses and the quoting-report negative controls pinned OUT, first-' +
      'content-line anchoring, the fixture thread with its two rulings oldest-first, `none` against ' +
      '`not read` against the whole-line `unresolved`, and the offline board read (paged to a short ' +
      'page with bytes and ms measured, a refusal, no token, the page bound, a network failure, a ' +
      'malformed page); the THIRD (fallback) decision shape on objectui\'s real `## Decision` structure, with its empty-anchor, prose-sentence, already-carries-a-D-unit and non-ADR-path controls; the corpus repo named in BOTH arms of the paste line; the structural no-write-path, no-retry-loop and no-Link-walk assertions; the --paths premise readings (the rule\'s four grep words, the zero-hit verdict and its withholding for a path that matched no file, every hit listed for the seat\'s reading with no count verdict on the rule\'s own worked example, the id-shape hint, the per-word cap\'s re-run grep, the UTC same-day line pinned to dispatch-runbook.md, the card-ref face scoped to the swept repository with its 404, unresolved, same-owner, foreign and rejected rows, and the unread faces); and ' +
      'the one live-tree D8 existence pin).',
  );
  return { code: EXIT_OK, verdict: SELF_TEST_VERDICT };
}

if (isEntrypoint(import.meta.url)) {
  if (process.argv.includes('--self-test')) {
    selfTest()
      .then((r) => {
        if (r.verdict !== SELF_TEST_VERDICT) {
          console.error('\n✗ check-prior-rulings self-test: selfTest() returned without reaching its verdict,\nso no success line was printed. Exiting 0 here would report a self-test that never finished as one.\n');
          process.exit(EXIT_SELF_TEST_FAILED);
        }
        process.exit(r.code);
      })
      .catch((err) => {
        console.error(`\n✗ check-prior-rulings self-test: threw before reaching its verdict — ${err?.message ?? err}\n`);
        process.exit(EXIT_SELF_TEST_FAILED);
      });
  } else {
    run(process.argv.slice(2))
      .then((code) => process.exit(code))
      .catch((err) => {
        // ⛔ A run that could not complete must never read as a clean board.
        console.error(`check-prior-rulings: the run failed for an unclassified reason — ${err?.message ?? err}`);
        process.exit(EXIT_UNCLASSIFIED);
      });
  }
}
