// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38660] Save admission, tenancy and permission scoping: the bodies of
 * `admitSources`, `admissionDeps`, `admitAuthoredSource`,
 * `unmountedAdapterSaveText`, `reportGateFailure`, `readTenancyPosture`,
 * `scopeByOrganization`, `sourcesForObject`, `applyPermissionFilter`, moved out of
 * `knowledge-service.ts` whole.
 *
 * A MOVE, not a redesign. Each function below is the body of the
 * `KnowledgeService` member of the same name as it stood, re-indented one
 * level and otherwise unedited (a line inside a string or template literal
 * keeps its bytes). The member stays on the class as a one-call stub with its
 * signature, so the published declaration, an instance spy and a subclass
 * override are what they were; the class imports this module as
 * `KnowledgeAdmissionFacet`. A public member keeps its docblock on the class, the
 * contract; a private member's docblock moved here with its body. The state
 * stays on `KnowledgeService`.
 *
 * A body reaches the service through `this`, typed as the part of
 * {@link KnowledgeAdmissionHost} it reads: the stub hands it the host the class's static
 * block builds once per service (`knowledge-service-host.ts`), whose methods call the
 * service at call time and whose fields are getters (and a setter for a field
 * a body assigns). A body that reads nothing of the service is called without
 * one. The module imports `knowledge-service.ts` for types only, so the two
 * form no evaluation cycle. `index.ts` re-exports nothing from this module.
 */

import type { IDataEngine } from '@objectstack/spec/contracts';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { KnowledgeHit, KnowledgeSource, ObjectKnowledgeSource } from '@objectstack/spec/ai';
import {
  collectCredentialWriteResponseFields,
  collectInternalWriteResponseFields,
  registryObjectPackageDisabled,
} from '@objectstack/core';
import type { TenancyPosture } from '@objectstack/spec/security';
import { searchOrganizationIds } from './knowledge-organization-scope.js';
import {
  type KnowledgeAdmissionDeps,
  type KnowledgeFieldSecurity,
  type KnowledgeSourceAdmission,
  type ObjectAdmission,
  admitObject,
  admitSourceFields,
  affinityTargetRefusalText,
  documentTitleField,
  documentUnitRefusalText,
  followMemberRefusalText,
  mayServeEarlierRuleTitle,
} from './knowledge-source-admission.js';
import { type DocumentUnitVerdict, documentUnitOf } from './knowledge-search-scope.js';
import {
  AUTHORED_SOURCE_DOOR_WORDING,
  type AbsentSourceReference,
  type AdmittedSource,
  KNOWLEDGE_SOURCE_FIELD_UNKNOWN,
  KNOWLEDGE_SOURCE_WHERE_FIELD_UNKNOWN,
  KNOWLEDGE_SOURCE_OBJECT_UNKNOWN,
  absentSourceReference,
  describeName,
  documentTitle,
  errorText,
  heldSourceSaveText,
  objectSourcesFor,
  operatorText,
  unplacedSourceText,
} from './knowledge-service-top-level.js';
import type { KnowledgeService } from './knowledge-service.js';
import { resolveRetrievalMode, retrievalRefusalText } from './knowledge-retrieval-mode.js';

/**
 * The `KnowledgeService` members the bodies in this module read: every one
 * of them, and no other. Each is typed AS the class member (an indexed
 * access on the class), so a change to a member's type on the class is a change
 * here too, and a name the class does not have does not compile. `readonly`
 * members are methods and fields no body here assigns; the others are fields a
 * body here assigns.
 */
export interface KnowledgeAdmissionHost {
  readonly adapters: KnowledgeService['adapters'];
  readonly admissionDeps: KnowledgeService['admissionDeps'];
  readonly boundAdapterId: KnowledgeService['boundAdapterId'];
  readonly handed: KnowledgeService['handed'];
  readonly handedSources: KnowledgeService['handedSources'];
  readonly held: KnowledgeService['held'];
  readonly label: KnowledgeService['label'];
  readonly listAdapters: KnowledgeService['listAdapters'];
  readonly options: KnowledgeService['options'];
  readonly readTenancyPosture: KnowledgeService['readTenancyPosture'];
  readonly reportGateFailure: KnowledgeService['reportGateFailure'];
  readonly schemaFor: KnowledgeService['schemaFor'];
  readonly scopeByOrganization: KnowledgeService['scopeByOrganization'];
  readonly unmountedAdapterSaveText: KnowledgeService['unmountedAdapterSaveText'];
}

/**
 * [ADR-0090 D10 rule 1] The sources this caller's search may reach: a
 * source over an object the caller's exposure decision refuses, or one
 * serving a field the caller may not query, is not searched for that
 * caller — see `knowledge-source-admission.ts` for the gates and why they are
 * asked at source granularity. Computed once per (caller, object) per search.
 *
 * The system context bypasses, as it bypasses the row re-check. A caller
 * with NO context, or a service with no data engine bound, cannot be judged
 * and is served no source at all — never searched, so no passage of one can
 * reach the caller through a hit the row re-check cannot place (a hit with
 * no `sourceRecordId`). Fails CLOSED: a gate that throws refuses
 * every source over that object, reported once at `error`. The objects'
 * admissions are asked concurrently.
 *
 * An admitted source over which an index built under the earlier title
 * rule could serve a field the gate does not ask about
 * (`mayServeEarlierRuleTitle`) carries `proveIndex`: {@link planSearches}
 * searches it only once its index is proven built under the current recipe.
 *
 * Each admitted source carries the organizations its search hands the
 * adapter ({@link scopeByOrganization}, ADR-0161 K8, item 9). The system
 * context's bypass above covers that scope too: the system identity's
 * search is handed no organization filter.
 */
export async function admitSources(
  this: Pick<
    KnowledgeAdmissionHost,
    'admissionDeps' | 'label' | 'options' | 'reportGateFailure' | 'scopeByOrganization'
  >,
  sources: KnowledgeSource[],
  ctx: ExecutionContext | undefined,
): Promise<AdmittedSource[]> {
  if (ctx?.isSystem) return sources.map((source) => ({ source }));
  const engine = this.options.dataEngine;
  if (!ctx || !engine) {
    if (sources.length > 0) {
      this.options.logger?.warn?.(
        !ctx
          ? '[knowledge] retrieval with no ExecutionContext — no source is searched: a missing ' +
              'identity is not a grant of authority, so retrieval fails closed rather than searching the whole corpus unscoped. ' +
              'Pass the caller identity (or an explicit system context) to retrieve knowledge.'
          : '[knowledge] no IDataEngine bound — no source is searched, to stay safe.',
      );
    }
    return [];
  }
  const deps = this.admissionDeps(engine);
  const byObject = new Map<string, Promise<ObjectAdmission | undefined>>();
  for (const source of sources) {
    const object = source.source.object;
    if (byObject.has(object)) continue;
    byObject.set(
      object,
      admitObject(object, ctx, deps).catch((err: unknown) => {
        this.reportGateFailure(object, err instanceof Error ? err : new Error(String(err)));
        return undefined;
      }),
    );
  }
  const out: AdmittedSource[] = [];
  for (const source of sources) {
    const objSource = source.source;
    const objectAdmission = await byObject.get(objSource.object);
    if (!objectAdmission) continue; // the gate threw: reported once, refused.
    const verdict: KnowledgeSourceAdmission = objectAdmission.refused
      ? { admitted: false, reason: objectAdmission.refused, object: objSource.object }
      : admitSourceFields(objSource, objectAdmission);
    if (verdict.admitted) {
      // An index built under the earlier title rule could serve a field
      // the gate no longer asks about: searched only once its index is
      // proven built under the current recipe ({@link planSearches}).
      out.push(mayServeEarlierRuleTitle(objSource, objectAdmission.schema) ? { source, proveIndex: true } : { source });
    } else {
      this.options.logger?.debug?.(
        `[knowledge] source '${this.label(source)}' not searched for this caller: ${verdict.reason} ` +
          `(object='${verdict.object}'${verdict.field ? `, field='${verdict.field}'` : ''}).`,
      );
    }
  }
  return this.scopeByOrganization(out, ctx);
}

/** What the source-admission gates read of the engine and the security service. */
export function admissionDeps(
  this: Pick<KnowledgeAdmissionHost, 'options'>,
  engine: IDataEngine,
): KnowledgeAdmissionDeps {
  return {
    readSchema: (object: string): unknown => {
      const getSchema = (engine as { getSchema?: (name: string) => unknown }).getSchema;
      return typeof getSchema === 'function' ? getSchema.call(engine, object) : undefined;
    },
    isObjectPackageDisabled: (object: string): boolean =>
      registryObjectPackageDisabled((engine as { registry?: unknown }).registry)(object),
    resolveSecurity: (): KnowledgeFieldSecurity | undefined => this.options.resolveSecurity?.(),
  };
}

/** The body of {@link KnowledgeService.admitAuthoredSource}; the member's docblock there is its contract. */
export async function admitAuthoredSource(
  this: Pick<
    KnowledgeAdmissionHost,
    | 'adapters'
    | 'admissionDeps'
    | 'boundAdapterId'
    | 'held'
    | 'listAdapters'
    | 'options'
    | 'reportGateFailure'
    | 'unmountedAdapterSaveText'
  >,
  item: unknown,
  ctx: ExecutionContext | undefined,
  options?: { door?: 'save' | 'duplicate' },
): Promise<{ admitted: true } | { admitted: false; status: number; code: string; message: string; object: string; field?: string }> {
  if (ctx?.isSystem) return { admitted: true };
  const wording = AUTHORED_SOURCE_DOOR_WORDING[options?.door === 'duplicate' ? 'duplicate' : 'save'];
  const body = (item as { name?: unknown; source?: unknown } | null | undefined) ?? {};
  const declared = body.source as
    | { object?: unknown; content?: unknown; contentFields?: unknown; metadataFields?: unknown; where?: unknown }
    | null
    | undefined;
  const object = declared && typeof declared === 'object' ? declared.object : undefined;
  if (typeof object !== 'string' || object === '') return { admitted: true };
  const names = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '') : [];
  const listed = declared as { content?: unknown; contentFields?: unknown; metadataFields?: unknown; where?: unknown };
  const where = listed.where;
  const objSource: ObjectKnowledgeSource = {
    kind: 'object',
    object,
    content: [...names(listed.content), ...names(listed.contentFields)],
    metadataFields: names(listed.metadataFields),
    ...(where !== null && typeof where === 'object' && !Array.isArray(where)
      ? { where: where as Record<string, unknown> }
      : {}),
  };
  const named = `The knowledge source${describeName(body)} ${wording.notDone}`;
  const refuse = (status: number, code: string, message: string, field?: string) =>
    ({ admitted: false as const, status, code, message, object, ...(field === undefined ? {} : { field }) });
  const unavailable = (why: string) =>
    refuse(
      503,
      'SERVICE_UNAVAILABLE',
      `${named}: whether you may search object '${object}' could not be judged (${why}), and an author must be ` +
        `allowed to search what their source indexes.${wording.tryAgain}`,
    );
  // [ADR-0161 K8, the dated note on item 12, ◆ an author's save and point 4]
  // A service the runtime composed and that this boot read as not enabled
  // holds every source, so an author's save would be kept and never served:
  // refused at each door that saves one, naming the half that is missing.
  // The package duplicate (`door: 'duplicate'`) is not refused for it, and
  // the engine's own write was admitted above.
  if (this.held && options?.door !== 'duplicate') {
    return refuse(503, 'SERVICE_UNAVAILABLE', `${named}: ${heldSourceSaveText(this.held)}`);
  }
  if (!ctx) return refuse(403, 'PERMISSION_DENIED', `${named}: ${wording.act} carries no identity, and a missing identity is not a grant of authority.`);
  // [ADR-0161 K4 ◆] A source that names no adapter where this deployment
  // cannot place one is refused at its save as at its registration, so the
  // author hears it: several adapters registered, none the deployment's.
  const authoredAdapter = (item as { adapter?: unknown } | null | undefined)?.adapter;
  const registeredAdapters = this.listAdapters();
  if (authoredAdapter === undefined && this.options.deploymentAdapter === undefined && registeredAdapters.length > 1) {
    return refuse(400, 'VALIDATION_ERROR', `${named}: it ${unplacedSourceText(registeredAdapters)}`);
  }
  // [ADR-0161 K4] A source that names an adapter this deployment does not
  // mount is refused at its save, so the author hears it there and not from
  // the boot log or a search's 503. A save is served after every store's
  // `start()`, so the adapters registered now are the deployment's.
  if (typeof authoredAdapter === 'string' && !registeredAdapters.includes(authoredAdapter)) {
    return refuse(400, 'VALIDATION_ERROR', `${named}: ${this.unmountedAdapterSaveText(authoredAdapter, registeredAdapters, wording.again)}`);
  }
  // [ADR-0161, the dated note of 2026-11-30 under K8; refusal point 1] A source
  // that declares a retrieval mode its store does not run is refused at its
  // save, listing the modes the store runs. The store is the one it names,
  // else the deployment's: both are registered by now (above). A mode
  // outside the three is the parse's to refuse.
  const declaredMode = (declared as { retrieval?: { mode?: unknown } }).retrieval?.mode;
  if (declaredMode === 'vector' || declaredMode === 'keyword' || declaredMode === 'hybrid') {
    const adapterId = this.boundAdapterId({ adapter: typeof authoredAdapter === 'string' ? authoredAdapter : undefined } as KnowledgeSource);
    const adapter = adapterId === undefined ? undefined : this.adapters.get(adapterId);
    if (adapterId !== undefined && adapter !== undefined) {
      const resolved = resolveRetrievalMode({ source: { retrieval: { mode: declaredMode } } } as KnowledgeSource, adapter);
      if (resolved.refused) {
        return refuse(400, 'VALIDATION_ERROR', `${named}: ${retrievalRefusalText(adapterId, declaredMode, adapter)}`);
      }
    }
  }
  const engine = this.options.dataEngine;
  if (!engine) return unavailable('the knowledge service has no data engine');

  // [ADR-0161 K4, row 4] A reference to nothing is a permanent mistake, named
  // by the rule `os validate` reports, ahead of every permission arm.
  let absent: AbsentSourceReference | undefined;
  try {
    absent = absentSourceReference(objSource, listed, engine, this.admissionDeps(engine));
  } catch (err) {
    this.reportGateFailure(object, err instanceof Error ? err : new Error(String(err)));
    return unavailable(operatorText(err));
  }
  if (absent?.kind === 'object') {
    return refuse(
      400,
      'VALIDATION_ERROR',
      `${named}: \`source.object\` names '${object}', which is not an object of this organization (neither one it ` +
        'authored nor one an installed package registers), so the source indexes nothing ' +
        `(\`${KNOWLEDGE_SOURCE_OBJECT_UNKNOWN}\`, the rule \`os validate\` reports). Name an object the organization ` +
        `has (check the spelling), or install the package that provides '${object}' first${wording.thenAgain}.`,
    );
  }
  if (absent?.kind === 'field') {
    return refuse(
      400,
      'VALIDATION_ERROR',
      `${named}: \`source.${absent.key}\` names field '${absent.field}', which object '${object}' does not define, ` +
        'so the index reads nothing for it on any record ' +
        `(\`${KNOWLEDGE_SOURCE_FIELD_UNKNOWN}\`, the rule \`os validate\` reports). Name a field of '${object}' ` +
        `(check the spelling), or remove it from \`${absent.key}\`${wording.thenAgain}.`,
      absent.field,
    );
  }
  if (absent?.kind === 'where-field') {
    const notLogical = absent.field.startsWith('$')
      ? ' and which is not a logical key of the filter (`$and`, `$or`, `$not`)'
      : '';
    return refuse(
      400,
      'VALIDATION_ERROR',
      `${named}: \`source.where\` reads field '${absent.field}', which object '${object}' does not define${notLogical}, ` +
        'so the source would select its records by a field no record has ' +
        `(\`${KNOWLEDGE_SOURCE_WHERE_FIELD_UNKNOWN}\`, the rule \`os validate\` reports). Name a field of '${object}' ` +
        `(check the spelling), or remove it from \`where\`${wording.thenAgain}.`,
      absent.field,
    );
  }

  // [`source.documentBy`] A document unit that is no single-valued parent
  // link is a permanent mistake too, judged on the object's definition alone
  // by the parent-link rule the search scope reads. One not listed in
  // `metadataFields` is left to the parse, which names that fix.
  const documentBy = (declared as { documentBy?: unknown }).documentBy;
  if (typeof documentBy === 'string' && objSource.metadataFields?.includes(documentBy)) {
    let unit: DocumentUnitVerdict | undefined;
    try {
      const deps = this.admissionDeps(engine);
      unit = deps.isObjectPackageDisabled(object) ? undefined : documentUnitOf(documentBy, deps.readSchema(object));
    } catch (err) {
      this.reportGateFailure(object, err instanceof Error ? err : new Error(String(err)));
      return unavailable(operatorText(err));
    }
    if (unit !== undefined && !unit.unit) {
      return refuse(
        400,
        'VALIDATION_ERROR',
        `${named}: ${documentUnitRefusalText(object, documentBy, unit)}${wording.thenAgain}.`,
        documentBy,
      );
    }
  }

  // [`source.affinity`] An entry whose field does not point at the object
  // its caller fact names would match nothing: a permanent mistake, judged
  // on the object's definition alone. A field not listed in
  // `metadataFields` is left to the parse, which names that fix.
  const affinity = (declared as { affinity?: unknown }).affinity;
  if (Array.isArray(affinity) && affinity.length > 0) {
    let schema: unknown;
    try {
      const deps = this.admissionDeps(engine);
      schema = deps.isObjectPackageDisabled(object) ? undefined : deps.readSchema(object);
    } catch (err) {
      this.reportGateFailure(object, err instanceof Error ? err : new Error(String(err)));
      return unavailable(operatorText(err));
    }
    if (schema !== undefined) {
      for (const [i, entry] of affinity.entries()) {
        if (entry === null || typeof entry !== 'object') continue;
        const field = (entry as { field?: unknown }).field;
        if (typeof field !== 'string' || !objSource.metadataFields?.includes(field)) continue;
        const text = affinityTargetRefusalText(object, schema, entry as { field?: unknown; caller?: unknown; mode?: unknown }, i);
        if (text !== undefined) return refuse(400, 'VALIDATION_ERROR', `${named}: ${text}${wording.thenAgain}.`, field);
      }
    }
  }

  // [`source.expand.follow`] A member the hop could bring nothing through —
  // no lookup or master_detail field, or one whose target the record tools
  // serve to no caller — is a permanent mistake, judged on the definitions
  // alone. A member not listed in `metadataFields` is left to the parse,
  // which names that fix.
  const expand = (declared as { expand?: unknown }).expand;
  const follow = expand !== null && typeof expand === 'object' ? (expand as { follow?: unknown }).follow : undefined;
  if (Array.isArray(follow) && follow.length > 0) {
    let refusal: { text: string; field: string } | undefined;
    try {
      const deps = this.admissionDeps(engine);
      const schema = deps.isObjectPackageDisabled(object) ? undefined : deps.readSchema(object);
      const readTarget = (target: string): unknown =>
        deps.isObjectPackageDisabled(target) ? undefined : deps.readSchema(target);
      if (schema !== undefined) {
        for (const [i, field] of follow.entries()) {
          if (typeof field !== 'string' || !objSource.metadataFields?.includes(field)) continue;
          const text = followMemberRefusalText(object, schema, field, i, readTarget);
          if (text !== undefined) {
            refusal = { text, field };
            break;
          }
        }
      }
    } catch (err) {
      this.reportGateFailure(object, err instanceof Error ? err : new Error(String(err)));
      return unavailable(operatorText(err));
    }
    if (refusal !== undefined) {
      return refuse(400, 'VALIDATION_ERROR', `${named}: ${refusal.text}${wording.thenAgain}.`, refusal.field);
    }
  }

  let admission: ObjectAdmission;
  try {
    admission = await admitObject(object, ctx, this.admissionDeps(engine));
  } catch (err) {
    this.reportGateFailure(object, err instanceof Error ? err : new Error(String(err)));
    return unavailable(operatorText(err));
  }
  const verdict: KnowledgeSourceAdmission = admission.refused
    ? { admitted: false, reason: admission.refused, object }
    : admitSourceFields(objSource, admission);
  if (verdict.admitted) return { admitted: true };
  switch (verdict.reason) {
    case 'object-package-disabled':
      return refuse(
        403,
        'PERMISSION_DENIED',
        `${named}: its object '${object}' belongs to a disabled package, and a disabled package's records are ` +
          'not indexed or searched. Enable the package, or index another object.',
      );
    case 'object-api-not-served':
      return refuse(
        403,
        'PERMISSION_DENIED',
        `${named}: the API does not serve object '${object}' for \`search\` (\`enable.apiEnabled\` is false, its ` +
          '`enable.apiMethods` list does not grant `list`, from which search derives, or it grants `list` beside ' +
          "`enable.searchable: false`), and a knowledge search is a search over the object's records. " +
          `Serve '${object}' for search: keep \`enable.apiEnabled\` true and, where it declares ` +
          '`enable.apiMethods`, include `list` with `enable.searchable` not false; or index another object.',
      );
    case 'system-object-not-ai-readable':
      return refuse(
        403,
        'PERMISSION_DENIED',
        `${named}: '${object}' is a system object that does not opt into AI reads (\`enable.aiReadable: true\`), ` +
          'so its records are not indexed for retrieval.',
      );
    case 'field-not-queryable': {
      const field = verdict.field ?? '';
      if (verdict.use === 'where') {
        return refuse(
          403,
          'PERMISSION_DENIED',
          `${named}: its \`where\` reads field '${field}' of object '${object}', which you may not query (it is ` +
            'hidden from you, or served to you masked), and the source would select its records by that field. ' +
            `Remove the field from \`where\`${wording.thenAgain}, or have someone who may query it ${wording.byWhoMay}.`,
          field,
        );
      }
      const listedByAuthor = objSource.content.includes(field) || (objSource.metadataFields ?? []).includes(field);
      return refuse(
        403,
        'PERMISSION_DENIED',
        `${named}: you may not query field '${field}' of object '${object}' (it is hidden from you, or served ` +
          'to you masked), and the index would hold its text unmasked. ' +
          (listedByAuthor
            ? `Remove the field from \`content\` and \`metadataFields\`${wording.thenAgain}, or have someone who may query it ${wording.byWhoMay}.`
            : "The source does not list it: it is the object's display field, which every document carries as its " +
              `title. Have someone who may query it ${wording.byWhoMay}.`),
        field,
      );
    }
    default:
      return unavailable(`the security service did not answer which fields of '${object}' you may read`);
  }
}

/**
 * Why a saved source naming `adapter`, which `mounted` does not hold, is
 * refused, and what to write: the rule, then the remedies this deployment
 * can take. Leaving `adapter` out is offered only where an omitted adapter
 * would be placed ({@link adapterIdFor}).
 */
export function unmountedAdapterSaveText(
  this: Pick<KnowledgeAdmissionHost, 'options'>,
  adapter: string,
  mounted: readonly string[],
  again: string,
): string {
  const deployment = this.options.deploymentAdapter;
  const placeable = (deployment !== undefined && mounted.includes(deployment)) || mounted.length === 1;
  const remedies = [
    ...(mounted.length === 0 ? [] : [`name one of ${mounted.map((id) => `'${id}'`).join(', ')} as its \`adapter\``]),
    ...(placeable ? ["leave `adapter` out, and the deployment's store holds it"] : []),
    `mount the '${adapter}' store and ${again}`,
  ];
  return (
    `it names adapter '${adapter}', which this deployment does not mount ` +
    `(mounted: ${mounted.length === 0 ? 'none' : mounted.join(', ')}), and a source's \`adapter\` must name a ` +
    `mounted store. ${remedies.join(', or ').replace(/^./, (c) => c.toUpperCase())}.`
  );
}

/** A gate lookup threw: every source over `object` is refused (fail-closed), reported once at `error`, `warn` as the fallback. */
export function reportGateFailure(this: Pick<KnowledgeAdmissionHost, 'options'>, object: string, err: Error): void {
  const report =
    `[knowledge] the exposure or field-level read rules of object '${object}' could not be resolved ` +
    `(${err.message}); no source over it is searched for this caller (fail-closed).`;
  if (this.options.logger?.error) this.options.logger.error(report);
  else this.options.logger?.warn?.(report);
}

/** The deployment's effective tenancy posture, or `undefined` when no resolver is wired. Throws what the resolver throws. */
export async function readTenancyPosture(
  this: Pick<KnowledgeAdmissionHost, 'options'>,
): Promise<TenancyPosture | undefined> {
  return this.options.resolveTenancyPosture ? await this.options.resolveTenancyPosture() : undefined;
}

/**
 * [ADR-0161 K8, item 9] Pair each source {@link admitSources} admitted for
 * a caller that is NOT the system identity (admission's own bypass answers
 * that one before this runs) with the organizations its search hands the
 * adapter (`searchOrganizationIds`): computed here, from the caller's
 * execution context and the deployment's posture, never from anything the
 * caller passes.
 *
 * The posture is read once per search, and only when a source is admitted.
 * A posture that cannot be read leaves every source unsearched for this call (fail-closed: whether a wall stands is unknown),
 * reported at `error`, `warn` as the fallback.
 */
export async function scopeByOrganization(
  this: Pick<KnowledgeAdmissionHost, 'options' | 'readTenancyPosture' | 'schemaFor'>,
  sources: AdmittedSource[],
  ctx: ExecutionContext,
): Promise<AdmittedSource[]> {
  if (sources.length === 0) return [];
  let posture: TenancyPosture | undefined;
  try {
    posture = await this.readTenancyPosture();
  } catch (err) {
    const report =
      `[knowledge] the tenancy posture could not be read (${errorText(err)}); no source is searched ` +
      'for this caller (fail-closed).';
    if (this.options.logger?.error) this.options.logger.error(report);
    else this.options.logger?.warn?.(report);
    return [];
  }
  return sources.map((entry) => {
    const organizationIds = searchOrganizationIds(ctx, posture, this.schemaFor(entry.source.source.object));
    return organizationIds === undefined ? entry : { ...entry, organizationIds };
  });
}

/** The body of {@link KnowledgeService.sourcesForObject} (a private member with no docblock). */
export function sourcesForObject(this: Pick<KnowledgeAdmissionHost, 'handedSources'>, object: string): KnowledgeSource[] {
  return objectSourcesFor(this.handedSources(), object);
}

/**
 * Drop hits whose underlying ObjectQL record the caller can't read. A hit
 * with no `sourceRecordId`, or of a source nobody registered, cannot be
 * re-checked and is dropped.
 *
 * Identity handling (#2981): an **explicit** `isSystem` context (indexing /
 * trusted server jobs) passes every hit through — it is a deliberate,
 * authored elevation. A **missing** context, however, is NOT a grant of
 * authority: with no identity we cannot prove the caller may read the
 * rows, so we FAIL CLOSED and drop every hit (the
 * same conservative posture as a missing data engine). This closes the
 * agent/RAG fall-open where an omitted `ToolExecutionContext.actor` used to
 * return unfiltered semantic search over the whole corpus.
 *
 * With `liveTitles` (record granularity), the same read — as the caller, in
 * the same query — also reads the object's display field
 * (`documentTitleField`, the field assembly takes the title from), and a
 * surviving hit's `title` is the record's title as it reads now, not as it
 * was indexed. The field gate (`admitSourceFields`) already asked that the
 * caller may query that field.
 */
export async function applyPermissionFilter(
  this: Pick<KnowledgeAdmissionHost, 'handed' | 'options' | 'schemaFor'>,
  hits: KnowledgeHit[],
  ctx: ExecutionContext | undefined,
  liveTitles = false,
): Promise<KnowledgeHit[]> {
  // Explicit elevation → pass through (indexing / trusted jobs).
  if (ctx?.isSystem) return hits;
  // No identity, or no engine to re-check with → no hit can be proven
  // readable. `admitSources` already kept every source out of the search;
  // this holds the same line for any hit that reached here anyway.
  if (!ctx || !this.options.dataEngine) return [];

  // Group hits by object so we make one query per object.
  const byObject = new Map<string, KnowledgeHit[]>();
  for (const hit of hits) {
    if (!hit.sourceRecordId) continue;
    const source = this.handed(hit.sourceId);
    if (!source) continue;
    const objName = source.source.object;
    const bucket = byObject.get(objName) ?? [];
    bucket.push(hit);
    byObject.set(objName, bucket);
  }

  const allowed = new Set<string>(); // `${object}#${recordId}`
  const titles = new Map<string, string>(); // `${object}#${recordId}` → the title as it reads now
  for (const [object, group] of byObject) {
    const ids = [...new Set(group.map((h) => h.sourceRecordId!).filter(Boolean))];
    if (ids.length === 0) continue;
    const schema = liveTitles ? this.schemaFor(object) : undefined;
    const withheld = new Set<string>([
      ...collectCredentialWriteResponseFields(schema),
      ...collectInternalWriteResponseFields(schema),
    ]);
    const titleField = liveTitles ? documentTitleField(schema) : undefined;
    const readsTitle = titleField !== undefined && titleField !== 'id' && !withheld.has(titleField);
    try {
      const rows = (await this.options.dataEngine.find(object, {
        where: { id: { $in: ids } } as Record<string, unknown>,
        fields: readsTitle ? ['id', titleField] : ['id'],
        context: ctx,
      } as never)) as Array<Record<string, unknown> & { id?: string }>;
      for (const row of rows) {
        if (!row?.id) continue;
        allowed.add(`${object}#${row.id}`);
        if (!readsTitle) continue;
        const title = documentTitle(row, schema, withheld);
        if (title !== undefined) titles.set(`${object}#${row.id}`, title);
      }
    } catch (err) {
      this.options.logger?.warn?.(
        `[knowledge] RLS lookup failed for object='${object}': ${(err as Error).message}; ` +
          'dropping that object\'s hits to stay safe.',
      );
    }
  }

  const out: KnowledgeHit[] = [];
  for (const hit of hits) {
    // A hit the re-check cannot place — no record id, or a source nobody
    // registered — is not provably readable: dropped.
    const source = this.handed(hit.sourceId);
    if (!source || !hit.sourceRecordId) continue;
    const key = `${source.source.object}#${hit.sourceRecordId}`;
    if (!allowed.has(key)) continue;
    const title = titles.get(key);
    out.push(title === undefined ? hit : { ...hit, title });
  }
  return out;
}
