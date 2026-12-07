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

/** The finding's `reason`, shared with the gate's own shape findings. */
export const OWN_ANSWER_REASON = 'forbids-own-answer';

/** The published catalog's directory name under the base its labels are relative to. */
export const CATALOG_DIR = 'skills';

/**
 * The `must_not_contain` entries of one eval case that its own
 * `expected_output` contains. Pure. A malformed list or entry yields nothing:
 * the shape is the gate's (and the runner's) to refuse.
 *
 * @param {unknown} item one entry of an eval file's `evals` list
 * @returns {string[]}
 */
export function ownAnswerHits(item) {
  if (typeof item !== 'object' || item === null) return [];
  const expected = typeof item.expected_output === 'string' ? item.expected_output : '';
  const list = item.assertions?.must_not_contain;
  if (expected === '' || !Array.isArray(list)) return [];
  return list.filter((token) => typeof token === 'string' && token !== '' && expected.includes(token));
}

/** One finding, in the shape the gate's `shapeFindings` rows take. */
export function ownAnswerFinding(evalPath, evalId, token) {
  return {
    site: `${evalPath} eval ${evalId}`,
    reason: OWN_ANSWER_REASON,
    detail:
      `must_not_contain holds ${JSON.stringify(token)}, which this case's own expected_output ` +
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
}
