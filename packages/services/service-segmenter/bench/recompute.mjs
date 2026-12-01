// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The E0 offline recompute: hit@1, hit@3 and hit@8 of the knowledge search's
 * vector leg, keyword leg and their fusion, recomputed from files a data
 * holder exports, with no database, no embedder and no network.
 *
 * What it reproduces, read from the two stores on `main`
 * (`packages/plugins/knowledge-pgvector/src/pgvector-adapter.ts` and
 * `packages/plugins/knowledge-turso/src/turso-adapter.ts`, `search` and
 * `fuse()`), with the knowledge service's first-round ask
 * (`SEARCH_FIRST_ROUND_FACTOR` in `@objectstack/service-knowledge`):
 *
 * - Each leg ranks at most `topK × firstRoundFactor` passages (8 × 5 = 40).
 *   The knowledge service asks that many in a search's first round when the
 *   search is grouped or permission-filtered (`widened = byRecord ||
 *   filtered` in `knowledge-service-search.ts`), whatever its scope; an
 *   ungrouped search by the system asks `topK` (8). The run models the grouped
 *   search the first measurement ran (`groupBy: "clause_hash"`).
 * - The vector leg is the holder's ranked ids as the store answered them.
 * - The keyword leg: a passage holding a term is a candidate; its score sums,
 *   over the terms it holds, `ln(1 + (n − d + 0.5) / (d + 0.5))`, where `n`
 *   is the number of passages in scope and `d` the number of those holding
 *   the term (BM25 IDF). Best score first; a tie goes to the passage nearer
 *   the query by the vector leg (hybrid) or to the smaller id (keyword only).
 * - Fusion is reciprocal rank fusion: `(1 − w) / (k + vectorRank) +
 *   w / (k + keywordRank)`, a leg that does not rank the passage adding 0.
 *   At `w = 0.5` that is today's `fuse()` (its sum halved, so the same order
 *   and the same ties); a lower `w` gives the keyword leg less say. A tie
 *   goes to the better vector rank, then to the smaller id.
 *
 * What it does not reproduce is listed in this folder's README.
 *
 * This module imports no workspace package: the cuts are handed in
 * (`run.mjs` loads them from the built packages, the self-test from source).
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The search's parameters, as the stores and the knowledge service run them today. */
export const DEFAULTS = Object.freeze({
  topK: 8,
  firstRoundFactor: 5,
  rrfK: 60,
  /** The keyword weights recomputed beside today's equal weight. */
  keywordWeights: Object.freeze([0.33, 0.25]),
});

/** Today's `fuse()`: both legs weigh the same. */
export const EQUAL_WEIGHT = 0.5;

/** The cut-offs a hit is counted at. */
export const HIT_AT = Object.freeze([1, 3, 8]);

/** The two scopes every run is recomputed under. */
export const SCOPES = Object.freeze(['scoped', 'unscoped']);

/** An export that cannot be recomputed as it stands; its message names each problem. */
export class ExportError extends Error {}

/** BM25 inverse document frequency of a term `d` of `n` passages hold, as both stores compute it. */
export function bm25Idf(n, d) {
  return Math.log(1 + (n - d + 0.5) / (d + 0.5));
}

/** Code-unit order of two ids, the order a binary collation gives. */
function byId(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The rows of `<dir>/<base>.json` (one JSON array) or `<dir>/<base>.jsonl` (one JSON object a line). */
function readRows(dir, base) {
  const json = join(dir, `${base}.json`);
  const jsonl = join(dir, `${base}.jsonl`);
  if (existsSync(json) && existsSync(jsonl)) throw new ExportError(`${dir} holds both ${base}.json and ${base}.jsonl; keep one.`);
  if (existsSync(json)) {
    const rows = JSON.parse(readFileSync(json, 'utf8'));
    if (!Array.isArray(rows)) throw new ExportError(`${json} must hold one JSON array.`);
    return rows;
  }
  if (existsSync(jsonl)) {
    return readFileSync(jsonl, 'utf8')
      .split('\n')
      .flatMap((line, i) => {
        if (line.trim() === '') return [];
        try {
          return [JSON.parse(line)];
        } catch (e) {
          throw new ExportError(`${jsonl}:${i + 1}: ${e.message}`);
        }
      });
  }
  throw new ExportError(`${dir} holds neither ${base}.json nor ${base}.jsonl.`);
}

const isId = (v) => typeof v === 'string' && v !== '';
const isIdList = (v) => Array.isArray(v) && v.every(isId);

/**
 * Read and check an export directory: `questions`, `passages` and `vectors`,
 * each `.json` or `.jsonl` (the shape is in the README). Every problem is
 * collected and refused at once; nothing is guessed or dropped.
 */
export function loadExport(dir) {
  return checkExport({ questions: readRows(dir, 'questions'), passages: readRows(dir, 'passages'), vectors: readRows(dir, 'vectors') });
}

/** Check the three row sets and answer them indexed; throws {@link ExportError} naming every problem. */
export function checkExport({ questions, passages, vectors }) {
  const problems = [];
  const passageIndex = new Map();
  passages.forEach((p, i) => {
    const at = `passages[${i}]`;
    if (!isId(p?.id)) return problems.push(`${at}: "id" must be a non-empty string`);
    if (passageIndex.has(p.id)) problems.push(`${at}: id "${p.id}" appears twice`);
    if (typeof p.text !== 'string' || p.text === '') problems.push(`${at} ("${p.id}"): "text" must be a non-empty string`);
    if (!isId(p.unit)) problems.push(`${at} ("${p.id}"): "unit" must be a non-empty string`);
    if (p.clause !== undefined && !isId(p.clause)) problems.push(`${at} ("${p.id}"): "clause", when present, must be a non-empty string`);
    passageIndex.set(p.id, i);
  });
  const questionIndex = new Map();
  questions.forEach((q, i) => {
    const at = `questions[${i}]`;
    if (!isId(q?.id)) return problems.push(`${at}: "id" must be a non-empty string`);
    if (questionIndex.has(q.id)) problems.push(`${at}: id "${q.id}" appears twice`);
    if (typeof q.text !== 'string' || q.text.trim() === '') problems.push(`${at} ("${q.id}"): "text" must be a non-empty string`);
    if (!isIdList(q.gold)) problems.push(`${at} ("${q.id}"): "gold" must be an array of ids (empty when the question has none)`);
    if (q.scope !== undefined && !(isIdList(q.scope) && q.scope.length > 0)) {
      problems.push(`${at} ("${q.id}"): "scope", when present, must be a non-empty array of unit ids`);
    }
    questionIndex.set(q.id, i);
  });
  const vectorOf = new Map();
  vectors.forEach((v, i) => {
    const at = `vectors[${i}]`;
    if (!isId(v?.question)) return problems.push(`${at}: "question" must be a question id`);
    if (!questionIndex.has(v.question)) problems.push(`${at}: question "${v.question}" is not in questions`);
    if (vectorOf.has(v.question)) problems.push(`${at}: question "${v.question}" has a second row`);
    for (const list of ['unscoped', 'scoped']) {
      if (v[list] === undefined && list === 'scoped') continue;
      if (!isIdList(v[list])) {
        problems.push(`${at} ("${v.question}"): "${list}" must be an array of passage ids`);
        continue;
      }
      const unknown = v[list].filter((id) => !passageIndex.has(id));
      if (unknown.length > 0) problems.push(`${at} ("${v.question}"): "${list}" names ${unknown.length} id(s) not in passages, e.g. "${unknown[0]}"`);
      if (new Set(v[list]).size !== v[list].length) problems.push(`${at} ("${v.question}"): "${list}" names an id twice`);
    }
    vectorOf.set(v.question, v);
  });
  for (const q of questions) {
    if (!isId(q?.id)) continue;
    const v = vectorOf.get(q.id);
    if (v === undefined) {
      problems.push(`question "${q.id}" has no row in vectors`);
      continue;
    }
    if (v.scoped === undefined || !isIdList(v.scoped)) continue;
    if (q.scope === undefined) problems.push(`vectors row of "${q.id}" has "scoped", and the question has no "scope"`);
    else {
      const units = new Set(q.scope);
      const outside = v.scoped.filter((id) => passageIndex.has(id) && !units.has(passages[passageIndex.get(id)].unit));
      if (outside.length > 0) problems.push(`vectors row of "${q.id}": "scoped" names ${outside.length} passage(s) outside the question's scope, e.g. "${outside[0]}"`);
    }
  }
  if (problems.length > 0) {
    const shown = problems.slice(0, 20).map((p) => `  - ${p}`).join('\n');
    const more = problems.length > 20 ? `\n  … and ${problems.length - 20} more` : '';
    throw new ExportError(`The export cannot be recomputed (${problems.length} problem(s)):\n${shown}${more}`);
  }
  return { questions, passages, vectorOf, passageIndex };
}

/** The passages, lower-cased once, and the passages each term is found in, found once per term. */
export class Corpus {
  constructor(passages) {
    this.passages = passages;
    this.lowered = passages.map((p) => p.text.toLowerCase());
    this.found = new Map();
  }

  /** The indexes of the passages holding `term` as a substring, case-insensitively (what `LIKE` / `ILIKE` / a trigram phrase match). */
  holding(term) {
    const key = term.toLowerCase();
    let hits = this.found.get(key);
    if (hits === undefined) {
      hits = [];
      for (let i = 0; i < this.lowered.length; i++) if (this.lowered[i].includes(key)) hits.push(i);
      this.found.set(key, hits);
    }
    return hits;
  }
}

/**
 * The keyword leg: at most `limit` passage indexes, best first. `inScope`
 * (a per-passage flag array, or null for every passage) and `inScopeCount`
 * are the rows the statistics count; `vectorRank` (passage index → rank, or
 * null under keyword-only) orders ties as the stores' cosine distance does.
 */
export function keywordLeg(corpus, terms, { inScope, inScopeCount, vectorRank, limit }) {
  const score = new Map();
  for (const term of terms) {
    const holding = inScope === null ? corpus.holding(term) : corpus.holding(term).filter((i) => inScope[i]);
    if (holding.length === 0) continue;
    const weight = bm25Idf(inScopeCount, holding.length);
    for (const i of holding) score.set(i, (score.get(i) ?? 0) + weight);
  }
  const rankOf = (i) => vectorRank?.get(i) ?? Infinity;
  return [...score.keys()]
    .sort((a, b) => score.get(b) - score.get(a) || rankOf(a) - rankOf(b) || byId(corpus.passages[a].id, corpus.passages[b].id))
    .slice(0, limit);
}

/**
 * Reciprocal rank fusion of the two legs' ranked passage indexes at keyword
 * weight `w`: at most `limit`, best first; a tie goes to the better vector
 * rank, then to the smaller id. `w = 0.5` orders exactly as today's `fuse()`.
 */
export function fuse(vectorList, keywordList, { w, rrfK, limit, ids }) {
  const ranks = new Map();
  vectorList.forEach((i, at) => ranks.set(i, { v: at + 1, k: null }));
  keywordList.forEach((i, at) => {
    const r = ranks.get(i);
    if (r) r.k = at + 1;
    else ranks.set(i, { v: null, k: at + 1 });
  });
  const leg = (rank) => (rank === null ? 0 : 1 / (rrfK + rank));
  const score = (r) => (1 - w) * leg(r.v) + w * leg(r.k);
  return [...ranks.entries()]
    .map(([i, r]) => ({ i, s: score(r), v: r.v ?? Infinity }))
    .sort((a, b) => b.s - a.s || a.v - b.v || byId(ids[a.i], ids[b.i]))
    .slice(0, limit)
    .map((x) => x.i);
}

/** The 1-based rank of the first gold clause in `ranked` (passage indexes, folded to distinct clauses), or null. */
function goldRank(ranked, passages, gold) {
  const seen = new Set();
  for (const i of ranked) {
    const clause = passages[i].clause ?? passages[i].id;
    if (seen.has(clause)) continue;
    seen.add(clause);
    if (gold.has(clause)) return seen.size;
  }
  return null;
}

/**
 * Recompute every run of the table. `cuts` is a list of `{ name, terms }`,
 * `terms(question) → string[]`; `options` overrides {@link DEFAULTS}.
 * Answers the parameters, the counts, one row per run and scope, the
 * warnings, and each question's detail (its terms and gold ranks).
 */
export function recompute(data, cuts, options = {}) {
  const topK = options.topK ?? DEFAULTS.topK;
  const firstRoundFactor = options.firstRoundFactor ?? DEFAULTS.firstRoundFactor;
  const rrfK = options.rrfK ?? DEFAULTS.rrfK;
  const weights = [EQUAL_WEIGHT, ...(options.keywordWeights ?? DEFAULTS.keywordWeights).filter((w) => w !== EQUAL_WEIGHT)];
  for (const w of weights) if (!(w > 0 && w < 1)) throw new RangeError(`a keyword weight lies in (0, 1); got ${w}`);
  const limit = topK * firstRoundFactor;
  const { questions, passages, vectorOf, passageIndex } = data;
  const corpus = new Corpus(passages);
  const ids = passages.map((p) => p.id);
  const clauses = new Set(passages.map((p) => p.clause ?? p.id));

  const runs = [{ run: 'vector only', method: 'vector', cut: null, weight: null }];
  for (const cut of cuts) runs.push({ run: `keyword only · ${cut.name}`, method: 'keyword', cut: cut.name, weight: null });
  for (const cut of cuts) {
    for (const w of weights) runs.push({ run: `hybrid · ${cut.name} · w=${w}`, method: 'hybrid', cut: cut.name, weight: w });
  }
  const tally = new Map();
  for (const r of runs) for (const scope of SCOPES) tally.set(`${r.run}|${scope}`, { ...r, scope, n: 0, hits: Object.fromEntries(HIT_AT.map((k) => [k, 0])) });

  const warnings = [];
  const shortScoped = [];
  const goldMissing = [];
  const detail = [];
  let withoutGold = 0;
  for (const q of questions) {
    const gold = new Set(q.gold);
    if (gold.size === 0) {
      withoutGold += 1;
      continue;
    }
    if (![...gold].some((c) => clauses.has(c))) goldMissing.push(q.id);
    const terms = Object.fromEntries(cuts.map((c) => [c.name, c.terms(q.text)]));
    const row = { question: q.id, terms, rank: {} };
    const vectorRow = vectorOf.get(q.id);
    for (const scope of SCOPES) {
      if (scope === 'scoped' && q.scope === undefined) continue;
      let inScope = null;
      let inScopeCount = passages.length;
      let vectorIds = vectorRow.unscoped;
      if (scope === 'scoped') {
        const units = new Set(q.scope);
        inScope = passages.map((p) => units.has(p.unit));
        inScopeCount = inScope.filter(Boolean).length;
        if (vectorRow.scoped !== undefined) vectorIds = vectorRow.scoped;
        else {
          vectorIds = vectorRow.unscoped.filter((id) => inScope[passageIndex.get(id)]);
          // A list cut short by the filter, from an unscoped list shorter than the corpus: the scoped leg may be missing passages.
          if (vectorIds.length < limit && vectorIds.length < inScopeCount && vectorRow.unscoped.length < passages.length) shortScoped.push(q.id);
        }
      }
      const vectorList = vectorIds.slice(0, limit).map((id) => passageIndex.get(id));
      const vectorRank = new Map(vectorIds.map((id, at) => [passageIndex.get(id), at + 1]));
      const keyword = {};
      for (const cut of cuts) {
        keyword[cut.name] = {
          alone: keywordLeg(corpus, terms[cut.name], { inScope, inScopeCount, vectorRank: null, limit }),
          beside: keywordLeg(corpus, terms[cut.name], { inScope, inScopeCount, vectorRank, limit }),
        };
      }
      for (const r of runs) {
        const ranked =
          r.method === 'vector'
            ? vectorList
            : r.method === 'keyword'
              ? keyword[r.cut].alone
              : fuse(vectorList, keyword[r.cut].beside, { w: r.weight, rrfK, limit, ids });
        const rank = goldRank(ranked, passages, gold);
        const cell = tally.get(`${r.run}|${scope}`);
        cell.n += 1;
        for (const k of HIT_AT) if (rank !== null && rank <= k) cell.hits[k] += 1;
        row.rank[`${r.run}|${scope}`] = rank;
      }
    }
    detail.push(row);
  }
  if (goldMissing.length > 0) {
    warnings.push(`${goldMissing.length} question(s) name no gold id any passage carries, so they can never hit: ${goldMissing.slice(0, 10).join(', ')}`);
  }
  if (shortScoped.length > 0) {
    warnings.push(
      `${shortScoped.length} question(s) have a scoped vector list shorter than ${limit}, derived from an unscoped list that ` +
        `stops before the corpus does: export "scoped", or a deeper "unscoped" list: ${shortScoped.slice(0, 10).join(', ')}`,
    );
  }
  return {
    parameters: { topK, firstRoundFactor, candidatesPerLeg: limit, rrfK, keywordWeights: weights, hitAt: [...HIT_AT] },
    counts: {
      questions: questions.length,
      withoutGold,
      scored: { scoped: tally.get(`vector only|scoped`).n, unscoped: tally.get(`vector only|unscoped`).n },
      passages: passages.length,
      units: new Set(passages.map((p) => p.unit)).size,
      clauses: clauses.size,
    },
    rows: [...tally.values()],
    warnings,
    detail,
  };
}

/** A cell: `hits/n (percent)`, or `—` for a column no question is scored in. */
function cell(hits, n) {
  return n === 0 ? '—' : `${hits}/${n} (${((hits / n) * 100).toFixed(1)}%)`;
}

/** The result as a markdown table, one line a run, the scoped and unscoped columns side by side; then its warnings. */
export function formatTable(result, about = []) {
  const { parameters: p, counts: c } = result;
  const lines = [
    '# E0 offline recompute',
    '',
    ...about.map((line) => `- ${line}`),
    `- ${c.questions} questions (${c.withoutGold} without gold, not scored); scored: ${c.scored.scoped} with their unit scope, ${c.scored.unscoped} without`,
    `- ${c.passages} passages, ${c.clauses} clauses, ${c.units} units`,
    `- each leg ranks ${p.candidatesPerLeg} (topK ${p.topK} × ${p.firstRoundFactor}); RRF k = ${p.rrfK}; keyword weights ${p.keywordWeights.join(', ')} (0.5 = today's fuse())`,
    '',
    `| run | ${HIT_AT.map((k) => `scoped hit@${k}`).join(' | ')} | ${HIT_AT.map((k) => `unscoped hit@${k}`).join(' | ')} |`,
    `|:--|${HIT_AT.map(() => '--:').join('|')}|${HIT_AT.map(() => '--:').join('|')}|`,
  ];
  const runs = [...new Set(result.rows.map((r) => r.run))];
  for (const run of runs) {
    const cells = SCOPES.flatMap((scope) => {
      const r = result.rows.find((x) => x.run === run && x.scope === scope);
      return HIT_AT.map((k) => cell(r.hits[k], r.n));
    });
    lines.push(`| ${run} | ${cells.join(' | ')} |`);
  }
  if (result.warnings.length > 0) lines.push('', ...result.warnings.map((w) => `WARNING: ${w}`));
  return `${lines.join('\n')}\n`;
}
