// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → Configuration → Public forms (objectstack#36444): the operations
 * half of public forms. Studio designs a public form; Setup lists every public
 * form of the environment and switches it on or off, copies its address and
 * opens it.
 *
 * ## Which forms are listed, and which are on
 *
 * A public form is a `form` item (ADR-0159) whose `sharing` the server's one
 * rule (`anonymousFormIntakeSlug`, `@objectstack/spec/ui`) opens to anonymous
 * intake. The rule reads three keys of its `sharing`: the switch `enabled`,
 * `allowAnonymous` and the `publicLink` slug. This module reads none of them
 * itself (the routes and this page must never disagree, objectui#11545):
 *
 * - a form is ON when the rule opens it as served;
 * - a form is LISTED when the rule would open it with its switch on, so a
 *   switched-off form stays in the list and can be switched back on. A form
 *   whose author never made it anonymous or gave it no address is an internal
 *   form, and is not listed.
 *
 * The list read is the effective one (`GET /meta/form`, ADR-0146 D8): an
 * installed app's form switched off in its customization package is served
 * switched off, so it lists as off. A form an app still ships as an old view
 * shape is served there as its projection (ADR-0159 D5, marked
 * `_formDefinedIn: 'view'`), and every read and write below names `form`:
 * a switch saved over an old shape is a `form` item ({@link authorableForm}),
 * which supersedes the old shape at that address (card ②'s write rule).
 *
 * ## Where a switch is saved
 *
 * The switch is the form's `sharing.enabled`, saved and published at once,
 * where the console's other in-place edits save (the dashboard editor's
 * targets, `runtime-metadata-persistence.ts`):
 *
 * - a form of a writable package is saved in that package;
 * - a form of an installed (read-only) app is saved as this environment's
 *   customization: an override in the app's `.custom` package (ADR-0146 D2/D3),
 *   never an edit of the app's own package, so the app upgrades as before.
 *   Switching such a form back on removes the override when the override held
 *   nothing but the switch ("Restore package original"), so the app's own form,
 *   upgrades included, is served again. An override that also carries design
 *   changes keeps them, with the switch turned on; when it was taken from an
 *   earlier version of the app than the one installed, the switch says the
 *   form stays on that earlier version (the app's earlier document cannot be
 *   read to tell a switch-only override from a design one).
 *
 * ## A form the app ships switched off
 *
 * An installed app whose own document of a form keeps its address but switches
 * it off (`enabled: false` or `allowAnonymous: false`) WITHDRAWS it: the
 * anonymous routes judge the app's own document as a kill switch that no
 * override re-opens, by the form's name whatever slug either side declares
 * (`formExplicitlyWithdraws` in the doors' layer, `formIntakeLayer`, ADR-0159 D6
 * rule 6). This page judges it with that same function, imported from the
 * spec, on the app's own document as the `form` layered read serves it (its
 * `code`, the projection of an old shape included). A switch the app's
 * document omits counts as off too, as the stack schema parses it (`enabled`
 * defaults to `false`). Such a form is listed, never as on
 * ({@link markShippedOff}), and switching it on writes nothing and says the
 * app ships it switched off.
 *
 * A switch is refused, and nothing is written, over a draft already pending
 * where it would save: that draft is its saver's and is never published on
 * their behalf.
 *
 * ## An address another form holds
 *
 * The server refuses a switch-on that would leave two forms open on one
 * address (`409 FORM_ADDRESS_TAKEN`, ADR-0159 ruled question 3). The refusal
 * carries the form that holds the address as data (`details.holder`), so the
 * page names both forms, the one being switched on and the one that holds the
 * address, from the server's answer ({@link refusedAddressHolderOf}), never
 * from a second copy of the server's rule (objectstack#37087, #38626).
 *
 * ## Where a submission goes
 *
 * A submission is a record of the form's object, written by an anonymous
 * visitor, so it arrives with no owner and tells nobody unless the object's
 * automation routes it: an assignment rule picks an owner, and a flow started
 * by the record's creation tells someone (#39527 ruling C; the recipe is
 * `content/docs/automation/queues-and-assignment-rules.mdx`, "Tell the person
 * who received it"). Each row says which of the two the object has
 * ({@link afterSubmitOf}, objectstack#40327), by what is configured, never by
 * outcome: a code hook may still set an owner, and the console cannot see it.
 * A rule counts as the evaluator runs it, a package's declared rule or the
 * organization's own record, with its switches; a flow counts when the engine
 * reports it running (`GET /automation/_status`), never by its definition's
 * status alone.
 *
 * Not listed here: when a form last took a submission. A submission is an
 * ordinary record of the form's object and records no form, so there is
 * nothing to read.
 */

import { anonymousFormIntakeSlug, formExplicitlyWithdraws } from '@objectstack/spec/ui';
import { recordChangeTriggerHookEvents } from '@objectstack/spec/automation';
import { createAuthenticatedFetch } from '@object-ui/auth';
import { errorCodeIs } from '@object-ui/types';
import { emitMetadataRefresh } from '../../assistant/assistantBus.js';
import {
  resolveDashboardEditTarget,
  ensureDashboardSaveTarget,
  saveAndPublishInPackage,
  saveAndPublishRuntimeMetadata,
  type DashboardSaveTargetDoors,
  type RuntimePersistCtx,
  type SaveAndPublishOutcome,
} from '../runtime-metadata-persistence.js';
import { declaredOverrideOf, overrideDraftBody } from '../studio-design/customizeOverride.js';
import { fetchListedPackageManifests } from '../studio-design/packages-io.js';
import { apiBase } from '../../utils/apiBase.js';
import { ledgerPageTruncated, readDataRecords } from './packagedActions.js';
import { activationReading, envelopeRefused, readRuntimeStates, type FlowRuntimeStateRow } from './packagedFlows.js';

type FormDoc = Record<string, any>;

const isDoc = (v: unknown): v is FormDoc => !!v && typeof v === 'object' && !Array.isArray(v);

/** One public form, as the list read serves it. */
export interface PublicFormRow {
  /** The `form` item's name: the metadata address every write names. */
  name: string;
  /** What the page shows as its name ({@link shownName}). */
  title: string;
  /** The object a submission creates a record of. */
  object?: string;
  /** The slug of its address (`/forms/<slug>`). */
  slug: string;
  /** Whether the anonymous routes serve it now. */
  on: boolean;
  /** The package that serves the item (`_packageId`), or `null` when it names none. */
  packageId: string | null;
  /**
   * The installed app this form belongs to ships it switched off, so the
   * routes keep it closed whatever this environment saves (module header).
   * Set by {@link markShippedOff}; absent until then.
   */
  shippedOff?: boolean;
  /**
   * {@link markShippedOff} could not read the app's own document, so whether
   * the routes serve the form is not known: the row is not shown as on.
   */
  unknown?: boolean;
}

/** `form` with its switch set to `on`: the only key a switch writes. */
function withSwitch(form: FormDoc, on: boolean): FormDoc {
  return { ...form, sharing: { ...(isDoc(form.sharing) ? form.sharing : {}), enabled: on } };
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

/** The label of an object, by its name; `undefined` when it has none. */
export type ObjectLabelOf = (objectName: string) => string | undefined;

/**
 * The name a form is shown by: the served (translated) label, else the form's
 * title, else the label of the object it creates records of (objectstack#40303:
 * a section's heading names a part of the form, not the form), else its name
 * without the object prefix (`crm_lead.web_to_lead` → `web_to_lead`).
 */
function shownName(item: FormDoc, objectLabelOf?: ObjectLabelOf): string {
  const dot = item.name.lastIndexOf('.');
  const object = typeof item.object === 'string' && item.object ? item.object : undefined;
  return (
    text(item.label) ??
    text(item.title) ??
    (object && objectLabelOf ? text(objectLabelOf(object)) : undefined) ??
    (dot >= 0 && dot < item.name.length - 1 ? item.name.slice(dot + 1) : item.name)
  );
}

/** The slug the rule opens `form` at, or `null`. */
const openSlug = (form: FormDoc): string | null => anonymousFormIntakeSlug(form.sharing);

/**
 * The public form a served `form` item is, or `null` (module header): an item
 * whose `sharing` the rule opens once its switch is on. A `form` item carries
 * its body at the top level, the projection of an old shape included.
 */
export function publicFormRowOf(item: unknown, objectLabelOf?: ObjectLabelOf): PublicFormRow | null {
  if (!isDoc(item) || typeof item.name !== 'string' || !item.name) return null;
  const slug = openSlug(withSwitch(item, true));
  if (slug === null) return null;
  const packageId = typeof item._packageId === 'string' && item._packageId ? item._packageId : null;
  return {
    name: item.name,
    title: shownName(item, objectLabelOf),
    ...(typeof item.object === 'string' && item.object ? { object: item.object } : {}),
    slug,
    on: openSlug(item) !== null,
    packageId,
  };
}

/** Every public form of a `GET /meta/form` answer (`{ items }`, or a bare array), sorted by name shown. */
export function publicFormRowsOf(answer: unknown, objectLabelOf?: ObjectLabelOf): PublicFormRow[] {
  const rows: PublicFormRow[] = [];
  for (const item of itemsOf(answer)) {
    const row = publicFormRowOf(item, objectLabelOf);
    if (row) rows.push(row);
  }
  return rows.sort((a, b) => a.title.localeCompare(b.title) || a.name.localeCompare(b.name));
}

/** The items of a `GET /meta/<type>` answer (`{ items }`, or a bare array). */
function itemsOf(answer: unknown): unknown[] {
  return Array.isArray(answer) ? answer : isDoc(answer) && Array.isArray(answer.items) ? answer.items : [];
}

/** One assignment rule or flow a row names: its machine name and the words it is shown by. */
export interface AfterSubmitItem {
  name: string;
  label: string;
}

/**
 * What happens to a submission of a form on an object (module header, "Where a
 * submission goes"): the assignment rules that route the object's new records
 * to an owner, and the flows that tell someone when one is created.
 */
export interface AfterSubmit {
  /** Assignment rules on the object that the evaluator runs. */
  rules: AfterSubmitItem[];
  /** Running flows started by a record of the object being created that send a `notify`. */
  flows: AfterSubmitItem[];
}

/**
 * The five reads {@link afterSubmitOf} judges from, each as its door answers:
 *
 * - `declaredRules`: `GET /meta/assignment_rule`, the rules a package declares;
 * - `ruleActivation`: the activation ledger's `assignment_rule` rows by name
 *   (`sys_metadata_activation`, no row = on), which switch a declared rule off;
 * - `organizationRules`: the organization's own `sys_assignment_rule` records
 *   (Setup › Assignment rules);
 * - `flows`: `GET /meta/flow`, for each flow's start node and nodes;
 * - `flowStates`: `GET /automation/_status`, whether the engine runs each flow.
 */
export interface AfterSubmitSources {
  declaredRules: unknown;
  ruleActivation: ReadonlyMap<string, boolean>;
  organizationRules: readonly Record<string, unknown>[];
  flows: unknown;
  flowStates: readonly FlowRuntimeStateRow[];
}

const itemOf = (name: string, label: unknown): AfterSubmitItem => ({ name, label: text(label) ?? name });
const byLabel = (a: AfterSubmitItem, b: AfterSubmitItem) => a.label.localeCompare(b.label) || a.name.localeCompare(b.name);
const switchedOff = (v: unknown) => v === false || v === 0 || v === '0' || v === 'false';

/**
 * The assignment rules the evaluator runs on `object`, read as the platform's
 * own reader reads them (`ownership-queue-service.ts`, plugin-sharing): a
 * declared rule unless `active: false` or the activation ledger switches it
 * off; an organization's rule unless its `active` is off, skipping one under a
 * declared rule's name (that name is the declared rule's).
 */
function rulesOn(object: string, sources: AfterSubmitSources): AfterSubmitItem[] {
  const declared = itemsOf(sources.declaredRules).filter(
    (r): r is FormDoc => isDoc(r) && typeof r.name === 'string' && !!r.name,
  );
  const declaredNames = new Set(declared.map((r) => r.name as string));
  const out: AfterSubmitItem[] = [];
  for (const r of declared) {
    if (r.object !== object || switchedOff(r.active)) continue;
    if (sources.ruleActivation.get(r.name) === false) continue;
    out.push(itemOf(r.name, r.label));
  }
  for (const r of sources.organizationRules) {
    const name = typeof r.name === 'string' ? r.name : '';
    if (r.object_name !== object || switchedOff(r.active) || (name && declaredNames.has(name))) continue;
    out.push(itemOf(name || String(r.id ?? ''), r.label));
  }
  return out.sort(byLabel);
}

/**
 * The flows that tell someone when a record of `object` is created: the flow's
 * start node binds `object` with a token that fires on insert (the engine's own
 * reading, `recordChangeTriggerHookEvents`: `create`, `insert`, `write`), one
 * of its nodes is a `notify`, and the engine reports it running
 * ({@link activationReading} `'on'`: switched on, by its status and the
 * ledger, with its trigger armed). A flow the engine reports nothing for is
 * not running.
 */
function notifyingFlowsOn(object: string, sources: AfterSubmitSources): AfterSubmitItem[] {
  const running = new Set<string>();
  for (const state of sources.flowStates) {
    if (typeof state.name !== 'string' || !state.name) continue;
    const unboundCause = typeof state.unboundCause === 'string' && state.unboundCause ? state.unboundCause : undefined;
    if (activationReading({ enabled: state.enabled !== false, unboundCause }) === 'on') running.add(state.name);
  }
  const out: AfterSubmitItem[] = [];
  for (const flow of itemsOf(sources.flows)) {
    if (!isDoc(flow) || typeof flow.name !== 'string' || !running.has(flow.name)) continue;
    const nodes: unknown[] = Array.isArray(flow.nodes) ? flow.nodes : [];
    const start = nodes.find((n): n is FormDoc => isDoc(n) && n.type === 'start');
    const config = isDoc(start?.config) ? start.config : {};
    if (config.objectName !== object || typeof config.triggerType !== 'string') continue;
    if (!recordChangeTriggerHookEvents(config.triggerType).some((event) => event.endsWith('Insert'))) continue;
    if (!nodes.some((n) => isDoc(n) && n.type === 'notify')) continue;
    out.push(itemOf(flow.name, flow.label));
  }
  return out.sort(byLabel);
}

/** {@link AfterSubmit} for a form on `object`, from the reads {@link AfterSubmitSources} names. */
export function afterSubmitOf(object: string | undefined, sources: AfterSubmitSources): AfterSubmit {
  if (!object) return { rules: [], flows: [] };
  return { rules: rulesOn(object, sources), flows: notifyingFlowsOn(object, sources) };
}

/** How many records one data-door read asks for; a truncated answer is refused, never read as complete. */
const AFTER_SUBMIT_PAGE_SIZE = 1000;

/** The console's authenticated fetch: the stored bearer token beside the session cookie. */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return createAuthenticatedFetch()(input, init);
}

/** One GET of a console door, parsed; a refusal or a truncated page rejects. */
async function readDoor(path: string): Promise<unknown> {
  const res = await authFetch(`${apiBase()}${path}`, {
    credentials: 'include',
    headers: { Accept: 'application/json' },
    cache: 'no-store',
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || envelopeRefused(json)) throw new Error(`GET ${path}: HTTP ${res.status}`);
  if (ledgerPageTruncated(json)) throw new Error(`GET ${path}: more than ${AFTER_SUBMIT_PAGE_SIZE} rows`);
  return json;
}

/**
 * The activation ledger's `assignment_rule` rows by name: `false` / `0` is off,
 * anything else on, no row on (the reading `readCatalogActivationRows` in
 * `metadata-admin/catalog-activation.ts` applies to the catalog types). Read
 * here rather than imported: that module reaches a lazy `@objectstack/spec`
 * import this page has no use for (`check:test-source-alias`).
 */
function ruleActivationOf(records: readonly Record<string, unknown>[]): Map<string, boolean> {
  const out = new Map<string, boolean>();
  for (const row of records) {
    if (row?.metadata_type !== 'assignment_rule' || typeof row.name !== 'string' || !row.name) continue;
    out.set(row.name, !(row.active === false || row.active === 0));
  }
  return out;
}

/** The metadata reads {@link readAfterSubmitSources} needs of the console's client. */
export interface AfterSubmitMetaClient {
  meta: { getItems(type: string): Promise<unknown> };
}

/**
 * Read every {@link AfterSubmitSources} at once. Any one failing rejects: a row
 * then says its line cannot be read, never that nothing routes its submissions.
 */
export async function readAfterSubmitSources(client: AfterSubmitMetaClient): Promise<AfterSubmitSources> {
  const [declaredRules, ledger, organizationRules, flows, status] = await Promise.all([
    client.meta.getItems('assignment_rule'),
    readDoor(`/data/sys_metadata_activation?top=${AFTER_SUBMIT_PAGE_SIZE}`),
    readDoor(`/data/sys_assignment_rule?top=${AFTER_SUBMIT_PAGE_SIZE}`),
    client.meta.getItems('flow'),
    readDoor('/automation/_status'),
  ]);
  return {
    declaredRules,
    ruleActivation: ruleActivationOf(readDataRecords(ledger)),
    organizationRules: readDataRecords(organizationRules),
    flows,
    flowStates: readRuntimeStates(status),
  };
}

/** The server's code for a form left open on an address another form holds (`409`). */
export const FORM_ADDRESS_TAKEN = 'FORM_ADDRESS_TAKEN';

/** Whether `err` is the server's refusal of an address another form holds. */
export function isAddressTakenRefusal(err: unknown): boolean {
  const e = err as { status?: unknown; statusCode?: unknown } | null | undefined;
  return (e?.status === 409 || e?.statusCode === 409) && errorCodeIs(err, FORM_ADDRESS_TAKEN);
}

/** The form that holds an address another form asked for. */
export interface PublicAddressHolder {
  /** The `form` item's name. */
  name: string;
  /** What the page shows as its name ({@link shownName}). */
  title: string;
  /** The package that serves it, or `null` when it names none. */
  packageId: string | null;
}

/** A `{ name, packageId }` holder, or `null` when `v` is not one. */
function holderOf(v: unknown): Pick<PublicAddressHolder, 'name' | 'packageId'> | null {
  if (!isDoc(v) || typeof v.name !== 'string' || !v.name) return null;
  if (v.packageId !== null && typeof v.packageId !== 'string') return null;
  return { name: v.name, packageId: v.packageId || null };
}

/**
 * The form a `409 FORM_ADDRESS_TAKEN` names as holding the address, read from
 * the refusal itself (`details.holder`, `{ name, packageId }`), or `null` when
 * it carries none. The two doors that serve a metadata save spell the
 * envelope apart, so both are read: `RestServer`'s flat body
 * (`body.details.holder`) and the runtime dispatcher's nested one
 * (`body.error.details.holder`).
 *
 * Its name on the page comes from `rows` (the list the page shows), matched by
 * name and package, which stay put while a form's address moves; a holder the
 * list does not show is named by its name without the object prefix, as
 * {@link shownName} names a form with no label.
 */
export function refusedAddressHolderOf(err: unknown, rows: readonly PublicFormRow[]): PublicAddressHolder | null {
  const body = (err as { body?: unknown } | null | undefined)?.body;
  if (!isDoc(body)) return null;
  const nested = isDoc(body.error) && isDoc(body.error.details) ? body.error.details.holder : undefined;
  const holder = holderOf(isDoc(body.details) ? body.details.holder : undefined) ?? holderOf(nested);
  if (!holder) return null;
  const listed = rows.find((r) => r.name === holder.name && r.packageId === holder.packageId);
  return { ...holder, title: listed ? listed.title : shownName({ name: holder.name }) };
}

/** The metadata client calls {@link switchPublicForm} makes. */
export interface PublicFormSwitchClient {
  layered(
    type: string,
    name: string,
    options?: { packageId?: string },
  ): Promise<{ code?: unknown; effective?: unknown; draft?: unknown }>;
  save(type: string, name: string, body: unknown, options?: Record<string, unknown>): Promise<unknown>;
  publish(type: string, name: string, options?: Record<string, unknown>): Promise<unknown>;
  reset(type: string, name: string, options?: Record<string, unknown>): Promise<unknown>;
}

/**
 * What a switch did. `earlier-version`: switched on, and the form stays on the
 * app's earlier version `basedOn` that this environment's customization was
 * taken from (module header).
 */
export type PublicFormSwitchOutcome = SaveAndPublishOutcome | 'restored' | { kind: 'earlier-version'; basedOn: string };

/** A switch the console refuses before writing anything. */
export class PublicFormSwitchRefusal extends Error {
  constructor(
    readonly reason: 'no-package' | 'no-version' | 'load-failed' | 'shipped-off',
    detail?: string,
  ) {
    super(detail ?? reason);
    this.name = 'PublicFormSwitchRefusal';
  }
}

/**
 * A served form as a `form` item a save takes: without the read's `_`
 * decorations (the projection's `_formDefinedIn` included) and without
 * `data`, the old shape's binding, which a `form` item never carries: it is
 * bound by its `object` (ADR-0159 D2; the save refuses `data` by name).
 */
export function authorableForm(doc: FormDoc): FormDoc {
  const out: FormDoc = {};
  for (const [key, value] of Object.entries(doc)) if (!key.startsWith('_') && key !== 'data') out[key] = value;
  return out;
}

/** `JSON.stringify` with sorted keys: two documents that say the same thing compare equal. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    isDoc(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, v[k]])) : v,
  );
}

/**
 * Whether the override `override` of `base`'s form says nothing but the switch:
 * the two are the same once the declaration, the read's decorations and the
 * switch are set aside.
 */
export function overrideHoldsOnlySwitch(override: FormDoc, base: FormDoc): boolean {
  const strip = (doc: FormDoc) => {
    const out = withSwitch(authorableForm(doc), true);
    delete out.overrides;
    return out;
  };
  return canonical(strip(override)) === canonical(strip(base));
}

/**
 * Whether an installed app's own document `base` of a form ships it switched
 * off (module header), judged by the routes' own rule: the doors close a form
 * whose name's body explicitly withdraws it (`formExplicitlyWithdraws`),
 * whatever slug the served form declares (ADR-0159 D6 rule 6). A switch the
 * app's document omits counts as off as well, as the stack schema parses it,
 * so the console fails closed where the routes do.
 */
export function baseShipsFormOff(base: unknown): boolean {
  if (!isDoc(base)) return false;
  if (formExplicitlyWithdraws(base) !== undefined) return true;
  // An omitted switch: the app's document would open the form switched on, but does not as written.
  return openSlug(withSwitch(base, true)) !== null && openSlug(base) === null;
}

type FormLayers = { code?: unknown; effective?: unknown; draft?: unknown };
type ResolvedTarget = Exclude<Awaited<ReturnType<typeof resolveDashboardEditTarget>>, { kind: 'refused' }>;

/**
 * The layers of the form `name` where its target serves it: its package, the
 * app's pair when the package list lists one (it then serves the override, if
 * any, and the base's own document as `code`), else the base.
 */
async function readFormLayers(name: string, target: ResolvedTarget, client: Pick<PublicFormSwitchClient, 'layered'>): Promise<FormLayers> {
  const at =
    target.kind === 'unbound'
      ? {}
      : target.kind === 'package'
        ? { packageId: target.packageId }
        : { packageId: target.pair ?? target.base };
  const layers = await client.layered('form', name, at);
  // A listed pair that does not hold the form yet holds nothing: its base's document is read.
  if (target.kind === 'customization' && target.pair && !isDoc(layers.effective) && !isDoc(layers.code)) {
    return client.layered('form', name, { packageId: target.base });
  }
  return layers;
}

/**
 * `rows` with each installed app's form that the app ships switched off marked
 * `shippedOff` and shown off (module header): the list read serves the
 * effective item, which an override may switch on although the routes keep the
 * form closed. Reads the package list once and the layers of each installed
 * app's form; a row whose layers cannot be read is marked `unknown` and is not
 * shown as on.
 */
export async function markShippedOff(
  rows: readonly PublicFormRow[],
  client: Pick<PublicFormSwitchClient, 'layered'>,
  doors?: Pick<DashboardSaveTargetDoors, 'listPackages'>,
): Promise<PublicFormRow[]> {
  if (!rows.some((r) => r.packageId)) return [...rows];
  const listPackages = doors?.listPackages ?? fetchListedPackageManifests;
  let listing: ReturnType<typeof listPackages> | undefined;
  const once = { listPackages: () => (listing ??= listPackages()) };
  return Promise.all(
    rows.map(async (row) => {
      if (!row.packageId) return row;
      const target = await resolveDashboardEditTarget(row.packageId, once);
      if (target.kind !== 'customization') return row;
      try {
        const layers = await readFormLayers(row.name, target, client);
        // No document of the app's own: whether the routes serve the form is not known.
        if (!isDoc(layers.code)) return { ...row, on: false, unknown: true };
        return baseShipsFormOff(layers.code) ? { ...row, on: false, shippedOff: true } : row;
      } catch {
        return { ...row, on: false, unknown: true };
      }
    }),
  );
}

/**
 * Switch the public form `row` on or off for everyone at once (module header).
 * Resolves what was done; rejects with the server's refusal, or with a
 * {@link PublicFormSwitchRefusal} when nothing could be written.
 */
export async function switchPublicForm(
  row: Pick<PublicFormRow, 'name' | 'packageId' | 'object'>,
  on: boolean,
  client: PublicFormSwitchClient,
  ctx: Omit<RuntimePersistCtx, 'metadataClient'>,
  doors?: DashboardSaveTargetDoors,
): Promise<PublicFormSwitchOutcome> {
  const target = await resolveDashboardEditTarget(row.packageId, doors);
  if (target.kind === 'refused') throw new PublicFormSwitchRefusal('no-package', target.reason);
  const persist: RuntimePersistCtx = { ...ctx, metadataClient: client, objectName: row.object ?? null };

  let layers: FormLayers;
  try {
    layers = await readFormLayers(row.name, target, client);
  } catch (err) {
    throw new PublicFormSwitchRefusal('load-failed', err instanceof Error ? err.message : String(err));
  }
  const effective = isDoc(layers.effective) ? layers.effective : isDoc(layers.code) ? layers.code : null;
  if (!effective) throw new PublicFormSwitchRefusal('load-failed', row.name);
  const switched = withSwitch(authorableForm(effective), on);

  if (target.kind === 'unbound') return saveAndPublishRuntimeMetadata('form', row.name, switched, persist);
  if (target.kind === 'package') return saveAndPublishInPackage('form', row.name, switched, target.packageId, persist);

  // An installed app: this environment's customization, in the app's pair.
  const declared = declaredOverrideOf(effective, target.base);
  const override = declared ? effective : null;
  const base = isDoc(layers.code) ? layers.code : null;
  // The app ships the form switched off: no override re-opens it, so nothing is written.
  // No document of the app's own: nothing tells whether it ships the form switched off.
  if (on && !base) throw new PublicFormSwitchRefusal('load-failed', row.name);
  if (on && baseShipsFormOff(base)) throw new PublicFormSwitchRefusal('shipped-off', target.base);
  if (on && override && base) {
    const baseOn = openSlug(base) !== null;
    if (baseOn && overrideHoldsOnlySwitch(override, base) && target.pair) {
      // A draft pending over the override is its saver's: nothing is removed under it.
      if (isDoc(layers.draft)) return 'pending-draft';
      // "Restore package original": the pair's row of the form is removed.
      await client.reset('form', row.name, { packageId: target.pair });
      if (row.object) persist.dataSource?.invalidateViewKeys?.(row.object, row.name);
      emitMetadataRefresh();
      return 'restored';
    }
  }
  const body = overrideDraftBody(switched, target.base, target.basedOn);
  if (body === null) throw new PublicFormSwitchRefusal('no-version', target.base);
  const saveTarget = await ensureDashboardSaveTarget(target, doors);
  if (saveTarget.kind !== 'customization') throw new PublicFormSwitchRefusal('no-package', target.base);
  const outcome = await saveAndPublishInPackage('form', row.name, body, saveTarget.packageId, persist);
  // Switched on over an override taken from an earlier version of the app: the form stays on that version.
  if (on && outcome === 'published' && declared && target.basedOn && declared.basedOn !== target.basedOn) {
    return { kind: 'earlier-version', basedOn: declared.basedOn };
  }
  return outcome;
}
