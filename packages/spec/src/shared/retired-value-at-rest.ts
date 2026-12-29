// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A retired enum member that a body already at rest may still carry.
 *
 * `enumWithRetiredValues` (`./retired-key.ts`) refuses a retired member at
 * every parse. That is enough where an ADR-0087 conversion rewrites every
 * stored occurrence before the parse. Where the conversion has to leave some
 * bodies alone, because which value replaces the member is a person's choice,
 * the refusal reaches the load doors too, and one such body makes the artifact
 * door refuse the whole installed package.
 *
 * {@link retiredValueLoadedAtRest} is for that case. Every parse refuses the
 * member with its prescription, except the at-rest pass of `parseAtRest`
 * (`../automation/at-rest-tolerance.ts`), which keeps it as stored. The rule is
 * a member of `AT_REST_TOLERATED_RULES`, and joining that set needs a ruling.
 */

import { z } from 'zod';
import { reportAtRestToleratedRule, type AtRestToleratedRuleId } from '../automation/at-rest-tolerance';

/** What {@link retiredValueLoadedAtRest} is told about the member. */
export interface RetiredValueAtRest {
  /** The retired member. ⛔ Not one of the enum's own values. */
  readonly value: string;
  /** The tolerated rule it is refused under: its D3 semantic entry's id. */
  readonly ruleId: AtRestToleratedRuleId;
  /** The refusal, written to the conventions of `retiredKey`'s `guidance`. */
  readonly prescription: string;
}

/**
 * The `ZodEnum` variant {@link retiredValueLoadedAtRest} builds. A constructor,
 * not a patch on one instance, because `.describe()` and every other derived
 * schema clones through `_zod.constr`; the member travels in `def` for the same
 * reason. Hoisted and built on first use, as `closedObjectConstructor`
 * (`./strict-object.ts`) is and for its reason: this can run while the module
 * graph is still initializing.
 */
function enumLoadedAtRestConstructor(): new (def: unknown) => unknown {
  const self = enumLoadedAtRestConstructor as unknown as { ctor?: new (def: unknown) => unknown };
  return (self.ctor ??= z.core.$constructor<any, any>('ZodEnumLoadedAtRest', (inst: any, def: any) => {
    (z.ZodEnum as unknown as { init: (i: unknown, d: unknown) => void }).init(inst, def);
    const retired = def.retiredValueAtRest as RetiredValueAtRest;
    const parse = inst._zod.parse;
    inst._zod.parse = (payload: any, ctx: any) => {
      if (payload.value !== retired.value) return parse(payload, ctx);
      reportAtRestToleratedRule(
        // The issue goes on without ending the parse, as one a refinement
        // raises does, so it never hides another finding of the same body.
        {
          addIssue: (issue: Record<string, unknown>) =>
            payload.issues.push({ ...issue, input: payload.value, inst, continue: true }),
        } as unknown as z.RefinementCtx,
        retired.ruleId,
        { path: [], message: retired.prescription },
      );
      return payload;
    };
  }) as unknown as new (def: unknown) => unknown);
}

/**
 * `schema`, refusing one retired member with its prescription and keeping it
 * only where a body already at rest is loaded. The member stays out of the
 * enum's values, so `z.input`, the published JSON Schema and every reader of
 * `.options` see the live vocabulary alone; a loaded body can hold the member
 * all the same, so a consumer that must recognise it reads the value as a
 * string.
 */
export function retiredValueLoadedAtRest<S extends z.ZodEnum>(schema: S, retired: RetiredValueAtRest): S {
  if ((schema.options as readonly unknown[]).includes(retired.value)) {
    throw new Error(
      `retiredValueLoadedAtRest: '${retired.value}' is declared retired but still listed in the enum. `
      + 'Delete the member from its values.',
    );
  }
  return new (enumLoadedAtRestConstructor() as unknown as new (def: unknown) => S)({
    ...schema._zod.def,
    retiredValueAtRest: retired,
  });
}
