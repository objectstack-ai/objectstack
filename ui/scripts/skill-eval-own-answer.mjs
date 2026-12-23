// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * skill-eval-own-answer -- the `forbids-own-answer` judgement of
 * `check-skill-eval-tokens.mjs`, and the walk that takes it over the WHOLE
 * published catalog.
 *
 *   import { ownAnswerHits, scanCatalogOwnAnswer } from './skill-eval-own-answer.mjs';
 *   const hits = ownAnswerHits(evalCase);                     // the entries at fault
 *   const more = scanCatalogOwnAnswer({ root, covered });     // the bundles the gate does not score
 *
 * ## The judgement
 *
 * A `must_not_contain` entry that the case's OWN `expected_output` contains.
 * The assertion matches anywhere in an answer, so an answer written like the
 * reference answer fails it, even when it names the string only as the thing
 * to avoid. Plain substring, case-sensitive: that is how the runner grades it
 * (`packages/qa/scenarios/src/skill-evals/grade.ts`).
 *
 * A `must_not_contain_in_code` entry is read the way the runner reads it too:
 * it is at fault only where it stands inside FENCED CODE of the
 * `expected_output`. Named in its prose, or in an inline span, it is what that
 * form allows. `fencedCode` below is a copy of the runner's rule for what a
 * fence is, because this module cannot import TypeScript; a self-test case
 * holds the copy equal to the runner's source, so the two cannot drift unseen.
 *
 * ## Why the catalog is walked on this ONE axis
 *
 * `check-skill-eval-tokens.mjs` scores the bundle `skillsWalk()` hands it, which
 * in the monorepo is `skills/objectui` alone. The catalog holds every
 * `skills/objectstack-*` bundle beside it, and their eval files are the same
 * format, graded by the same runner. Of that gate's axes:
 *
 *   - TAUGHT (a `must_contain` token is a whole token of the bundle's markdown)
 *     does not transfer. An `objectstack-*` case grades an answer about a
 *     scenario its own PROMPT states, so its tokens are often words the prompt
 *     hands the answerer: a dataset's label, a record's name, a field the
 *     scenario declares. "No guide says it" is their ordinary state, and scoring
 *     them would need a baseline of rows that name no defect. Nothing re-derives
 *     this reading: `--measure` covers the scored bundle only.
 *   - FORBIDS-OWN-ANSWER transfers whole: it reads one case against itself and
 *     no guide at all.
 *
 * So the bundles the gate does not score are read here for that one finding. A
 * bundle the gate already scored is passed in `covered` and skipped, so no case
 * is reported twice.
 *
 * ## Which files
 *
 * `skills/BUNDLE/evals/*.json`, the top level of `evals/` only: the files the
 * runner's `loadSkillEvalCatalog` reads. `evals/files/` and any other directory
 * under `evals/` hold what a case places in a turn, never cases. A trigger case
 * (`should_trigger`) has no `assertions`, so it yields nothing.
 *
 * An eval file that does not parse is a PRECONDITION, as in the gate: the
 * population is incomplete, so a green over the rest is not a claim this run
 * can make.
 *
 * ⛔ Node builtins only, like `skill-bundle-root.mjs`.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { skillBundleBase } from './skill-bundle-root.mjs';
import { uiRoot } from './ui-root.mjs';

/** The finding's `reason`, shared with the gate's own shape findings. */
export const OWN_ANSWER_REASON = 'forbids-own-answer';

/** The published catalog's directory name under the base its labels are relative to. */
export const CATALOG_DIR = 'skills';

/** The assertion key whose entries are refused inside an answer's fenced code only. */
export const IN_CODE_KEY = 'must_not_contain_in_code';

/** The runner's source, from the monorepo root: where `fencedCode` below is copied from. */
export const GRADER_SOURCE = 'packages/qa/scenarios/src/skill-evals/grade.ts';

// ⛔ A COPY of `FENCE_OPEN`, `FENCE_LINE` and `fencedCode` in GRADER_SOURCE.
// Change the runner first, then bring these three to it: the self-test compares them.
const FENCE_OPEN = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)*(?:(`{3,})[^`]*$|(~{3,}))/;
const FENCE_LINE = /^[\s>]*(`{3,}|~{3,})\s*$/;

/**
 * The lines inside each fenced block of `answer`, one string per block: the
 * runner's reading of what an answer's code is. Pure.
 *
 * @param {string} answer
 * @returns {string[]}
 */
export function fencedCode(answer) {
  const blocks = [];
  let fence;
  let body = [];
  for (const line of answer.split('\n')) {
    if (fence === undefined) {
      const open = FENCE_OPEN.exec(line);
      fence = open?.[1] ?? open?.[2];
      continue;
    }
    const close = FENCE_LINE.exec(line)?.[1];
    if (close !== undefined && close[0] === fence[0] && close.length >= fence.length) {
      blocks.push(body.join('\n'));
      fence = undefined;
      body = [];
    } else body.push(line);
  }
  if (fence !== undefined) blocks.push(body.join('\n'));
  return blocks;
}

/**
 * The forbidden entries of one eval case that its own `expected_output` writes
 * where the runner would refuse them. Pure. A malformed list or entry yields
 * nothing: the shape is the gate's (and the runner's) to refuse.
 *
 * A `must_not_contain` entry anywhere in the `expected_output` is a hit, given
 * as the token itself. A `must_not_contain_in_code` entry is a hit only inside
 * its fenced code, given as `{ key, token }` so the finding names its list.
 *
 * @param {unknown} item one entry of an eval file's `evals` list
 * @returns {(string | { key: string, token: string })[]}
 */
export function ownAnswerHits(item) {
  if (typeof item !== 'object' || item === null) return [];
  const expected = typeof item.expected_output === 'string' ? item.expected_output : '';
  if (expected === '') return [];
  const tokens = (list) => (Array.isArray(list) ? list.filter((token) => typeof token === 'string' && token !== '') : []);
  const anywhere = tokens(item.assertions?.must_not_contain).filter((token) => expected.includes(token));
  const scoped = tokens(item.assertions?.[IN_CODE_KEY]);
  const code = scoped.length ? fencedCode(expected) : [];
  const inCode = scoped.filter((token) => code.some((block) => block.includes(token)));
  return [...anywhere, ...inCode.map((token) => ({ key: IN_CODE_KEY, token }))];
}

/**
 * One finding, in the shape the gate's `shapeFindings` rows take.
 *
 * @param {string} evalPath
 * @param {unknown} evalId
 * @param {string | { key: string, token: string }} hit one entry of `ownAnswerHits`
 */
export function ownAnswerFinding(evalPath, evalId, hit) {
  const inCode = typeof hit === 'object';
  return {
    site: `${evalPath} eval ${evalId}`,
    reason: OWN_ANSWER_REASON,
    detail: inCode
      ? `${hit.key} holds ${JSON.stringify(hit.token)}, which this case's own expected_output writes ` +
        'inside fenced code — narrow it to what a wrong answer writes, or drop it'
      : `must_not_contain holds ${JSON.stringify(hit)}, which this case's own expected_output ` +
        'contains — narrow it to what a wrong answer writes, or drop it',
  };
}

const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * Every catalog bundle not in `covered`, read for `forbids-own-answer` alone.
 *
 * @param {{ root: string, covered?: ReadonlySet<string> }} options `root` is the
 *   reader's root (`uiRoot()` or a fixture); `covered` holds the repo-relative
 *   labels (`skills/objectui`) of the bundles the caller already judged.
 * @returns {{
 *   bundles: { rel: string, evalFiles: string[], evalCount: number }[],
 *   findings: { site: string, reason: string, detail: string }[],
 *   preconditions: { site: string, reason: string, detail: string }[],
 * }}
 */
export function scanCatalogOwnAnswer({ root, covered = new Set() }) {
  const bundles = [];
  const findings = [];
  const preconditions = [];
  const catalog = join(skillBundleBase(root), CATALOG_DIR);
  if (!existsSync(catalog) || !statSync(catalog).isDirectory()) return { bundles, findings, preconditions };

  for (const entry of readdirSync(catalog, { withFileTypes: true }).sort(byName)) {
    if (!entry.isDirectory()) continue;
    const rel = `${CATALOG_DIR}/${entry.name}`;
    if (covered.has(rel)) continue;
    const evalsDir = join(catalog, entry.name, 'evals');
    if (!existsSync(evalsDir) || !statSync(evalsDir).isDirectory()) continue;

    const record = { rel, evalFiles: [], evalCount: 0 };
    for (const file of readdirSync(evalsDir, { withFileTypes: true }).sort(byName)) {
      if (!file.isFile() || !file.name.endsWith('.json')) continue;
      const evalPath = `${rel}/evals/${file.name}`;
      record.evalFiles.push(evalPath);
      let doc;
      try {
        doc = JSON.parse(readFileSync(join(evalsDir, file.name), 'utf8'));
      } catch (error) {
        preconditions.push({
          site: evalPath,
          reason: 'unparseable',
          detail: `${error.message} — the population is incomplete, so a green over the rest would be a coverage claim this run cannot make`,
        });
        continue;
      }
      for (const item of Array.isArray(doc?.evals) ? doc.evals : []) {
        record.evalCount += 1;
        for (const token of ownAnswerHits(item)) findings.push(ownAnswerFinding(evalPath, item?.id, token));
      }
    }
    if (record.evalFiles.length > 0) bundles.push(record);
  }
  return { bundles, findings, preconditions };
}

/**
 * This module's cases for the gate's `--self-test`, both directions. The gate
 * hands in its own case recorder `t`, its throwaway-tree builder and its
 * `analyze`, so the cases run through the gate's real entry and the gate's
 * count covers them.
 *
 * The trees are monorepo-shaped: the bundle the gate scores is
 * `skills/objectui`, a second bundle sits beside it, and the reader's root is
 * the `ui` directory under the tree, as it is in the repository.
 */
export function ownAnswerSelfTestCases({ t, tree, analyze }) {
  const guide = { 'skills/objectui/guides/a.md': 'taughtToken\n' };
  const scored = JSON.stringify({ evals: [{ id: 1, prompt: 'p', expected_output: 'e', assertions: { must_contain: ['taughtToken'] } }] });
  const sibling = (forbidden) =>
    JSON.stringify({
      evals: [
        { id: 7, prompt: 'p', expected_output: 'adds no fuzzy key', assertions: { must_contain: ['wordNoGuideSays'], must_not_contain: forbidden } },
        { id: 8, prompt: 'p', should_trigger: true },
      ],
    });
  const run = (files) => analyze({ root: join(tree({ ...guide, 'skills/objectui/evals/a.json': scored, ...files }), 'ui'), baseline: new Set() });

  t('hits: an entry the expected_output contains, and only that entry', ownAnswerHits({ expected_output: 'no fuzzy key', assertions: { must_not_contain: ['fuzzy', 'fuzzy:'] } }).join() === 'fuzzy');
  t('hits: none without an expected_output, a list or an object', [{ assertions: { must_not_contain: ['x'] } }, { expected_output: 'x' }, null, 'x'].every((item) => ownAnswerHits(item).length === 0));

  const red = run({ 'skills/other/evals/b.json': sibling(['fuzzy']) });
  t(
    'a bundle beside the scored one is REFUSED when a case forbids its own answer',
    red.shapeFindings.length === 1 && red.shapeFindings[0].site === 'skills/other/evals/b.json eval 7' && red.shapeFindings[0].reason === OWN_ANSWER_REASON,
    JSON.stringify(red.shapeFindings),
  );
  t('that bundle is NOT scored against its guides: a word no guide says is no red row', red.red.length === 0 && red.rows.every((r) => r.evalPath.startsWith('skills/objectui/')));
  t('it is counted, so the read cannot be empty unseen', red.catalog.length === 1 && red.catalog[0].rel === 'skills/other' && red.catalog[0].evalCount === 2);
  t('the entry narrowed to what a wrong answer writes passes', run({ 'skills/other/evals/b.json': sibling(['fuzzy:']) }).shapeFindings.length === 0);
  t(
    'a file under a directory of evals/ is not an eval file',
    run({ 'skills/other/evals/b.json': sibling([]), 'skills/other/evals/files/c.json': sibling(['fuzzy']) }).shapeFindings.length === 0,
  );
  t(
    'an eval file of that bundle that does not PARSE is a PRECONDITION',
    run({ 'skills/other/evals/b.json': '{ "evals": [ }' }).preconditions.some((p) => p.reason === 'unparseable' && p.site === 'skills/other/evals/b.json'),
  );
  const own = analyze({
    root: tree({ 'skills/fixture/guides/a.md': 'taughtToken\n', 'skills/fixture/evals/a.json': sibling(['fuzzy']).replace('wordNoGuideSays', 'taughtToken') }),
    baseline: new Set(),
  });
  t('a bundle the gate scored is not read twice: one finding, and no catalog row', own.shapeFindings.length === 1 && own.catalog.length === 0, JSON.stringify(own.shapeFindings));

  // ── must_not_contain_in_code: at fault inside fenced code only ───────────
  const F = '`'.repeat(3);
  const fenced = `Drop \`orderBy:\` from the call.\n\n${F}ts\nfind({ limit: 5 })\n${F}\n`;
  const inCode = (expected_output, list, extra = {}) => ({ expected_output, assertions: { ...extra, [IN_CODE_KEY]: list } });
  const shown = (hits) => hits.map((hit) => (typeof hit === 'object' ? `${hit.key}=${hit.token}` : hit)).join();
  t('in code: an entry inside a fenced block of the expected_output is a hit, and only that entry', shown(ownAnswerHits(inCode(fenced, ['orderBy:', 'limit: 5']))) === `${IN_CODE_KEY}=limit: 5`);
  t('in code: an entry the expected_output names in prose or an inline span is NOT a hit', ownAnswerHits(inCode('no `orderBy:` key, and no orderBy: at all', ['orderBy:'])).length === 0);
  t('in code: must_not_contain still matches anywhere, and comes first', shown(ownAnswerHits(inCode(fenced, ['limit: 5'], { must_not_contain: ['orderBy:', 'find('] }))) === `orderBy:,find(,${IN_CODE_KEY}=limit: 5`);
  t('in code: a malformed list or entry yields nothing', ownAnswerHits(inCode(fenced, 'limit: 5')).length === 0 && ownAnswerHits(inCode(fenced, [7, '', null])).length === 0);
  t('in code: the finding names the list and the scope', ownAnswerFinding('p', 1, { key: IN_CODE_KEY, token: 'x' }).detail.startsWith(`${IN_CODE_KEY} holds "x"`) && ownAnswerFinding('p', 1, 'x').detail.startsWith('must_not_contain holds "x"'));

  const blocks = (answer) => JSON.stringify(fencedCode(answer));
  t('fence: backticks and tildes, a language, and a block left open', blocks(`${F}ts\na\n${F}\nb\n~~~\nc\n~~~\n${F}\nd`) === '["a","c","d"]');
  t('fence: an inline span, a one-line fenced span and an indented block are not code', blocks(`use \`a\`\n${F}b${F}\n    c\n`) === '[]');
  t('fence: closes only on the same character, at least as long', blocks(`${F}${F}\na\n${F}\n~~~\n${F}${F}\nb`) === '["a\\n```\\n~~~"]', blocks(`${F}${F}\na\n${F}\n~~~\n${F}${F}\nb`));
  t('fence: opens after a quote mark or a list marker', blocks(`> ${F}\n> a\n> ${F}\n- ${F}js\n  b\n  ${F}\n1. ${F}\n   c`) === '["> a","  b","   c"]');

  // The copy against the runner's own source: the two patterns, and the function body with its type annotations taken out.
  const graderPath = join(skillBundleBase(uiRoot()), GRADER_SOURCE);
  const grader = existsSync(graderPath) ? readFileSync(graderPath, 'utf8') : '';
  const pattern = (name) => new RegExp(`^const ${name} = /(.*)/;$`, 'm').exec(grader)?.[1];
  const squeezed = (text) => text.replace(/\s+/g, ' ').trim();
  const bodyOf = (text) => squeezed(text.slice(text.indexOf('{', text.indexOf('fencedCode(')) + 1, text.lastIndexOf('return blocks;')));
  const theirs = bodyOf(grader.slice(grader.indexOf('export function fencedCode('), grader.indexOf('export type Grader'))).replace(/: string(\[\])?( \| undefined)?/g, '');
  t(`the copy of the fence patterns equals the runner's (${GRADER_SOURCE})`, pattern('FENCE_OPEN') === FENCE_OPEN.source && pattern('FENCE_LINE') === FENCE_LINE.source, grader === '' ? `${graderPath} is not there to compare` : 'bring FENCE_OPEN and FENCE_LINE here to the runner');
  t("the copy of fencedCode equals the runner's, type annotations aside", theirs !== '' && theirs === bodyOf(fencedCode.toString()), grader === '' ? `${graderPath} is not there to compare` : `runner: ${theirs}`);
  t('the comparison can fail: one changed character in either copy is a difference', bodyOf(fencedCode.toString().replace('>= fence.length', '> fence.length')) !== theirs && pattern('FENCE_OPEN') !== FENCE_LINE.source);

  const scopedSibling = (expected_output, list) => JSON.stringify({ evals: [{ id: 9, prompt: 'p', expected_output, assertions: { must_contain: ['wordNoGuideSays'], [IN_CODE_KEY]: list } }] });
  const redInCode = run({ 'skills/other/evals/b.json': scopedSibling(fenced, ['limit: 5', 'orderBy:']) });
  t(
    'a bundle beside the scored one is REFUSED when a case forbids, in code, what its own answer fences',
    redInCode.shapeFindings.length === 1 && redInCode.shapeFindings[0].site === 'skills/other/evals/b.json eval 9' && redInCode.shapeFindings[0].reason === OWN_ANSWER_REASON && redInCode.shapeFindings[0].detail.includes(`${IN_CODE_KEY} holds "limit: 5"`),
    JSON.stringify(redInCode.shapeFindings),
  );
  t('the same entries pass when the answer only names them in prose', run({ 'skills/other/evals/b.json': scopedSibling('no `limit: 5`, no `orderBy:`', ['limit: 5', 'orderBy:']) }).shapeFindings.length === 0);
  const ownInCode = analyze({
    root: tree({ 'skills/fixture/guides/a.md': 'taughtToken\n', 'skills/fixture/evals/a.json': scopedSibling(fenced, ['limit: 5']).replace('wordNoGuideSays', 'taughtToken') }),
    baseline: new Set(),
  });
  t('the bundle the gate scores is refused the same way, once', ownInCode.shapeFindings.length === 1 && ownInCode.shapeFindings[0].detail.includes(`${IN_CODE_KEY} holds "limit: 5"`), JSON.stringify(ownInCode.shapeFindings));
}
