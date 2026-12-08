// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

// The package-scoped refusals the approval service reads and builds: the
// refusal a rejected package-scoped name carries, the request whose flow its
// package no longer holds, and the remedy a refused queue name names. A leaf
// module: it imports nothing from `../approval-service.ts`.

import { describePackageScopedHolder } from '@objectstack/core';
import type { PackageScopedHolder, PackageScopedRefusal } from '@objectstack/core';

/**
 * [ADR-0150 D3] The resolver's refusal a rejection carries, when the
 * rejection is a refused package-scoped name (the queue service's
 * `PackageScopedNameRefusedError`, read by its shape: this package does not
 * depend on the plugin that throws it).
 */
export function packageScopedRefusalOf(err: unknown): PackageScopedRefusal | undefined {
  const refusal = (err as { refusal?: Partial<PackageScopedRefusal> } | null | undefined)?.refusal;
  return refusal?.status === 'refused' && typeof refusal.message === 'string' && typeof refusal.reason === 'string'
    ? refusal as PackageScopedRefusal
    : undefined;
}

/**
 * [ADR-0150 D8 row R7, #32647] A request stamped with package
 * `withdrawnPackageId` whose package the engine holds no slot of the flow
 * for: uninstalled, or no longer shipping the flow. `holders` are the
 * packages whose slots DO hold the name (`null`: the package-less slot) —
 * each another package's flow, so none is the request's.
 */
export interface WithdrawnRequestFlow {
  readonly withdrawnPackageId: string;
  readonly holders: ReadonlyArray<string | null>;
}

export function isWithdrawnRequestFlow(slot: unknown): slot is WithdrawnRequestFlow {
  return typeof (slot as Partial<WithdrawnRequestFlow> | undefined)?.withdrawnPackageId === 'string';
}

/**
 * [ADR-0150 D5, D8 row R7, #32647] The refusal a read of a withdrawn request
 * flow answers: the stamp is the request's exact qualifier and its package
 * holds no item of the name (`not-held-by-qualifier`), and every holder is
 * named. The sentence is the request's own — "address it by its holder", the
 * qualifier read's remedy, is no move an approver has: the request was
 * opened on the stamped package's flow, and only that package can answer it.
 */
export function withdrawnRequestFlowRefusal(name: string, withdrawn: WithdrawnRequestFlow): PackageScopedRefusal {
  const candidates: PackageScopedHolder[] = withdrawn.holders.map((packageId) =>
    packageId === null ? { kind: 'environment' } : { kind: 'package', packageId });
  const stamped = withdrawn.withdrawnPackageId;
  const message = `The flow "${name}" this approval request was opened on is package "${stamped}"'s, and package `
    + `"${stamped}" no longer holds it: it is held by ${candidates.map(describePackageScopedHolder).join('; ')}. `
    + 'A request is answered only from the flow of the package it was opened on (ADR-0150 D8 row R7), never '
    + `from another package's flow of the same name: install package "${stamped}" again to act on this request.`;
  return {
    status: 'refused', reason: 'not-held-by-qualifier', type: 'flow', name, callerPackageId: stamped, candidates, message,
  };
}

/**
 * [ADR-0150 D3] What makes a refused queue name resolve, for the package the
 * step was read from — the refusal's own remedy, said for a step.
 */
export function refusalRemedy(refusal: PackageScopedRefusal): string {
  const from = refusal.callerPackageId;
  if (!from) {
    return 'Running the flow again changes nothing until the name resolves: leave one holder of it in this '
      + 'environment, or name the queue from a step in a package that declares a dependency on the package '
      + 'whose queue it means.';
  }
  return `Running the flow again changes nothing until the name resolves from package '${from}': declare a `
    + `dependency on the package whose queue it means, enable that package if it is disabled, or ship the queue `
    + `in package '${from}'.`;
}
