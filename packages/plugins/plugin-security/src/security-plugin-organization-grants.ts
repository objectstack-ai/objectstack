// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0105 D4] A row is judged by the grants held in the row's own organization.
 *
 * Under the `group` posture one operation reaches the rows of every organization
 * the caller is a member of. The authorization middleware judges an operation
 * under ONE set of grants, and that stays true: {@link judgeByRowOrganization}
 * runs it once per FACE (`@objectstack/core`, `organization-grants.ts`), a face
 * being the organizations in which the caller holds the same things.
 *
 *  - A READ, or a write that selects its rows with a filter: every face runs the
 *    whole middleware up to the point where it would hand the operation on. The
 *    scopes they composed are then OR-ed, each bounded to its organizations, and
 *    the operation runs once. A face that holds no grant on the object
 *    contributes no rows; where none does, the caller gets the refusal the
 *    active organization's grants answer.
 *  - A write that names its row runs under the grants of that row's organization.
 *  - An INSERT runs under the grants of the organization each row lands in. One
 *    refused row refuses the whole write.
 *  - A row that ends in another organization than the one it was judged under (a
 *    re-pointed `organization_id`, or one a hook set) also needs the create
 *    permission there ({@link assertMayLandIn}).
 *
 * Fields: a query names its fields once for all its rows, so a field one
 * contributing organization withholds may not appear in the query's filter,
 * order or grouping. A returned row that names its organization is masked by that
 * organization's rules. Where a row does not name one, every contributing
 * organization's mask applies.
 *
 * Nothing here runs for a caller who holds the same in every organization it
 * reaches, for a system context, or under the other postures.
 */

import {
  anyOrganizationScope,
  callerOfOrganizationFace,
  ORGANIZATION_FACE_KEY,
  ORGANIZATION_FACES_KEY,
  organizationFaceMarkOf,
  organizationFacesOf,
  organizationScopeOf,
  type OrganizationFace,
  type OrganizationScope,
} from '@objectstack/core';
import { markFilterSubtreeProvenance } from '@objectstack/spec/data';
import { postureUsesUnionScope, type PermissionSet, type TenantLayer0Verdict } from '@objectstack/spec/security';
import type { SecurityPlugin } from './security-plugin.js';
import { isGuestEnvelope, requiredCapsForOperation } from './security-plugin.js';
import { PermissionDeniedError } from './errors.js';
import { delegatedOrganizationRefusal } from './explain-engine.js';
import { dropStagedMembership } from './object-membership-keys.js';
import type { AuthzMiddlewareFn } from './record-row-write-probe.js';
import { RLS_DENY_FILTER } from './rls-compiler.js';
import { storedFormCheckJudge } from './rls-check-stored-form.js';
import type { WriteImageCheckSeam } from './security-plugin-authz-middleware.js';
import { installWriteOptionTenantKeysWall } from './write-option-tenant-keys-wall.js';

/**
 * The `SecurityPlugin` members the functions below read — every one of them,
 * and no other; each function's `this` is the `Pick` of the members IT reads.
 */
export interface OrganizationGrantsHost {
  readonly engineOperationScope: SecurityPlugin['engineOperationScope'];
  readonly logger: SecurityPlugin['logger'];
  readonly permissionEvaluator: SecurityPlugin['permissionEvaluator'];
  readonly ql: SecurityPlugin['ql'];
  readonly tenancyPosture: SecurityPlugin['tenancyPosture'];
  addressedByIdWriteId: SecurityPlugin['addressedByIdWriteId'];
  addressedPredicateWrite: SecurityPlugin['addressedPredicateWrite'];
  computeTenantLayer0Only: SecurityPlugin['computeTenantLayer0Only'];
  computeWriteCheckFilter: SecurityPlugin['computeWriteCheckFilter'];
  extractSingleId: SecurityPlugin['extractSingleId'];
  getObjectSecurityMeta: SecurityPlugin['getObjectSecurityMeta'];
  resolveDelegatorForContext: SecurityPlugin['resolveDelegatorForContext'];
  resolvePermissionSetsForContext: SecurityPlugin['resolvePermissionSetsForContext'];
  writeCheckFieldOptions: SecurityPlugin['writeCheckFieldOptions'];
}

type PlanHost = Pick<
  OrganizationGrantsHost,
  'computeTenantLayer0Only' | 'resolveDelegatorForContext' | 'resolvePermissionSetsForContext' | 'tenancyPosture'
>;

/**
 * Restricts a read this plugin issues for one face to that face's
 * organizations. The face itself is not carried: every row is planned again by
 * its own organization.
 */
const ORGANIZATION_ROWS_KEY = '__organizationRows';

const isOrganization = (id: unknown): id is string => typeof id === 'string' && id !== '';

const activeOrganizationOf = (context: any): string | undefined =>
  isOrganization(context?.tenantId) ? context.tenantId : undefined;

/** The caller's own envelope, with nothing left that was resolved for one organization. */
function callerEnvelopeOf(context: any): any {
  let caller = callerOfOrganizationFace(context);
  if (caller !== context) dropStagedMembership(caller);
  else if (context && typeof context === 'object' && ORGANIZATION_ROWS_KEY in context) caller = { ...context };
  else return context;
  delete caller[ORGANIZATION_ROWS_KEY];
  return caller;
}

/**
 * The context of a read that lists, for a face, the rows its predicate write
 * selects: the caller's own, bounded to the face's organizations.
 */
export function rowSelectionContextOf(context: Record<string, unknown>): Record<string, unknown> {
  const face = organizationFaceMarkOf(context);
  return face ? { [ORGANIZATION_ROWS_KEY]: face.organizationIds } : {};
}

/**
 * The faces that judge the rows `operation` may reach on `object`, the active
 * organization's first; `null` when the caller's own envelope judges them all.
 *
 * Only rows the Layer 0 wall bounds to organizations have one to be judged by.
 * An object outside the tenancy machinery, and one a platform operator reaches
 * across the wall, keep the caller's own grants.
 */
export async function planOrganizationFaces(
  this: PlanHost,
  object: string,
  operation: string,
  context: any,
): Promise<OrganizationFace[] | null> {
  if (!postureUsesUnionScope(this.tenancyPosture)) return null;
  if (!context || typeof context !== 'object' || context.isSystem || !context.userId) return null;
  if (isGuestEnvelope(context) || context.publicFormGrant) return null;
  const reach: unknown = context.accessible_org_ids;
  if (!Array.isArray(reach) || reach.length === 0) return null;

  let faces: OrganizationFace[] | null;
  if (context.onBehalfOf?.userId) {
    // The delegated principal's own ceiling is the same in every organization;
    // the person it acts for holds something different in each.
    const delegator = await this.resolveDelegatorForContext(context);
    if (delegator.kind !== 'resolved') return null;
    if (delegatedOrganizationRefusal(context, delegator.context, this.tenancyPosture) !== undefined) return null;
    // An organization the delegator is no member of holds no row for the pair.
    const shared = delegator.context.accessible_org_ids;
    faces = organizationFacesOf(delegator.context, reach.filter((id) => Array.isArray(shared) && shared.includes(id)))?.map(({ organizationIds }) => ({
      organizationIds,
      context: { ...context, [ORGANIZATION_FACE_KEY]: { organizationIds } },
    })) ?? null;
  } else {
    faces = organizationFacesOf(context, reach);
  }
  if (!faces) return null;

  const { tenantLayer0Verdict } = await this.computeTenantLayer0Only(
    () => this.resolvePermissionSetsForContext(context), object, operation, context,
  );
  if (tenantLayer0Verdict.kind !== 'organizations') return null;
  const admitted = new Set(tenantLayer0Verdict.organizationIds);
  const bounded = faces
    .map((face) => ({ ...face, organizationIds: face.organizationIds.filter((id) => admitted.has(id)) }))
    .filter((face) => face.organizationIds.length > 0);
  if (bounded.length === 0) return null;
  for (const face of bounded) dropStagedMembership(face.context);
  return bounded;
}

/** `face` for an operation that SELECTS rows: Layer 0 admits that face's organizations only. */
function selectingContextOf(face: OrganizationFace): any {
  return { ...face.context, [ORGANIZATION_FACE_KEY]: { organizationIds: face.organizationIds, rows: true } };
}

/** The organization a stored row belongs to, read past every scope; `undefined` when there is none to name. */
async function organizationOfRow(
  host: Pick<OrganizationGrantsHost, 'ql'>,
  object: string,
  id: unknown,
  context: any,
): Promise<string | undefined> {
  if (id === undefined || id === null || typeof host.ql?.findOne !== 'function') return undefined;
  const transaction = context?.transaction;
  const row = await host.ql.findOne(object, {
    where: { id: typeof id === 'bigint' ? String(id) : id },
    fields: ['id', 'organization_id'],
    context: { isSystem: true, ...(transaction !== undefined ? { transaction } : {}) } as any,
  });
  const organizationId = (row as { organization_id?: unknown } | null | undefined)?.organization_id;
  return isOrganization(organizationId) ? organizationId : undefined;
}

/** The face covering `organizationId`; the active organization's where none does. */
function faceOf(faces: readonly OrganizationFace[], organizationId: string | undefined): OrganizationFace {
  return faces.find((face) => organizationId !== undefined && face.organizationIds.includes(organizationId)) ?? faces[0];
}

/**
 * The envelope that judges ONE record: the caller's, with the grants of the
 * record's organization. An envelope already carrying a face was chosen for the
 * record by its caller, and stays.
 */
export async function contextForRecord(
  this: PlanHost & Pick<OrganizationGrantsHost, 'ql'>,
  object: string,
  recordId: unknown,
  operation: string,
  context: any,
): Promise<any> {
  const mark = organizationFaceMarkOf(context);
  if (mark && !mark.rows) return context;
  const caller = callerEnvelopeOf(context);
  const faces = await planOrganizationFaces.call(this, object, operation, caller);
  if (!faces) return caller;
  return faceOf(faces, await organizationOfRow(this, object, recordId, caller)).context;
}

/**
 * {@link contextForRecord} for a record REACHED from the one an envelope was
 * chosen for (a detail's master): chosen anew, by the reached record's own
 * organization.
 */
export async function contextForReachedRecord(
  this: PlanHost & Pick<OrganizationGrantsHost, 'ql'>,
  object: string,
  recordId: unknown,
  operation: string,
  context: any,
): Promise<any> {
  if (!postureUsesUnionScope(this.tenancyPosture)) return context;
  return contextForRecord.call(this, object, recordId, operation, callerEnvelopeOf(context));
}

/** {@link contextForRecord} for many records of one object: the envelope for each id, in order. */
export async function contextsForRecords(
  this: PlanHost & Pick<OrganizationGrantsHost, 'ql'>,
  object: string,
  recordIds: readonly string[],
  operation: string,
  context: any,
): Promise<any[]> {
  const mark = organizationFaceMarkOf(context);
  if (mark && !mark.rows) return recordIds.map(() => context);
  const caller = callerEnvelopeOf(context);
  const faces = await planOrganizationFaces.call(this, object, operation, caller);
  if (!faces) return recordIds.map(() => caller);
  const organizationOf = new Map<string, string | undefined>();
  if (typeof this.ql?.find === 'function' && recordIds.length > 0) {
    const rows = await this.ql.find(object, {
      where: { id: { $in: [...new Set(recordIds)] } },
      fields: ['id', 'organization_id'],
      limit: recordIds.length,
      context: { isSystem: true } as any,
    });
    for (const row of Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : []) {
      if (row?.id != null && isOrganization(row.organization_id)) organizationOf.set(String(row.id), row.organization_id);
    }
  }
  return recordIds.map((id) => faceOf(faces, organizationOf.get(String(id))).context);
}

/**
 * One scope per face, OR-ed, each bounded to its organizations. `scopeOf`
 * answers a face's scope: `undefined` for no restriction beyond its
 * organizations, `null` for no rows. `null` when the caller's own envelope
 * judges every row, and the caller of this asks its question once.
 */
export async function scopePerOrganization(
  this: PlanHost,
  object: string,
  operation: string,
  context: any,
  scopeOf: (faceContext: any) => Promise<Record<string, unknown> | undefined | null>,
): Promise<{ filter: Record<string, unknown> | null } | null> {
  if (organizationFaceMarkOf(context)) return null;
  const faces = await planOrganizationFaces.call(this, object, operation, callerEnvelopeOf(context));
  if (!faces) return null;
  const scopes: OrganizationScope[] = [];
  for (const face of faces) {
    const scope = await scopeOf(selectingContextOf(face));
    if (scope !== null) scopes.push(organizationScopeOf(face.organizationIds, scope ?? null));
  }
  return { filter: anyOrganizationScope(scopes) };
}

/** The envelopes of the faces that may read `object`; `null` when the caller's own judges every row. */
export async function readingContextsPerOrganization(
  this: PlanHost,
  object: string,
  context: any,
  reads: (faceContext: any) => Promise<boolean>,
): Promise<any[] | null> {
  if (organizationFaceMarkOf(context)) return null;
  const faces = await planOrganizationFaces.call(this, object, 'find', callerEnvelopeOf(context));
  if (!faces) return null;
  const reading: any[] = [];
  for (const face of faces) {
    const faceContext = selectingContextOf(face);
    if (await reads(faceContext)) reading.push(faceContext);
  }
  return reading;
}

/**
 * The fields `ask` answers in EVERY organization whose rows the caller may read
 * on `object`. A projection names its fields once for all its rows, so a field
 * one of them withholds is in none. `null` when the caller's own envelope
 * answers for every row.
 */
export async function fieldsInEveryOrganization(
  this: { readingContextsPerOrganization: SecurityPlugin['readingContextsPerOrganization']; canReadObject: SecurityPlugin['canReadObject'] },
  object: string,
  context: any,
  ask: (faceContext: any) => Promise<string[] | undefined>,
): Promise<{ fields: string[] | undefined } | null> {
  const reading = await this.readingContextsPerOrganization(object, context, (c) => this.canReadObject(object, c));
  if (!reading || reading.length === 0) return null;
  const answers = await Promise.all(reading.map(ask));
  if (answers.some((fields) => fields === undefined)) return { fields: undefined };
  return { fields: answers[0]!.filter((field) => answers.every((fields) => fields!.includes(field))) };
}

/**
 * Refuse a row that lands in an organization none of the operation's own gates
 * judged it for, unless the caller may create it there: the object's create
 * permission, its capabilities, and the create `check` on the stored row.
 */
async function assertMayLandIn(
  host: Pick<
    OrganizationGrantsHost,
    | 'computeWriteCheckFilter' | 'getObjectSecurityMeta' | 'logger' | 'permissionEvaluator'
    | 'resolveDelegatorForContext' | 'resolvePermissionSetsForContext' | 'writeCheckFieldOptions'
  >,
  object: string,
  operation: string,
  face: OrganizationFace,
  rows: readonly Record<string, unknown>[],
): Promise<void> {
  const refuse = (reason: string): never => {
    const developerMessage =
      `[Security] Access denied: the ${operation} would place '${object}' in an organization where the caller ` +
      `may not create it (${reason})`;
    host.logger?.warn?.(developerMessage, { object, operation, userId: face.context?.userId });
    throw new PermissionDeniedError(
      `[Security] Access denied: the ${operation} would place '${object}' in an organization where you may not create it`,
      { operation, object },
      developerMessage,
    );
  };
  const meta = await host.getObjectSecurityMeta(object);
  const required = requiredCapsForOperation(meta.requiredPermissions, 'insert');
  const parts: Record<string, unknown>[] = [];
  const legs: Array<{ context: any; sets: PermissionSet[] }> = [
    { context: face.context, sets: await host.resolvePermissionSetsForContext(face.context) },
  ];
  if (face.context?.onBehalfOf?.userId) {
    const delegator = await host.resolveDelegatorForContext(face.context);
    if (delegator.kind !== 'resolved') return refuse('the delegating principal does not resolve');
    legs.push({ context: delegator.context, sets: await host.resolvePermissionSetsForContext(delegator.context) });
  }
  for (const { context, sets } of legs) {
    if (sets.length === 0 || !host.permissionEvaluator.checkObjectPermission('insert', object, sets, { isPrivate: meta.isPrivate })) {
      refuse('no create permission there');
    }
    const held = host.permissionEvaluator.getSystemPermissions(sets);
    if (required.some((cap) => !held.has(cap))) refuse('a required capability is missing there');
    const check = await host.computeWriteCheckFilter(sets, object, 'insert', context);
    if (check) parts.push(check);
  }
  if (parts.length === 0) return;
  const judge = storedFormCheckJudge(parts, await host.writeCheckFieldOptions(object));
  if (!rows.every((row) => judge(row))) refuse('a row-level check there refuses the row');
}

/** One face's run of the middleware: the operation it was handed, and what it composed on it. */
interface FaceRun {
  face: OrganizationFace;
  opCtx: any;
}

/** The terms the middleware added to a branch's predicate, the caller's own `where` left out. */
function scopesAddedTo(composed: unknown, callerWhere: unknown): Record<string, unknown>[] {
  if (composed === undefined || composed === null || composed === callerWhere) return [];
  if (!callerWhere) return [composed as Record<string, unknown>];
  return ((composed as { $and: Record<string, unknown>[] }).$and).slice(1);
}

/** The scope of one run: what the middleware composed under its face, for that face's organizations. */
function scopeOfRun(run: FaceRun, callerWhere: unknown): OrganizationScope {
  return organizationScopeOf(organizationsReachedBy(run), scopesAddedTo(run.opCtx.ast?.where, callerWhere));
}

/** The organizations of a run's face its recorded Layer 0 verdict admits. */
function organizationsReachedBy({ face, opCtx }: FaceRun): string[] {
  const verdict = opCtx.tenantLayer0Verdict as TenantLayer0Verdict | undefined;
  if (verdict?.kind === 'deny') return [];
  if (verdict?.kind !== 'organizations') return face.organizationIds;
  return face.organizationIds.filter((id) => verdict.organizationIds.includes(id));
}

/**
 * The stored-row check of an operation judged under several faces: each row is
 * judged by the run of the organization it is stored in, and a row no run judged
 * for its organization must be one the caller may create there.
 */
function storedRowCheckOf(
  host: OrganizationGrantsHost,
  opCtx: any,
  runs: readonly FaceRun[],
  faces: readonly OrganizationFace[],
  landing: string | undefined,
): WriteImageCheckSeam | undefined {
  const seams = runs.map((run) => run.opCtx.postHookWriteImageCheck as WriteImageCheckSeam | undefined);
  if (seams.every((seam) => !seam)) return undefined;
  let honoured = false;
  return {
    get honoured() { return honoured; },
    set honoured(value) {
      honoured = value === true;
      for (const seam of seams) if (seam) seam.honoured = honoured;
    },
    ...(seams.every((seam) => seam?.judgesOrganization === true) ? { judgesOrganization: true } : {}),
    async evaluate(rows) {
      const byRun = new Map<number, Record<string, unknown>[]>();
      const landed = new Map<OrganizationFace, Record<string, unknown>[]>();
      const add = <K>(map: Map<K, Record<string, unknown>[]>, key: K, row: Record<string, unknown>) => {
        const list = map.get(key);
        if (list) list.push(row); else map.set(key, [row]);
      };
      for (const row of rows) {
        const organizationId = isOrganization(row?.organization_id) ? row.organization_id : undefined;
        // A write by id was judged for the organization its row is in now.
        const own = runs.length === 1 ? 0 : runs.findIndex((run) => organizationId !== undefined && run.face.organizationIds.includes(organizationId));
        add(byRun, own < 0 ? 0 : own, row);
        if (organizationId === undefined) continue;
        const judged = own >= 0 && runs[own].face.organizationIds.includes(organizationId) && landing === undefined;
        const target = faces.find((face) => face.organizationIds.includes(organizationId));
        if (!judged && target) add(landed, target, row);
      }
      for (const [index, own] of byRun) await seams[index]?.evaluate(own);
      for (const [face, own] of landed) await assertMayLandIn(host, opCtx.object, opCtx.operation, face, own);
    },
  };
}

/** The caller's envelope for the rest of the chain: its own grants, and the faces the operation was judged under. */
function judgedEnvelope(caller: any, runs: readonly FaceRun[]): any {
  const stamps: Record<string, unknown> = {};
  if (runs.length === 1) {
    // One face judged the whole operation, so what it stamped holds for it all.
    // A staged membership was read under that face, and stays with it.
    for (const [key, value] of Object.entries(runs[0].opCtx.context ?? {})) {
      if (key.startsWith('__') && key !== ORGANIZATION_FACE_KEY && key !== '__rlsMembershipStaged') stamps[key] = value;
    }
  }
  return {
    ...caller,
    ...stamps,
    [ORGANIZATION_FACES_KEY]: runs.map((run) => ({ organizationIds: run.face.organizationIds, context: run.opCtx.context })),
  };
}

const RESULT_ROW_OPERATIONS: ReadonlySet<unknown> = new Set(['find', 'findOne', 'insert', 'update']);

/**
 * Which run masks which returned row: by the row's own organization where every
 * row names one, `null` where one does not.
 */
function rowsByRun(result: unknown, operation: unknown, runs: readonly FaceRun[]): number[] | null {
  if (!RESULT_ROW_OPERATIONS.has(operation) || !result || typeof result !== 'object') return null;
  const owners: number[] = [];
  for (const row of Array.isArray(result) ? result : [result]) {
    const organizationId = (row as { organization_id?: unknown } | null)?.organization_id;
    const index = runs.findIndex((run) => run.face.organizationIds.includes(organizationId as string));
    if (index < 0) return null;
    owners.push(index);
  }
  return owners;
}

/** What {@link judgeByRowOrganization} runs per face: the authorization middleware's body. */
export function judgeByRowOrganization(this: OrganizationGrantsHost, judge: AuthzMiddlewareFn): AuthzMiddlewareFn {
  // eslint-disable-next-line @typescript-eslint/no-this-alias
  const host = this;

  /** The whole operation under one face: a write that names its row, or whose rows all land in one organization. */
  const runUnder = async (
    opCtx: any, chainNext: () => Promise<void>, caller: any,
    face: OrganizationFace, faces: readonly OrganizationFace[],
  ): Promise<void> => {
    opCtx.context = face.context;
    let downstream = caller;
    try {
      await judge(opCtx, async () => {
        const judged = opCtx.context;
        const run: FaceRun = { face, opCtx: { context: judged, postHookWriteImageCheck: opCtx.postHookWriteImageCheck } };
        const check = storedRowCheckOf(host, opCtx, [run], faces, undefined);
        if (check) opCtx.postHookWriteImageCheck = check;
        downstream = judgedEnvelope(caller, [run]);
        opCtx.context = downstream;
        try {
          await chainNext();
        } finally {
          opCtx.context = judged;
        }
      });
    } finally {
      opCtx.context = downstream;
    }
  };

  /** The operation under every face at once: composed per face, run once. */
  const runUnderEach = async (
    opCtx: any, chainNext: () => Promise<void>, caller: any, faces: readonly OrganizationFace[],
    parts: ReadonlyArray<{ face: OrganizationFace; data?: unknown }>,
    options: { selects: boolean; mayNarrow: boolean; landing?: string },
  ): Promise<void> => {
    const outerScope = host.engineOperationScope.getStore();
    const callerWhere = opCtx.ast?.where;
    const refusals: PermissionDeniedError[] = [];
    const runs: FaceRun[] = [];
    let owners: number[] | null = null;
    const maskedParts: unknown[][] = [];
    let masked: unknown;

    const operate = async (): Promise<void> => {
      if (runs.length === 0) {
        const refusal = refusals[0];
        host.logger?.warn?.((refusal as { developerMessage?: string }).developerMessage ?? refusal.message, {
          object: opCtx.object, operation: opCtx.operation, userId: caller?.userId ?? 'unknown',
        });
        throw refusal;
      }
      const reached = runs.flatMap(organizationsReachedBy);
      const verdict: TenantLayer0Verdict = reached.length > 0
        ? { kind: 'organizations', organizationIds: reached }
        : { kind: 'deny' };
      if (options.selects && opCtx.ast) {
        const scope = markFilterSubtreeProvenance(
          anyOrganizationScope(runs.map((run) => scopeOfRun(run, callerWhere))) ?? { ...RLS_DENY_FILTER }, 'policy',
        );
        if (callerWhere && typeof callerWhere === 'object' && callerWhere === opCtx.options?.where) {
          markFilterSubtreeProvenance(callerWhere, 'author');
        }
        opCtx.ast.where = callerWhere ? { $and: [callerWhere, scope] } : scope;
        opCtx.tenantLayer0Verdict = verdict;
      }
      installWriteOptionTenantKeysWall(opCtx, verdict);
      const check = storedRowCheckOf(host, opCtx, runs, faces, options.landing);
      if (check) opCtx.postHookWriteImageCheck = check;
      opCtx.context = judgedEnvelope(caller, runs);
      await chainNext();
      owners = rowsByRun(opCtx.result, opCtx.operation, runs);
      masked = opCtx.result;
    };

    const enter = async (index: number): Promise<void> => {
      if (index === parts.length) return operate();
      const { face, data } = parts[index];
      const branch: any = {
        ...opCtx,
        object: opCtx.object,
        context: options.selects && options.landing === undefined ? selectingContextOf(face) : { ...face.context },
        ...(opCtx.ast ? { ast: { ...opCtx.ast } } : {}),
        ...(data !== undefined ? { data } : {}),
        quietGateRefusals: options.mayNarrow,
        objectGatePassed: false,
      };
      let position = -1;
      try {
        await host.engineOperationScope.run(outerScope as true, () => judge(branch, async () => {
          position = runs.push({ face, opCtx: branch }) - 1;
          await enter(index + 1);
          // Each run masks what it is handed back.
          const list = Array.isArray(opCtx.result) ? opCtx.result : [opCtx.result];
          branch.result = !owners ? masked : Array.isArray(opCtx.result)
            ? list.filter((_: unknown, i: number) => owners![i] === position)
            : owners[0] === position ? opCtx.result : undefined;
        }));
      } catch (refusal) {
        const holdsNoGrant = position < 0 && branch.objectGatePassed !== true && refusal instanceof PermissionDeniedError;
        if (!options.mayNarrow || !holdsNoGrant) throw refusal;
        refusals.push(refusal);
        return enter(index + 1);
      }
      if (!owners) masked = branch.result;
      else maskedParts[position] = Array.isArray(branch.result) ? [...branch.result] : [branch.result];
    };

    await enter(0);
    const byRow = owners as number[] | null;
    opCtx.result = !byRow
      ? masked
      : Array.isArray(opCtx.result)
        ? byRow.map((run) => maskedParts[run].shift())
        : maskedParts[byRow[0]][0];
  };

  return async (opCtx, chainNext) => {
    const given = opCtx.context;
    const caller = callerEnvelopeOf(given);
    const bound: unknown = (given as Record<string, unknown> | undefined)?.[ORGANIZATION_ROWS_KEY];
    if (caller !== given) opCtx.context = caller;
    let faces = await planOrganizationFaces.call(host, opCtx.object, opCtx.operation, caller);
    if (faces && Array.isArray(bound)) {
      faces = faces
        .map((face) => ({ ...face, organizationIds: face.organizationIds.filter((id) => bound.includes(id)) }))
        .filter((face) => face.organizationIds.length > 0);
    }
    if (!faces || faces.length === 0) return judge(opCtx, chainNext);

    if (opCtx.operation === 'insert') {
      // A row that names no organization is stamped with the one the write's
      // options name, else the active one.
      const asked: unknown = (opCtx.options as { tenantId?: unknown } | null | undefined)?.tenantId;
      const unnamed = isOrganization(asked) ? asked : activeOrganizationOf(caller);
      const landsIn = (row: unknown): OrganizationFace => {
        const named = (row as { organization_id?: unknown } | null | undefined)?.organization_id;
        return faceOf(faces, isOrganization(named) ? named : unnamed);
      };
      const rows: unknown[] = Array.isArray(opCtx.data) ? opCtx.data : [opCtx.data];
      const byFace = new Map<OrganizationFace, unknown[]>();
      for (const row of rows) byFace.set(landsIn(row), [...(byFace.get(landsIn(row)) ?? []), row]);
      if (byFace.size <= 1) return runUnder(opCtx, chainNext, caller, [...byFace.keys()][0] ?? faces[0], faces);
      return runUnderEach(opCtx, chainNext, caller, faces, [...byFace].map(([face, data]) => ({ face, data })), {
        selects: false, mayNarrow: false,
      });
    }

    const isRead = ['find', 'findOne', 'count', 'aggregate'].includes(opCtx.operation);
    if (isRead || host.addressedPredicateWrite(opCtx, false, false)) {
      const named = (opCtx.data as { organization_id?: unknown } | null | undefined)?.organization_id;
      return runUnderEach(opCtx, chainNext, caller, faces, faces.map((face) => ({ face })), {
        selects: true,
        mayNarrow: true,
        ...(opCtx.operation === 'update' && isOrganization(named) ? { landing: named } : {}),
      });
    }

    const id = host.addressedByIdWriteId(opCtx, false, false) ?? host.extractSingleId(opCtx);
    // A recycle-bin verb names no live row; the engine says which organization
    // the entry's rows belong to. Naming neither, it reaches every organization's
    // entries, so every organization's grants must admit it.
    const entryOrganization = opCtx.addressedOrganizationId;
    if (id === null || id === undefined) {
      if (entryOrganization === undefined && (opCtx.operation === 'purge' || opCtx.operation === 'restore')) {
        return runUnderEach(opCtx, chainNext, caller, faces, faces.map((face) => ({ face })), { selects: false, mayNarrow: false });
      }
      return runUnder(opCtx, chainNext, caller, faceOf(faces, entryOrganization), faces);
    }
    return runUnder(
      opCtx, chainNext, caller,
      faceOf(faces, entryOrganization ?? await organizationOfRow(host, opCtx.object, id, caller)), faces,
    );
  };
}
