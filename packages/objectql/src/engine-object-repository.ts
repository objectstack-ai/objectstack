// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#30052 codemod] The "Repository bound to one object and one execution
 * context" section: the bodies of `ObjectRepository`'s methods `find`,
 * `findOne`, `insert`, `create`, `update`, `updateById`, `delete`,
 * `deleteById`, `count`, `aggregate`, `execute` moved out of `engine.ts` whole
 * (split by #30264, the codemod's second pass).
 *
 * A MOVE, not a redesign. {@link ObjectRepositoryFacet} is a stateless facet of
 * `ObjectRepository`: each static method of it is the body of the
 * `ObjectRepository` method of the same name exactly as it stood: not
 * re-indented, not formatted, not edited. The method stays on the class as a
 * one-call stub with its signature, so the published surface, an instance spy
 * and a subclass override are what they were. A public method keeps its
 * docblock on the class, the contract; a private method's docblock moved here
 * with its body. The state stays on `ObjectRepository`.
 *
 * The bodies reach the instance through {@link ObjectRepositoryHost}: exactly
 * the `ObjectRepository` members they read, private ones included. Every stub
 * hands its body, by a `.call`, the same host: `objectRepositoryHost` in
 * `engine-scoped-hosts.ts`, built once per instance by the class's static
 * block. Methods go as closures that call them on the instance at call time;
 * fields and accessors go as GETTERS, read when the body reads them, and a
 * field a body assigns goes with a SETTER that assigns it on the instance.
 *
 * Values declared in `engine.ts` are imported from it (lever (a) of
 * ruling 6591753301); every use is inside a function body, so the import
 * cycle is never read at evaluation time. `index.ts` re-exports nothing from
 * this module.
 */

import type { EngineUpdateEachEntry, EngineUpdateEachResult } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { appAuthoredSystemContext } from '@objectstack/core';
import { ScopedContext } from './engine.js';
import { asksToHold, heldReadArguments } from './held-read.js';
import type { ObjectRepository } from './engine.js';

/**
 * The dispatched action's origin flag: the api {@link ObjectRepositoryFacet.execute}
 * hands the action it dispatches, and every api `ScopedContext`'s `derive`
 * builds from one (`engine-scoped-context.ts`). On a flagged api the platform's
 * own system api (`platformSystemApi`, `platform-system-api.ts`) is the api's
 * `sudo()`: the `'action'` mark `execute` sets, and any `flowRunId`, stay, so the
 * dispatched handler's writes to the identity-assignment objects through it are
 * judged as an action body's (plugin-security).
 *
 * A flag of its own, and ⛔ not the engine's app-authored one: that one also
 * refuses a permanent delete (ADR-0148 D3), which a dispatched host handler
 * keeps. Keyed by instance and held here, beside the one place that sets it, so
 * the facade (`engine.ts`) carries no field for it. Every reader reaches it
 * through the instance's own members, so the flag and its reader are always the
 * same copy of this package.
 */
const DISPATCHED_ACTION_APIS = new WeakSet<ScopedContext>();

/** Flag `api` as the api a dispatched action is handed, or as one derived from it (see {@link DISPATCHED_ACTION_APIS}). */
export function markDispatchedActionApi(api: ScopedContext): ScopedContext {
  DISPATCHED_ACTION_APIS.add(api);
  return api;
}

/** Is `api` the api a dispatched action is handed, or one derived from it (see {@link DISPATCHED_ACTION_APIS})? */
export function isDispatchedActionApi(api: ScopedContext): boolean {
  return DISPATCHED_ACTION_APIS.has(api);
}

/**
 * The `ObjectRepository` members the bodies of {@link ObjectRepositoryFacet}
 * read — every one of them, and no other. Each is typed AS the class member (an
 * indexed access on the class), so a change to a member's signature on the
 * class is a change here too. `readonly` members are the getters; the others
 * are fields a body assigns.
 */
export interface ObjectRepositoryHost {
  readonly context: ObjectRepository['context'];
  readonly engine: ObjectRepository['engine'];
  insert: ObjectRepository['insert'];
  readonly objectName: ObjectRepository['objectName'];
}

/**
 * [#47162] Application code's options, or its query, are taken by name: the
 * bag's own string-named keys. Every option a repository's caller may ask for
 * has a name in the contract.
 */
function takenByName(options: unknown): Record<string, unknown> {
  return options == null ? {} : Object.fromEntries(Object.entries(options));
}

/** The bodies of `ObjectRepository`'s methods: a stateless facet, called by the class's stubs. */
export class ObjectRepositoryFacet {
  /** The body of `ObjectRepository#find`; the method's docblock there is its contract. */
  static async find(this: Pick<ObjectRepositoryHost, 'context' | 'engine' | 'objectName'>, query: any = {}): Promise<any[]> {
    if (asksToHold(query)) return this.engine.find(this.objectName, ...heldReadArguments(query, this.context));
    return this.engine.find(this.objectName, {
      ...takenByName(query),
      context: this.context,
    });
  }

  /** The body of `ObjectRepository#findOne`; the method's docblock there is its contract. */
  static async findOne(this: Pick<ObjectRepositoryHost, 'context' | 'engine' | 'objectName'>, query: any = {}): Promise<Record<string, any> | null> {
    if (asksToHold(query)) return this.engine.findOne(this.objectName, ...heldReadArguments(query, this.context));
    return this.engine.findOne(this.objectName, {
      ...takenByName(query),
      context: this.context,
    });
  }

  /** The body of `ObjectRepository#insert`; the method's docblock there is its contract. */
  static async insert(this: Pick<ObjectRepositoryHost, 'context' | 'engine' | 'objectName'>, data: any): Promise<any> {
    return this.engine.insert(this.objectName, data, {
      context: this.context,
    });
  }

  /** The body of `ObjectRepository#create`; the method's docblock there is its contract. */
  static async create(this: Pick<ObjectRepositoryHost, 'insert'>, data: any): Promise<any> {
    return this.insert(data);
  }

  /** The body of `ObjectRepository#update`; the method's docblock there is its contract. */
  static async update(this: Pick<ObjectRepositoryHost, 'context' | 'engine' | 'objectName'>, data: any, options: any = {}): Promise<Record<string, any> | number | null> {
    return this.engine.update(this.objectName, data, {
      ...takenByName(options),
      context: this.context,
    });
  }

  /** The body of `ObjectRepository#updateEach`; the method's docblock there is its contract. */
  static async updateEach(this: Pick<ObjectRepositoryHost, 'context' | 'engine' | 'objectName'>, entries: readonly EngineUpdateEachEntry[]): Promise<EngineUpdateEachResult> {
    return this.engine.updateEach!(this.objectName, entries, { context: this.context });
  }

  /** The body of `ObjectRepository#updateById`; the method's docblock there is its contract. */
  static async updateById(this: Pick<ObjectRepositoryHost, 'context' | 'engine' | 'objectName'>, id: string | number, data: any): Promise<any> {
    return this.engine.update(this.objectName, { ...data, id: id }, {
      where: { id: id },
      context: this.context,
    });
  }

  /** The body of `ObjectRepository#delete`; the method's docblock there is its contract. */
  static async delete(this: Pick<ObjectRepositoryHost, 'context' | 'engine' | 'objectName'>, options: any = {}): Promise<any> {
    return this.engine.delete(this.objectName, {
      ...takenByName(options),
      context: this.context,
    });
  }

  /** The body of `ObjectRepository#deleteById`; the method's docblock there is its contract. */
  static async deleteById(this: Pick<ObjectRepositoryHost, 'context' | 'engine' | 'objectName'>, id: string | number): Promise<any> {
    return this.engine.delete(this.objectName, {
      where: { id: id },
      context: this.context,
    });
  }

  /** The body of `ObjectRepository#count`; the method's docblock there is its contract. */
  static async count(this: Pick<ObjectRepositoryHost, 'context' | 'engine' | 'objectName'>, query: any = {}): Promise<number> {
    return this.engine.count(this.objectName, {
      ...takenByName(query),
      context: this.context,
    });
  }

  /** The body of `ObjectRepository#aggregate`; the method's docblock there is its contract. */
  static async aggregate(this: Pick<ObjectRepositoryHost, 'context' | 'engine' | 'objectName'>, query: any = {}): Promise<any[]> {
    return this.engine.aggregate(this.objectName, {
      ...takenByName(query),
      context: this.context,
    });
  }

  /** The body of `ObjectRepository#execute`; the method's docblock there is its contract. */
  static async execute(this: Pick<ObjectRepositoryHost, 'context' | 'engine' | 'objectName'>, actionName: string, params?: any): Promise<any> {
    if (this.engine.executeAction) {
      // [#25653] With the `'action'` mark, as `buildActionExecutionContext`
      // (runtime) gives the REST and MCP doors' action bodies: the action this
      // reaches is app-authored automation running elevated, so its writes to
      // the four identity-assignment objects are refused (plugin-security).
      // The api carries the dispatched action's origin flag, so
      // `platformSystemApi` on it, and on every api derived from it, keeps
      // the mark ({@link DISPATCHED_ACTION_APIS}).
      const executionContext: ExecutionContext = appAuthoredSystemContext('action', this.context);
      return this.engine.executeAction(this.objectName, actionName, {
        ...params,
        userId: this.context.userId,
        tenantId: this.context.tenantId,
        roles: this.context.positions,
        executionContext,
        api: markDispatchedActionApi(new ScopedContext(executionContext, this.engine)),
      });
    }
    throw new Error(`Actions not supported by engine`);
  }
}
