# E0 offline recompute

An offline recompute of the knowledge search's retrieval quality on a data holder's own
questions: hit@1, hit@3 and hit@8 of the vector leg alone, the keyword leg alone and their
fusion, with the question cut two ways — the sliding windows the knowledge stores cut today
(`keywordTerms()` of `@objectstack/core`) and this package's segmenter service (platform
defaults, no administrator entries). It needs no database, no embedder and no network: the
holder exports the passages, the questions and the vector leg's ranking once, and the
script recomputes the keyword leg and the fusion from them.

Nothing here is published or run as product code: the package's `files` is `dist`,
`README.md` and `CHANGELOG.md` (the package root's), and the package's vitest run picks up
`recompute.test.mjs` alone.

| file | what it is |
|:--|:--|
| `run.mjs` | the command: loads the export and the two cuts, prints the table |
| `recompute.mjs` | the recompute itself: export checks, keyword leg, fusion, hit counts, table; imports no workspace package |
| `recompute.test.mjs` | the self-test, over `fixture/` with both cuts built from source |
| `fixture/` | a small synthetic export (no customer text) in the shape below |

## Run it

From the repository root, with the workspace installed (`pnpm install` puts
`@node-rs/jieba` and its platform binary in place):

```bash
pnpm --filter '@objectstack/service-segmenter...' build    # the script loads the built dist of the segmenter and core
node packages/services/service-segmenter/bench/run.mjs --dir path/to/export
```

`run.mjs` imports `@objectstack/service-segmenter` by its own name (Node resolves a
package's own name from inside it through its `exports`) and `@objectstack/core` through
the package's dependency link, so both come from their `dist`. It refuses to run when the
segmenter answers on its sliding-window fallback (`@node-rs/jieba` not installed or not
loadable), since that run would print the windows twice under two names. Try it on the
fixture first: `--dir packages/services/service-segmenter/bench/fixture`.

| flag | default | meaning |
|:--|:--|:--|
| `--dir` | — | the export directory (below) |
| `--out` | none | also write the whole result as JSON, with each question's terms under both cuts and the rank of its first gold clause in every run |
| `--weights` | `0.33,0.25` | the keyword weights recomputed beside today's 0.5 |
| `--top-k` | 8 | the search's `topK` |
| `--first-round-factor` | 5 | the knowledge service's `SEARCH_FIRST_ROUND_FACTOR` |
| `--rrf-k` | 60 | the RRF constant (`RRF_K` in both stores) |

The `--out` file holds the questions' terms, so it stays with the data; the table is what
gets posted.

## The export

One directory, three files. Each is either `NAME.json` (one JSON array) or `NAME.jsonl`
(one JSON object a line), never both. The script checks every row before it recomputes
anything and refuses the export with every problem listed; it never drops a row or guesses.

`passages.json` — every passage the source holds, as the store holds it:

```json
{ "id": "chunk-0001", "text": "第十二条 员工累计工作已满1年……", "unit": "unit-17", "clause": "clause-0001" }
```

- `id`: the passage's chunk id, as the vector rankings name it.
- `text`: the text the store matches the keyword leg against (its `content` column).
- `unit`: the unit the passage belongs to — what a question's scope names.
- `clause` (optional): the id a question's `gold` names. Passages sharing a clause count as
  one hit: a ranked answer is folded to distinct clauses, best passage first, before it is
  cut at 1, 3 or 8 (as a `groupBy` search answers). Without it, `gold` names passage ids.
  To score at the policy level instead, export each passage's policy id as `clause` and the
  questions' gold policies as `gold`.

`questions.json` — the questions:

```json
{ "id": "q001", "text": "我在集团干了12年了，一年有几天年假？", "gold": ["clause-0001"], "scope": ["unit-17", "unit-3"] }
```

- `gold`: the clause ids that answer it. An empty array marks a question with no gold: it
  is counted, never scored.
- `scope` (optional): the unit ids of the original run's scope (a unit chain is several).
  A question with a scope is scored in the scoped columns and the unscoped ones; one without,
  in the unscoped columns only.

`vectors.json` — one row a question: the vector leg's ranking, best first, as the store
answered it (passages whose cosine similarity is not positive left out), so no embedding
call is made:

```json
{ "question": "q001", "unscoped": ["chunk-0412", "chunk-0001", "…"], "scoped": ["chunk-0001", "…"] }
```

- `unscoped`: the ranking over every passage. At least 40 ids; a deeper list (a few hundred)
  orders the keyword leg's ties more faithfully, see below.
- `scoped` (optional, only for a question with a scope): the ranking over the passages in
  its scope. Without it, the scoped ranking is the unscoped one with the passages out of
  scope removed — the same order an exact scan gives — and the run warns, naming each
  question whose derived list falls short of 40 because the unscoped list stopped early.

## What it reproduces

Read from `main`: `search` and `fuse()` in `packages/plugins/knowledge-pgvector/src/pgvector-adapter.ts`
and `packages/plugins/knowledge-turso/src/turso-adapter.ts`, `keywordTerms()` in
`packages/core/src/keyword-terms.ts` (the body both stores' `sql.ts` copy), and
`SEARCH_FIRST_ROUND_FACTOR` in `packages/services/service-knowledge`.

- **Candidates.** Each leg ranks at most `topK × 5` = 40 passages; the fused answer is cut
  to 40 too, and hit@k reads its first `k` clauses. The knowledge service asks 40 in a
  search's first round when the search is grouped (`granularity: "record"` or a `groupBy`)
  or permission-filtered (a caller who is not the system): `widened = byRecord || filtered`
  in `packages/services/service-knowledge/src/knowledge-service-search.ts`. The unit scope
  plays no part in it, and an ungrouped search by the system asks for 8. The run models
  the grouped search the first measurement ran (`groupBy: "clause_hash"`), which the fold
  to clauses matches; `--first-round-factor 1` models the ask of 8.
- **Keyword leg.** A passage holding a term is a candidate. Its score sums, over the terms it
  holds, `ln(1 + (n − d + 0.5) / (d + 0.5))`: `n` is the number of passages in scope, `d`
  the number of those holding the term — both stores' BM25 IDF, counted per scope. Best
  score first, then the passage nearer the query by the vector leg, then the smaller id;
  under keyword only (no query vector) the smaller id directly.
- **Matching.** A term matches a passage holding it as a substring, case-insensitively: what
  `LIKE` / `ILIKE` and an FTS5 trigram phrase match (libSQL's `LIKE`, for a term under
  three characters, folds ASCII case only; a Han term has no case).
- **Fusion.** `score = (1 − w) / (60 + vectorRank) + w / (60 + keywordRank)`, a leg that does
  not rank the passage adding 0; ties go to the better vector rank, then the smaller id. At
  `w = 0.5` this is today's `fuse()` — its sum, `1/(60 + v) + 1/(60 + k)`, divided by
  `2/61`, halved — so the same order and the same ties (the self-test checks it against a
  copy of `fuse()` on 200 random leg pairs). A lower `w` gives the keyword leg less say;
  that weighted form is this script's choice, not a shipped one.
- **Cuts.** `windows` is `keywordTerms(question)`; `segmenter` is
  `createSegmenterService().keywordTerms(question)` with no entries: jieba (its cut mode is
  printed in the table's header), the platform words and stop words, the sliding windows for
  what is not a Han run.
- **Vector only** is the exported ranking, cut to 40.

## What it does not reproduce

- **pgvector's word match.** pgvector matches a term of three characters or more that holds
  no Han, kana or Hangul character (`2023`, `ISO`) as a phrase on the passage's `simple`
  `tsvector`, a whole-token match; this script matches it as a substring, as the libSQL
  store does. Han terms, which carry a Chinese question, match the same way in both stores.
- **Distance ties beyond the export.** The stores break a keyword-score tie by each
  candidate's cosine distance to the query; the script uses the candidate's rank in the
  exported vector list, and a candidate past the end of the list falls back to its id.
- **Arithmetic and collation.** pgvector computes the keyword score in `numeric`, libSQL and
  this script in double precision; ids compare by code unit, as a binary collation does (a
  PostgreSQL database with a linguistic collation can order ties by id differently).
- **The rest of a search.** No organization filter or metadata `filter`, no permission
  re-check, no refill round (`SEARCH_REFILL_FACTOR`) and no affinity re-ordering (ADR-0161,
  the dated note under K1: a source that declares `affinity` re-orders its own hits for the
  caller, by position, before the cut to `topK`); the approximate vector index is whatever
  produced the exported ranking.

## The self-test

```bash
pnpm --filter '@objectstack/service-segmenter^...' build    # what the package's tests import, as for its other tests
pnpm --filter @objectstack/service-segmenter exec vitest run bench/recompute.test.mjs
```

It runs `run.mjs`'s `main` over `fixture/` with both cuts built from source and the
dictionary segmenter loaded, and pins the run roster, the scored counts and hit@1 of each
run and scope; under it, the IDF, the keyword leg's ties, the fusion's order at each
weight, the fold to clauses and the export's refusals on hand-computed cases. The package's
`pnpm test` runs it with the rest. The fixture's numbers move when the segmenter's rule or
platform words move — the pins say so on purpose.

## Reading the numbers

- The holder's run reports the full question set: nothing is held out (holding out is the
  formal evaluation's rule, not this one's).
- **This hit@1 is not the first measurement's hit@1.** The first measurement (132 questions
  on a 59,621-clause libSQL source) counted its first column, 「第一条属于正确制度」, at the
  **policy** level over the 118 questions with a gold policy, and its hit@3 and hit@8 at
  the **clause** level over the 70 questions with a gold clause. Exported with clause ids,
  this script counts all three at the clause level over the questions with a gold clause,
  so its hit@1 and that 79.7% are two different numbers and are not compared.
- **The second run, at the policy level.** To reproduce that first column, run once more on
  a second export directory: the same `vectors.json`; `passages.json` with each passage's
  **policy** id as `clause`; `questions.json` with each question's gold **policies** as
  `gold` (an empty array for a question without one, so 118 are scored). Read hit@1 of
  `vector only`, scoped: the first measurement's 79.7% is that cell (94/118). Read only the
  hit@1 column of that run: folded to policies, its hit@3 and hit@8 count distinct
  policies, which the first measurement never measured.
- The platform words were not chosen on this question set as a whole, but two of them, 年假
  and 脱密, are the words the first measurement's two quoted questions lacked; a report on
  the full set says so beside the segmenter rows.
