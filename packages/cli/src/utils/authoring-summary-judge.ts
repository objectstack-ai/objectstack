// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45489] The CLI doors' answer to why the engine does not compute a roll-up:
 * `ObjectQL#summaryReadRefusal` itself, handed to the shared authoring rules as
 * `AuthoringRuleContext.summaryReadRefusal`.
 *
 * The engine has no driver and an empty registry, because the rule states every
 * declaration it asks about: an object the stack does not carry stays unknown,
 * and the engine judges an unknown object on nothing. So one engine serves
 * every stack, built on the first roll-up judged and never written to.
 */

import { createLogger } from '@objectstack/core';
import type { SummaryReadJudge } from '@objectstack/lint';
import { ObjectQL } from '@objectstack/objectql';

let engine: ObjectQL | undefined;

export const engineSummaryReadRefusal: SummaryReadJudge = (parent, field, operations, declared) =>
  (engine ??= new ObjectQL({ logger: createLogger({ level: 'silent' }) }))
    .summaryReadRefusal(parent, field, operations, declared);
