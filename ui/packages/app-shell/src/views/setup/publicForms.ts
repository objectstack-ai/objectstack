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
 * address (`409 FORM_ADDRESS_TAKEN`, ADR-0159 ruled question 3). Its envelope
 * names the other form in its message prose alone, so the page reads the
 * environment's forms again and finds the holder by the server's own rule
 * ({@link publicAddressHolderOf}): it then names both forms, the one being
 * switched on and the one that holds the address (objectstack#37087).
 *
 * Not listed here: when a form last took a submission. A submission is an
 * ordinary record of the form's object and records no form, so there is
 * nothing to read.
 */

import { anonymousFormIntakeSlug, formExplicitlyWithdraws, publicFormSlug } from '@objectstack/spec/ui';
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

/**
 * The name a form is shown by, in the words its author gave it: the served
 * (translated) label, else the form's title, else the label of its first
 * section (what the form's own page heads it with), else its name without
 * the object prefix (`crm_lead.web_to_lead` → `web_to_lead`).
 */
function shownName(item: FormDoc): string {
  const first = Array.isArray(item.sections) ? item.sections.find(isDoc) : undefined;
  const dot = item.name.lastIndexOf('.');
  return (
    text(item.label) ??
    text(item.title) ??
    text(first?.label) ??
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
export function publicFormRowOf(item: unknown): PublicFormRow | null {
  if (!isDoc(item) || typeof item.name !== 'string' || !item.name) return null;
  const slug = openSlug(withSwitch(item, true));
  if (slug === null) return null;
  const packageId = typeof item._packageId === 'string' && item._packageId ? item._packageId : null;
  return {
    name: item.name,
    title: shownName(item),
    ...(typeof item.object === 'string' && item.object ? { object: item.object } : {}),
    slug,
    on: openSlug(item) !== null,
    packageId,
  };
}

/** Every public form of a `GET /meta/form` answer (`{ items }`, or a bare array), sorted by name shown. */
export function publicFormRowsOf(answer: unknown): PublicFormRow[] {
  const items: unknown[] = Array.isArray(answer) ? answer : isDoc(answer) && Array.isArray(answer.items) ? answer.items : [];
  const rows: PublicFormRow[] = [];
  for (const item of items) {
    const row = publicFormRowOf(item);
    if (row) rows.push(row);
  }
  return rows.sort((a, b) => a.title.localeCompare(b.title) || a.name.localeCompare(b.name));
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

/**
 * The slug a form's public link names, switched on or off: the address the
 * server's write rule reads the form to hold (`formHeldSlug`,
 * `@objectstack/metadata-protocol`).
 */
function heldSlug(form: FormDoc): string | undefined {
  const link = isDoc(form.sharing) ? form.sharing.publicLink : undefined;
  return typeof link === 'string' && link !== '' ? publicFormSlug(link) : undefined;
}

const packageOf = (item: FormDoc): string | null =>
  typeof item._packageId === 'string' && item._packageId ? item._packageId : null;

const overriddenPackageOf = (item: FormDoc): string | null =>
  isDoc(item.overrides) && typeof item.overrides.package === 'string' && item.overrides.package
    ? item.overrides.package
    : null;

/**
 * The OTHER form that holds `row`'s address in a `GET /meta/form` answer
 * (`{ items }`, or a bare array), or `null` when the answer holds none.
 *
 * Judged as the server judges the write it refuses (module header): a form
 * holds an address while its public link names it, switched on or off, so a
 * switched-off holder and a form that was never anonymous both count. `row`
 * itself is not "another form": the item of its name in its own package, the
 * app's document that item overrides and an override of it, and, for a row
 * bound to no package, every item of its name.
 */
export function publicAddressHolderOf(
  answer: unknown,
  row: Pick<PublicFormRow, 'name' | 'slug' | 'packageId'>,
): PublicAddressHolder | null {
  const items: FormDoc[] = (
    Array.isArray(answer) ? answer : isDoc(answer) && Array.isArray(answer.items) ? answer.items : []
  ).filter((item: unknown): item is FormDoc => isDoc(item) && typeof item.name === 'string' && !!item.name);
  // The packages `row` stands in: its own, and the app's it overrides.
  const own = new Set<string>();
  if (row.packageId) {
    own.add(row.packageId);
    for (const item of items) {
      if (item.name !== row.name || packageOf(item) !== row.packageId) continue;
      const base = overriddenPackageOf(item);
      if (base) own.add(base);
    }
  }
  const isRow = (item: FormDoc): boolean => {
    if (item.name !== row.name) return false;
    if (!row.packageId) return true;
    const pkg = packageOf(item);
    const base = overriddenPackageOf(item);
    return (pkg !== null && own.has(pkg)) || (base !== null && own.has(base));
  };
  const holder = items.find((item) => heldSlug(item) === row.slug && !isRow(item));
  return holder ? { name: holder.name, title: shownName(holder), packageId: packageOf(holder) } : null;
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
