// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `os migrate meta --write` — which of the planner's write units stand on their
 * own, and which must be written together or not at all.
 *
 * ## Why the planner's own grouping is not enough
 *
 * `planAuthoredSourceWrite` joins two applied entries into one unit (a
 * "component") when they share an edit, and writes a unit whole or not at all.
 * That catches the entries a conversion reports at one site. It cannot see a
 * conversion that reports ONE move at several unrelated sites: a trigger at one
 * site (a key the conversion deletes) and its effects at others (keys it adds
 * elsewhere because of it). The effects only happen while the trigger is
 * there. Write the trigger's removal while an effect site cannot be written —
 * a value built by a helper the walk cannot follow — and the written sources
 * no longer carry what made the chain produce that effect: the re-run over
 * them does not report it, the write does not match its own report, and the
 * command used to restore every file, the independent edits with them.
 *
 * ## The answer is the chain's, asked before anything is written
 *
 * Nothing here knows any conversion by name. Whether two units depend on each
 * other is read from the chain itself: the stack the written sources WOULD
 * load is the stack the chain started from with the written units' changes
 * applied (the planner only writes a change it proved is that literal's own),
 * so the post-write re-check can be run in memory, per unit, before a byte is
 * written. A write is consistent when the re-run over that stack applies
 * exactly the entries the plan leaves by hand.
 *
 * When the whole plan is consistent (the common case: one in-memory re-run),
 * nothing is held. When it is not, each written unit of a conversion named in
 * the disagreement is written ALONE, beside the plan's other units and with
 * that conversion's other units left, and the entries the re-run then no
 * longer reports (or reports again) are the ones that unit cannot be written
 * without. Units joined that way form a pair (a trigger and its effects,
 * whatever their number); a pair one of whose units the planner refused is
 * held whole — its written units are left too, and named together — and every
 * other unit stays written.
 *
 * The command still re-runs the chain over the sources it wrote (the real
 * load, not this model), and puts back only the units that disagree.
 */

import type { MigrationApplication } from '@objectstack/spec/migrations';
import type { Segment, StackChange } from './authored-source-codemod.js';

/** What the planner knows about its units, and the chain to ask about them. */
export interface WriteUnitModel {
  /** Every applied entry the plan reports, in chain order (the declared range included). */
  readonly applied: readonly MigrationApplication[];
  /** The unit an entry belongs to. */
  readonly componentOf: (entry: number) => number;
  /** For each entry, the indices of the changes it explains (empty: unattributed, never written). */
  readonly entryChanges: readonly (readonly number[])[];
  /** The structural changes from the stack the chain started from to the one it produced. */
  readonly changes: readonly StackChange[];
  /** The unit each change is written with, or `-1` for a change no entry explains (never written). */
  readonly changeComponent: readonly number[];
  /** The stack the chain started from. */
  readonly normalized: Record<string, unknown>;
  /** Entries the chain never reports (the declared range): written like the others, never compared. */
  readonly uncompared: ReadonlySet<number>;
  /** The chain, re-run over a stack. */
  readonly rerun: (stack: Record<string, unknown>) => readonly MigrationApplication[];
}

/** A set of units written together or not at all, held because one of them cannot be written. */
export interface HeldPair {
  /** Every unit of the pair, in first-entry order. */
  readonly components: readonly number[];
  /** The units of the pair the planner refused: what holds the rest. */
  readonly blockers: readonly number[];
}

/** How the re-run over a predicted stack disagrees with the plan's report. */
interface Disagreement {
  /** Entry keys the re-run reports that the plan said were written. */
  readonly stillApplied: readonly string[];
  /** Entry keys the plan left by hand that the re-run no longer reports. */
  readonly vanished: readonly string[];
}

/** An entry's key, as the command's re-check spells it. */
export function entryKey(a: MigrationApplication): string {
  return `${a.path} (${a.conversionId})`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `root` with `edit` applied at `path`, copying only the containers on the way. */
function editAt(root: unknown, path: readonly Segment[], edit: (node: unknown) => unknown, depth = 0): unknown {
  if (depth === path.length) return edit(root);
  const seg = path[depth]!;
  if (Array.isArray(root) && typeof seg === 'number') {
    const copy = [...root];
    copy[seg] = editAt(root[seg], path, edit, depth + 1);
    return copy;
  }
  if (isPlainObject(root) && typeof seg === 'string') {
    return { ...root, [seg]: editAt(root[seg], path, edit, depth + 1) };
  }
  return root;
}

/**
 * The stack the chain started from with `changes` applied. The diff that made
 * them never nests one change inside another, save that an array's elements may
 * change beside elements appended to it, and neither moves the other: each is
 * applied at its own path, in any order.
 */
function applyChanges(stack: Record<string, unknown>, changes: readonly StackChange[]): Record<string, unknown> {
  let out: unknown = stack;
  for (const c of changes) {
    switch (c.op) {
      case 'set':
      case 'add':
        out = editAt(out, c.path, () => c.after);
        break;
      case 'delete': {
        const key = String(c.path[c.path.length - 1]);
        out = editAt(out, c.path.slice(0, -1), (node) => {
          if (!isPlainObject(node)) return node;
          const rest = { ...node };
          delete rest[key];
          return rest;
        });
        break;
      }
      case 'append':
        out = editAt(out, c.path, (node) => (Array.isArray(node) ? [...node, ...c.elements] : node));
        break;
      case 'remove': {
        const dropped = new Set(c.indices);
        out = editAt(out, c.path, () => c.before.filter((_, i) => !dropped.has(i)));
        break;
      }
    }
  }
  return out as Record<string, unknown>;
}

class Oracle {
  private readonly keyEntries = new Map<string, number[]>();

  constructor(private readonly m: WriteUnitModel) {
    m.applied.forEach((a, i) => {
      const k = entryKey(a);
      this.keyEntries.set(k, [...(this.keyEntries.get(k) ?? []), i]);
    });
  }

  /** The units an entry key names. */
  componentsOfKey(key: string): number[] {
    return [...new Set((this.keyEntries.get(key) ?? []).map((i) => this.m.componentOf(i)))];
  }

  conversionsOf(component: number): Set<string> {
    const out = new Set<string>();
    this.m.applied.forEach((a, i) => {
      if (!this.m.uncompared.has(i) && this.m.componentOf(i) === component) out.add(a.conversionId);
    });
    return out;
  }

  /** The re-run over the stack the written units would load, held to what the plan leaves by hand. */
  disagreement(written: ReadonlySet<number>): Disagreement {
    const { applied, componentOf, entryChanges, changes, changeComponent, normalized, uncompared } = this.m;
    const predicted = applyChanges(normalized, changes.filter((_, ci) => written.has(changeComponent[ci]!)));
    const rerun = this.m.rerun(predicted);
    const expected = new Map<string, number>();
    applied.forEach((a, i) => {
      if (uncompared.has(i)) return;
      if (written.has(componentOf(i)) && entryChanges[i]!.length > 0) return;
      expected.set(entryKey(a), (expected.get(entryKey(a)) ?? 0) + 1);
    });
    const stillApplied: string[] = [];
    for (const a of rerun) {
      const k = entryKey(a);
      const n = expected.get(k) ?? 0;
      if (n > 0) expected.set(k, n - 1);
      else stillApplied.push(k);
    }
    const vanished = [...expected].flatMap(([k, n]) => Array.from({ length: n }, () => k));
    return { stillApplied, vanished };
  }
}

/** The keys of `d` that are not in `base`, counted as a multiset. */
function beyond(d: Disagreement, base: Disagreement): string[] {
  const left = new Map<string, number>();
  for (const k of [...base.stillApplied, ...base.vanished]) left.set(k, (left.get(k) ?? 0) + 1);
  const out: string[] = [];
  for (const k of [...d.stillApplied, ...d.vanished]) {
    const n = left.get(k) ?? 0;
    if (n > 0) left.set(k, n - 1);
    else out.push(k);
  }
  return out;
}

/**
 * The pairs to hold so that what stays written matches the plan's report.
 * `written` is every unit the plan would write; `refused` every unit it
 * refused. Returns no pair when the plan is consistent as it stands, when the
 * chain cannot be asked (it threw), or when the disagreement names no written
 * unit — the command's own re-check over the written sources judges those.
 */
export function heldPairs(model: WriteUnitModel, written: ReadonlySet<number>, refused: ReadonlySet<number>): HeldPair[] {
  const oracle = new Oracle(model);
  try {
    const whole = oracle.disagreement(written);
    if (whole.stillApplied.length === 0 && whole.vanished.length === 0) return [];

    // The conversions the disagreement names, and the written units of theirs.
    const conversions = new Set(
      [...whole.stillApplied, ...whole.vanished].flatMap((k) => oracle.componentsOfKey(k)).flatMap((c) => [...oracle.conversionsOf(c)]),
    );
    const candidates = [...written].filter((c) => [...oracle.conversionsOf(c)].some((id) => conversions.has(id)));
    if (candidates.length === 0) return [];

    // Each candidate written alone beside the rest of the plan: what it cannot be written without.
    const base = new Set([...written].filter((c) => !candidates.includes(c)));
    const baseline = oracle.disagreement(base);
    const parent = new Map<number, number>();
    const find = (c: number): number => {
      const p = parent.get(c) ?? c;
      if (p === c) return c;
      const root = find(p);
      parent.set(c, root);
      return root;
    };
    const union = (a: number, b: number) => { parent.set(find(a), find(b)); };
    for (const c of candidates) {
      const alone = oracle.disagreement(new Set([...base, c]));
      for (const k of beyond(alone, baseline)) {
        for (const d of oracle.componentsOfKey(k)) if (d !== c && (written.has(d) || refused.has(d))) union(c, d);
      }
    }

    const groups = new Map<number, number[]>();
    for (const c of [...candidates, ...refused]) {
      const root = find(c);
      groups.set(root, [...(groups.get(root) ?? []), c]);
    }
    const order = (c: number) => model.applied.findIndex((_, i) => model.componentOf(i) === c);
    const pairs: HeldPair[] = [];
    for (const members of groups.values()) {
      const blockers = members.filter((c) => refused.has(c));
      if (blockers.length === 0 || !members.some((c) => written.has(c))) continue;
      pairs.push({
        components: [...new Set(members)].sort((a, b) => order(a) - order(b)),
        blockers: [...new Set(blockers)].sort((a, b) => order(a) - order(b)),
      });
    }
    return pairs.sort((a, b) => order(a.components[0]!) - order(b.components[0]!));
  } catch {
    // The chain threw over a predicted stack: no answer here, and the command's
    // re-check over the written sources still judges the write.
    return [];
  }
}
