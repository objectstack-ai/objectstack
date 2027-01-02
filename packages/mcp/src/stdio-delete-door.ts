// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The stdio transport's {@link McpDeleteDoor}: what the delete tools ask the
 * host to know which deletes a person confirms (`delete-confirmation.ts`).
 *
 * One process serves one identity here, so the count of single deletes is kept
 * in memory; the HTTP bridge counts in the kernel's cache
 * (`packages/runtime/src/record-delete-door.ts`).
 */

import { RECYCLE_BIN_OBJECT } from '@objectstack/spec/data';
import { hasPlatformObjectPrefix, renderOperationMessage } from '@objectstack/spec/system';
import {
  SINGLE_DELETE_CONFIRMATION_WINDOW,
  type IActionConfirmationService,
  type ISecurityService,
} from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { McpDeleteDoor } from './delete-confirmation.js';

/** What {@link stdioDeleteDoor} needs of the bridge that carries it. */
export interface StdioDeleteDoorDeps {
  engine: unknown;
  resolvePrincipal: () => Promise<ExecutionContext>;
  security?: () => Partial<Pick<ISecurityService, 'explain'>> | undefined;
  confirmationService?: () => IActionConfirmationService | undefined;
  /** The bridge's own exposure gate for a delete of `object`; throws its refusal. */
  admitExposure: (object: string, context: ExecutionContext) => Promise<void>;
}

/**
 * Whether the engine keeps a deleted record of `object`: its own rule
 * (`recycleBinKeepsDeletesOf`, `@objectstack/objectql`), from the two facts it
 * reads, because this package does not depend on the engine at run time.
 * `stdio-data-bridge.recycle-bin.test.ts` holds the two together on a real one.
 */
export function engineKeepsDeletesOf(engine: unknown, object: string): boolean {
  const registry = (engine as { registry?: { getObject?: (name: string) => unknown } } | null | undefined)?.registry;
  return !hasPlatformObjectPrefix(object) && Boolean(registry?.getObject?.(RECYCLE_BIN_OBJECT));
}

/** The single deletes each person had in the last `minutes`, in this process. */
export class SingleDeleteWindow {
  private readonly taken = new Map<string, number[]>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Take one of `person`'s single deletes: a function that gives it back, or `undefined` when none is left. */
  take(person: string): (() => void) | undefined {
    const at = this.now();
    const live = (this.taken.get(person) ?? []).filter((t) => t > at - SINGLE_DELETE_CONFIRMATION_WINDOW.minutes * 60_000);
    this.taken.set(person, live);
    if (live.length >= SINGLE_DELETE_CONFIRMATION_WINDOW.deletes) return undefined;
    live.push(at);
    return () => {
      const current = this.taken.get(person);
      const index = current?.indexOf(at) ?? -1;
      if (index >= 0) current!.splice(index, 1);
    };
  }
}

export function stdioDeleteDoor(deps: StdioDeleteDoorDeps): McpDeleteDoor {
  const window = new SingleDeleteWindow();
  return {
    permanent: async (object) => !engineKeepsDeletesOf(deps.engine, object),
    admit: async (object, recordIds) => {
      const context = await deps.resolvePrincipal();
      await deps.admitExposure(object, context);
      if (recordIds.length === 0) return { recordIds }; // Nothing to refuse.
      const security = deps.security?.();
      if (typeof security?.explain !== 'function') return { recordIds };
      const explain = security.explain.bind(security);
      // A throw is a denial, never read as a grant.
      const asked = (of: { recordId?: string; recordIds?: string[] }) =>
        explain({ object, operation: 'delete', ...of }, context).catch(() => undefined);
      if ((await asked({}))?.allowed === true) return { recordIds };
      // The object's answer does not count `allowDeleteOwn`: the records' does.
      // One question for the set; a service that answers no set is asked per record.
      const set = await asked({ recordIds: [...recordIds] });
      const admitted: string[] = [];
      for (const [i, id] of recordIds.entries()) {
        const verdict = set && (set.records ? set.records[i] : (await asked({ recordId: id }))?.record);
        if (verdict?.visible === true) admitted.push(id);
      }
      const refusal = Object.assign(new Error(renderOperationMessage({ messageKey: 'permission_denied' }, { locale: context.locale })), {
        name: 'PermissionDeniedError',
        code: 'PERMISSION_DENIED',
        status: 403,
      });
      if (admitted.length === 0) throw refusal;
      return { recordIds: admitted, ...(admitted.length < recordIds.length ? { refusal } : {}) };
    },
    takeSingleDelete: async () => {
      // An agent's deletes count as those of the person it acts for.
      const { userId, onBehalfOf } = await deps.resolvePrincipal();
      const person = onBehalfOf?.userId ?? userId;
      const release = person ? window.take(person) : undefined;
      return release && (async () => release());
    },
    submit: async (handOff) => {
      const service = deps.confirmationService?.();
      if (typeof service?.submit !== 'function') return { unavailable: 'none' };
      if (!service.accepts?.includes(handOff.kind)) return { unavailable: 'not_accepted' };
      return service.submit(handOff, await deps.resolvePrincipal());
    },
  };
}
