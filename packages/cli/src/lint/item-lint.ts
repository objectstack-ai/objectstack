// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#34777] `os lint --item <file> --type <type>` — the author-time rules that
 * can judge ONE metadata item without the rest of its stack, and the names of
 * the ones that cannot.
 *
 * ## Who this is for
 *
 * A developer or an AI client that authors metadata item by item from the
 * command line (`os meta register --data <file>`), against a runtime, with no
 * project on disk. `os lint` judges a whole stack; such a client has one JSON
 * body and nothing to hand it. This mode places the body alone in a stack of
 * its own and runs the shared rule table over it.
 *
 * ## How a rule is classified — measured, per run, from what the rule reads
 *
 * Every entry of the shared author-time rule table (`authoringRulesFor('lint')`,
 * the table `os lint`, `os build` and `os validate` run) is a function of the
 * stack it is handed. Each is run on the one-item stack through a recorder
 * (`recordStackReads`, `@objectstack/lint`) that says which top-level keys it
 * read, and whether it read them to judge each entry by itself (a WALK) or in
 * any other way (it may RESOLVE against them; an enumeration of the stack is
 * such a read of every key). A rule says that a read is a walk at the read
 * itself, so there is no list of rules here or there, and a read that says
 * nothing counts as a resolution. The engine filter judge the table is handed
 * (`judgeFilter`, built from the stack's objects) counts as a resolution
 * against `objects` when the entry calls it. Then:
 *
 *  - it never read the item's own collection ⇒ it does not judge this type, and
 *    is neither run nor named;
 *  - it resolves against another key ⇒ NOT JUDGED: its verdict on this item
 *    depends on metadata this run does not have, so its findings are dropped
 *    and it is named, with the keys it read;
 *  - it may resolve against the item's own collection ⇒ it is run once more with
 *    other items beside this one ({@link siblingsOf}); a verdict on the item that
 *    moves depends on them, and it is NOT JUDGED;
 *  - otherwise ⇒ JUDGED: its findings are reported as `os lint` would.
 *
 * ## A body no stack holds in that place
 *
 * The metadata door takes a `view` in more shapes than a stack's `views` does: a
 * standalone ViewItem record and a flattened list overlay are items there, and
 * a stack holds the same list view inside a container. The item is judged under
 * `views` all the same, the place the publish gate puts a written view, and once
 * more in the container a stack would hold it in ({@link stackFormOf}). An entry
 * that does not say the same of both is speaking of the place, or cannot read
 * the shape, and it is NOT JUDGED, with `placement: true`. The same goes for
 * what it reads: a lookup it makes for either form counts.
 *
 * ## Part by part
 *
 * An entry that is itself a registry (`AuthoringRule.members`: the
 * reference-integrity suite) is classified member by member, and an entry whose
 * whole run cannot judge the item is asked for the passes it also runs by
 * themselves (`AuthoringRule.passes`: what the publish gate runs on one written
 * item). A part that judged the item reports its findings and is listed in
 * `judgedParts`; the entry stays in `notJudged` for the rest.
 *
 * ## What the measurement cannot see, stated
 *
 *  - It is of the code path the entry took on THIS item. A part that would read
 *    another collection for some other item is judged here if it did not.
 *  - It trusts the rule on what it calls a walk. `item-lint.test.ts` plants faults
 *    through a small app and holds every finding here to one the whole app has.
 *  - It is conservative the other way: an entry that builds its index of the
 *    objects before it looks at the item is named as not judged, although some of
 *    its checks need no index.
 *
 * ## `os lint`'s own rubric
 *
 * The hand-written checks `lintConfig` runs beside the table are not entries
 * of it, so they are classified here from their code: the per-entry naming,
 * label and structure checks (`entryConventionIssues`) read each entry alone
 * and run on an item that is a stack entry; the families below read the package or the whole stack and are
 * named as not run. The package-manifest checks (the `engines` range, the
 * dependency ranges), the hook-lowering check (it reads inline functions, which
 * a JSON body cannot carry) and the package docs (files beside a config) have
 * nothing to judge on one item and are neither run nor named.
 */

import { isViewContainerShaped, normalizeStackInput, type ConversionNotice } from '@objectstack/spec';
import { SINGULAR_TO_PLURAL, pluralToSingular, singularToPlural } from '@objectstack/spec/shared';
import {
  authoringRulesFor,
  EVERY_STACK_KEY,
  recordStackReads,
  type AuthoringFinding,
  type AuthoringRuleContext,
  type AuthoringRulePart,
} from '@objectstack/lint';
import { lowerCallables } from '../utils/lower-callables.js';
import { stackFilterJudge } from '../utils/authoring-filter-judge.js';
import { engineSummaryReadRefusal } from '../utils/authoring-summary-judge.js';

type AnyRec = Record<string, unknown>;

/** The key a read of every stack key is recorded under (an enumeration of the stack). */
export const EVERY_KEY = EVERY_STACK_KEY;

/** What an entry or a part of one needs that this run does not have. */
export interface ItemNeeds {
  /**
   * The item's own stack key and the keys its verdict may depend on, sorted;
   * {@link EVERY_KEY} for an enumeration.
   */
  reads: string[];
  /** Set where the verdict on the item moves with the other items of its type. */
  otherItems?: true;
  /**
   * Set where the verdict on the item is not the one its stack form gets
   * ({@link stackFormOf}): the entry judges where the item stands.
   */
  placement?: true;
}

/** One rule-table entry this run could not judge the item with, and what it needs. */
export interface ItemRuleNotJudged extends ItemNeeds {
  /** The table entry's name — the id `authoring-rules.ts` registers it under. */
  rule: string;
  /** For an entry judged member by member: the members that could not judge the item. */
  parts?: Array<{ part: string } & ItemNeeds>;
}

/** A part of a {@link ItemRuleNotJudged} entry that did judge the item alone. */
export interface ItemRulePartJudged {
  rule: string;
  part: string;
}

/** One `os lint` rubric family this mode does not run, and why. */
export interface ItemFamilyNotRun {
  family: string;
  reason: string;
}

export interface ItemLintResult {
  /** The canonical singular type the item was judged as. */
  type: string;
  /** The stack key the item was placed under. */
  stackKey: string;
  /** Findings of the rule-table entries and parts that judged the item alone, in table order. */
  findings: AuthoringFinding[];
  /** The rule-table entries that judged the item alone, in table order. */
  judged: string[];
  /** The parts that judged the item alone, of entries in `notJudged`, in table order. */
  judgedParts: ItemRulePartJudged[];
  /** The rule-table entries whose verdict needs more than the item, in table order. */
  notJudged: ItemRuleNotJudged[];
  /**
   * Whether `os lint`'s per-entry conventions apply to the item. They read a
   * stack entry (a snake_case name, the label at a container's list), so not to
   * a body a stack holds in another form; they are in `familiesNotRun` then.
   */
  conventionsApply: boolean;
  /** `os lint`'s own rubric families this mode does not run. */
  familiesNotRun: ItemFamilyNotRun[];
  /** The one-item stack as normalized (ADR-0087 D2 conversions applied). */
  stack: AnyRec;
  /** The ADR-0087 D2 conversions the normalization applied to the item. */
  conversions: ConversionNotice[];
}

/**
 * The types this mode accepts: every stack collection the spec declares
 * (`SINGULAR_TO_PLURAL`, the `defineStack()` collection map), sorted. A type
 * outside it has no place in a stack, so no rule can read it.
 */
export function itemLintTypes(): string[] {
  return Object.keys(SINGULAR_TO_PLURAL).sort();
}

/**
 * The canonical singular type and its stack key for a `--type` argument (a
 * singular, or the collection's plural spelling), or a refusal naming the
 * accepted types.
 */
export function resolveItemType(
  raw: string,
): { ok: true; type: string; stackKey: string } | { ok: false; message: string } {
  const value = raw.trim();
  const singular = pluralToSingular(value);
  const type = singularToPlural(value) !== value ? value : singular !== value ? singular : undefined;
  if (type === undefined) {
    return {
      ok: false,
      message:
        `'${raw}' is not a metadata type --item can judge. --type takes one of: ${itemLintTypes().join(', ')}.`,
    };
  }
  return { ok: true, type, stackKey: singularToPlural(type) };
}

/** An identifier, a qualified name or a path: what a reference to another item is spelled as. */
const NAME_SHAPED = /^[A-Za-z_][\w.:-]*$/;

/**
 * Other items of the item's type, one per name the item mentions: the item
 * itself with its own name and that name swapped throughout. Each carries the
 * name (so a reference that finds nothing in a one-item stack finds something
 * here) and refers back to the item wherever the item referred to it. A rule
 * whose verdict on the item differs beside them resolves against other items.
 *
 * An item whose `name` is not a string is given a stand-in one here, so that a
 * rule which resolves the names it mentions is measured all the same.
 */
export function siblingsOf(item: AnyRec): AnyRec[] {
  const own = item.name;
  if (typeof own !== 'string') return siblingsOf({ ...item, name: 'unnamed_item' });
  // The names under each node, so that a sibling copies only the way to the two
  // names it swaps and shares the rest with the item.
  const under = new Map<object, Set<string>>();
  const collect = (value: unknown, into: Set<string>): void => {
    if (typeof value === 'string') {
      if (value === own || NAME_SHAPED.test(value)) into.add(value);
    } else if (value && typeof value === 'object') {
      const here = new Set<string>();
      for (const member of Object.values(value)) collect(member, here);
      under.set(value, here);
      for (const name of here) into.add(name);
    }
  };
  const names = new Set<string>();
  collect(item, names);
  names.delete(own);
  return [...names].map((name) => {
    const swap = (value: unknown): unknown => {
      if (value === own) return name;
      if (value === name) return own;
      const here = value && typeof value === 'object' ? under.get(value) : undefined;
      if (here && !here.has(own) && !here.has(name)) return value;
      if (Array.isArray(value)) return value.map(swap);
      if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([key, member]) => [key, swap(member)]));
      }
      return value;
    };
    return swap(item) as AnyRec;
  });
}

/**
 * The entry a stack would hold in place of an item whose shape only the
 * metadata door takes, or undefined where the item is a stack entry itself.
 *
 * `view` is the one type whose door is wider than its stack collection
 * (`ViewMetadataSchema` over `ViewSchema`; `item-lint.test.ts` holds every other
 * type to one schema for both). `isViewContainerShaped` is the classifier the
 * package assembler and the registration loop route views by.
 */
export function stackFormOf(item: AnyRec, stackKey: string): AnyRec | undefined {
  if (stackKey !== 'views' || isViewContainerShaped(item)) return undefined;
  // The binding is the container's; the name is the stored item's id, which no
  // container slot carries.
  const { name: _name, object, viewKind: _viewKind, ...body } = item;
  const { config, label } = item;
  const list = config && typeof config === 'object' && !Array.isArray(config)
    ? { ...(label === undefined ? {} : { label }), ...config }
    : body;
  return { ...(object === undefined ? {} : { object }), list };
}

/** What a finding says, without where: the two forms of one item differ in that. */
const saying = (f: AuthoringFinding): string => JSON.stringify([f.severity, f.rule, f.message, f.hint]);

/** Both runs say the same things, in whatever order. */
function sameSayings(a: readonly AuthoringFinding[], b: readonly AuthoringFinding[]): boolean {
  const said = new Set(a.map(saying));
  const other = new Set(b.map(saying));
  return said.size === other.size && [...said].every((key) => other.has(key));
}

const findingKey = (f: AuthoringFinding): string =>
  JSON.stringify([f.severity, f.rule, f.where, f.path, f.message, f.hint]);

/** The findings beside `siblings` say of the item exactly what `alone` says. */
function sameVerdictOnItem(
  alone: readonly AuthoringFinding[],
  beside: readonly AuthoringFinding[],
  item: AnyRec,
  stackKey: string,
): boolean {
  const besideKeys = new Set(beside.map(findingKey));
  if (alone.some((f) => !besideKeys.has(findingKey(f)))) return false;
  const aloneKeys = new Set(alone.map(findingKey));
  const roots = [`${stackKey}[0]`, `${stackKey}.${String(item.name)}`];
  const onItem = (path: string): boolean =>
    roots.some((root) => path === root || path.startsWith(`${root}.`) || path.startsWith(`${root}[`));
  return !beside.some((f) => onItem(f.path) && !aloneKeys.has(findingKey(f)));
}

/** How one entry, or one part of an entry, came out on the item. */
type UnitVerdict =
  | { kind: 'other-type' }
  | { kind: 'judged'; findings: readonly AuthoringFinding[] }
  | { kind: 'not-judged'; needs: ItemNeeds };

/** The `os lint` rubric families this mode does not run for `type` (see the header). */
function familiesNotRunFor(type: string, conventionsApply: boolean): ItemFamilyNotRun[] {
  const families: ItemFamilyNotRun[] = [
    {
      family: 'naming/namespace-prefix',
      reason: 'judges a name against its package manifest\'s namespace and the package\'s other declarations',
    },
    {
      family: 'i18n coverage',
      reason: 'judges labels against the stack\'s locales and translation bundles',
    },
  ];
  if (!conventionsApply) {
    families.unshift({
      family: 'per-entry conventions',
      reason: `judge the name and label of a ${type} as a stack holds it, in a container`,
    });
  }
  if (type === 'object') {
    families.push({
      family: 'data-model best practices',
      reason: 'indexes the relationship fields of every object in the stack (lintDataModel)',
    });
  }
  return families;
}

/**
 * Judge one item: place it alone under its stack key, normalize it as
 * `os lint` normalizes a config, and run each rule-table entry through the
 * recording proxy (see the header for the classification).
 */
export function judgeItemAlone(item: AnyRec, type: string, stackKey: string): ItemLintResult {
  const conversions: ConversionNotice[] = [];
  const stack = normalizeStackInput({ [stackKey]: [item] } as Record<string, unknown>, {
    onConversionNotice: (n) => conversions.push(n),
  }) as AnyRec;
  // The tiers `lintConfig` hands the table: `normalized`, and the lowered
  // view for `parsed` entries (a JSON body has no callable to lower, so this
  // is the same stack in every case a file can carry).
  const { lowered, loweredHookRefs } = lowerCallables(stack);
  const judge = stackFilterJudge(lowered as AnyRec);

  /** `tier` with other items beside the one judged, built once per tier. */
  const besideByTier = new Map<AnyRec, AnyRec>();
  const besideOf = (tier: AnyRec): AnyRec => {
    let beside = besideByTier.get(tier);
    if (!beside) {
      const items = tier[stackKey] as AnyRec[];
      beside = { ...tier, [stackKey]: [...items, ...siblingsOf(items[0])] };
      besideByTier.set(tier, beside);
    }
    return beside;
  };

  const recorded = (run: AuthoringRulePart['run'], tier: AnyRec) => {
    const reads = recordStackReads(tier);
    const ctx: AuthoringRuleContext = {
      loweredHookRefs,
      judgeFilter: ((...args: Parameters<typeof judge>) => {
        reads.resolved.add('objects');
        return judge(...args);
      }) as AuthoringRuleContext['judgeFilter'],
      summaryReadRefusal: engineSummaryReadRefusal,
    };
    return { findings: run(reads.stack, ctx), resolved: reads.resolved, walked: reads.walked };
  };

  const judgeUnit = (run: AuthoringRulePart['run'], tier: AnyRec): UnitVerdict => {
    const { findings: unitFindings, resolved, walked } = recorded(run, tier);
    if (!resolved.has(stackKey) && !walked.has(stackKey) && !resolved.has(EVERY_KEY)) return { kind: 'other-type' };
    const stackForm = stackFormOf((tier[stackKey] as AnyRec[])[0], stackKey);
    const inStack = stackForm && recorded(run, { ...tier, [stackKey]: [stackForm] });
    const lookups = new Set([...resolved, ...(inStack?.resolved ?? [])]);
    if ([...lookups].some((key) => key !== stackKey)) {
      return { kind: 'not-judged', needs: { reads: [...new Set([stackKey, ...lookups])].sort() } };
    }
    if (inStack && !sameSayings(unitFindings, inStack.findings)) {
      return { kind: 'not-judged', needs: { reads: [stackKey], placement: true } };
    }
    if (resolved.has(stackKey)) {
      const beside = besideOf(tier);
      const besideFindings = run(beside, {
        loweredHookRefs,
        judgeFilter: stackFilterJudge(beside),
        summaryReadRefusal: engineSummaryReadRefusal,
      });
      const item = (tier[stackKey] as AnyRec[])[0];
      if (!sameVerdictOnItem(unitFindings, besideFindings, item, stackKey)) {
        return { kind: 'not-judged', needs: { reads: [stackKey], otherItems: true } };
      }
    }
    return { kind: 'judged', findings: unitFindings };
  };

  const findings: AuthoringFinding[] = [];
  const judged: string[] = [];
  const judgedParts: ItemRulePartJudged[] = [];
  const notJudged: ItemRuleNotJudged[] = [];
  for (const rule of authoringRulesFor('lint')) {
    const tier = rule.input === 'normalized' ? stack : (lowered as AnyRec);
    if (rule.members) {
      const parts = rule.members.map((member) => ({ part: member.name, verdict: judgeUnit(member.run, tier) }));
      const done: string[] = [];
      const open: Array<{ part: string } & ItemNeeds> = [];
      for (const { part, verdict } of parts) {
        if (verdict.kind === 'judged') {
          done.push(part);
          findings.push(...verdict.findings);
        } else if (verdict.kind === 'not-judged') {
          open.push({ part, ...verdict.needs });
        }
      }
      if (open.length > 0) {
        judgedParts.push(...done.map((part) => ({ rule: rule.name, part })));
        notJudged.push({
          rule: rule.name,
          reads: [...new Set(open.flatMap((part) => part.reads))].sort(),
          parts: open,
        });
      } else if (done.length > 0) {
        judged.push(rule.name);
      }
      continue;
    }
    const verdict = judgeUnit(rule.run, tier);
    if (verdict.kind === 'other-type') continue;
    if (verdict.kind === 'judged') {
      judged.push(rule.name);
      findings.push(...verdict.findings);
      continue;
    }
    notJudged.push({ rule: rule.name, ...verdict.needs });
    for (const pass of rule.passes ?? []) {
      if (pass.itemTypes && !pass.itemTypes.includes(type)) continue;
      const passVerdict = judgeUnit(pass.run, tier);
      if (passVerdict.kind !== 'judged') continue;
      judgedParts.push({ rule: rule.name, part: pass.name });
      findings.push(...passVerdict.findings);
    }
  }
  const conventionsApply = stackFormOf((stack[stackKey] as AnyRec[])[0], stackKey) === undefined;
  return {
    type,
    stackKey,
    findings,
    judged,
    judgedParts,
    notJudged,
    conventionsApply,
    familiesNotRun: familiesNotRunFor(type, conventionsApply),
    stack,
    conversions,
  };
}
