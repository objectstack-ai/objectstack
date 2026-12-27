// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A round's records read into what the ruling asks of it: per bundle, the pass
 * rate of each arm, the with-skill failures, and the cases where the no-skill
 * arm did at least as well as the with-skill arm; per case, both arms' full
 * scores. `invalid` and `error` turns, and turns a stopped round never ran,
 * are counted and named, and are never in a denominator. Trigger cases are
 * tallied apart, beside the behaviour cases and never inside their rates: per
 * bundle, how often the bundle was loaded when it should be and left alone
 * when it should not. A round run with `--arms with-skill` ran no no-skill
 * turn: its summary says so (`withSkillOnly`) and draws no comparison between
 * the arms, so a one-arm round never reads as a lift measured against a
 * baseline. Pure over its inputs.
 */

import type { Arm, ArmSet } from './arms.js';
import type { SkillEvalCase } from './cases.js';
import type { RoundStop, SkillEvalRunRecord } from './run.js';

export interface ArmTally {
  pass: number;
  fail: number;
  invalid: number;
  error: number;
  notRun: number;
  /** `pass / (pass + fail)`; `null` ⇒ nothing measured. */
  rate: number | null;
}

export interface CaseScore {
  key: string;
  bundle: string;
  withSkill: ArmTally;
  noSkill: ArmTally;
  /** Tokens the with-skill arm missed or carried, over its failing turns (deduplicated). */
  withSkillMissing: string[];
  withSkillForbidden: string[];
  /** `must_contain_any` groups the with-skill arm left unmet, over its failing turns (deduplicated, each group whole). */
  withSkillUnmetAny: string[][];
  /** `must_not_contain_in_code` tokens the with-skill arm's code carried, over its failing turns (deduplicated); absent ⇒ none. */
  withSkillForbiddenInCode?: string[];
}

export interface BundleSummary {
  bundle: string;
  cases: number;
  withSkill: ArmTally;
  noSkill: ArmTally;
  /** Cases with at least one failing with-skill turn. */
  withSkillFailures: string[];
  /** Cases measured on both arms where the no-skill rate is at or above the with-skill rate. */
  noSkillAtLeastWithSkill: string[];
}

/** One trigger case's with-skill turns: `pass` = loaded as `shouldTrigger` says. */
export interface TriggerCaseScore {
  key: string;
  bundle: string;
  shouldTrigger: boolean;
  tally: ArmTally;
  /** Judged turns that launched the bundle with the `Skill` tool. */
  loadedBySkillTool: number;
  /** Judged turns that only read a file under it (no `Skill` launch). */
  loadedByReadOnly: number;
  /** Judged turns that loaded another bundle, per bundle: a neighbour of the competing set that took the prompt. */
  othersLoaded: Record<string, number>;
}

export interface TriggerBundleSummary {
  bundle: string;
  cases: number;
  /** The `should_trigger: true` cases' turns: `pass` = loaded. */
  shouldTrigger: ArmTally;
  /** The `should_trigger: false` cases' turns: `pass` = left alone. */
  shouldNotTrigger: ArmTally;
  /** Positive cases with at least one turn that did not load the bundle. */
  missedLoads: string[];
  /** Negative cases with at least one turn that loaded it. */
  falseLoads: string[];
}

export interface TriggerSummary {
  bundles: TriggerBundleSummary[];
  cases: TriggerCaseScore[];
  totals: { shouldTrigger: ArmTally; shouldNotTrigger: ArmTally };
}

export interface RoundSummary {
  /** Behaviour cases only: trigger cases are in `triggers`. */
  bundles: BundleSummary[];
  cases: CaseScore[];
  totals: { withSkill: ArmTally; noSkill: ArmTally };
  triggers: TriggerSummary;
  reportedCostUsd: number;
  /**
   * The round ran `--arms with-skill`: its behaviour cases ran no no-skill turn, so `noSkill` is empty and
   * `noSkillAtLeastWithSkill` is not drawn, and the rendering leaves both out. Absent ⇒ both arms ran.
   */
  withSkillOnly?: true;
}

const empty = (): ArmTally => ({ pass: 0, fail: 0, invalid: 0, error: 0, notRun: 0, rate: null });
const withRate = (t: ArmTally): ArmTally => ({ ...t, rate: t.pass + t.fail === 0 ? null : t.pass / (t.pass + t.fail) });
const add = (a: ArmTally, b: ArmTally): ArmTally => withRate({ pass: a.pass + b.pass, fail: a.fail + b.fail, invalid: a.invalid + b.invalid, error: a.error + b.error, notRun: a.notRun + b.notRun, rate: null });
const armKey = (arm: Arm) => (arm === 'with-skill' ? 'withSkill' : 'noSkill');

export function summariseRound(
  cases: readonly SkillEvalCase[],
  records: readonly SkillEvalRunRecord[],
  notRun: ReadonlyArray<{ case: SkillEvalCase; arm: Arm }>,
  set: ArmSet = 'both',
): RoundSummary {
  const byCase = new Map<string, CaseScore>();
  for (const c of cases) if (c.shouldTrigger === undefined) byCase.set(c.key, { key: c.key, bundle: c.bundle, withSkill: empty(), noSkill: empty(), withSkillMissing: [], withSkillForbidden: [], withSkillUnmetAny: [] });
  const byTrigger = new Map<string, TriggerCaseScore>();
  for (const c of cases) if (c.shouldTrigger !== undefined) byTrigger.set(c.key, { key: c.key, bundle: c.bundle, shouldTrigger: c.shouldTrigger, tally: empty(), loadedBySkillTool: 0, loadedByReadOnly: 0, othersLoaded: {} });
  let cost = 0;
  for (const r of records) {
    const t = byTrigger.get(r.key);
    if (t) {
      if (r.reportedCostUsd !== undefined) cost += r.reportedCostUsd;
      t.tally[r.verdict] += 1;
      if (r.verdict === 'pass' || r.verdict === 'fail') {
        const by = r.trigger?.loadedBy ?? [];
        if (by.includes('skill-tool')) t.loadedBySkillTool += 1;
        else if (by.includes('read')) t.loadedByReadOnly += 1;
        for (const b of r.trigger?.othersLoaded ?? []) t.othersLoaded[b] = (t.othersLoaded[b] ?? 0) + 1;
      }
      continue;
    }
    const s = byCase.get(r.key);
    if (!s) continue;
    s[armKey(r.arm)][r.verdict] += 1;
    if (r.reportedCostUsd !== undefined) cost += r.reportedCostUsd;
    if (r.arm === 'with-skill' && r.verdict === 'fail') {
      for (const t of r.missing) if (!s.withSkillMissing.includes(t)) s.withSkillMissing.push(t);
      for (const t of r.forbidden) if (!s.withSkillForbidden.includes(t)) s.withSkillForbidden.push(t);
      for (const g of r.unmetAny ?? []) if (!s.withSkillUnmetAny.some((x) => JSON.stringify(x) === JSON.stringify(g))) s.withSkillUnmetAny.push(g);
      for (const t of r.forbiddenInCode ?? []) if (!s.withSkillForbiddenInCode?.includes(t)) (s.withSkillForbiddenInCode ??= []).push(t);
    }
  }
  for (const j of notRun) {
    const s = byCase.get(j.case.key);
    if (s) s[armKey(j.arm)].notRun += 1;
    const t = byTrigger.get(j.case.key);
    if (t) t.tally.notRun += 1;
  }
  const scores = [...byCase.values()].map((s) => ({ ...s, withSkill: withRate(s.withSkill), noSkill: withRate(s.noSkill) }));

  const bundleNames = [...new Set(scores.map((s) => s.bundle))].sort();
  const bundles = bundleNames.map((bundle): BundleSummary => {
    const mine = scores.filter((s) => s.bundle === bundle);
    return {
      bundle,
      cases: mine.length,
      withSkill: mine.reduce((t, s) => add(t, s.withSkill), empty()),
      noSkill: mine.reduce((t, s) => add(t, s.noSkill), empty()),
      withSkillFailures: mine.filter((s) => s.withSkill.fail > 0).map((s) => s.key),
      noSkillAtLeastWithSkill: set === 'with-skill' ? [] : mine.filter((s) => s.withSkill.rate !== null && s.noSkill.rate !== null && s.noSkill.rate >= s.withSkill.rate).map((s) => s.key),
    };
  });
  return {
    bundles,
    cases: scores,
    totals: { withSkill: bundles.reduce((t, b) => add(t, b.withSkill), empty()), noSkill: bundles.reduce((t, b) => add(t, b.noSkill), empty()) },
    triggers: summariseTriggers([...byTrigger.values()].map((t) => ({ ...t, tally: withRate(t.tally) }))),
    reportedCostUsd: Math.round(cost * 100) / 100,
    ...(set === 'with-skill' ? { withSkillOnly: true as const } : {}),
  };
}

function summariseTriggers(scores: TriggerCaseScore[]): TriggerSummary {
  const failed = (t: TriggerCaseScore) => t.tally.fail > 0;
  const bundles = [...new Set(scores.map((s) => s.bundle))].sort().map((bundle): TriggerBundleSummary => {
    const mine = scores.filter((s) => s.bundle === bundle);
    const pos = mine.filter((s) => s.shouldTrigger);
    const neg = mine.filter((s) => !s.shouldTrigger);
    return {
      bundle,
      cases: mine.length,
      shouldTrigger: pos.reduce((t, s) => add(t, s.tally), empty()),
      shouldNotTrigger: neg.reduce((t, s) => add(t, s.tally), empty()),
      missedLoads: pos.filter(failed).map((s) => s.key),
      falseLoads: neg.filter(failed).map((s) => s.key),
    };
  });
  return {
    bundles,
    cases: scores,
    totals: { shouldTrigger: bundles.reduce((t, b) => add(t, b.shouldTrigger), empty()), shouldNotTrigger: bundles.reduce((t, b) => add(t, b.shouldNotTrigger), empty()) },
  };
}

const pct = (t: ArmTally) => (t.rate === null ? 'not measured' : `${t.pass}/${t.pass + t.fail} (${Math.round(t.rate * 100)}%)`);
const outOf = (t: ArmTally) => [t.invalid ? `${t.invalid} invalid` : '', t.error ? `${t.error} error` : '', t.notRun ? `${t.notRun} not run` : ''].filter(Boolean).join(', ') || '0';
/**
 * A token as a table cell. `forGitHub` spells the angle brackets out
 * (`(lt)` / `(gt)`): GitHub's body sanitizer eats a short tag-shaped fragment
 * even inside backticks, so a token like a JSX element name would vanish.
 */
const cell = (s: string, forGitHub: boolean) => {
  const t = s.replace(/`/g, "'").replace(/\|/g, '\\|');
  return '`' + (forGitHub ? t.replace(/</g, '(lt)').replace(/>/g, '(gt)') : t) + '`';
};

/**
 * The round's summary as Markdown: the per-bundle table and every case's scores on both arms, then the trigger
 * section. A round of trigger cases alone (`--triggers-only`) renders the trigger section only. A round run with
 * `--arms with-skill` renders the with-skill columns alone, under a line saying no no-skill turn ran.
 */
export function renderSummaryMarkdown(s: RoundSummary, head: { title: string; lines: string[]; stopped?: RoundStop }, opts: { forGitHub?: boolean } = {}): string {
  const code = (t: string) => cell(t, opts.forGitHub === true);
  const out: string[] = [`# ${head.title}`, '', ...head.lines.map((l) => `- ${l}`)];
  if (head.stopped) out.push(`- **Stopped** after ${head.stopped.afterRuns} turns: ${head.stopped.reason}`);
  const tr = s.triggers;
  if (s.cases.length || !tr.cases.length) {
    // `--arms with-skill`: no no-skill turn ran, so every column that reads the no-skill arm is left out, not printed empty.
    const one = s.withSkillOnly === true;
    const row = (cells: Array<[string, boolean]>) => `| ${cells.filter(([, both]) => !one || !both).map(([c]) => c).join(' | ')} |`;
    out.push(
      '',
      '## Per bundle',
      '',
      ...(one ? ['With-skill arm only (`--arms with-skill`): no no-skill turn ran, so no column compares the arms and no lift is drawn. Compare these rates with another round\'s with-skill rates only.', ''] : []),
      row([['bundle', false], ['cases', false], ['with-skill pass', false], ['no-skill pass', true], ['with-skill failing cases', false], ['no-skill ≥ with-skill', true], [one ? 'out of the denominator' : 'out of the denominator (with / no)', false]]),
      row([[':--', false], ['--:', false], ['--:', false], ['--:', true], ['--:', false], ['--:', true], [':--', false]]),
    );
    const outOfBoth = (w: ArmTally, n: ArmTally) => (one ? outOf(w) : `${outOf(w)} / ${outOf(n)}`);
    for (const b of s.bundles) {
      out.push(row([[b.bundle, false], [String(b.cases), false], [pct(b.withSkill), false], [pct(b.noSkill), true], [String(b.withSkillFailures.length), false], [String(b.noSkillAtLeastWithSkill.length), true], [outOfBoth(b.withSkill, b.noSkill), false]]));
    }
    out.push(row([['**all**', false], [String(s.cases.length), false], [pct(s.totals.withSkill), false], [pct(s.totals.noSkill), true], [String(s.bundles.reduce((n, b) => n + b.withSkillFailures.length, 0)), false], [String(s.bundles.reduce((n, b) => n + b.noSkillAtLeastWithSkill.length, 0)), true], [outOfBoth(s.totals.withSkill, s.totals.noSkill), false]]));
    out.push('', '## Per case', '', row([['case', false], ['with-skill', false], ['no-skill', true], ['with-skill missed', false], ['with-skill carried forbidden', false]]), row([[':--', false], ['--:', false], ['--:', true], [':--', false], [':--', false]]));
    for (const c of s.cases) {
      // An unmet any-of group is named whole, after the all-of tokens, each token a code span as theirs are: (none of: `a` / `b`).
      const missed = [...c.withSkillMissing.map(code), ...c.withSkillUnmetAny.map((g) => `(none of: ${g.map(code).join(' / ')})`)];
      // An in-code token is named after the whole-answer ones, with its scope: (in code: `a`).
      const carried = [...c.withSkillForbidden.map(code), ...(c.withSkillForbiddenInCode ?? []).map((t) => `(in code: ${code(t)})`)];
      out.push(row([[c.key, false], [pct(c.withSkill), false], [pct(c.noSkill), true], [missed.join(' '), false], [carried.join(' '), false]]));
    }
  }
  if (tr.cases.length) {
    out.push(
      '',
      '## Trigger cases',
      '',
      'With-skill arm only. A turn loaded the bundle when it launched it with the `Skill` tool or read a file under it; the case passes when that matches `should_trigger`. Other bundles loaded: the turns that loaded another bundle of the catalog instead or as well, never counted as the case\'s own.',
      '',
      '| bundle | cases | loaded when it should | left alone when it should not load | missed loads | false loads | out of the denominator |',
      '|:--|--:|--:|--:|--:|--:|:--|',
    );
    for (const b of tr.bundles) {
      out.push(`| ${b.bundle} | ${b.cases} | ${pct(b.shouldTrigger)} | ${pct(b.shouldNotTrigger)} | ${b.missedLoads.length} | ${b.falseLoads.length} | ${outOf(add(b.shouldTrigger, b.shouldNotTrigger))} |`);
    }
    out.push(`| **all** | ${tr.cases.length} | ${pct(tr.totals.shouldTrigger)} | ${pct(tr.totals.shouldNotTrigger)} | ${tr.bundles.reduce((n, b) => n + b.missedLoads.length, 0)} | ${tr.bundles.reduce((n, b) => n + b.falseLoads.length, 0)} | ${outOf(add(tr.totals.shouldTrigger, tr.totals.shouldNotTrigger))} |`);
    out.push('', '| trigger case | should load | as it should | loaded by Skill / by reading only | other bundles loaded |', '|:--|:--|--:|:--|:--|');
    for (const t of tr.cases) out.push(`| ${t.key} | ${t.shouldTrigger ? 'yes' : 'no'} | ${pct(t.tally)} | ${t.loadedBySkillTool} / ${t.loadedByReadOnly} | ${Object.entries(t.othersLoaded).map(([b, n]) => `${b} ×${n}`).join(', ')} |`);
  }
  return out.join('\n') + '\n';
}
