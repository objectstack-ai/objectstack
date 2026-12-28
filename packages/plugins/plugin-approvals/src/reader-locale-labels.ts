// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24863] The approvals door's display labels, the flow's, the step's and the
 * subject object's, in the READER's language, picked when the row is read.
 *
 * ## What was wrong
 *
 * A request snapshots the flow's and the Approval node's authored labels when
 * it opens (`process_label` / `current_step_label`, `openNodeRequest`), and
 * `rowFromRequest` served that snapshot to every reader. An app's language pack
 * already carries `flows.<flow>.label` and, since the face gained it,
 * `flows.<flow>.approvals.<node_id>.label`, yet no approval reader consulted
 * either, so a zh-CN, ja-JP or es-ES reader saw the authoring language on the
 * inbox, the record's approval panel and the request page. The inbox row's
 * `object_label` was the object's schema label, untranslated, for the same
 * reason.
 *
 * ## The mechanism, reused
 *
 * This is how the server already renders a user-read string in the caller's
 * language, and ⛔ nothing here is a second way to do it:
 *
 *  - the locale is the door's already-resolved `ExecutionContext.locale` (the
 *    request's `Accept-Language`, else the `localization` settings);
 *  - it is negotiated against the locales the `i18n` service holds by
 *    `resolveBundleLocale` (`@objectstack/spec/system`), the one negotiation
 *    rule, so a bare `zh` reaches a `zh-CN` pack;
 *  - the text is `II18nService.t(key, locale)`; a miss is the key echoed back,
 *    and then the authored text stands.
 *
 * [#35384] Except a METADATA label: the object's, the flow's, the approval
 * step's and the position's. Each is resolved by the spec translator of its type
 * (`@objectstack/spec/system`) over every locale the service holds, with the
 * metadata route's `ResolveOptions` ({@link metaLabelTranslation}: the
 * reader's locale, the DECLARED fallback chain, and the authored language,
 * the declared `sourceLocale` else `defaultLocale`):
 *
 *  - the object's by `translateObject`, as `GET /meta/object` serves it, over
 *    the object's served definition and with its packaged base
 *    (`packagedBase`, {@link ReaderObjectSource}), so a renamed packaged
 *    object reads its rename, never the bundle's translation of its old label;
 *  - the position's by `translatePosition`, as `GET /meta/position` serves it;
 *  - the flow's by `translateFlow`, the translator the flow runner names a
 *    flow by. `/meta` serves a flow document untranslated (`translateFlow` is
 *    deliberately not in `translateMetadataDocument`'s table), so this is the
 *    spec's one reading of `flows.<flow>.label`;
 *  - the approval step's by `resolveFlowApprovalStepLabel`, the spec's one
 *    reading of `flows.<flow>.approvals.<node_id>.label`, over the flow's name
 *    and the node's id the stored row carries (no flow document is read).
 *
 * So a reader in a deployment's declared `sourceLocale` reads these labels as
 * authored, never the `defaultLocale` row `t()` falls back to. `t()` carries
 * the catalog sentences only.
 *
 * objectql names a refused write's object this way (`objectDisplayLabel`,
 * through `objectLabelKey`), the REST door names a NOT NULL field this way
 * (`not-null-refusal-label.ts`), and the automation engine picks a refusal's
 * and a screen's template this way (`renderFlowTextSlot`). The negotiation
 * glue below is the same few lines each of those consumers carries around the
 * one rule; the rule itself is not restated.
 *
 * ## The keys
 *
 *  - the flow: `flows.<flow>.label`, the `flows` face's own `label`;
 *  - the step: `flows.<flow>.approvals.<node_id>.label`, the face's key for an
 *    `approval` node's step label (`translation.zod.ts`, `approvals`);
 *  - an approver group: `flows.<flow>.approvals.<node_id>.groups.<group>`,
 *    read by `resolveFlowApprovalGroupLabel` for a `per_group` tally;
 *  - the object: `objects.<object>.label`, read by `translateObject` (no key
 *    is spelled for it here);
 *  - [#35418] a position: `positions.<name>.label`, the security catalog face's
 *    own `label` (`translation.zod.ts`, `positions`), which `translatePosition`
 *    overlays on every served `position` document;
 *  - a declared queue: `queues.<name>.label`, which `translateQueue` overlays on
 *    every served `queue` document. A request records the label of the queue a
 *    step was expanded from, so it is overlaid on the row's read as the labels
 *    above are, and only when one package declares the name.
 *
 * [#35384] No key is asked of `t()`. The flow, step and position keys are
 * still spelled here, for the contract pin and for the readers that name
 * them; `translateFlow`, `resolveFlowApprovalStepLabel` and
 * `translatePosition` read the same addresses.
 *
 * `<flow>` is the request's `process_name` without its `flow:` prefix, the
 * `Flow.name` the engine hands the node (`$flowName`), and `<node_id>` is its
 * `current_step`, the Approval node's `FlowNode.id`. Both are on the stored
 * row, so no flow definition is read. `@objectstack/spec/system` exports no
 * helper spelling either flow key, so they are spelled here, beside the face's
 * own docblock address; `reader-locale-labels.test.ts` holds both spellings to
 * `TranslationDataSchema`, so a key the face does not declare cannot be asked.
 *
 * ## What stays
 *
 * The stored columns are not touched. `process_label` and `current_step_label`
 * stay the authored text as it stood when the request opened: the audit record,
 * what a system read is served, and the text this read falls back to whenever
 * nothing is picked. [#27041] The generic data door (Setup's request list, the
 * record page, the export) overlays the same two columns by this same pair,
 * `readerLabelsFor` and `localizeRequestLabels`, at its engine read seam
 * (`reader-locale-labels-middleware.ts`). Nothing is picked when the read
 * carries no locale (a system context, the token-bearing action page), when no
 * `i18n` service is registered, when the pack holds no entry for the key, or
 * when the service throws. A process name without the `flow:` prefix names no
 * flow, so its labels stay as stored.
 */

import type { II18nService } from '@objectstack/spec/contracts';
import {
  itemOwnerPackageId,
  itemTranslateOptions,
  registeredItemOwnerPackageId,
  resolveBundleLocale,
  resolveFlowApprovalGroupLabel,
  resolveFlowApprovalStepLabel,
  translateFlow,
  translateObject,
  translatePosition,
  translateQueue,
  type FlowLike,
  type ObjectLike,
  type ResolveOptions,
  type SecurityCatalogItemLike,
  type TranslationBundle,
} from '@objectstack/spec/system';

/**
 * The slice of `II18nService` this read asks: `t()`, `getLocales()` to
 * negotiate when offered, and [#35384] the members a metadata label is
 * resolved by, as the metadata route reads them: `getTranslations()` per
 * locale, and the declared `getFallbackLocale()` / `getSourceLocale()` /
 * `getDefaultLocale()`.
 */
export type ReaderLabelI18n = Pick<II18nService, 't'> &
  Partial<
    Pick<II18nService, 'getLocales' | 'getTranslations' | 'getFallbackLocale' | 'getSourceLocale' | 'getDefaultLocale' | 'getPackageSourceLocale'>
  >;

/** The `flows` face's flow label, `flows.<flow>.label`. */
export function flowLabelKey(flowName: string): string {
  return `flows.${flowName}.label`;
}

/** The `flows` face's step label of an `approval` node, `flows.<flow>.approvals.<node_id>.label`. */
export function approvalStepLabelKey(flowName: string, nodeId: string): string {
  return `flows.${flowName}.approvals.${nodeId}.label`;
}

/** The `flows` face's name of an approver group, `flows.<flow>.approvals.<node_id>.groups.<group>`. */
export function approvalGroupLabelKey(flowName: string, nodeId: string, group: string): string {
  return `flows.${flowName}.approvals.${nodeId}.groups.${group}`;
}

/** [#35418] The security catalog face's position label, `positions.<name>.label`. */
export function positionLabelKey(positionName: string): string {
  return `positions.${positionName}.label`;
}

/** The security catalog face's declared-queue label, `queues.<name>.label`. */
export function queueLabelKey(queueName: string): string {
  return `queues.${queueName}.label`;
}

/**
 * The flow a request's `process_name` names: `flow:account_approval` →
 * `account_approval`. `undefined` for anything without the prefix, or with
 * nothing after it.
 */
export function flowNameOfProcess(processName: unknown): string | undefined {
  if (typeof processName !== 'string' || !processName.startsWith('flow:')) return undefined;
  const name = processName.slice('flow:'.length).trim();
  return name || undefined;
}

/** The labels one read picks for its reader; each answers `undefined` when nothing is picked. */
export interface ReaderLabels {
  flowLabel(flowName: string): string | undefined;
  stepLabel(flowName: string, nodeId: string): string | undefined;
  /** An approver group's name, for the group as the flow writes it. */
  groupLabel(flowName: string, nodeId: string, group: string): string | undefined;
  objectLabel(objectName: string): string | undefined;
  /** [#35418] A position's label, `positions.<name>.label`. */
  positionLabel(positionName: string): string | undefined;
  /**
   * A declared queue's label, `queues.<name>.label`. `undefined` unless exactly
   * one package declares the name ({@link declaredByOnePackage}).
   */
  queueLabel(queueName: string): string | undefined;
  /**
   * [#25576] A catalog sentence (`messages.<id>`) rendered with `params`, by
   * the same `t()` and the same negotiated locale. Not memoised: the params
   * differ per row.
   */
  sentence(key: string, params: Readonly<Record<string, string>>): string | undefined;
}

/**
 * The locale `service` can ANSWER in, for the locale the reader asked for:
 * `resolveBundleLocale` over what `getLocales()` reports. The requested tag
 * passes through untouched when there is nothing to negotiate against (no
 * service, no `getLocales`, a throwing or empty answer, no match), and an
 * absent request stays absent.
 *
 * [#34454] Every lookup this plugin asks the `i18n` service, a label or a
 * deployment's `errors.<key>` override, asks it with this tag, the way
 * objectql's catalog callers ask with `negotiatedMessageLocale`: a service
 * that matches tags exactly (`FileI18nAdapter`) holds a `zh-CN` pack under
 * `zh-CN`, so a bare `zh` asked as written reads nothing there.
 */
export function negotiatedReaderLocale(
  service: Partial<Pick<II18nService, 'getLocales'>> | undefined,
  requested: string,
): string;
export function negotiatedReaderLocale(
  service: Partial<Pick<II18nService, 'getLocales'>> | undefined,
  requested: string | undefined,
): string | undefined;
export function negotiatedReaderLocale(
  service: Partial<Pick<II18nService, 'getLocales'>> | undefined,
  requested: string | undefined,
): string | undefined {
  if (typeof requested !== 'string' || requested.length === 0) return requested;
  if (!service || typeof service.getLocales !== 'function') return requested;
  let available: unknown;
  try {
    available = service.getLocales();
  } catch {
    return requested;
  }
  if (!Array.isArray(available) || available.length === 0) return requested;
  const offered: Record<string, true> = {};
  for (const code of available) {
    if (typeof code === 'string' && code.length > 0) offered[code] = true;
  }
  return resolveBundleLocale(offered, requested) ?? requested;
}

/** What a metadata label is translated with: the bundle and the metadata route's `ResolveOptions`. */
export interface MetaLabelTranslation {
  bundle: TranslationBundle | undefined;
  /** [#43800] The options for one item, by the package that owns it. */
  optionsFor: (ownerPackageId: string | undefined) => ResolveOptions;
}

/**
 * [#35384] Where an object's label is served from, as the metadata route
 * serves it: the data engine the reader's door already holds.
 *
 *  - `getSchema(name)`: the object's served definition, whose `label` is the
 *    text `translateObject` overlays (a code extension's rename included);
 *  - `registry.getPackagedObjectBase(name)`: the object's packaged (code-layer)
 *    declaration, which `translateObject` compares the served label against
 *    (`packagedBase`, ADR-0029 D9.2a). It is the body the metadata protocol's
 *    `getPackagedObjectBase` reads (`engine.registry`), the accessor `/meta`
 *    hands `translateObject` as `packagedBase` through (`packagedObjectBaseOf`
 *    in rest).
 *
 * Each member is feature-detected and every read survives a throw: an absent
 * or failing `getSchema` translates the name alone, as before; an absent or
 * failing packaged base is "no baseline known", which the translator answers
 * with the catalog.
 */
export interface ReaderObjectSource {
  getSchema?(objectName: string): unknown;
  registry?: unknown;
}

/** The object's served definition, `undefined` when the source cannot answer. */
function servedObjectDef(objects: ReaderObjectSource | undefined, objectName: string): Record<string, unknown> | undefined {
  if (!objects || typeof objects.getSchema !== 'function') return undefined;
  try {
    const def = objects.getSchema(objectName);
    return def && typeof def === 'object' ? (def as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** The object's packaged base ({@link ReaderObjectSource}), `undefined` when none is known. */
function packagedBaseOf(objects: ReaderObjectSource | undefined, objectName: string): unknown {
  const registry = objects?.registry as { getPackagedObjectBase?: (name: string) => unknown } | undefined;
  if (!registry || typeof registry.getPackagedObjectBase !== 'function') return undefined;
  try {
    const base = registry.getPackagedObjectBase(objectName);
    return base && typeof base === 'object' ? base : undefined;
  } catch {
    return undefined;
  }
}

/**
 * [#35384] What the metadata route (`GET /meta/object/:name`) translates a
 * metadata document with, for a request in `locale`: the bundle — every locale
 * `service` holds, keyed by locale (`translationBundleOf` in rest) — and the
 * `ResolveOptions` that route builds, by the package that owns the item
 * (`itemTranslateOptions`, #43800).
 *
 * The locale is the reader's, negotiated ({@link negotiatedReaderLocale}),
 * the one every lookup of this read asks with — as objectql's refusal labels
 * hand `translateObject` the negotiated locale (`labelTranslationOf`).
 *
 * `undefined` — the declared label stands — for a service that cannot hand
 * its translations over (no `getLocales` / `getTranslations`). A throwing
 * service is the caller's to survive.
 */
export function metaLabelTranslation(service: ReaderLabelI18n, locale: string): MetaLabelTranslation | undefined {
  if (typeof service.getLocales !== 'function' || typeof service.getTranslations !== 'function') return undefined;
  const bundle: Record<string, unknown> = {};
  for (const code of service.getLocales()) {
    const data = service.getTranslations(code);
    if (data && typeof data === 'object') bundle[code] = data;
  }
  return {
    bundle: Object.keys(bundle).length > 0 ? (bundle as TranslationBundle) : undefined,
    optionsFor: (owner) => itemTranslateOptions(service, locale, owner),
  };
}

/**
 * Does exactly one installed package declare the queue `queueName`?
 *
 * A bundle addresses a queue by its bare name, and two packages may each ship
 * one of that name (ADR-0150 D3), so with two holders the key cannot say whose
 * label it translates. With none, the queue is an organization's own
 * `sys_queue` row, whose label is its own text. Either way, and when the
 * registry cannot be asked, the label the request recorded stands: it is that
 * of the queue the step resolved.
 */
function declaredByOnePackage(objects: ReaderObjectSource | undefined, queueName: string): boolean {
  const registry = objects?.registry as { listItems?: (type: string) => unknown } | undefined;
  if (!registry || typeof registry.listItems !== 'function') return false;
  const items = registry.listItems('queue');
  return Array.isArray(items) && items.filter((item) => (item as { name?: unknown } | null)?.name === queueName).length === 1;
}

/** A non-blank label, or `undefined`. */
function labelText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

/**
 * The labels for a reader whose `ExecutionContext.locale` is `requested`, or
 * `undefined` when this read can pick nothing: no locale, or no service with a
 * `t()`. Each answer is memoised for the life of the returned object, which is
 * one read.
 *
 * [#35384] `objects` is where an object's label is served from
 * ({@link ReaderObjectSource}): with it, the object's label is its served
 * definition's, translated as `/meta` translates it, packaged base included;
 * without it, the name alone is translated and nothing else is inferred.
 */
export function readerLabelsFor(
  service: ReaderLabelI18n | undefined,
  requested: string | undefined,
  objects?: ReaderObjectSource,
): ReaderLabels | undefined {
  if (typeof requested !== 'string' || requested.length === 0) return undefined;
  if (!service || typeof service.t !== 'function') return undefined;
  const locale = negotiatedReaderLocale(service, requested);
  const render = (key: string, params?: Readonly<Record<string, string>>): string | undefined => {
    try {
      const text = service.t(key, locale, params);
      // `II18nService.t` echoes the key back on a miss.
      if (typeof text === 'string' && text.trim().length > 0 && text !== key) return text;
    } catch {
      // A misbehaving i18n service must not fail the read: the stored label stands.
    }
    return undefined;
  };
  const memo = (
    seen: Map<string, string | undefined>,
    key: string,
    answer: () => string | undefined,
  ): string | undefined => {
    if (seen.has(key)) return seen.get(key);
    const value = answer();
    seen.set(key, value);
    return value;
  };
  // [#35384] Built on the first metadata label this read asks, once.
  let translation: { value: MetaLabelTranslation | undefined } | undefined;
  /** One metadata label through its spec translator; `undefined` on any miss or throw. */
  const translated = (read: (meta: MetaLabelTranslation) => unknown): string | undefined => {
    try {
      translation ??= { value: metaLabelTranslation(service, locale) };
      return translation.value ? labelText(read(translation.value)) : undefined;
    } catch {
      // A misbehaving i18n service or registry must not fail the read: the stored label stands.
      return undefined;
    }
  };
  /** [#43800] The package that ships a flow, a position or a queue this read knows by name alone. */
  const ownerOf = (type: 'flow' | 'position' | 'queue', name: string): string | undefined =>
    registeredItemOwnerPackageId(objects?.registry, type, name);
  const flowLabels = new Map<string, string | undefined>();
  const flowLabel = (flowName: string): string | undefined =>
    memo(flowLabels, flowName, () =>
      translated(({ bundle, optionsFor }) => {
        const doc: FlowLike = { name: flowName };
        return translateFlow(doc, bundle, optionsFor(ownerOf('flow', flowName))).label;
      }));
  // [#35384] The step's label, as the spec reads `flows.<flow>.approvals.<node_id>.label`;
  // no literal, so a miss picks nothing and the stored snapshot stands.
  const stepLabels = new Map<string, string | undefined>();
  const stepLabel = (flowName: string, nodeId: string): string | undefined =>
    memo(stepLabels, approvalStepLabelKey(flowName, nodeId), () =>
      translated(({ bundle, optionsFor }) =>
        resolveFlowApprovalStepLabel(bundle, flowName, nodeId, undefined, optionsFor(ownerOf('flow', flowName)))));
  const groupLabels = new Map<string, string | undefined>();
  const groupLabel = (flowName: string, nodeId: string, group: string): string | undefined =>
    memo(groupLabels, approvalGroupLabelKey(flowName, nodeId, group), () =>
      translated(({ bundle, optionsFor }) =>
        resolveFlowApprovalGroupLabel(bundle, flowName, nodeId, group, undefined, optionsFor(ownerOf('flow', flowName)))));
  const positionLabels = new Map<string, string | undefined>();
  const positionLabel = (positionName: string): string | undefined =>
    memo(positionLabels, positionName, () =>
      translated(({ bundle, optionsFor }) => {
        const doc: SecurityCatalogItemLike = { name: positionName };
        return translatePosition(doc, bundle, optionsFor(ownerOf('position', positionName))).label;
      }));
  const queueLabels = new Map<string, string | undefined>();
  const queueLabel = (queueName: string): string | undefined =>
    memo(queueLabels, queueName, () =>
      translated(({ bundle, optionsFor }) => {
        if (!declaredByOnePackage(objects, queueName)) return undefined;
        const doc: SecurityCatalogItemLike = { name: queueName };
        return translateQueue(doc, bundle, optionsFor(ownerOf('queue', queueName))).label;
      }));
  const objectLabels = new Map<string, string | undefined>();
  const objectLabel = (objectName: string): string | undefined =>
    memo(objectLabels, objectName, () =>
      translated(({ bundle, optionsFor }) => {
        const def = servedObjectDef(objects, objectName);
        const served = labelText(def?.label);
        const doc: ObjectLike = { name: objectName, ...(served !== undefined ? { label: served } : {}) };
        const packagedBase = packagedBaseOf(objects, objectName);
        return translateObject(doc, bundle, {
          ...optionsFor(itemOwnerPackageId(packagedBase, def)),
          ...(packagedBase !== undefined ? { packagedBase } : {}),
        }).label;
      }));
  return {
    flowLabel,
    stepLabel,
    groupLabel,
    objectLabel,
    positionLabel,
    queueLabel,
    sentence: (key, params) => render(key, params),
  };
}

/** The members of a served request row this read localizes. */
export interface LocalizableRequestRow {
  process_name?: string;
  current_step?: string;
  object_name?: string;
  process_label?: string;
  step_label?: string;
  current_step_label?: string;
  object_label?: string;
  pending_approver_origin_labels?: Record<string, string>;
}

/** How `approver-origins.ts` spells the reference of a slot a queue was expanded into. */
const QUEUE_ORIGIN_PREFIX = 'queue:';

/**
 * Overlay `row`'s served display labels with the ones `labels` picks, in
 * place. The step's label is served under two names of one value (`step_label`
 * and `current_step_label`), and both move together. A label nothing is picked
 * for keeps the value the row already carries.
 *
 * A queue the pending slots were expanded from is served with the label the
 * step recorded when it opened (`pending_approver_origin_labels`). That label
 * is overlaid here too; a position's origin carries no label, because its
 * reader names it from the served `position` list, already translated.
 */
export function localizeRequestLabels(row: LocalizableRequestRow, labels: ReaderLabels): void {
  const flow = flowNameOfProcess(row.process_name);
  if (flow) {
    const flowLabel = labels.flowLabel(flow);
    if (flowLabel) row.process_label = flowLabel;
    const node = typeof row.current_step === 'string' && row.current_step ? row.current_step : undefined;
    const stepLabel = node ? labels.stepLabel(flow, node) : undefined;
    if (stepLabel) {
      row.step_label = stepLabel;
      row.current_step_label = stepLabel;
    }
  }
  const object = typeof row.object_name === 'string' && row.object_name ? row.object_name : undefined;
  const objectLabel = object ? labels.objectLabel(object) : undefined;
  if (objectLabel) row.object_label = objectLabel;
  if (row.pending_approver_origin_labels) {
    row.pending_approver_origin_labels = Object.fromEntries(
      Object.entries(row.pending_approver_origin_labels).map(([ref, label]) => [
        ref,
        (ref.startsWith(QUEUE_ORIGIN_PREFIX) && labels.queueLabel(ref.slice(QUEUE_ORIGIN_PREFIX.length))) || label,
      ]),
    );
  }
}
