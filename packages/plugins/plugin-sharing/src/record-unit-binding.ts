// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0172 D2] When a server binds the hooks of `record-unit-hooks.ts`: before its seeds
 * write a record, once more when its start has registered every object, and again whenever
 * the registry may have changed which objects have a field a rule can name.
 *
 * ## What tells of a change
 *
 * The two signals `metadata-change-invalidation.ts` of `@objectstack/plugin-security`
 * names, for its reason: both come after the registry has the new definition. A save or a
 * publish of one item reaches `protocol.onMetadataMutation`, a peer's included; a reloaded
 * artifact and an installed package announce `metadata:reloaded`.
 *
 * ⛔ Every saved item is heard, whatever its type: an extension gives an object a field
 * under a type of its own, and an object that moves to another datasource can no longer be
 * served. A list of the types that matter would miss the next one, and nothing else would
 * tell: the row of the rule's pass carries the right version. Where the answer is the same,
 * the hooks bound before stay.
 *
 * ## What a change leaves to do
 *
 * A record saved between the change and the binding was judged by the hooks bound before,
 * or by none. So where an object gains a field that counts, its rules of this kind are owed
 * a whole pass. Where it loses one, the rules that name it are refused from then on, and
 * the upkeep removes their rows. It is asked to look at once, and looks again every few
 * minutes in any case.
 */

import type { OptionalSharingLogger } from './logger-shapes.js';
import { bindRecordUnitHooks, boundRecordUnits } from './record-unit-hooks.js';
import type { RecordUnitObject } from './record-unit-object.js';
import type { SharingRuleService } from './sharing-rule-service.js';

export interface RecordUnitBindingDeps {
  readonly engine: Parameters<typeof bindRecordUnitHooks>[0];
  readonly rules: Pick<SharingRuleService, 'recordUnitWrites' | 'accessReadsOf' | 'oweRecordUnitRules'>;
  /** One look of the upkeep that begins after the call (`unit-row-upgrade.ts`). */
  readonly look: () => Promise<unknown>;
  readonly logger?: OptionalSharingLogger;
}

/** The part of a mutation's announcement that is read here. */
interface MetadataMutation { readonly state?: string }

/** Has `now` a field that counts and that `before` had not? */
const gained = (before: RecordUnitObject | undefined, now: RecordUnitObject): boolean =>
  before === undefined || now.fields.some((field) => !before.fields.includes(field));

export class RecordUnitBinding {
  constructor(private readonly deps: RecordUnitBindingDeps) {}

  /** Bind on the objects as the registry has them now. For the start, whose own passes follow. */
  bind(): void {
    bindRecordUnitHooks(this.deps.engine, this.deps.rules, this.deps.logger);
  }

  /** The registry may have changed: bind again, and see to the records saved in between. Never throws. */
  async refresh(): Promise<void> {
    const { engine, rules, look, logger } = this.deps;
    const late = (error: unknown): void => logger?.warn?.(
      '[sharing-rule] the sharing rules that take a business unit from a field of the record could not follow a change of the '
        + 'metadata at once; the next run of the upkeep, or the next start, puts their rows right',
      { error: (error as Error)?.message },
    );
    try {
      const before = boundRecordUnits(engine);
      this.bind();
      const now = boundRecordUnits(engine);
      if (now === before) return;
      for (const [object, fields] of now) if (gained(before.get(object), fields)) await rules.oweRecordUnitRules(object);
      // ⛔ Not waited for: a whole pass may take minutes, and whoever changed the metadata waits here.
      void look().catch(late);
    } catch (error) {
      late(error);
    }
  }
}

/** Hear of every saved or published item, but for a draft, which changes no registry; returns how to stop, where there is one. */
export function followMutations(protocol: unknown, changed: () => void): (() => void) | undefined {
  const source = protocol as { onMetadataMutation?(listener: (event: MetadataMutation) => void): unknown } | null | undefined;
  if (typeof source?.onMetadataMutation !== 'function') return undefined;
  const stop = source.onMetadataMutation((event) => {
    if (event?.state !== 'draft') changed();
  });
  return typeof stop === 'function' ? stop as () => void : undefined;
}
