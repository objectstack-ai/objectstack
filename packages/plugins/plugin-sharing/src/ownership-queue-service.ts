// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0142 D1/D2] The ownership-queue service — the one place a queue name is
 * resolved and a queue's members are expanded.
 *
 * ## Two sources, one namespace
 *
 * A queue is DECLARED (a stack's `queues`, read from the engine registry on
 * every use, never copied into rows) or AUTHORED (an organization's
 * `sys_queue` row). Resolution reads the registry first, then the
 * organization's rows (ADR-0131 D4): a declared queue switched off in the
 * activation ledger (`sys_metadata_activation`, `metadata_type: 'queue'`)
 * resolves nowhere, and a `sys_queue` row may not take a declared queue's name
 * ({@link bindQueueGuards} refuses that write).
 *
 * A queue's members are the union of its member specifications: a declared
 * queue's own (positions only), plus the organization's `sys_queue_member` rows
 * naming the queue (any of the five set-valued kinds), whichever source the
 * queue has.
 *
 * ## One declared holder per name (ADR-0150 D3/D4, child E4)
 *
 * A queue is addressed by `(package, name)` (ADR-0150 D1 bucket 2): two
 * packages may each declare a queue of one name. Every read of a declared
 * queue by name — resolution, the activation door's lookup, the active set
 * the session flag, the look-through and the user's queues read — goes
 * through `package-scoped-declarations.ts` (objectql's shared resolver), so a
 * name two packages declare is refused, naming both, and reported once; it is
 * never answered as the first (or, as `queuesOf` once did, the last) holder
 * listed. It stays a declared name: no `sys_queue` row may take it.
 *
 * A read that names the queue from inside a package — a declared sharing
 * rule's queue recipient — passes that package as `callerPackageId` (the
 * contract's `OwnershipQueueCallerPackage`), and the name resolves from it
 * (ADR-0150 D3): the package's own queue, else the unique holder in its
 * declared closure plus `sys`, else a refusal naming every candidate. So a
 * name two packages declare resolves for a caller whose closure reaches one of
 * them, and is refused for a caller with no package.
 *
 * ## One expander
 *
 * {@link OwnershipQueueService.expandMembers} is the function the access path,
 * the claim admission, the assignment pool, the approver slate and the sharing
 * recipient all read. It expands each specification through the expanders the
 * sharing engine already runs (`TeamGraphService`, `PositionGraphService`,
 * `BusinessUnitGraphService`), scoped to the queue's organization, and answers
 * the union de-duplicated and ordered by user id ascending — so round-robin and
 * the least-loaded tie-break see one stable order wherever they run.
 *
 * ## Absence is not a fault; a failed read is
 *
 * A name that resolves nowhere answers `null` / `[]` / `false`, and an empty
 * queue answers `[]`, under every option: those are facts.
 *
 * A failed read of a table behind the queue — its `sys_queue` row, its
 * `sys_queue_member` rows, or a member table a specification reads (team,
 * position, `sys_member`, business unit) — is a fault, and what the call
 * answers then is the caller's to say (ADR-0142 D2 as amended, the contract's
 * `OwnershipQueueFailedReadAnswer`):
 *
 * - `onFailedRead: 'nobody'`, the default — what sat behind the failed read
 *   contributes nobody, logged once. The admission consumers take it, because
 *   for them nobody denies: the sitting-record access path (D3), the claim
 *   (D4) and the assignment pool (D5). {@link OwnershipQueueService.queuesOf},
 *   which the access path reads, has no option and always answers this way.
 * - `onFailedRead: 'refuse'` (#29604) — the call rejects with a failure that
 *   names the queue, the organization and the read ({@link queueReadRefusal}),
 *   never `[]`, a partial set or `false`. The recompute consumers take it,
 *   because for them nobody revokes: the approver slate (D6) and the
 *   sharing-recipient grant recompute (D7). `isMember` under it still answers
 *   `true` when a read that succeeded reaches the user — a failed read beside
 *   it cannot take that membership away — and `false` only when every read
 *   behind the answer succeeded.
 *
 * A failed read of the activation ledger is neither: under either answer it
 * leaves the declared default — on — for that call and is logged, the posture
 * the sharing-rule service takes for the same ledger on its own position
 * recipients, so a queue's position and a rule's position never disagree on
 * an outage (#29604 keeps it; the contract leaves it to this service). Two
 * callers ask otherwise ({@link FailedLedgerReadAnswer}): the position switch,
 * whose whole work is the ledger's answer, and a sharing-rule pass reading a
 * second time to confirm the grants it wrote.
 *
 * ## Read to completion
 *
 * [#29604] The authored reads — an organization's `sys_queue` rows and its
 * `sys_queue_member` rows — are read to completion through the keyset walk the
 * team, position and business-unit member reads share
 * (`readMembershipToCompletion`), never cut at a row bound: a queue past the
 * bound lost its later members, a member past it lost every queue it sits in,
 * and nothing said so. A read that fails, or a walk that cannot vouch for
 * completion, is a failed read above, never an answer on the pages already
 * read.
 *
 * ## One request reads a person's queues once
 *
 * [#46524] {@link OwnershipQueueService.queuesOf} is asked by every read and
 * write of a person whose reads sharing narrows, and each question is about
 * seven reads. A lead conversion asked 19 times. Its reads therefore go through
 * {@link HeldQueueReads}, whose docblock says when a held row is served. No
 * other member of this service reads through it.
 */

import type {
  IOwnershipQueueService,
  OwnershipQueueCallerPackage,
  OwnershipQueueFailedReadAnswer,
  QueueExpansionPurpose,
  QueueMemberSpec,
  ResolvedQueue,
} from '@objectstack/spec/contracts';
import { QueueMemberType } from '@objectstack/spec/security';
import { resolveInjectedColumnProvenance } from '@objectstack/spec/data';
import { METADATA_ACTIVATION_TABLE, currentInboundRequest, openTransactionOf, type InboundRequest } from '@objectstack/core';
import type { OptionalSharingLogger } from './logger-shapes.js';
import type { SharingEngine } from './sharing-service.js';
import { TeamGraphService, readMembershipToCompletion, teamHasMember, teamsHoldingUser, type HeldBy } from './team-graph.js';
import { PositionGraphService } from './position-graph.js';
import { BusinessUnitGraphService } from './business-unit-graph.js';
import {
  PackageScopedNameRefusedError,
  reportRefusedDeclaration,
  resolveDeclaredName,
  servedDeclarations,
  type DeclaredNameAnswer,
} from './package-scoped-declarations.js';

const SYSTEM_CTX = { isSystem: true, positions: [], permissions: [] } as const;

/** The authored queue table. */
export const QUEUE_OBJECT = 'sys_queue';
/** The authored member-specification table. */
export const QUEUE_MEMBER_OBJECT = 'sys_queue_member';
/** The `sys_metadata_activation.metadata_type` a declared queue is switched by. */
export const QUEUE_ACTIVATION_TYPE = 'queue';

/** An organization's own assignment rules (owned by this plugin). */
const ASSIGNMENT_RULE_OBJECT = 'sys_assignment_rule';
/** The registry type and the activation-ledger `metadata_type` of a declared assignment rule. */
const ASSIGNMENT_RULE_TYPE = 'assignment_rule';
/** The member kinds a specification may carry, as a set for the row guard. */
const MEMBER_KINDS: ReadonlySet<string> = new Set(QueueMemberType.options);

/** The member kinds that read the business-unit graph. */
const BU_MEMBER_KINDS: ReadonlySet<string> = new Set(['business_unit', 'unit_and_subordinates']);

/** The engine slice the service reads through: the sharing engine plus its registry. */
export interface OwnershipQueueEngine extends SharingEngine {
  registry?: {
    listItems?: (type: string) => unknown[];
    getObject?: (name: string) => unknown;
    /** Every registered object definition — {@link OwnershipQueueService.objectsUsingQueues}'s population. */
    getAllObjects?: () => unknown[];
  };
}

export interface OwnershipQueueServiceOptions {
  /**
   * The engine, resolved at use and never at construction: the service is
   * registered in the plugin's `init` so the engine's `kernel:ready` boot
   * refusal finds it, before the engine is necessarily reachable.
   */
  engine: () => OwnershipQueueEngine | null | undefined;
  logger?: OptionalSharingLogger;
}

/** A declared queue as the registry serves it — only the keys this service reads. */
interface DeclaredQueueItem {
  name: string;
  label?: string;
  members?: Array<{ type?: unknown; value?: unknown }>;
  _packageId?: string;
  packageId?: string;
}

function str(v: unknown): string | null {
  if (v == null) return null;
  const s = String(v);
  return s === '' ? null : s;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** A walk's or a holder check's closing consequence ("…, so the expansion refuses instead."). */
const WALK_CONSEQUENCE = / [^.]*\brefuses instead\.$/;

/**
 * The reason behind a failed authored read, for a warning that answers nobody.
 * A walk's refusal ends on its own consequence ("…, so the expansion refuses
 * instead."), which is not the answer a call under `onFailedRead: 'nobody'`
 * gives, so only the reason is logged: the driver's error the refusal carries
 * as `cause`, or, for a walk that could not vouch for completion (no cause),
 * the refusal's sentence with that closing clause cut.
 */
function readFailureReason(err: unknown): string {
  const cause = (err as { cause?: unknown } | null)?.cause;
  if (cause instanceof Error) return cause.message;
  const message = err instanceof Error ? err.message : String(err);
  return message.replace(WALK_CONSEQUENCE, '');
}

/**
 * [#29604] The failure a call under `onFailedRead: 'refuse'` rejects with: the
 * queue, its organization, and the read that failed, in the read's own words —
 * a membership walk's or a holder check's refusal with its `[sharing]` tag and
 * its closing consequence cut (the consequence here is this sentence's), or
 * this service's own sentence for the `sys_queue` row read. The failed read's
 * error rides along as `cause`.
 */
function queueReadRefusal(name: string, organizationId: string | null, err: unknown): Error {
  const read = (err instanceof Error ? err.message : String(err))
    .replace(/^\[sharing\] /, '')
    .replace(WALK_CONSEQUENCE, '')
    .trim();
  const inOrg = organizationId ? ` in organization '${organizationId}'` : '';
  return Object.assign(
    new Error(
      `[queue] queue '${name}'${inOrg} does not answer its members, because a read behind it failed: `
        + `${read}${/[.!?]$/.test(read) ? '' : '.'} The caller asked for a refusal over a partial answer `
        + '(onFailedRead \'refuse\'): answering with the members that could be read would revoke or route past '
        + 'the ones that could not.',
    ),
    { cause: err },
  );
}

/**
 * What a call answers when the activation ledger cannot be read. `'on'`, the
 * default, leaves the declared default. `'refuse'` rejects the call, for a
 * caller that withdraws what the ledger says is off (a position switch, a pass
 * confirming its grants): "on" there would answer that nothing is to withdraw. An option of this plugin's own services, not of
 * the `IOwnershipQueueService` contract.
 */
export type FailedLedgerReadAnswer = 'on' | 'refuse';

/** The activation ledger could not be read by a call that asked to be refused then. */
export class ActivationLedgerUnreadError extends Error {
  readonly cause: unknown;

  constructor(type: string, names: readonly string[], cause: unknown) {
    super(
      `[sharing] whether the ${type} '${names.join("', '")}' is switched on could not be read from ${METADATA_ACTIVATION_TABLE}: `
        + `${cause instanceof Error ? cause.message : String(cause)}`,
    );
    this.name = 'ActivationLedgerUnreadError';
    this.cause = cause;
  }
}

/**
 * One call's memo of the reads several specifications share: a position's
 * activation and holding, a team's membership, a unit's expansion. Scoped to a
 * single public call so an answer is never older than the call that asked.
 */
interface ExpansionPass {
  /** `'addressing'` keeps a switched-off position's holders (see the contract's `expandMembers`). */
  purpose: QueueExpansionPurpose;
  /**
   * [#29604] `onFailedRead: 'refuse'`: a failed member-table read rejects the
   * call instead of contributing nobody. An axis of its own, never read off
   * {@link purpose}.
   */
  refuse: boolean;
  /** {@link FailedLedgerReadAnswer} is `'refuse'`: a failed ledger read rejects the call. */
  refuseLedger: boolean;
  positionActive: Map<string, boolean>;
  expansions: Map<string, Promise<string[]>>;
  /** Business-unit holder checks already answered for one person in this pass, by specification. */
  unitChecks: Map<string, Promise<boolean>>;
}

function newPass(
  purpose: QueueExpansionPurpose = 'access',
  onFailedRead: OwnershipQueueFailedReadAnswer = 'nobody',
  onFailedLedgerRead: FailedLedgerReadAnswer = 'on',
): ExpansionPass {
  return { purpose, refuse: onFailedRead === 'refuse', refuseLedger: onFailedLedgerRead === 'refuse', positionActive: new Map(), expansions: new Map(), unitChecks: new Map() };
}

/**
 * The objects {@link OwnershipQueueService.queuesOf} reads, and those whose
 * deletion takes rows of them along. ⛔ A read of an object that is not named
 * here is never held, so a source added later costs a round trip, not a stale
 * answer.
 */
const QUEUES_READ_FROM: ReadonlySet<string> = new Set([
  QUEUE_OBJECT, QUEUE_MEMBER_OBJECT, METADATA_ACTIVATION_TABLE,
  'sys_user_position', 'sys_position', 'sys_member', 'sys_team', 'sys_team_member',
  'sys_business_unit', 'sys_business_unit_member', 'sys_user', 'sys_organization',
]);

/** Every other operation on such an object counts as a write, one this list has never heard of included. */
const READ_OPERATIONS: ReadonlySet<string> = new Set(['find', 'findOne', 'count', 'aggregate']);

/** The longest a row is served after its read opened: the bound of the request's grant rows (`request-grant-rows.ts`). */
const MAX_HELD_MS = 30_000;

/** The engine seams the hold needs, feature-detected: without them nothing is held. */
interface WatchedEngine {
  registerMiddleware?(fn: (ctx: { operation?: unknown; object?: unknown; context?: { transaction?: unknown } | null }, next: () => Promise<void>) => Promise<void>): void;
  runWhenOpenUnitSettles?(settled: () => void, transaction?: unknown): void;
  writeEpoch?: { subscribe?(listener: (epoch: number, reason: unknown) => void): unknown };
}

interface HeldRows {
  readonly rows: readonly Record<string, unknown>[];
  /** {@link HeldQueueReads.changes} when the read opened. */
  readonly changes: number;
  readonly openedAt: number;
}

/**
 * [#46524] The rows one inbound request has read to tell a person's queues.
 *
 * What is held is rows, never the answer: which queues the rows give, the
 * validity window of a position or of a unit membership and the switched-off
 * names are judged on every question. A row is served to an identical read
 * (object, filter with its person and organization, columns, order, bound), and
 * only while a fresh one would agree:
 *
 * - **in the same inbound request** (`currentInboundRequest`). Outside one,
 *   every read is issued as before, and nothing outlives the request;
 * - **until a write** to any of {@link QUEUES_READ_FROM} starts on the engine,
 *   by this request or another. While one is in flight, or in a unit of work
 *   that has not ended, nothing is served and nothing is held, inside the unit
 *   or outside it. A write under a transaction handle this engine did not open
 *   counts as ended when its statement returns (`runWhenOpenUnitSettles` is
 *   never told the end of that one), so there only the request and the last
 *   point bound what is held;
 * - **rows read inside a transaction, inside that one only**: its snapshot may
 *   be older than the request's;
 * - **until an epoch bump that is no write**: a peer's hint names no object;
 * - **for {@link MAX_HELD_MS}**, for a write another process commits.
 *
 * A read that fails is not held. The write watch is registered by the first
 * question, so a request that arrived before it holds nothing: a write already
 * in flight then would have passed it by.
 */
class HeldQueueReads {
  private static readonly watched = new WeakMap<object, HeldQueueReads | null>();

  /** Writes started on the objects read, and bumps that name none. */
  private changes = 0;
  private inFlight = 0;
  private readonly since = performance.now();
  /** By request, then by the engine or the open transaction the rows were read in, then by the read. */
  private readonly held = new WeakMap<InboundRequest, WeakMap<object, Map<string, HeldRows>>>();

  private constructor(private readonly engine: OwnershipQueueEngine) {}

  /** `engine`, its reads answered from what the request holds; `engine` itself where nothing may be held. */
  static over(engine: OwnershipQueueEngine): OwnershipQueueEngine {
    let reads = this.watched.get(engine);
    if (reads === undefined) this.watched.set(engine, reads = this.watch(engine));
    const request = currentInboundRequest();
    if (!reads || !request || request.arrivedAt < reads.since) return engine;
    const held = reads;
    return new Proxy(engine, {
      get(target, property) {
        if (property === 'find') return (object: string, query?: unknown) => held.find(request, object, query);
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }

  private static watch(engine: OwnershipQueueEngine): HeldQueueReads | null {
    const seams = engine as OwnershipQueueEngine & WatchedEngine;
    if (typeof seams.registerMiddleware !== 'function' || typeof seams.writeEpoch?.subscribe !== 'function') return null;
    const reads = new HeldQueueReads(engine);
    // ⛔ For every object, never with `{ object }`: a registration keyed to an
    // object declares a gate on it (`hasObjectMiddleware`).
    seams.registerMiddleware(async (ctx, next) => {
      if (!QUEUES_READ_FROM.has(String(ctx?.object)) || READ_OPERATIONS.has(String(ctx?.operation))) return next();
      reads.changes += 1;
      reads.inFlight += 1;
      const settled = () => { reads.inFlight -= 1; };
      try {
        await next();
      } finally {
        if (typeof seams.runWhenOpenUnitSettles === 'function') seams.runWhenOpenUnitSettles(settled, ctx.context?.transaction);
        else settled();
      }
    });
    seams.writeEpoch.subscribe((_epoch, reason) => { if (reason !== 'write') reads.changes += 1; });
    return reads;
  }

  private async find(request: InboundRequest, object: string, query: unknown): Promise<any[]> {
    const transaction = openTransactionOf(this.engine) ?? undefined;
    const holder = transaction ?? this.engine;
    // A handle that cannot be told from another names no transaction.
    const mayHold = QUEUES_READ_FROM.has(object) && this.inFlight === 0 && (typeof holder === 'object' || typeof holder === 'function');
    if (!mayHold) return this.engine.find(object, query);
    const key = JSON.stringify([object, query]);
    const { changes } = this;
    const openedAt = performance.now();
    let perHolder = this.held.get(request);
    if (!perHolder) this.held.set(request, perHolder = new WeakMap());
    for (const from of new Set<object>([holder, this.engine])) {
      const found = perHolder.get(from)?.get(key);
      if (found && found.changes === changes && openedAt - found.openedAt < MAX_HELD_MS) return found.rows.map((row) => ({ ...row }));
    }
    const rows = await this.engine.find(object, query);
    if (Array.isArray(rows)) {
      let own = perHolder.get(holder);
      if (!own) perHolder.set(holder, own = new Map());
      own.set(key, { rows: rows.map((row) => ({ ...row })), changes, openedAt });
    }
    return rows;
  }
}

export class OwnershipQueueService implements IOwnershipQueueService {
  private readonly engine: () => OwnershipQueueEngine | null | undefined;
  private readonly logger?: OptionalSharingLogger;
  private readonly warned = new Set<string>();
  /** [ADR-0150, child E4] Declared queue names already reported as held by two or more packages. */
  private readonly refusedReported = new Set<string>();

  constructor(options: OwnershipQueueServiceOptions) {
    this.engine = options.engine;
    this.logger = options.logger;
  }

  // ── The contract ───────────────────────────────────────────────────────────

  async resolveQueue(
    name: string,
    organizationId: string | null,
    options?: { callerPackageId?: OwnershipQueueCallerPackage },
  ): Promise<ResolvedQueue | null> {
    return this.resolve(name, organizationId, newPass(), options?.callerPackageId);
  }

  /**
   * {@link resolveQueue}, with the caller's failed-read answer: under `refuse`
   * a failed `sys_queue` or `sys_queue_member` read rejects (a failure naming
   * the read, which the public caller wraps in {@link queueReadRefusal})
   * instead of resolving nowhere or to no authored members. `callerPackageId`
   * is the package the name is read from, or none (the module header).
   */
  private async resolve(
    name: string,
    organizationId: string | null,
    { refuse, refuseLedger }: Pick<ExpansionPass, 'refuse' | 'refuseLedger'>,
    callerPackageId?: OwnershipQueueCallerPackage,
  ): Promise<ResolvedQueue | null> {
    const engine = this.engine();
    if (!engine || !name) return null;
    const answer = this.declaredQueueAnswer(name, callerPackageId);
    if (answer.status === 'refused') {
      // [ADR-0150 D3, child E4] The name names no one queue for this caller
      // (two packages declare it, or — read from a package — none in its reach
      // does): it is none of them, and — a declared name — never an authored
      // row either. Under 'refuse' the caller is told so, naming every holder;
      // otherwise it resolves nowhere, which for every 'nobody' consumer denies.
      if (refuse) throw new PackageScopedNameRefusedError(answer.refusal);
      return null;
    }
    const declared = answer.status === 'resolved' ? await this.switchedOnDeclared(answer.item, refuseLedger) : null;
    if (declared) {
      const authoredMembers = await this.authoredMemberSpecs(engine, [name], organizationId, refuse);
      return {
        name,
        label: declared.label ?? name,
        source: 'declared',
        organizationId: null,
        members: [...declaredMemberSpecs(declared), ...(authoredMembers.get(name) ?? [])],
        ...(declared._packageId ?? declared.packageId
          ? { packageId: String(declared._packageId ?? declared.packageId) }
          : {}),
      };
    }
    // A declared name switched off in the ledger resolves nowhere — not even to
    // an authored row, which may not take a declared queue's name.
    if (answer.status === 'resolved') return null;
    const row = await this.authoredQueueRow(engine, name, organizationId, refuse);
    if (!row) return null;
    const authoredMembers = await this.authoredMemberSpecs(engine, [name], organizationId, refuse);
    return {
      name,
      label: str(row.label) ?? name,
      source: 'authored',
      organizationId: str(row.organization_id),
      members: authoredMembers.get(name) ?? [],
    };
  }

  async expandMembers(
    name: string,
    organizationId: string | null,
    options?: {
      purpose?: QueueExpansionPurpose;
      onFailedRead?: OwnershipQueueFailedReadAnswer;
      onFailedLedgerRead?: FailedLedgerReadAnswer;
      callerPackageId?: OwnershipQueueCallerPackage;
    },
  ): Promise<string[]> {
    const pass = newPass(options?.purpose, options?.onFailedRead, options?.onFailedLedgerRead);
    try {
      const queue = await this.resolve(name, organizationId, pass, options?.callerPackageId);
      if (!queue) return [];
      return await this.expandSpecs(queue.members, organizationId, pass);
    } catch (err) {
      // Only a call under 'refuse' gets here: under 'nobody' every read
      // behind the queue answers nobody in place (module header).
      if (!pass.refuse || err instanceof PackageScopedNameRefusedError) throw err;
      throw queueReadRefusal(name, organizationId, err);
    }
  }

  async isMember(
    userId: string,
    name: string,
    organizationId: string | null,
    options?: {
      onFailedRead?: OwnershipQueueFailedReadAnswer;
      onFailedLedgerRead?: FailedLedgerReadAnswer;
      callerPackageId?: OwnershipQueueCallerPackage;
    },
  ): Promise<boolean> {
    if (!userId) return false;
    const pass = newPass('access', options?.onFailedRead, options?.onFailedLedgerRead);
    try {
      const queue = await this.resolve(name, organizationId, pass, options?.callerPackageId);
      if (!queue) return false;
      return await this.specsReachUser(queue.members, userId, organizationId, pass);
    } catch (err) {
      if (!pass.refuse || err instanceof PackageScopedNameRefusedError) throw err;
      throw queueReadRefusal(name, organizationId, err);
    }
  }

  async queuesOf(userId: string, organizationId: string | null): Promise<string[]> {
    const asked = this.engine();
    if (!asked || !userId) return [];
    // [#46524] The rows this inbound request has read already are not read again.
    const engine = HeldQueueReads.over(asked);
    // [#46325] Asked under the write lock by every save of a person whose reads
    // sharing narrows, where each wait is a round trip. So reads that do not
    // need each other's answers go together, and none is asked per queue or per
    // specification: three waits, plus a business unit's climb.
    const [declared, authored] = await Promise.all([
      this.activeDeclaredQueues(engine),
      this.authoredQueueNames(engine, organizationId, new Set(this.declaredItems().map((q) => q.name))),
    ]);
    const names = [...new Set([...declared.map((q) => q.name), ...authored])].sort();
    if (names.length === 0) return [];
    const memberRows = await this.authoredMemberSpecs(engine, names, organizationId);
    const declaredByName = new Map(declared.map((q) => [q.name, q] as const));
    const specsOf = new Map(names.map((name) => [name, [
      ...(declaredByName.has(name) ? declaredMemberSpecs(declaredByName.get(name)!) : []),
      ...(memberRows.get(name) ?? []),
    ]] as const));
    const reaches = await this.specsReaching(engine, [...specsOf.values()].flat(), userId, organizationId);
    return names.filter((name) => specsOf.get(name)!.some(reaches));
  }

  /**
   * [#46325] {@link specReachesUser} for many specifications at once: one read
   * per table behind them, all asked at the same time. The posture is the one
   * of `'nobody'`: a specification behind a failed read contributes nobody,
   * logged once, and the others keep their answer.
   */
  private async specsReaching(
    engine: OwnershipQueueEngine,
    specs: readonly QueueMemberSpec[],
    userId: string,
    organizationId: string | null,
  ): Promise<(spec: QueueMemberSpec) => boolean> {
    const named = (type: QueueMemberSpec['type']): string[] => [...new Set(specs.filter((s) => s.type === type && s.value).map((s) => s.value))];
    const [positions, teams, direct, subtree] = [named('position'), named('team'), named('business_unit'), named('unit_and_subordinates')];
    const none: HeldBy = () => false;
    /** A read that refuses says so for each value it is asked about. */
    const orRefusal = (read: Promise<HeldBy>): Promise<HeldBy> => read.catch((err) => () => { throw err; });
    const [off, heldPositions, heldTeams, units] = await Promise.all([
      this.switchedOff('position', positions, false, engine),
      positions.length === 0 ? none : orRefusal(new PositionGraphService({ engine, organizationId }).positionsHeld(userId, positions, organizationId ?? undefined)),
      teams.length === 0 ? none : orRefusal(teamsHoldingUser(engine, teams, userId)),
      direct.length + subtree.length === 0
        ? { direct: none, subtree: none }
        : new BusinessUnitGraphService({ engine, organizationId }).unitsReaching(userId, { direct, subtree }),
    ]);
    const held: Record<QueueMemberSpec['type'], HeldBy> = {
      user: (value) => value === userId,
      team: heldTeams,
      position: (value) => !off.has(value) && heldPositions(value),
      business_unit: units.direct,
      unit_and_subordinates: units.subtree,
    };
    return (spec) => {
      if (!spec.value) return false;
      try {
        return held[spec.type](spec.value);
      } catch (err: any) {
        this.warnUnreadHolder(spec, err);
        return false;
      }
    };
  }

  /**
   * Does `organizationId` have at least one ownership queue? A declared queue
   * the activation ledger leaves on counts for every organization; otherwise
   * the organization's `sys_queue` rows count, except a row under a declared
   * queue's name, which resolves nowhere (see {@link resolveQueue}). So the
   * answer is `true` exactly when some name would resolve.
   *
   * The session payload's one boolean (`/auth/me/permissions` `hasAnyQueue`):
   * the console's list toolbar asks it once per session, for a member who may
   * not read `sys_queue` themselves. It discloses no name and no count. The
   * contract states it on {@link IOwnershipQueueService.hasAnyQueue}.
   */
  async hasAnyQueue(organizationId: string | null): Promise<boolean> {
    const engine = this.engine();
    if (!engine) return false;
    if ((await this.activeDeclaredQueues()).length > 0) return true;
    const declaredNames = new Set(this.declaredItems().map((q) => q.name));
    return (await this.authoredQueueNames(engine, organizationId, declaredNames)).length > 0;
  }

  /**
   * [#34602] The objects of `organizationId` on which the list's "in a queue"
   * filter is offered: an active assignment rule routes the object's new
   * records into a queue — the organization's own `sys_assignment_rule` rows,
   * and the declared rules (registry plus the activation ledger) the ledger
   * leaves on. Only objects carrying the platform's `queue` column with storage
   * behind it are named (a federated object's column is the injection's
   * alone). Ordered by name.
   *
   * [#40241, ruling 7667253987] Rules only: the answer no longer asks any
   * object whether a record sits in a queue now. That read was one `limit 1`
   * query per object carrying the column, and `/auth/me/permissions` — the
   * console's first screen waits on it — paid a store round per eight
   * objects. What is read now is the activation ledger (only when a declared
   * rule routes into a queue) and the organization's rules, side by side: at
   * most one round, however many objects there are. The accepted cost: an
   * object no assignment rule routes into a queue, whose records are only
   * moved into one by hand, is not named, so its filter stays hidden.
   *
   * A failed read leaves its half out (the declared rules are then read as
   * switched on, as everywhere the ledger is read), logged once: the cost is a
   * hidden filter, never a refused payload.
   */
  async objectsUsingQueues(organizationId: string | null): Promise<string[]> {
    const engine = this.engine();
    if (!engine) return [];
    const candidates = this.queueColumnObjects(engine);
    if (candidates.size === 0) return [];
    const declared = this.declaredAssignmentRules(engine);
    const declaredNames = new Set(declared.map((r) => str(r.name)).filter((n): n is string => n !== null));
    const [declaredRouted, authoredRouted] = await Promise.all([
      this.declaredRoutedObjects(declared),
      this.authoredRoutedObjects(engine, organizationId, declaredNames),
    ]);
    const out = new Set<string>();
    for (const object of [...declaredRouted, ...authoredRouted]) {
      if (candidates.has(object)) out.add(object);
    }
    return [...out].sort();
  }

  /**
   * The names of the registered objects that carry the `queue` column with
   * storage behind it — the only objects a queue filter can be offered on.
   */
  private queueColumnObjects(engine: OwnershipQueueEngine): Set<string> {
    let all: unknown[] | undefined;
    try {
      all = engine.registry?.getAllObjects?.();
    } catch (err: any) {
      this.warnOnce('registry::objects', '[queue] the object registry could not be listed — no object is reported as using queues', { error: err?.message });
      return new Set();
    }
    const out = new Set<string>();
    for (const def of Array.isArray(all) ? all : []) {
      if (!isRecord(def) || typeof def.name !== 'string' || def.name === '') continue;
      if (resolveInjectedColumnProvenance(def, 'queue') !== 'injected-provisioned') continue;
      out.add(def.name);
    }
    return out;
  }

  /** The declared assignment rules the registry serves (a registry read, no store read). */
  private declaredAssignmentRules(engine: OwnershipQueueEngine): Record<string, unknown>[] {
    try {
      const items = engine.registry?.listItems?.(ASSIGNMENT_RULE_TYPE);
      return (Array.isArray(items) ? items : []).filter(isRecord);
    } catch {
      return [];
    }
  }

  /**
   * The objects a DECLARED assignment rule routes into a queue, the ledger
   * leaving the rule on. One ledger read, only when some declared rule routes
   * into a queue.
   */
  private async declaredRoutedObjects(declared: readonly Record<string, unknown>[]): Promise<Set<string>> {
    const objects = new Set<string>();
    const routing = declared.filter((r) => r.active !== false && typeof r.object === 'string' && routesToQueue(r.entries));
    if (routing.length === 0) return objects;
    const off = await this.switchedOff(ASSIGNMENT_RULE_TYPE, [...new Set(routing.map((r) => String(r.name)))]);
    for (const r of routing) if (!off.has(String(r.name))) objects.add(String(r.object));
    return objects;
  }

  /**
   * The objects the organization's own active `sys_assignment_rule` rows route
   * into a queue, skipping a row under a declared rule's name. A failed read
   * contributes nothing, logged once.
   */
  private async authoredRoutedObjects(
    engine: OwnershipQueueEngine,
    organizationId: string | null,
    declaredNames: ReadonlySet<string>,
  ): Promise<Set<string>> {
    const out = new Set<string>();
    const getObject = engine.registry?.getObject;
    if (typeof getObject === 'function' && !getObject.call(engine.registry, ASSIGNMENT_RULE_OBJECT)) return out;
    try {
      const rows = await readMembershipToCompletion(engine, {
        object: ASSIGNMENT_RULE_OBJECT,
        where: { recipient_type: 'queue', ...(organizationId ? { organization_id: organizationId } : {}) },
        fields: ['name', 'object_name', 'active'],
        subject: `the assignment rules${organizationId ? ` of organization '${organizationId}'` : ''}`,
      });
      for (const r of rows ?? []) {
        const name = str(r.name);
        const object = str(r.object_name);
        if (!object || (name && declaredNames.has(name))) continue;
        if (r.active === false || r.active === 0 || r.active === '0' || r.active === 'false') continue;
        out.add(object);
      }
    } catch (err: any) {
      this.warnOnce('read::sys_assignment_rule', '[queue] sys_assignment_rule read failed — no object is reported as routed into a queue by an organization rule until it succeeds', { error: readFailureReason(err) });
    }
    return out;
  }

  // ── Helpers the plugin's other modules read ────────────────────────────────

  /**
   * The declared queue named `name`, switched on or off — the reader the
   * activation door looks a `queue` row's subject up through. It ignores the
   * ledger on purpose: a queue switched off must stay addressable, or the door
   * could never switch it back on. {@link resolveQueue} reads the ledger.
   */
  async declaredQueueNamed(name: string): Promise<{ name: string; packageId?: string } | null> {
    const answer = this.declaredQueueAnswer(name);
    // [ADR-0150 D3, child E4] A name two packages declare names one queue of
    // neither: the door refuses (409, every holder named) rather than switch
    // the first one listed.
    if (answer.status === 'refused') throw new PackageScopedNameRefusedError(answer.refusal);
    if (answer.status === 'not-found') return null;
    const item = answer.item;
    const packageId = str(item._packageId ?? item.packageId);
    return { name: item.name, ...(packageId ? { packageId } : {}) };
  }

  /**
   * [ADR-0150 D3/D4, child E4] The declared queue a bare `name` addresses —
   * one holder's, `not-found`, or the shared resolver's refusal naming every
   * package that declares it (`package-scoped-declarations.ts`). Read from
   * `callerPackageId` when one is given (ADR-0150 D3), else environment-wide.
   * Switched on or off: the ledger is read by the caller. A refusal is
   * reported once per name and caller.
   */
  private declaredQueueAnswer(name: string, callerPackageId?: OwnershipQueueCallerPackage): DeclaredNameAnswer<DeclaredQueueItem> {
    const answer = resolveDeclaredName(this.engine()?.registry, 'queue', name, this.declaredItems(), callerPackageId);
    if (answer.status === 'refused') reportRefusedDeclaration(this.logger, this.refusedReported, answer.refusal);
    return answer;
  }

  /** `item`, unless the activation ledger switches its name off. */
  private async switchedOnDeclared(item: DeclaredQueueItem, refuseLedger: boolean): Promise<DeclaredQueueItem | null> {
    const off = await this.switchedOff(QUEUE_ACTIVATION_TYPE, [item.name], refuseLedger);
    return off.has(item.name) ? null : item;
  }

  /** Is `name` a declared queue's name, switched on or off? The authored-row guard's question. */
  isDeclaredQueueName(name: string): boolean {
    return this.declaredItems().some((q) => q.name === name);
  }

  /**
   * The queues in `organizationId` whose member specifications name one of
   * `values` under `kind` — the recompute's look-through from a position, team
   * or business-unit write to the queue-recipient sharing rules it moves.
   *
   * [ADR-0150 D3] Every declared holder's specifications count, not only the
   * names an environment-wide read serves: a name two packages declare is
   * refused for a caller with no package but resolves for a rule whose
   * package reaches one of them, so a position moving in either holder's
   * queue re-evaluates the rules naming it. A rule it does not move answers
   * as before when re-evaluated.
   *
   * A failed member read answers the queues found without it, logged once;
   * under `onFailedRead: 'refuse'` it rejects, for a caller that must not take
   * a partial answer for the whole one.
   */
  async queuesNaming(
    kind: string,
    values: ReadonlySet<string>,
    organizationId: string | null,
    options?: { onFailedRead?: OwnershipQueueFailedReadAnswer },
  ): Promise<string[]> {
    const engine = this.engine();
    if (!engine || values.size === 0) return [];
    const out = new Set<string>();
    if (kind === 'position') {
      for (const q of await this.switchedOnDeclaredHolders()) {
        if (declaredMemberSpecs(q).some((s) => values.has(s.value))) out.add(q.name);
      }
    }
    try {
      const rows = await readMembershipToCompletion(engine, {
        object: QUEUE_MEMBER_OBJECT,
        where: {
          recipient_type: kind,
          ...(organizationId ? { organization_id: organizationId } : {}),
        },
        fields: ['queue', 'recipient_id'],
        subject: `the '${kind}' member rows of the queues${organizationId ? ` in organization '${organizationId}'` : ''}`,
      });
      for (const r of rows ?? []) {
        const queue = str(r.queue);
        const value = str(r.recipient_id);
        if (queue && value && (BU_MEMBER_KINDS.has(kind) || values.has(value))) out.add(queue);
      }
    } catch (err: any) {
      if (options?.onFailedRead === 'refuse') throw err;
      this.warnOnce(`naming::${kind}`, '[queue] member read failed while looking through queues — the rules naming those queues are re-evaluated on their next write', { kind, error: readFailureReason(err) });
    }
    return [...out].sort();
  }

  // ── Expansion ──────────────────────────────────────────────────────────────

  private async expandSpecs(
    specs: readonly QueueMemberSpec[],
    organizationId: string | null,
    pass: ExpansionPass,
  ): Promise<string[]> {
    const users = new Set<string>();
    for (const spec of specs) {
      for (const u of await this.expandSpec(spec, organizationId, pass)) users.add(u);
    }
    return [...users].sort();
  }

  private expandSpec(spec: QueueMemberSpec, organizationId: string | null, pass: ExpansionPass): Promise<string[]> {
    const key = `${spec.type}::${spec.value}`;
    let pending = pass.expansions.get(key);
    if (!pending) {
      pending = this.expandSpecUncached(spec, organizationId, pass).catch((err: any) => {
        // [#29604] Under 'refuse' the specification's failed read is the
        // call's answer — the pass, and so this rejected memo, ends with it.
        if (pass.refuse || err instanceof ActivationLedgerUnreadError) throw err;
        this.warnOnce(`expand::${key}`, '[queue] a member specification could not be expanded — it contributes nobody until it can', {
          type: spec.type, value: spec.value, error: err?.message,
        });
        return [];
      });
      pass.expansions.set(key, pending);
    }
    return pending;
  }

  private async expandSpecUncached(
    spec: QueueMemberSpec,
    organizationId: string | null,
    pass: ExpansionPass,
  ): Promise<string[]> {
    const engine = this.engine();
    if (!engine || !spec.value) return [];
    const team = new TeamGraphService({ engine, organizationId });
    switch (spec.type) {
      case 'user':
        return [spec.value];
      case 'team':
        return team.expandUsers(spec.value);
      case 'position': {
        if (!(await this.positionActive(spec.value, pass))) return [];
        const positions = new PositionGraphService({ engine, organizationId, teamGraph: team });
        return positions.expandPositionUsers(spec.value, organizationId ?? undefined);
      }
      case 'business_unit':
        return new BusinessUnitGraphService({ engine, organizationId, teamGraph: team }).expandUnitMembers(spec.value);
      case 'unit_and_subordinates':
        return new BusinessUnitGraphService({ engine, organizationId, teamGraph: team }).expandUsers(spec.value);
      default:
        return [];
    }
  }

  /**
   * Does any specification reach `userId`? The user-scoped twin of
   * {@link expandSpecs}: a position, a team or a business unit is answered by
   * an indexed holder check rather than a full expansion, the reason
   * `PositionGraphService.holdsPosition` exists.
   *
   * [#29604] Under `onFailedRead: 'refuse'` a specification whose read fails
   * does not end the walk: a later one that reaches the user still answers
   * `true`, because a read that succeeded and found the user is a fact no
   * failure beside it can take away. Only when none reaches does the first
   * failure become the answer — `false` is given only when every read behind it
   * succeeded. Under `'nobody'` no specification rejects (each failed read
   * contributes nobody in place), so the walk is the one it always was.
   */
  private async specsReachUser(
    specs: readonly QueueMemberSpec[],
    userId: string,
    organizationId: string | null,
    pass: ExpansionPass,
  ): Promise<boolean> {
    const engine = this.engine();
    if (!engine) return false;
    let failed: { err: unknown } | undefined;
    for (const spec of specs) {
      if (!spec.value) continue;
      try {
        if (await this.specReachesUser(engine, spec, userId, organizationId, pass)) return true;
      } catch (err) {
        if (!pass.refuse) throw err;
        failed ??= { err };
      }
    }
    if (failed) throw failed.err;
    return false;
  }

  private async specReachesUser(
    engine: OwnershipQueueEngine,
    spec: QueueMemberSpec,
    userId: string,
    organizationId: string | null,
    pass: ExpansionPass,
  ): Promise<boolean> {
    switch (spec.type) {
      case 'user':
        return spec.value === userId;
      case 'team':
        return this.holderCheck(spec, pass, () => teamHasMember(engine, spec.value, userId));
      case 'position': {
        if (!(await this.positionActive(spec.value, pass))) return false;
        const positions = new PositionGraphService({ engine, organizationId });
        return this.holderCheck(spec, pass, () => positions.holdsPosition(userId, spec.value, organizationId ?? undefined));
      }
      case 'business_unit':
      case 'unit_and_subordinates': {
        // Answered once per pass: many queues may name one unit.
        const key = `${spec.type}::${spec.value}::${userId}`;
        let pending = pass.unitChecks.get(key);
        if (!pending) {
          const units = new BusinessUnitGraphService({ engine, organizationId });
          const width = spec.type === 'business_unit' ? 'unit' : 'subtree';
          pending = this.holderCheck(spec, pass, () => units.reachesUser(spec.value, userId, width));
          pass.unitChecks.set(key, pending);
        }
        return pending;
      }
      default:
        return (await this.expandSpec(spec, organizationId, pass)).includes(userId);
    }
  }

  /**
   * [#29503] A team, position or business-unit holder check, answered in the posture the
   * call asked for (module header). The checks themselves (`teamHasMember`,
   * `PositionGraphService.holdsPosition`, `BusinessUnitGraphService.reachesUser`)
   * refuse a failed read instead of
   * answering `false`. Under `onFailedRead: 'nobody'` that specification
   * contributes nobody, logged once — the same answer {@link expandSpec} gives
   * the expansion, so the two twins cannot disagree. Under `'refuse'` (#29604)
   * the check's refusal is passed on, as the expansion's is.
   */
  private async holderCheck(spec: QueueMemberSpec, pass: ExpansionPass, check: () => Promise<boolean>): Promise<boolean> {
    try {
      return await check();
    } catch (err: any) {
      if (pass.refuse) throw err;
      this.warnUnreadHolder(spec, err);
      return false;
    }
  }

  private warnUnreadHolder(spec: QueueMemberSpec, err: any): void {
    this.warnOnce(`holds::${spec.type}::${spec.value}`, '[queue] a member specification could not be read for a holder check — it contributes nobody until it can', {
      type: spec.type, value: spec.value, error: err?.message,
    });
  }

  // ── Reads ──────────────────────────────────────────────────────────────────

  private declaredItems(): DeclaredQueueItem[] {
    const items = this.engine()?.registry?.listItems?.('queue');
    if (!Array.isArray(items)) return [];
    return items.filter((q): q is DeclaredQueueItem => isRecord(q) && typeof q.name === 'string' && q.name !== '');
  }

  /**
   * Every declared queue switched on, one per name (ADR-0150 D3/D4, child E4):
   * a name two packages declare is refused and serves neither — never the
   * first or the last one listed.
   */
  private async activeDeclaredQueues(engine = this.engine()): Promise<DeclaredQueueItem[]> {
    const items = servedDeclarations(this.engine()?.registry, 'queue', this.declaredItems(), (refusal) =>
      reportRefusedDeclaration(this.logger, this.refusedReported, refusal),
    );
    if (items.length === 0) return [];
    const off = await this.switchedOff(QUEUE_ACTIVATION_TYPE, items.map((q) => q.name), false, engine);
    return items.filter((q) => !off.has(q.name));
  }

  /**
   * Every declared queue item switched on, EVERY holder of a name — the
   * look-through's population ({@link queuesNaming}). ⛔ Never a resolution:
   * nothing is served from it, it only says which names a write may move.
   */
  private async switchedOnDeclaredHolders(): Promise<DeclaredQueueItem[]> {
    const items = this.declaredItems();
    if (items.length === 0) return [];
    const off = await this.switchedOff(QUEUE_ACTIVATION_TYPE, [...new Set(items.map((q) => q.name))]);
    return items.filter((q) => !off.has(q.name));
  }

  /**
   * The organization's `sys_queue` row named `name`. A failed read resolves
   * the name nowhere, logged once — or, under `refuse` (#29604), rejects with
   * a sentence naming the read: whether the queue exists is itself unknown.
   */
  private async authoredQueueRow(
    engine: OwnershipQueueEngine,
    name: string,
    organizationId: string | null,
    refuse = false,
  ): Promise<Record<string, unknown> | null> {
    try {
      const rows = await engine.find(QUEUE_OBJECT, {
        where: { name, ...(organizationId ? { organization_id: organizationId } : {}) },
        fields: ['id', 'name', 'label', 'organization_id'],
        limit: 1,
        context: SYSTEM_CTX,
      });
      return Array.isArray(rows) && isRecord(rows[0]) ? rows[0] : null;
    } catch (err: any) {
      if (refuse) {
        throw Object.assign(
          new Error(`the ${QUEUE_OBJECT} row of queue '${name}'${organizationId ? ` in organization '${organizationId}'` : ''} could not be read: ${err?.message ?? String(err)}`),
          { cause: err },
        );
      }
      this.warnOnce('read::sys_queue', '[queue] sys_queue read failed — authored queues resolve nowhere until it succeeds', { error: err?.message });
      return null;
    }
  }

  private async authoredQueueNames(
    engine: OwnershipQueueEngine,
    organizationId: string | null,
    declaredNames: ReadonlySet<string>,
  ): Promise<string[]> {
    try {
      const rows = await readMembershipToCompletion(engine, {
        object: QUEUE_OBJECT,
        where: organizationId ? { organization_id: organizationId } : {},
        fields: ['name'],
        subject: `the authored queues${organizationId ? ` of organization '${organizationId}'` : ''}`,
      });
      const out: string[] = [];
      for (const r of rows ?? []) {
        const name = str(r.name);
        // A row under a declared name is not a second queue (the guard refuses
        // the write; a row that predates the declaration is reported there).
        if (name && !declaredNames.has(name)) out.push(name);
      }
      return out;
    } catch (err: any) {
      this.warnOnce('read::sys_queue', '[queue] sys_queue read failed — authored queues resolve nowhere until it succeeds', { error: readFailureReason(err) });
      return [];
    }
  }

  /**
   * The organization's `sys_queue_member` rows for `names`, grouped by queue.
   * A failed read counts no authored member, logged once — or, under `refuse`
   * (#29604), passes the walk's refusal on, which names the read.
   */
  private async authoredMemberSpecs(
    engine: OwnershipQueueEngine,
    names: readonly string[],
    organizationId: string | null,
    refuse = false,
  ): Promise<Map<string, QueueMemberSpec[]>> {
    const out = new Map<string, QueueMemberSpec[]>();
    if (names.length === 0) return out;
    try {
      const rows = await readMembershipToCompletion(engine, {
        object: QUEUE_MEMBER_OBJECT,
        where: {
          queue: names.length === 1 ? names[0] : { $in: [...names] },
          ...(organizationId ? { organization_id: organizationId } : {}),
        },
        fields: ['queue', 'recipient_type', 'recipient_id'],
        subject: `the member rows of ${names.length === 1 ? `queue '${names[0]}'` : `${names.length} queues`}${organizationId ? ` in organization '${organizationId}'` : ''}`,
      });
      for (const r of rows ?? []) {
        const queue = str(r.queue);
        const type = str(r.recipient_type);
        const value = str(r.recipient_id);
        if (!queue || !type || !value || !MEMBER_KINDS.has(type)) continue;
        const list = out.get(queue) ?? [];
        list.push({ type: type as QueueMemberSpec['type'], value });
        out.set(queue, list);
      }
    } catch (err: any) {
      if (refuse) throw err;
      this.warnOnce('read::sys_queue_member', '[queue] sys_queue_member read failed — authored members count as nobody until it succeeds', { error: readFailureReason(err) });
    }
    return out;
  }

  /**
   * A deactivated position confers nothing, here as for a sharing rule's
   * position recipient: read from the activation ledger, no row = active.
   */
  private async positionActive(name: string, pass: ExpansionPass): Promise<boolean> {
    if (pass.purpose === 'addressing') return true;
    const memo = pass.positionActive.get(name);
    if (memo !== undefined) return memo;
    const verdict = !(await this.switchedOff('position', [name], pass.refuseLedger)).has(name);
    pass.positionActive.set(name, verdict);
    return verdict;
  }

  /**
   * The names of `type` the activation ledger switches off. A composition with
   * no ledger object issues no read; a failed read switches nothing off for
   * this call and says so, or rejects under `refuse`.
   */
  private async switchedOff(type: string, names: readonly string[], refuse = false, engine = this.engine()): Promise<Set<string>> {
    const off = new Set<string>();
    if (!engine || names.length === 0) return off;
    const getObject = engine.registry?.getObject;
    if (typeof getObject === 'function' && !getObject.call(engine.registry, METADATA_ACTIVATION_TABLE)) return off;
    try {
      const rows = await engine.find(METADATA_ACTIVATION_TABLE, {
        filter: { metadata_type: type, name: names.length === 1 ? names[0] : { $in: [...names] } },
        fields: ['metadata_type', 'name', 'active'],
        limit: names.length,
        context: SYSTEM_CTX,
      });
      for (const row of (Array.isArray(rows) ? rows : []) as Array<{ name?: unknown; active?: unknown }>) {
        if (row.active === false || row.active === 0) off.add(String(row.name));
      }
    } catch (err: any) {
      if (refuse) throw new ActivationLedgerUnreadError(type, names, err);
      this.warnOnce(`ledger::${type}`, `[queue] ${METADATA_ACTIVATION_TABLE} read failed — '${type}' items treated as switched ON for this call`, { error: err?.message });
    }
    return off;
  }

  private warnOnce(key: string, message: string, meta: Record<string, unknown>): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.logger?.warn?.(message, meta);
  }
}

/** Does any of a declared rule's entries route into a queue? */
function routesToQueue(entries: unknown): boolean {
  return Array.isArray(entries) && entries.some((e) => isRecord(e) && isRecord(e.assignTo) && e.assignTo.type === 'queue');
}

/** A declared queue's member specifications — positions, by the schema's own rule. */
function declaredMemberSpecs(q: DeclaredQueueItem): QueueMemberSpec[] {
  const out: QueueMemberSpec[] = [];
  for (const m of Array.isArray(q.members) ? q.members : []) {
    const value = str(m?.value);
    if (m?.type === 'position' && value) out.push({ type: 'position', value });
  }
  return out;
}

/** Does any of a queue's specifications read the business-unit graph? */
export function specsReadBusinessUnits(specs: readonly QueueMemberSpec[]): boolean {
  return specs.some((s) => BU_MEMBER_KINDS.has(s.type));
}
