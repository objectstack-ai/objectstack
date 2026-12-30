// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A grant in the name of a declared rule is written only while the rule is
 * served as the pass that writes it read it.
 *
 * A pass reads the rule once and then writes for as long as it matches records,
 * so a rule that stops, or changes, meanwhile would be shared on by a pass that
 * does not know it. Who withdraws the grants of such a rule first says here what
 * it stands for now ({@link DeclaredRuleGate.turn}). From then on a write in
 * another version is refused with {@link DeclaredRuleOvertaken}, and the one or
 * two writes under way are waited for. What is withdrawn after that stays so.
 *
 * It holds the passes of this process, and grants that name people: the pages of
 * a rule that names a unit are ordered by the lock on the rule's row
 * (`unit-rule-pass.ts`).
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { DeclaredRuleReconcileStopped } from './declared-rule-reconcile.js';

/** The declared rule is no longer served as this pass read it: the pass goes on with a reading made now (`rule-pass-second-reading.ts`). */
export class DeclaredRuleOvertaken extends DeclaredRuleReconcileStopped {
  constructor(rule: string) {
    super(`[sharing-rule] declared sharing rule '${rule}' stopped or changed while its grants were being written`);
    this.name = 'DeclaredRuleOvertaken';
  }
}

interface Turn {
  /** `null`: it is served to nobody. */
  readonly version: string | null;
}

export class DeclaredRuleGate {
  private readonly turns = new Map<string, Turn>();
  private readonly writes = new Map<string, Set<Promise<void>>>();
  /** The writes a caller is inside of: a hook of one that turns a rule must not wait for it. */
  private readonly inside = new AsyncLocalStorage<ReadonlySet<Promise<void>>>();

  /**
   * `rule` now stands for `version`: refuse every other from here on. Answers the wait for the
   * writes under way. One that the caller runs inside of is left out: its pass reads the rule
   * again and withdraws it.
   */
  turn(rule: string, version: string | null): () => Promise<void> {
    this.turns.set(rule, { version });
    const own = this.inside.getStore();
    const underWay = [...(this.writes.get(rule) ?? [])].filter((write) => !own?.has(write));
    return async () => { await Promise.all(underWay); };
  }

  /**
   * Run `write`, one grant of `rule` in `version`. Where the last turn says another version,
   * `served` is asked, since a rule may have come back before its turn is told.
   */
  async write<T>(rule: string, version: string, served: () => Promise<boolean>, write: () => Promise<T>): Promise<T> {
    let ended!: () => void;
    const open = new Promise<void>((resolve) => { ended = resolve; });
    const underWay: Set<Promise<void>> = this.writes.get(rule) ?? new Set<Promise<void>>();
    // ⛔ Before the turn is read: whoever turns the rule after that reading waits for this write.
    underWay.add(open);
    this.writes.set(rule, underWay);
    try {
      for (let turn = this.turns.get(rule); turn && turn.version !== version; turn = this.turns.get(rule)) {
        if (!(await served())) throw new DeclaredRuleOvertaken(rule);
        // Only the turn that was asked about: one made meanwhile is asked about in its own right.
        if (this.turns.get(rule) === turn) this.turns.delete(rule);
      }
      return await this.inside.run(new Set([...(this.inside.getStore() ?? []), open]), write);
    } finally {
      ended();
      underWay.delete(open);
      if (underWay.size === 0) this.writes.delete(rule);
    }
  }
}
