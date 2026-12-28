// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * PackageFormDialog — ONE modal for creating, editing, and viewing a package,
 * rendered from the spec-derived manifest form (`package-schema`) through the
 * generic {@link SchemaForm}. It replaces the three hand-rolled package forms
 * (CreatePackageDialog / EditPackageDialog / the old Studio home's inline form),
 * each of which carried its own field list and id-validation regex — a package
 * created on one surface was rejected by another.
 *
 * Modes:
 *   • create → POST /api/v1/packages { manifest }         (409 on duplicate id;
 *              any other refusal shows the server's own reason)
 *   • edit   → PATCH /api/v1/packages/:id { name, description, version,
 *              dependencies? } — `dependencies` only when the author changed
 *              it (objectui#13121); the door persists those four keys and
 *              judges `dependencies` by `ManifestSchema`'s row
 *              (objectstack#24670). `id` / `type` / `namespace` / `scope` / …
 *              are `immutable` in the form and lock automatically once
 *              `createMode` is false.
 *   • view   → read-only render of the manifest
 *
 * Create mode's Package ID is not the spec form's text field but the shared
 * {@link PackageIdInput} (objectui#11792): it follows the display name until
 * the author edits it, and the dialog submits only an id the installed
 * `ManifestSchema` accepts — the rule `POST /api/v1/packages` refuses by.
 *
 * Create mode opens on the display name (objectui#12512): the id, namespace
 * and version are filled in for the author, each says so until edited, and
 * focusing one selects its whole value so typing replaces it. The namespace is
 * the name's initials (objectstack#46286, `newAppNamespace.ts`), or follows an
 * id the author typed, and carries a number when a package already holds it.
 *
 * The first step asks only for the name (objectstack#27833). The id,
 * namespace, version and type sit behind one collapsed Advanced disclosure,
 * and a line under the name says what was filled in. The disclosure opens by
 * itself whenever one of its rows is what keeps Create disabled, so a name
 * that derives no id never leaves the author at a disabled button with the
 * reason folded away.
 *
 * Create mode handed a `newApp` step offers 「同时创建应用」 / "Also create
 * an app" (objectstack#37134), ticked by default. Ticked, the dialog runs the
 * step the Studio home's 「新建应用」 door ran (objectstack#36748): a free app
 * name is reserved before anything is written, and the package's app is
 * created and made live right after the package. Unticked, it creates the
 * package alone. See `studio-design/newAppDoor.ts`.
 */

import * as React from 'react';
import { AlertTriangle, ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { ManifestSchema } from '@objectstack/spec/kernel';
import { createAuthenticatedFetch, useAuth } from '@object-ui/auth';
import { NAMESPACE_RE, isSpecPackageId } from '../studio-design/packages-io.js';
import { PackageIdInput } from '../studio-design/PackageIdInput.js';
import {
  Button,
  Checkbox,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Label,
} from '@object-ui/components';
import { useMetadataLocale, t, tFormat, tOptional } from './i18n.js';
import { isStudioCatalogueLoaded } from '@object-ui/i18n/namespaces/studio';
import { SchemaForm, type SchemaFormIssue } from './SchemaForm.js';
import type { FormFieldSpec, FormViewSpec } from './form-spec.js';
import { getPackageSchema, getPackageForm } from './package-schema.js';
import { PackageDependenciesEditor, hasEmptyRange, type DependencyMap, type InstalledPackages } from './PackageDependenciesEditor.js';
import { romanizeHan, romanizerPending, useHanRomanizer } from './romanizeHan.js';
import { freeNamespace, proposeNamespace, proposeNamespaceFromId, readTakenNamespaces } from './newAppNamespace.js';
import { readEnvelopeFailureText } from '../../utils/apiErrorEnvelope.js';
import type { NewAppStep } from '../studio-design/newAppDoor.js';
import { withExpectedAdvisory } from '../../providers/saveAdvisoryToast.js';
import { PackageEnvironmentNote } from '../../preview/savedToCustomization.js';

/**
 * The one finding the app step's publish causes: the runtime authoring gate's
 * reminder that an app has no navigation entry (`@objectstack/lint`'s
 * `APP_NAVIGATION_EMPTY`). The new package has no object yet, so its app
 * starts with no entry, and the package's first object adds one; the publish
 * the step runs does not toast it. The door still returns it, and a later
 * publish of the app while it is still empty (an API, CLI or AI publish)
 * still reports it.
 */
const NEW_APP_SEED_FINDING = 'app-navigation-empty';

/** The console's authenticated fetch: the stored bearer token beside the session cookie. */
function authFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return createAuthenticatedFetch()(input, init);
}

const API = '/api/v1/packages';

/**
 * Create mode renders the id through {@link PackageIdInput}, so the form's own
 * text field for it is hidden (still preserved on save). Edit and view keep
 * the form's locked id field (objectui#11792).
 */
const CREATE_HIDDEN_FIELDS = ['id', 'dependencies'];

/**
 * The `dependencies` row is a `package name → version range` map the spec
 * form has no renderer for: it fell back to a raw JSON box under a developer
 * hint (objectui#13278). Every mode hides it from the spec form and hosts
 * {@link PackageDependenciesEditor} instead, labelled from the form's own row.
 */
const HIDDEN_FIELDS = ['dependencies'];

/**
 * The fields create mode lays out itself. The Basics card holds what a person
 * answers in plain words, the display name and the description
 * (objectstack#27833); the id, namespace and version are filled in from the
 * name (objectui#12512) and sit with the type behind Advanced, followed by the
 * spec form's own Advanced rows. Every row except the id is still the spec
 * form's own field, taken from {@link getPackageForm} by name.
 */
const CREATE_BASICS_TAIL = ['description'] as const;
const CREATE_ADVANCED_TAIL = ['type'] as const;
const CREATE_HOSTED_FIELDS: readonly string[] = [
  'name',
  'id',
  'namespace',
  'version',
  ...CREATE_ADVANCED_TAIL,
  ...CREATE_BASICS_TAIL,
];

function fieldName(f: string | FormFieldSpec): string {
  return typeof f === 'string' ? f : f.field;
}

/** The row named `name` in `form`, if the form declares one. */
function findFormField(form: FormViewSpec, name: string): FormFieldSpec | undefined {
  for (const s of form.sections ?? []) {
    if (!s.fields) continue;
    for (const f of s.fields) {
      if (fieldName(f) === name) return typeof f === 'string' ? { field: f } : f;
    }
  }
  return undefined;
}

/** A one-section form view holding `names` from `form`, in that order. */
function pickFormFields(form: FormViewSpec, names: readonly string[]): FormViewSpec {
  const byName = new Map<string, string | FormFieldSpec>();
  for (const s of form.sections ?? []) {
    if (!s.fields) continue; // a `{ group }` section hosts none of these fields
    for (const f of s.fields) byName.set(fieldName(f), f);
  }
  const fields = names.flatMap((n) => {
    const f = byName.get(n);
    return f === undefined ? [] : [f];
  });
  return { type: form.type, sections: [{ columns: 1, fields }] };
}

/**
 * The rows of `form`'s sections that host none of the create-mode fields
 * (today the spec form's own Advanced section), flattened into one section so
 * they join the create dialog's Advanced disclosure instead of opening a
 * second collapsible of the same name.
 */
function withoutHostedSections(form: FormViewSpec): FormViewSpec {
  const names = (form.sections ?? [])
    .filter((s) => !s.fields || !s.fields.some((f) => CREATE_HOSTED_FIELDS.includes(fieldName(f))))
    .flatMap((s) => (s.fields ?? []).map(fieldName));
  return pickFormFields(form, names);
}

/**
 * The spec form draws each section as its own bordered card. Inside the
 * Basics card the picked one-section forms drop that frame so the rows read
 * as one card, not a card per row.
 */
const FLUSH_SECTION =
  '[&>div>section]:rounded-none [&>div>section]:border-0 [&>div>section]:bg-transparent [&>div>section]:p-0';

/**
 * One field the dialog fills in for the author (objectui#12512). While the
 * value is still the filled-in one, the field says so under its row and
 * focusing it selects the whole value, so the next keystroke replaces it
 * instead of being appended to text the author never typed.
 */
function DerivedField({
  derived,
  hint,
  testId,
  children,
}: {
  derived: boolean;
  hint: string;
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className="space-y-1.5"
      data-testid={testId}
      data-derived={derived ? 'true' : 'false'}
      onFocus={(e) => {
        if (derived && e.target instanceof HTMLInputElement) e.target.select();
      }}
    >
      {children}
      {derived && (
        <p className="text-xs text-muted-foreground" data-testid={`${testId}-derived`}>
          {hint}
        </p>
      )}
    </div>
  );
}

/**
 * Is `v` a package version the INSTALLED `@objectstack/spec` accepts?
 *
 * Judged by `ManifestSchema`'s own `version` field schema, never by a grammar
 * copied into this repo: a hand-copied regex drifts the moment the spec's
 * canon moves (objectui#10207 — the spec is converging every package-version
 * carrier on SemVer 2.0.0, objectstack#18697), leaving the dialog stricter or
 * looser than the contract it is a form for. Reading the field schema also
 * survives the spec renaming or retiring whatever pattern constant backs it.
 */
function isSpecPackageVersion(v: string): boolean {
  return ManifestSchema.shape.version.safeParse(v).success;
}

/**
 * One reverse-domain id segment from free text: accents folded, lowercased,
 * every run of other characters turned into one hyphen, no hyphen at either
 * end. Empty when nothing usable remains (a CJK-only name, say).
 */
function toIdSegment(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * The id a new package's display name suggests: `com.<org>.<name>`, where
 * `<org>` is the active organization's slug as the session already holds it
 * (objectui#11792). With no active organization — no auth provider, a
 * single-tenant deployment, or a session whose organizations have not loaded
 * — the segment is left out rather than invented, giving `com.<name>`.
 *
 * The candidate is checked against the spec before it is offered, so a
 * derivation never puts an id in the field that the dialog itself refuses.
 * `null` when the name yields no segment at all.
 *
 * A Chinese name derives through its pinyin (`romanizeHan`): `维修中心` gives
 * the segment `weixiu-zhongxin`, so `com.<org>.weixiu-zhongxin`. The namespace
 * is shorter and has its own rule (`proposeNamespace`).
 */
export function deriveCreatePackageId(name: string, orgSlug: string | null | undefined): string | null {
  const nameSegment = toIdSegment(romanizeHan(name));
  if (!nameSegment) return null;
  let orgSegment = orgSlug ? toIdSegment(orgSlug) : '';
  // An organization whose slug is the platform's own (`objectstack`) would
  // derive `com.objectstack.<name>`, an id every install door refuses as the
  // platform's (`PLATFORM_PACKAGE_ID_PREFIX`), so the default the dialog
  // offered could never be created. The segment is left out instead, as it is
  // with no active organization.
  if (isPlatformReservedPackageId(['com', orgSegment, nameSegment].filter(Boolean).join('.'))) {
    orgSegment = '';
  }
  const candidate = ['com', orgSegment, nameSegment].filter(Boolean).join('.');
  return isSpecPackageId(candidate) && !isPlatformReservedPackageId(candidate) ? candidate : null;
}

/**
 * The id prefix the platform keeps for its own packages
 * (`@objectstack/metadata-core`'s `PLATFORM_PACKAGE_ID_PREFIX`). Every install
 * door refuses a package under it with `400 INVALID_REQUEST`, so the dialog
 * neither derives one nor lets the author submit one.
 */
const PLATFORM_PACKAGE_ID_PREFIX = 'com.objectstack.';

function isPlatformReservedPackageId(id: string): boolean {
  return id.startsWith(PLATFORM_PACKAGE_ID_PREFIX);
}

/**
 * Does the edit draft's `dependencies` row differ from the one the dialog
 * loaded (objectui#13121)? Compared by entries, not by key order: the door
 * replaces the stored row whole, so an unchanged map in another order is no
 * edit. An absent row reads as the empty map on both sides — the dialog's own
 * form state, not a producer's value — so an author who empties a non-empty
 * row has changed it, and a row that was never declared and is still empty
 * has not. A value that is not a plain map (an editor mid-edit) counts as
 * changed, so it reaches the door and is judged there rather than dropped.
 */
function dependenciesChanged(loaded: unknown, now: unknown): boolean {
  const asMap = (v: unknown): Record<string, unknown> | null =>
    v === undefined || v === null
      ? {}
      : typeof v === 'object' && !Array.isArray(v)
        ? (v as Record<string, unknown>)
        : null;
  const a = asMap(loaded);
  const b = asMap(now);
  if (!a || !b) return true;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return true;
  return keys.some((k) => !Object.prototype.hasOwnProperty.call(b, k) || a[k] !== b[k]);
}

/**
 * The `dependencies` row the edit dialog opens with: the manifest's own, plus
 * the one a caller asks to declare. A package already declared keeps its row
 * and range; a stored value that is no plain map is left to the editor.
 */
function withDependency(declared: unknown, dependency: PackageDependencyPrefill): unknown {
  if (declared === undefined || declared === null) return { [dependency.id]: dependency.range };
  if (typeof declared !== 'object' || Array.isArray(declared)) return declared;
  if (Object.prototype.hasOwnProperty.call(declared, dependency.id)) return declared;
  return { ...declared, [dependency.id]: dependency.range };
}

const NONE_TAKEN: ReadonlySet<string> = new Set();

/** Which filled-in create fields the author has edited (objectui#12512). */
type Touched = { id: boolean; namespace: boolean; version: boolean };
const UNTOUCHED: Touched = { id: false, namespace: false, version: false };

/** The namespace a create draft proposes before any number: from the name, or from an id the author typed. */
function proposedNamespace(draft: ManifestRecord, touched: Touched): string | null {
  const id = String(draft.id ?? '');
  return touched.id ? proposeNamespaceFromId(id) : proposeNamespace(String(draft.name ?? ''), id);
}

/**
 * `draft` with the id and namespace the author has not edited filled in: the
 * id from the display name, the namespace by {@link proposedNamespace}, with a
 * number when it is in `taken`. The same draft when nothing moves.
 */
function withDerivedFields(
  draft: ManifestRecord,
  touched: Touched,
  orgSlug: string | null,
  taken: ReadonlySet<string>,
): ManifestRecord {
  const next = { ...draft };
  if (!touched.id && draft.name !== undefined) next.id = deriveCreatePackageId(String(draft.name), orgSlug) ?? '';
  if (!touched.namespace && next.id !== undefined) {
    const proposed = next.id ? proposedNamespace(next, touched) : null;
    next.namespace = proposed ? freeNamespace(proposed, taken) : '';
  }
  return next.id === draft.id && next.namespace === draft.namespace ? draft : next;
}

export type PackageFormMode = 'create' | 'edit' | 'view';

/** A package manifest as a loose record (spec `ManifestSchema` shape). */
export type ManifestRecord = Record<string, unknown>;

/** One dependency the edit dialog fills in for the author: the package and the version range on it. */
export interface PackageDependencyPrefill {
  id: string;
  range: string;
}

export interface PackageSaveResult {
  id: string;
  mode: PackageFormMode;
  /** The server's package payload, when it returned one. */
  package?: { manifest: ManifestRecord } & Record<string, unknown>;
  /**
   * Create mode with 「同时创建应用」 ticked only (objectstack#37134): the app
   * created with the package, or `null` when the package was created and its
   * app was refused.
   */
  app?: string | null;
}

/**
 * Was this envelope's prose MARKED, i.e. did the producer address it to the end
 * user (`error.userMessage`, objectstack `79c46da90`) rather than to whoever is debugging?
 *
 * ⚠️ Why this is read separately instead of taken from
 * {@link readEnvelopeFailureText}: that reader answers *what prose to show* and
 * deliberately collapses the two channels into one string
 * (`userMessage || message`, plus the declared code). Its return value
 * therefore cannot tell a caller WHICH channel won — and objectui#8051's two
 * status arms need exactly that bit, because their localized constant is a
 * generic substitution that objectstack-ai/objectstack#3821 keeps for UNMARKED bodies only. So
 * the mark is read here and carried across the throw; ⛔ the arms cannot
 * re-derive it from the message they receive.
 *
 * ⛔ Not a second copy of the shared rule. The rule about what to SHOW stays in
 * `readEnvelopeFailureText` and is not restated here; this answers a different
 * question about the same body, at the one call site that asks it. Widening the
 * shared reader's signature to return the provenance is the surface of the
 * card behind `a810bb2ae`, not this card's.
 *
 * The predicate is byte-identical to the shared reader's `marked` const on
 * purpose: a typed `string` check, not a truthiness one, so a non-string mark
 * is not a mark (a producer bug — falling through to the diagnostic is the
 * honest answer) and an empty-string mark is not one either.
 */
function readEnvelopeUserMessage(payload: unknown): string {
  const error = (payload as { error?: unknown } | null | undefined)?.error;
  if (!error || typeof error !== 'object') return '';
  const { userMessage } = error as { userMessage?: unknown };
  return typeof userMessage === 'string' ? userMessage : '';
}

/**
 * What `apiJson` attaches to the `Error` it throws, and the whole of the
 * contract `submit()`'s catch reads back. Named rather than cast away one
 * property at a time so the carrier is legible from both ends: the catch cannot
 * recover either field from the message, and objectui#8051 turns on that.
 */
export type ApiJsonError = Error & { status: number; userMessage: string; code?: string };

export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await authFetch(path, {
    credentials: 'include',
    headers: { Accept: 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const text = await res.text();
  const payload = text ? JSON.parse(text) : null;
  if (!res.ok || payload?.success === false) {
    // The ADR-0112 envelope first, by the ONE shared rule — a producer-marked
    // `error.userMessage` outranks the diagnostic `error.message`, and
    // `error.code` rides along behind whichever won. This reader used to read
    // `error.message` and stop, so a marked sentence arrived on the wire (both
    // doors serving these package routes emit the channel) and had nowhere to
    // appear: on a marked 5xx the author was shown the generic substitution
    // the door had put in `message` instead of the sentence written for them.
    // See {@link readEnvelopeFailureText}.
    //
    // The two rungs BELOW it stay, and stay HERE rather than moving into the
    // shared reader: they are not the ADR-0112 envelope. A bare-string `error`
    // and a top-level `message` are older runtimes' shapes, live for this call
    // site and not for the rule's other consumers, and folding them in would
    // hand every one of those a tolerant dialect it never asked for.
    const msg =
      readEnvelopeFailureText(payload) ||
      payload?.error ||
      payload?.message ||
      `Request failed (${res.status})`;
    const err = new Error(typeof msg === 'string' ? msg : `Request failed (${res.status})`) as ApiJsonError;
    err.status = res.status;
    // objectui#8051 — the mark travels WITH the refusal. `msg` above already
    // resolved to the marked sentence when there was one, but it did so
    // irreversibly; the status arms in `submit()`'s catch have to know whether
    // the prose they are about to discard was addressed to the person reading
    // the screen. Empty string when unmarked, which is the overwhelmingly
    // common case and everything the two package doors emit today.
    err.userMessage = readEnvelopeUserMessage(payload);
    // objectstack#44947 — the envelope's `code` rides too, so a caller can
    // tell refusals that share a status apart (`422 NAMESPACE_CONFLICT` is a
    // taken name; another `422` is not), as `packageActions.tsx`'s `request`
    // already lets its callers do.
    if (typeof payload?.error?.code === 'string') err.code = payload.error.code;
    throw err;
  }
  return (payload?.data ?? payload) as T;
}

export function notifyPackagesChanged() {
  try {
    window.dispatchEvent(new CustomEvent('objectui:packages-changed'));
  } catch {
    /* non-DOM env */
  }
}

export function PackageFormDialog({
  mode,
  open,
  onOpenChange,
  manifest,
  onSaved,
  newApp,
  dependency,
  installed,
}: {
  mode: PackageFormMode;
  open: boolean;
  onOpenChange: (v: boolean) => void;
  /** Existing manifest to seed edit/view. Ignored for create. */
  manifest?: ManifestRecord | null;
  onSaved?: (result: PackageSaveResult) => void;
  /**
   * Create mode only: the app step (`newAppStep`, objectstack#36748). The
   * dialog offers 「同时创建应用」 (objectstack#37134), ticked by default;
   * ticked, the package's app is created and made live right after the
   * package.
   */
  newApp?: NewAppStep;
  /**
   * Edit mode only: a dependency to fill in as the dialog opens
   * (objectstack#44767). It is part of the draft, so Save writes it; a package
   * the manifest already declares gets no second row.
   */
  dependency?: PackageDependencyPrefill;
  /** The listed packages, when the caller has read them ({@link PackageDependenciesEditor}). */
  installed?: InstalledPackages;
}) {
  const locale = useMetadataLocale();
  const schema = React.useMemo(() => getPackageSchema(), []);
  // The form's labels and help lines are read from the lazily fetched studio
  // catalogue. Landing mounts this dialog closed before that catalogue is
  // resident, so the form is rebuilt once it lands; keyed on the locale alone
  // it kept the `en` answer of its first render under a translated title.
  const catalogueResident = isStudioCatalogueLoaded(locale);
  const form = React.useMemo(
    () => getPackageForm(locale, { create: mode === 'create' }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the residency flag is the dependency: the form reads the catalogue through `t`
    [locale, mode, catalogueResident],
  );
  // objectui#11792 — the `<org>` of a derived `com.<org>.<name>` id. Null
  // outside an AuthProvider and whenever the session has no active
  // organization; `deriveCreatePackageId` then leaves the segment out.
  const orgSlug = useAuth().activeOrganization?.slug ?? null;
  const idInputId = React.useId();
  const alsoAppId = React.useId();

  const createMode = mode === 'create';
  const readOnly = mode === 'view';

  // The draft, and which of the fields the dialog fills in on create the
  // author has since edited. One state, so a keystroke updates both together
  // and the derived marks render from state (objectui#12512):
  //   • id — follows the display name (objectui#11792) until typed into;
  //   • namespace — follows the name, or an id typed by hand, until typed into;
  //   • version — the prefilled default until typed into.
  const [{ draft, touched }, setForm] = React.useState<{ draft: ManifestRecord; touched: Touched }>({
    draft: {},
    touched: UNTOUCHED,
  });
  // The namespaces installed packages hold, read as create mode opens.
  const [taken, setTaken] = React.useState<ReadonlySet<string>>(NONE_TAKEN);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // objectstack#27833 — whether the author opened create mode's Advanced
  // disclosure. It also shows while one of its rows blocks Create.
  const [advancedOpen, setAdvancedOpen] = React.useState(false);
  // objectui#13278 — false while a dependencies row has an empty or duplicate
  // package name; the editor flags the row and save waits for it.
  const [dependenciesValid, setDependenciesValid] = React.useState(true);
  // objectstack#37134 — 「同时创建应用」: ticked by default each time the
  // dialog opens. Only offered in create mode with an app step.
  const [alsoApp, setAlsoApp] = React.useState(true);
  const offersApp = mode === 'create' && newApp !== undefined;

  // The filled-in dependency, by value: a caller's fresh object is no change.
  const dependencyId = dependency?.id;
  const dependencyRange = dependency?.range ?? '';

  React.useEffect(() => {
    if (!open) return;
    if (createMode) {
      // Defaults for a new package. No `scope`, and the create form offers
      // none (objectui#12869): `POST /api/v1/packages` defaults it to
      // `project` and refuses `cloud` / `system` (objectstack#24160). Whether
      // the new package is writable is the server's verdict, the row's served
      // `writable`, which PackagesPage reads; it is never guessed from
      // `scope`. `defaultDatasource` is likewise left to the server so we
      // don't pin a datasource on create.
      setForm({ draft: { version: '0.1.0', type: 'app' }, touched: UNTOUCHED });
    } else {
      const seeded = { ...(manifest ?? {}) };
      if (mode === 'edit' && dependencyId) {
        seeded.dependencies = withDependency(seeded.dependencies, { id: dependencyId, range: dependencyRange });
      }
      setForm({ draft: seeded, touched: UNTOUCHED });
    }
    setError(null);
    setBusy(false);
    setDependenciesValid(true);
    setAdvancedOpen(false);
    setAlsoApp(true);
  }, [open, createMode, mode, manifest, dependencyId, dependencyRange]);

  // A caller that fills in a dependency opened the dialog for that row: show it, with Save below it.
  const dependenciesRef = React.useCallback(
    (el: HTMLElement | null) => {
      if (el && dependencyId) el.scrollIntoView?.({ block: 'start' });
    },
    [dependencyId],
  );

  const handleDependenciesChange = React.useCallback((dependencies: DependencyMap, valid: boolean) => {
    setDependenciesValid(valid);
    setForm((prev) => ({ ...prev, draft: { ...prev.draft, dependencies } }));
  }, []);

  // On create, the id follows the display name until the author edits it
  // (objectui#11792), and the namespace follows the name, or an id typed by
  // hand, until the author edits that (`withDerivedFields`). SchemaForm hands
  // us the full next value, so we diff it to see which field was typed into.
  const handleChange = React.useCallback(
    (next: ManifestRecord) => {
      if (!createMode) {
        setForm((prev) => ({ ...prev, draft: next }));
        return;
      }
      setForm(({ draft: prev, touched: was }) => {
        const touchedNow = { ...was };
        if (next.version !== prev.version) touchedNow.version = true;
        let draftNow = next;
        if (next.namespace !== prev.namespace) {
          // Direct edit — stop following the name and sanitize to the allowed
          // namespace alphabet (lowercase letters, digits, underscore).
          touchedNow.namespace = true;
          const namespace = String(next.namespace ?? '')
            .toLowerCase()
            .replace(/[^a-z0-9_]/g, '');
          draftNow = { ...next, namespace };
        }
        return { draft: withDerivedFields(draftNow, touchedNow, orgSlug, taken), touched: touchedNow };
      });
    },
    [createMode, orgSlug, taken],
  );

  // The create-mode id field (PackageIdInput) reports the sanitized id alone.
  // Typing into it ends the name derivation for this opening of the dialog;
  // the namespace then follows the typed id.
  const handleIdChange = React.useCallback(
    (id: string) => {
      setForm(({ draft: prev, touched: was }) => {
        const touchedNow = was.id ? was : { ...was, id: true };
        if (id === prev.id) return { draft: prev, touched: touchedNow };
        return { draft: withDerivedFields({ ...prev, id }, touchedNow, orgSlug, taken), touched: touchedNow };
      });
    },
    [orgSlug, taken],
  );

  // The pinyin dictionary a Chinese name derives through loads on first use;
  // the version it hands back moves when it lands, re-deriving below.
  const romanizerVersion = useHanRomanizer(String(draft.name ?? ''));

  React.useEffect(() => {
    if (!open || !createMode) return;
    let current = true;
    void readTakenNamespaces().then((read) => {
      if (current && read.size > 0) setTaken(read);
    });
    return () => {
      current = false;
    };
  }, [open, createMode]);

  // The active organization can arrive after the author has typed the name
  // (the session's organization list loads on its own schedule), and so can
  // the pinyin dictionary and the namespaces already taken; a field still
  // filled in for the author picks any of them up then.
  React.useEffect(() => {
    if (!open || !createMode) return;
    setForm((prev) => {
      const next = withDerivedFields(prev.draft, prev.touched, orgSlug, taken);
      return next === prev.draft ? prev : { ...prev, draft: next };
    });
  }, [open, createMode, orgSlug, romanizerVersion, taken]);

  // The help line SchemaForm would have shown under the id: the localized row
  // when there is one, else the spec's own `.describe()` (see package-schema).
  const idHelp = tOptional('engine.packages.form.help.id', locale) ?? ManifestSchema.shape.id.description;

  // Spec validation → inline issues (only where fields are editable).
  const issues: SchemaFormIssue[] = React.useMemo(() => {
    if (readOnly) return [];
    const res = ManifestSchema.safeParse(draft);
    if (res.success) return [];
    return res.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  }, [draft, readOnly]);

  const nameOk = !!String(draft.name ?? '').trim();
  const versionStr = String(draft.version ?? '').trim();
  const versionOk = createMode
    ? isSpecPackageVersion(versionStr)
    : !versionStr || isSpecPackageVersion(versionStr);
  // objectui#11792 — on create, only an id the spec accepts: a non-empty id
  // used to be enough, so `Repairs Center` was posted and refused with a 400.
  const idReserved = createMode && isPlatformReservedPackageId(String(draft.id ?? '').trim());
  const idOk = !createMode || (isSpecPackageId(String(draft.id ?? '').trim()) && !idReserved);
  // Namespace is required on create (framework#2694): every object name is
  // prefixed with it. On edit it's immutable and not resubmitted.
  const nsOk = !createMode || NAMESPACE_RE.test(String(draft.namespace ?? '').trim());
  const rangesOk = !hasEmptyRange(draft.dependencies);
  const canSubmit = !readOnly && nameOk && versionOk && idOk && nsOk && dependenciesValid && rangesOk && !busy;

  // objectui#12512 — every field that keeps Create disabled says why under its
  // row. The spec form already does for the name and the version, and the id
  // input for a malformed id; an EMPTY id or namespace is the case nothing
  // else explains (the id is not a spec-form row on create, and the manifest
  // declares `namespace` optional, so its parse raises no issue). Both wait
  // for a cause, as the spec form's own lines do: a name that derived no id
  // (a CJK-only name), an id that derived no namespace, or the author
  // clearing the field.
  const idStr = String(draft.id ?? '').trim();
  // A Chinese name whose pinyin dictionary is still loading: its id is about
  // to be derived, so no row may say it is missing yet.
  const idPending = createMode && !touched.id && romanizerPending(String(draft.name ?? ''));
  const idMissing = createMode && !idStr && (touched.id || nameOk) && !idPending;
  // objectui#13389 — the display name is there but yields nothing to make an
  // id from (a Japanese name, say): say that, rather than the "filled in from
  // the display name" line over an empty box.
  const idNotDerived =
    createMode &&
    !touched.id &&
    !idStr &&
    nameOk &&
    !idPending &&
    !toIdSegment(romanizeHan(String(draft.name ?? '')));
  const nsMissing =
    createMode && !String(draft.namespace ?? '').trim() && (touched.namespace || !!idStr);
  // objectstack#27833 — once a name is in, every other create gate is a row
  // behind Advanced (id, namespace, version), so a failing one opens it.
  const advancedNeeded = createMode && nameOk && !idPending && !(idOk && nsOk && versionOk);
  const showAdvanced = advancedOpen || advancedNeeded;

  const createForms = React.useMemo(
    () =>
      createMode
        ? {
            name: pickFormFields(form, ['name']),
            namespace: pickFormFields(form, ['namespace']),
            version: pickFormFields(form, ['version']),
            tail: pickFormFields(form, CREATE_BASICS_TAIL),
            advancedTail: pickFormFields(form, CREATE_ADVANCED_TAIL),
            rest: withoutHostedSections(form),
          }
        : null,
    [createMode, form],
  );

  async function submit() {
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      let result: PackageSaveResult;
      if (createMode) {
        // No `scope` reaches the install door, even from a draft that holds
        // one: the create form offers none and the server defaults it.
        const { scope: _scope, ...authored } = draft;
        let namespace = String(draft.namespace ?? '').trim();
        const proposed = touched.namespace ? null : proposedNamespace(draft, touched);
        if (proposed) {
          // Read again: a package created since the dialog opened, or a click
          // before the first read answered, must not cost the author a refusal.
          const takenNow = new Set([...taken, ...(await readTakenNamespaces())]);
          namespace = freeNamespace(proposed, takenNow);
          setTaken(takenNow);
        }
        const manifestBody: ManifestRecord = {
          ...authored,
          namespace,
          id: String(draft.id ?? '').trim(),
          name: String(draft.name ?? '').trim(),
          version: versionStr,
          type: draft.type ?? 'app',
        };
        // objectstack#36748 — with 「同时创建应用」 ticked (objectstack#37134)
        // the app's name is reserved before anything is written: a taken one
        // refuses the whole confirm, and the namespace it is made from sits
        // behind Advanced.
        const appStep = offersApp && alsoApp ? newApp : undefined;
        let appName: string | null = null;
        if (appStep) {
          const reserved = await appStep.reserve(namespace);
          if ('taken' in reserved) {
            setError(tFormat('engine.studio.newApp.nameTaken', locale, reserved.taken));
            setAdvancedOpen(true);
            return;
          }
          appName = reserved.name;
        }
        const created = await apiJson<{ manifest: ManifestRecord } & Record<string, unknown>>(API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ manifest: manifestBody }),
        });
        const id = String((created?.manifest?.id as string) ?? manifestBody.id);
        const createdName = String((created?.manifest?.name as string) ?? manifestBody.name);
        // objectstack#41095 — the description the author typed carries to the
        // app this confirm makes; the stored manifest's, else the one sent.
        const sentDescription = created?.manifest?.description ?? manifestBody.description;
        const packageDescription = typeof sentDescription === 'string' ? sentDescription : undefined;
        result = { id, mode, package: created };
        if (appStep && appName) {
          // The package is there now, so a refused app does not keep the
          // author in the dialog: the toast says so and the top bar's Create
          // app is the way to try again.
          try {
            const name = appName;
            await withExpectedAdvisory(
              { door: 'publish', type: 'app', name, rule: NEW_APP_SEED_FINDING },
              () => appStep.create(id, name, createdName, packageDescription),
            );
            result.app = appName;
            toast.success(tFormat('engine.packages.create.createdWithApp', locale, { name: createdName }));
          } catch (e) {
            result.app = null;
            toast.error(
              tFormat('engine.studio.newApp.appFailed', locale, {
                name: createdName,
                reason: e instanceof Error && e.message ? e.message : String(e),
              }),
            );
          }
        } else {
          // `ux-conventions.write-feedback`: the create answers with a toast
          // naming the new package by its display name — the dialog closes
          // and the caller may navigate away, so nothing else on screen says
          // the write landed. A refusal stays in the dialog's banner below.
          toast.success(tFormat('engine.packages.create.created', locale, { name: createdName }));
        }
      } else {
        const id = String((manifest?.id as string) ?? draft.id ?? '');
        // The REST PATCH persists name / description / version / dependencies
        // (objectstack#24670). `dependencies` is sent only when the author
        // changed it, in the flat shape, and whole: the door replaces the
        // stored row with it, so an emptied editor sends `{}`, which clears
        // the declaration (objectui#13121). The row is judged by the door
        // (`400 VALIDATION_ERROR`); a read-only package is refused before the
        // body is read (`422 WRITABLE_PACKAGE_REQUIRED`). Both reach the
        // banner below like any other refusal.
        const patchBody: Record<string, unknown> = {
          name: String(draft.name ?? '').trim(),
          description: String(draft.description ?? '').trim(),
          version: versionStr,
        };
        if (dependenciesChanged(manifest?.dependencies, draft.dependencies)) {
          patchBody.dependencies = draft.dependencies ?? {};
        }
        const updated = await apiJson<{ manifest: ManifestRecord } & Record<string, unknown>>(
          `${API}/${encodeURIComponent(id)}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patchBody),
          },
        );
        result = { id, mode, package: updated };
      }
      notifyPackagesChanged();
      onSaved?.(result);
      onOpenChange(false);
    } catch (e: any) {
      const msg: string = e?.message ?? '';
      // objectui#8051 — WAS this refusal marked? The two status arms below
      // answer with a localized constant, and that constant is a GENERIC
      // SUBSTITUTION: objectstack-ai/objectstack#3821's rule, which the envelope writer states as
      // "a consumer that sees the field renders it verbatim and keeps its
      // generic substitution for everything unmarked", keeps it for unmarked
      // bodies and hands a MARKED body straight to the person. Until this card
      // both arms applied the substitution to marked bodies too, so on the two
      // statuses an author meets most — 409 (id taken) and 403 (no ADR-0066
      // capability) — the one sentence a producer wrote for them was dropped.
      //
      // Ruling of record, objectui#8051 (2026-09-09), verbatim:
      // 「本地化分支改为优先使用生产方消息」, 「⛔ 无产品语义分叉」.
      //
      // ⚠️ This bit is NOT derivable from `msg`. `apiJson` resolves the
      // envelope through `readEnvelopeFailureText`, which returns
      // `userMessage || message` and reports no provenance — a marked sentence
      // and a diagnostic that happens to read the same are one value by then.
      // Hence `readEnvelopeUserMessage` at the throw site and this read here.
      const marked: boolean = typeof e?.userMessage === 'string' && e.userMessage !== '';
      // objectstack#46631 — "already exists" is said only where the server says
      // it: a create, whose id a package holds. A `409` is any state the request
      // cannot change (a manifest the platform keeps fixed), and those reach
      // the last arm, which shows the server's own reason. So does any other
      // status whose text holds those words; a transport that reports no status
      // is read by the words alone.
      if (createMode && (e?.status === 409 || !e?.status) && /already exists/i.test(msg)) {
        setError(marked ? msg : t('engine.packages.create.exists', locale));
      } else if (e?.status === 403 || /manage_metadata/i.test(msg)) {
        // objectstack#8270 — for an UNMARKED body this arm still answers
        // exactly as it did, and that is the whole of what objectstack-ai/objectstack#8270 measured. The
        // sentence it was ruled about, "Managing packages requires the
        // `manage_metadata` capability.", is the door's DIAGNOSTIC:
        // `sendError(res, 403, 'FORBIDDEN', …)` in `@objectstack/rest`
        // `package-routes.ts` passes no `extra`, so no `userMessage` rides with
        // it, so `marked` is false and the localized copy answers — byte for
        // byte as the 2026-08-13 maintainer ruling requires. A deployment that
        // withholds the capability does so deliberately, so this is a settled
        // posture to state in the user's language, not a transient failure to
        // retry. What changes is only the case objectstack-ai/objectstack#8270 never saw: a body a
        // producer deliberately marked for the end user.
        //
        // Probed by the status or the message — the status when the
        // transport reports one, the message when it does not.
        setError(marked ? msg : t('engine.packages.noCapability', locale));
      } else {
        setError(
          msg ||
            t(createMode ? 'engine.packages.create.failed' : 'engine.packages.edit.failed', locale),
        );
      }
    } finally {
      setBusy(false);
    }
  }

  // What every spec-form instance below shares; create mode mounts several,
  // each with its own slice of the curated form.
  const formProps = {
    schema,
    value: draft,
    onChange: handleChange,
    issues,
    hiddenFields: createMode ? CREATE_HIDDEN_FIELDS : HIDDEN_FIELDS,
    readOnly,
    createMode,
  };

  // The hosted dependencies row, labelled from the spec form's own row; its
  // help line falls back to the spec's `.describe()` as the form's would.
  const dependenciesRow = findFormField(form, 'dependencies');
  const dependenciesEditor = dependenciesRow ? (
    <section ref={dependenciesRef} className="rounded-md border border-border/40 bg-card/30 p-4">
      <PackageDependenciesEditor
        label={dependenciesRow.label ?? dependenciesRow.field}
        help={dependenciesRow.helpText ?? ManifestSchema.shape.dependencies.description}
        value={draft.dependencies}
        onChange={handleDependenciesChange}
        readOnly={readOnly}
        packageId={createMode ? undefined : String(manifest?.id ?? '')}
        installed={installed}
        locale={locale}
      />
    </section>
  ) : null;

  const title =
    mode === 'create'
      ? t('engine.packages.create.title', locale)
      : mode === 'edit'
        ? t('engine.packages.edit.title', locale)
        : t('engine.packages.view.title', locale);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {mode === 'create' ? (
            <>
              <DialogDescription>
                {t('engine.packages.create.description', locale)}
              </DialogDescription>
              {/* objectstack#41119 — on a code-project deployment, where the
                  package it creates will live; nothing on a hosted one. */}
              <PackageEnvironmentNote
                testId="package-form-environment-note"
                className="block text-xs text-muted-foreground"
              />
            </>
          ) : (
            <DialogDescription className="font-mono text-xs">
              {String(manifest?.id ?? draft.id ?? '')}
            </DialogDescription>
          )}
        </DialogHeader>

        <div className="py-1" data-testid="package-form">
          {createForms ? (
            <div className="space-y-4">
              <section
                className="space-y-4 rounded-md border border-border/40 bg-card/30 p-4"
                data-testid="package-form-basics"
              >
                <header>
                  <h3 className="text-sm font-semibold text-foreground/90">
                    {t('engine.packages.form.basics', locale)}
                  </h3>
                </header>
                <div className={FLUSH_SECTION}>
                  <SchemaForm {...formProps} form={createForms.name} />
                </div>
                {idOk && nsOk && (
                  <p className="text-xs text-muted-foreground" data-testid="package-form-derived-summary">
                    {tFormat('engine.packages.create.derivedSummary', locale, {
                      id: idStr,
                      namespace: String(draft.namespace ?? '').trim(),
                    })}
                  </p>
                )}
                <div className={FLUSH_SECTION}>
                  <SchemaForm {...formProps} form={createForms.tail} />
                </div>
                {offersApp && (
                  <div className="flex items-start gap-2" data-testid="package-form-also-app">
                    <Checkbox
                      id={alsoAppId}
                      checked={alsoApp}
                      onCheckedChange={(v) => {
                        setAlsoApp(v === true);
                        setError(null);
                      }}
                      className="mt-0.5"
                      data-testid="package-form-also-app-checkbox"
                    />
                    <div className="space-y-0.5">
                      <Label htmlFor={alsoAppId} className="text-sm font-medium">
                        {t('engine.packages.create.alsoApp', locale)}
                      </Label>
                      <p className="text-xs text-muted-foreground">{t('engine.packages.create.alsoAppHint', locale)}</p>
                    </div>
                  </div>
                )}
              </section>
              {/* objectstack#27833 — the technical rows. The content stays
                  mounted while closed (`forceMount` plus `hidden`) so the id
                  input keeps its own state across a collapse. */}
              <Collapsible
                open={showAdvanced}
                onOpenChange={setAdvancedOpen}
                className="rounded-md border border-border/40 bg-card/30"
                data-testid="package-form-advanced"
              >
                <CollapsibleTrigger
                  className="group flex w-full items-center justify-between gap-2 p-4 text-start"
                  data-testid="package-form-advanced-toggle"
                >
                  <span>
                    <span className="block text-sm font-semibold text-foreground/90">
                      {t('engine.packages.form.advanced', locale)}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {t('engine.packages.create.advancedHint', locale)}
                    </span>
                  </span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-data-[state=closed]:-rotate-90" />
                </CollapsibleTrigger>
                {/* objectstack#42846 — typing in one of these rows keeps the
                    section open. Opened only because a row was failing, it used
                    to close on the author at the first keystroke that made the
                    row valid (`com.ex`). The toggle still closes it. */}
                <CollapsibleContent
                  forceMount
                  hidden={!showAdvanced}
                  onChange={() => setAdvancedOpen(true)}
                  className="space-y-4 px-4 pb-4"
                >
                  <DerivedField
                    derived={!touched.id && !idNotDerived}
                    hint={t('engine.packages.idRule.derived', locale)}
                    testId="package-form-id"
                  >
                    <Label htmlFor={idInputId} className="text-sm font-medium">
                      {t('engine.packages.create.id', locale)}
                      <span className="ms-0.5 text-destructive" aria-hidden="true">
                        *
                      </span>
                    </Label>
                    <PackageIdInput
                      id={idInputId}
                      value={String(draft.id ?? '')}
                      onChange={handleIdChange}
                      placeholder="com.acme.crm"
                      locale={locale}
                      inputClassName="h-10 px-3 py-2 text-base md:text-sm"
                      testId="package-form-id-input"
                    />
                    {idMissing && (
                      <p className="text-xs text-destructive" data-testid="package-form-id-missing">
                        {tFormat(
                          idNotDerived ? 'engine.packages.idRule.notDerived' : 'engine.packages.idRule.formatHint',
                          locale,
                          { example: 'com.acme.crm' },
                        )}
                      </p>
                    )}
                    {idReserved && (
                      <p className="text-xs text-destructive" data-testid="package-form-id-reserved">
                        {tFormat('engine.packages.idRule.reserved', locale, {
                          prefix: PLATFORM_PACKAGE_ID_PREFIX,
                          example: 'com.acme.crm',
                        })}
                      </p>
                    )}
                    {idHelp && <p className="text-xs text-muted-foreground">{idHelp}</p>}
                  </DerivedField>
                  <DerivedField
                    derived={!touched.namespace}
                    hint={t(touched.id ? 'engine.packages.nsRule.derived' : 'engine.packages.idRule.derived', locale)}
                    testId="package-form-namespace"
                  >
                    <div className={FLUSH_SECTION}>
                      <SchemaForm {...formProps} form={createForms.namespace} />
                    </div>
                    {nsMissing && (
                      <p className="text-xs text-destructive" data-testid="package-form-namespace-missing">
                        {t('engine.packages.nsRule.required', locale)}
                      </p>
                    )}
                  </DerivedField>
                  <DerivedField
                    derived={!touched.version}
                    hint={t('engine.packages.versionRule.default', locale)}
                    testId="package-form-version"
                  >
                    <div className={FLUSH_SECTION}>
                      <SchemaForm {...formProps} form={createForms.version} />
                    </div>
                  </DerivedField>
                  <div className={FLUSH_SECTION}>
                    <SchemaForm {...formProps} form={createForms.advancedTail} />
                  </div>
                  <div className={FLUSH_SECTION}>
                    <SchemaForm {...formProps} form={createForms.rest} />
                  </div>
                  {dependenciesEditor}
                </CollapsibleContent>
              </Collapsible>
            </div>
          ) : (
            <div className="space-y-4">
              <SchemaForm {...formProps} form={form} />
              {dependenciesEditor}
            </div>
          )}
        </div>

        {error && (
          <div
            data-testid="package-form-error"
            className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm text-destructive"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <DialogFooter>
          {readOnly ? (
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t('engine.close', locale)}
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
                {t('engine.cancel', locale)}
              </Button>
              <Button onClick={submit} disabled={!canSubmit} data-testid="package-form-submit">
                {busy
                  ? t(createMode ? 'engine.packages.create.creating' : 'engine.packages.edit.saving', locale)
                  : t(createMode ? 'engine.packages.create.submit' : 'engine.packages.edit.save', locale)}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
