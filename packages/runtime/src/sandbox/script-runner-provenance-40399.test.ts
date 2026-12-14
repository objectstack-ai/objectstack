// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0019 amendment R4, #40399] The declared type of a lowered body's
 * `ctx.provenance` admits the two restore marks `body-runner.ts` already
 * marshals (`approvalRestoreRequestId`, `approvalRestoreFlowName`), and names
 * exactly the members the spec declares on `HookContextSchema.provenance`, so
 * a body reads the same face as an in-process handler.
 *
 * A type-level pin: `pnpm --filter @objectstack/runtime typecheck` compiles
 * this file through `tsconfig.test.json`.
 */

import { describe, it, expectTypeOf } from 'vitest';
import type { HookContext } from '@objectstack/spec/data';
import type { ScriptContext } from './script-runner.js';

type BodyProvenance = NonNullable<ScriptContext['provenance']>;
type HookProvenance = NonNullable<HookContext['provenance']>;

describe('#40399 ScriptContext.provenance', () => {
  it('admits the two restore marks, each a string', () => {
    expectTypeOf<BodyProvenance['approvalRestoreRequestId']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<BodyProvenance['approvalRestoreFlowName']>().toEqualTypeOf<string | undefined>();
  });

  it('names exactly the members HookContextSchema.provenance declares', () => {
    expectTypeOf<keyof BodyProvenance>().toEqualTypeOf<keyof HookProvenance>();
  });
});
