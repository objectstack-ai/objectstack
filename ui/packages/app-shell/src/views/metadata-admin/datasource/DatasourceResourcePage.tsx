// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * DatasourceResourcePage — the `datasource` metadata type's custom ListPage,
 * registered into the metadata-admin engine (`registerMetadataResource`) and
 * reached via the engine route `…/metadata/datasource`.
 *
 * The setup left-nav "Datasources" item names that engine route directly
 * (objectui#3660). Two legacy spellings still arrive here as well, both as
 * redirects onto the same engine route rather than routes of their own: the
 * console host forwards `…/system/metadata/datasource` (rewritten by its own
 * `MetadataRedirect`), and the older aliases `AppContent` declares for
 * bookmarks and external links are rewritten by `LegacyMetadataRedirect`.
 *
 * datasource is a *side-effectful* metadata type: its records are managed by
 * the framework `datasource-admin` service (secret encryption + connection-pool
 * registration + origin gating), so create/edit/delete + test go through that
 * service's REST (`/api/v1/datasources/*`) rather than the generic sys_metadata
 * write path. The engine still owns the route, shell, and registry slot.
 *
 * Capabilities:
 *  - **List** datasources (driver/status/origin).
 *  - **Create / edit** a connection with a typed form generated from the
 *    selected driver's JSON-Schema `configSchema` (`GET /datasources/drivers`).
 *    Credential fields (`format: 'password'`) are routed to the top-level
 *    `secret` so they are encrypted into `sys_secret` and never persisted in
 *    `config` metadata. Edit prefills from `GET /datasources/:name` (which
 *    returns `config` + a `hasSecret` flag, never the credential itself).
 *    A new datasource starts on the `external` schema mode, and the select
 *    says what the chosen mode does to the database; a text or number box
 *    shows its default as a placeholder, sent when left empty
 *    (objectstack#30327, #30331). A new datasource also asks for its owning
 *    package, pre-selected from the address's `?package=`, and the create
 *    names it (objectstack#43582, `DatasourcePackageField`).
 *  - **Test** a connection (saved → `POST …/:name/test`; draft in the editor →
 *    `POST …/test`).
 *  - **Sync objects**: introspect remote tables (`GET …/remote-tables`), pick
 *    which to import, and import each through the federation's import door
 *    (`POST …/:name/external/tables/:remote/import`), which drafts the object
 *    and saves it where the server's import landing puts it: the datasource's
 *    own package, its read-only base's `.custom` pair, or no package for a
 *    datasource that has none (objectstack#38149; the landing is the server's,
 *    never chosen here).
 *    Offered only on a federation source (`offersSync`, objectui#13318); a
 *    managed row says why it has none (`explainsNoSync`). Once
 *    an object is created the dialog stays open on the result: it links each
 *    new object and says what is left before people can use it, adding it to
 *    an app and granting access (objectstack#30328).
 *  - **Delete** a runtime datasource (`DELETE …/:name`; blocked by the backend
 *    while objects are still bound), confirmed in an in-app AlertDialog that
 *    names the datasource by its label and name (objectui#13333). The confirm
 *    lists the objects whose metadata names the datasource, and a refused
 *    delete names them in the console's language, with what to do next.
 *
 * Code-defined (`origin: 'code'`) datasources are read-only: edit/delete are
 * hidden for them.
 */

import * as React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Loader2,
  Database,
  Plug,
  Boxes,
  Plus,
  Pencil,
  Trash2,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  Input,
  Label,
  Switch,
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from '@object-ui/components';
import { consoleApiFetch } from '../metadataClientFactory.js';
import { useMetadataClient } from '../useMetadata.js';
import { useMetadataLocale } from '../i18n.js';
import { ChoicePrompt } from '../ChoicePrompt.js';
import { humanizeKey } from '../inspectors/json-schema-to-fields.js';
import { ColumnPage as ConsoleColumnPage } from '../../../layout/ColumnPage.js';
import { DatasourceLandingPick, datasourceLandingRefusal, type DatasourceLanding } from './DatasourceLandingPick.js';
import {
  DatasourcePackageField,
  addressedPackage,
  initialDatasourcePackage,
  readDatasourcePackages,
  type DatasourcePackages,
} from './DatasourcePackageField.js';
import { CreatePackageDialog } from '../PackagesPage.js';
import { SetupAccessFrame, joinNames, useSetupAccessWords, type SetupAccessSay } from '../../setup/positions/setupAccessWords.js';
import { OrganizationScopeChoice, useOrganizationScope } from '../external/OrganizationScopeChoice.js';
// objectui#7265 — this page used to re-describe the introspection row as a
// module-local `interface RemoteTable { name; schema?; columnCount? }`. It is
// the SAME wire shape `GET /datasources/:name/remote-tables` returns, and the
// sibling client one directory over (`../external/api.ts`) already re-exports
// the spec's own type for it rather than mirroring it — with the drift that
// motivated that decision written down in place. The copy here had drifted in
// the one direction that matters for a READ type: `columnCount` was optional
// while the spec (and therefore the server) declares it REQUIRED, so the
// `t.columnCount != null` guard below read as load-bearing when it is only
// defence in depth. Importing the spec's type keeps this page's row and that
// client's row incapable of disagreeing.
import type { RemoteTable } from '@objectstack/spec/contracts';
import type { SchemaMode } from '@objectstack/spec/data';

type Say = SetupAccessSay<'datasources'>;

/** How a listed remote table is named on screen: with its schema, when the listing states one. */
const remoteTableLabel = (table: RemoteTable) => (table.schema ? `${table.schema}.${table.name}` : table.name);

interface DatasourceRow {
  name: string;
  label?: string;
  driver?: string;
  /**
   * The datasource's `schemaMode`. `GET /datasources` serves it on every row,
   * already resolved to `managed` when the record declares none.
   */
  schemaMode?: SchemaMode;
  /**
   * Last connect verdict, from the framework's retained connection state
   * (framework#3827): `ok` (live driver registered) | `error` (connect
   * attempted and failed — see statusReason) | `blocked` (the host's connect
   * policy refused it; a decision, not a fault) | `unvalidated` (no connect
   * attempted — e.g. a managed datasource the auto-connect gate leaves
   * metadata-only).
   */
  status?: string;
  /**
   * Operator-facing detail behind `error` / `blocked` — the raw connect error
   * or the policy's reason. This surface is admin-gated, so showing it here is
   * intended; end users never see it (framework#3828).
   */
  statusReason?: string;
  origin?: string;
  active?: boolean;
}

/** An object whose metadata names this datasource as its `datasource`. */
interface BoundObject {
  name: string;
  label?: string;
}

/** An object's label and name, the label first when it says something the name does not. */
const objectText = (o: BoundObject) => (o.label && o.label !== o.name ? `${o.label} (${o.name})` : o.name);

/** What keeps a datasource from being deleted. */
interface Holding {
  objects: BoundObject[];
  packages: string[];
}
const NOTHING_HELD: Holding = { objects: [], packages: [] };

const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

/** The objects one Sync run created, and the datasource they came from. */
interface SyncResult {
  datasource: string;
  objects: BoundObject[];
}

/**
 * The app segment the console is under (`/apps/SEGMENT`), Setup when the
 * route names none. An object's own route lives under an app
 * (`/apps/:appName/:objectName`), and a synced object is in no app's
 * navigation yet, so its link opens it under the app this page is in.
 */
function appBaseOf(pathname: string): string {
  const m = /^\/apps\/[^/]+/.exec(pathname);
  return m ? m[0] : '/apps/setup';
}

/**
 * The Sync dialog's result: what was created, a link to each new object, and
 * the two steps left before people can use it (objectstack#30328). A synced
 * object is in no app, and only a permission set that grants it lets anyone
 * but an administrator read it.
 */
function SyncResultNote({ result }: { result: SyncResult }) {
  const { say } = useSetupAccessWords('datasources');
  const { pathname } = useLocation();
  const base = appBaseOf(pathname);
  const count = result.objects.length;
  return (
    <div role="status" data-testid="datasource-sync-result" className="space-y-3 py-2 text-sm">
      <p className="flex items-center gap-1.5 font-medium">
        <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
        {say('synced', { count, name: result.datasource })}
      </p>
      <ul className="space-y-1 ps-5">
        {result.objects.map((o) => (
          <li key={o.name} className="list-disc">
            <Link
              to={`${base}/${encodeURIComponent(o.name)}`}
              data-testid="datasource-sync-object-link"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              {objectText(o)}
            </Link>
          </li>
        ))}
      </ul>
      <div className="rounded-md border bg-muted/40 p-3">
        <p className="font-medium">
          {count === 1 ? say('syncNextStepsOne') : say('syncNextSteps')}
        </p>
        <ol className="mt-1.5 list-decimal space-y-1 ps-5 text-muted-foreground">
          <li>{say('syncNextStepApp')}</li>
          <li>{say('syncNextStepAccess')}</li>
        </ol>
      </div>
    </div>
  );
}

/**
 * The `details` of a refused request (objectstack#32305), as the datasource
 * doors serve them (service-datasource `datasource-refusal.ts`): `reason`, the
 * snake_case discriminator a client branches on; `hint`, the rationale and the
 * remedy the one-line message leaves out (one finding per line for a list
 * refusal); and the facts the reason is about (`objects` on `objects_bound`).
 */
type RefusalDetails = { reason?: string; hint?: string } & Record<string, unknown>;

/**
 * A refused request: the envelope's one-line message, with the HTTP status,
 * the envelope's `code` and its `details` beside it.
 */
type DatasourceRequestError = Error & { status?: number; code?: string; details?: RefusalDetails };

/** The refusal's `details.reason`, when the envelope names one. */
function refusalReason(err: unknown): string | undefined {
  const reason = (err as DatasourceRequestError | undefined)?.details?.reason;
  return typeof reason === 'string' ? reason : undefined;
}

/** The refusal's `details.hint`, when the envelope carries a non-blank one. */
function refusalHint(err: unknown): string | undefined {
  const hint = (err as DatasourceRequestError | undefined)?.details?.hint;
  return typeof hint === 'string' && hint.trim() ? hint : undefined;
}

/**
 * Raise `line` as an error toast, with each hint under it as the toast's
 * description (objectstack#32305). `whitespace-pre-line` keeps the hint's line
 * breaks, so a list refusal reads one finding per line. With no hint the toast
 * is the line alone, called exactly as before.
 */
function refusalToast(line: string, ...errs: unknown[]): void {
  const hints = [...new Set(errs.map(refusalHint).filter((h): h is string => h !== undefined))];
  if (hints.length) toast.error(line, { description: hints.join('\n'), descriptionClassName: 'whitespace-pre-line' });
  else toast.error(line);
}

/** A refusal drawn inline (the editor's test line, the Sync dialog): its line and its hint. */
interface InlineRefusal {
  text: string;
  hint?: string;
}

/** The hint under an inline refusal's line, its line breaks kept. */
function RefusalHint({ hint, className = '' }: { hint?: string; className?: string }) {
  if (!hint) return null;
  return <p data-testid="datasource-refusal-hint" className={`mt-1 whitespace-pre-line text-xs opacity-90 ${className}`}>{hint}</p>;
}

/**
 * A row's name. `default` is the server's own database, a name the server
 * reserves: it serves no label for it unless the host gave one, and the
 * console words it.
 */
function datasourceTitle(ds: DatasourceRow, say: Say): string {
  return ds.label || (ds.name === 'default' ? say('defaultLabel') : ds.name);
}

/** Where a datasource is defined, in words; an origin the console has no words for reads as served. */
function originText(origin: string, say: Say): string {
  if (origin === 'code') return say('originCode');
  if (origin === 'runtime') return say('originRuntime');
  return origin;
}

/**
 * Status chip per verdict. `unvalidated` stays visually quiet — it means
 * "nothing is known", not "something is wrong" — while `error`/`blocked` carry
 * the operator-facing reason as a native tooltip (the file's existing idiom).
 */
function StatusChip({ status, reason, say }: { status?: string; reason?: string; say: Say }) {
  if (!status) return null;
  const chip = (cls: string, label: string) => (
    <span
      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium ${cls}`}
      title={reason || undefined}
    >
      {label}
    </span>
  );
  switch (status) {
    case 'ok':
      return chip('bg-emerald-500/10 text-emerald-600 dark:text-emerald-400', say('statusOk'));
    case 'error':
      return chip('bg-destructive/10 text-destructive', say('statusError'));
    case 'blocked':
      return chip('bg-amber-500/10 text-amber-600 dark:text-amber-400', say('statusBlocked'));
    case 'unvalidated':
      return chip('bg-muted text-muted-foreground', say('statusUnvalidated'));
    default:
      return chip('bg-muted text-muted-foreground', status);
  }
}

interface JsonProp {
  type?: string;
  title?: string;
  description?: string;
  default?: unknown;
  format?: string;
  enum?: unknown[];
}
interface DriverEntry {
  id: string;
  label: string;
  description?: string;
  configSchema?: { properties?: Record<string, JsonProp>; required?: string[] };
  /**
   * The catalog marks a driver that serves federation only (ADR-0015 §4.6,
   * `GET /datasources/drivers`, absent on every other entry): the spec refuses
   * a `managed` datasource naming it, so the Schema mode select offers it only
   * the federation modes ({@link schemaModesFor}). Read from the catalog, never
   * from a driver list kept here.
   */
  federationOnly?: boolean;
}

interface EditorForm {
  name: string;
  label: string;
  driver: string;
  schemaMode: string;
  /**
   * The `schemaMode` the stored record had when the editor opened it, as
   * `GET /datasources/:name` served it; `null` while creating. `draftBody`
   * reads it to decide whether an edit may send an `external` block
   * (objectui#11368).
   */
  storedSchemaMode: string | null;
  config: Record<string, unknown>;
  secret: string;
  /** The package a new datasource is saved in, `''` until one is chosen (objectstack#43582); unused on an edit. */
  packageId: string;
}

/**
 * The Schema mode select's options, in its order; each label is a
 * word of the page (`setupAccess.datasources`), and each `hintKey` is the
 * sentence under the select that says, in business words, what the selected
 * mode does to the database and when to pick it (objectstack#30327).
 *
 * `external` comes first and is what a new datasource starts on: the page
 * exists to connect a database that already holds tables and sync them in as
 * objects, and only a federation source offers Sync (`offersSync`). A managed
 * datasource is ObjectStack's own storage: when an object is stored in it, the
 * schema sync creates the object's table, or ADDS the object's missing
 * columns to an existing table of the same name (driver-sql `initObjects`),
 * which on an existing database changes a customer's tables.
 */
const SCHEMA_MODES = [
  { value: 'external', labelKey: 'schemaModeExternal', hintKey: 'schemaModeExternalHint' },
  { value: 'managed', labelKey: 'schemaModeManaged', hintKey: 'schemaModeManagedHint' },
  { value: 'validate-only', labelKey: 'schemaModeValidateOnly', hintKey: 'schemaModeValidateOnlyHint' },
] as const;

/** The `schemaMode` a new datasource starts on (objectstack#30327, see {@link SCHEMA_MODES}). */
const NEW_DATASOURCE_SCHEMA_MODE = 'external';

/**
 * The platform's primary datasource, the name the server's
 * `DEFAULT_DATASOURCE_NAME` holds. Every Sync door refuses it by name,
 * whatever its `schemaMode`.
 */
const PRIMARY_DATASOURCE = 'default';

/** The `schemaMode` values that make a datasource a federation source. */
const FEDERATION_SCHEMA_MODES: ReadonlySet<SchemaMode> = new Set<SchemaMode>(['external', 'validate-only']);

/**
 * The Schema mode options the select offers for `driver` (objectstack#31389).
 * A driver the catalog marks `federationOnly` is offered the federation modes
 * alone, since the spec refuses a managed datasource naming it; every other
 * driver, and a driver the catalog does not list, is offered all three.
 */
function schemaModesFor(driver: DriverEntry | undefined): ReadonlyArray<(typeof SCHEMA_MODES)[number]> {
  if (driver?.federationOnly !== true) return SCHEMA_MODES;
  return SCHEMA_MODES.filter((m) => FEDERATION_SCHEMA_MODES.has(m.value));
}

/**
 * Does this row offer "Sync objects"? (objectui#13318)
 *
 * The Sync doors (remote tables, object draft, import) refuse every datasource
 * that is not a federation source with a `400` (objectstack#24837): a managed
 * one, declared or by default, and the primary datasource by name. ADR-0015
 * reserves federation for a datasource whose `schemaMode` is not `managed`, so
 * the row offers Sync only when its `schemaMode` is `external` or
 * `validate-only`. A row with no `schemaMode` is managed, the spec's default,
 * and offers none. The remedy is the editor's own Schema mode select.
 */
function offersSync(row: DatasourceRow): boolean {
  if (row.name === PRIMARY_DATASOURCE) return false;
  return row.schemaMode !== undefined && FEDERATION_SCHEMA_MODES.has(row.schemaMode);
}

/**
 * Does this row say why it has no "Sync objects"? (objectstack#30327)
 *
 * A managed datasource, declared or by default, is ObjectStack's own storage:
 * it has no remote tables to bring in, and the Sync doors refuse it. The row
 * says so instead of leaving the button out with no word. The primary
 * datasource is the platform's own and says nothing.
 */
function explainsNoSync(row: DatasourceRow): boolean {
  if (row.name === PRIMARY_DATASOURCE) return false;
  return row.schemaMode === undefined || row.schemaMode === 'managed';
}

const SERVER = ((import.meta as { env?: Record<string, string> }).env?.VITE_SERVER_URL || '').replace(/\/+$/, '');

const isPassword = (p: JsonProp) => p.format === 'password';

/** Is this prop drawn as a text or number box (not a switch, a select or the credential)? */
const isTypedBox = (p: JsonProp) => !isPassword(p) && p.type !== 'boolean' && !Array.isArray(p.enum);

/**
 * Build the default config (password props excluded — they live in `secret`).
 *
 * A text or number box starts EMPTY, its default shown as the box's
 * placeholder instead (objectstack#30331): a default held as the box's value
 * was taken for a hint, and typing a path into the SQLite Filename box
 * appended it to `:memory:`. {@link withBoxDefaults} sends that default when
 * the box is still empty, so a new datasource's request is what it was.
 * A switch or a select keeps its default as its value: it has no text to
 * type after.
 */
function defaultConfig(driver: DriverEntry | undefined): Record<string, unknown> {
  const props = driver?.configSchema?.properties ?? {};
  const cfg: Record<string, unknown> = {};
  for (const [key, prop] of Object.entries(props)) {
    if (isPassword(prop) || isTypedBox(prop)) continue;
    if (prop.default !== undefined) cfg[key] = prop.default;
  }
  return cfg;
}

/**
 * A new datasource's config with each still-empty text or number box filled
 * with its default, the value its placeholder shows (objectstack#30331).
 * An edit sends the config as it stands: its boxes hold the stored values.
 */
function withBoxDefaults(driver: DriverEntry | undefined, config: Record<string, unknown>): Record<string, unknown> {
  const props = driver?.configSchema?.properties ?? {};
  const cfg: Record<string, unknown> = { ...config };
  for (const [key, prop] of Object.entries(props)) {
    if (!isTypedBox(prop) || prop.default === undefined) continue;
    if (cfg[key] === undefined || cfg[key] === '') cfg[key] = prop.default;
  }
  return cfg;
}

/** The page in the console's language: its words are the lazy `setup-access` namespace (objectstack#44832). */
export function DatasourceResourcePage(_props: { type?: string }): React.ReactElement {
  return (
    <SetupAccessFrame>
      <DatasourcesPage />
    </SetupAccessFrame>
  );
}

function DatasourcesPage(): React.ReactElement {
  // One function for the session: a read waits there while the system starts, a write is sent once (objectstack#44574).
  const authFetch = consoleApiFetch();
  const metaClient = useMetadataClient();
  // Author data (names, driver labels and descriptions, server messages) stays
  // as served; an enum option's text is built from its value (objectui#13353,
  // `renderField`).
  const { say } = useSetupAccessWords('datasources');
  /** Studio's locale, for the empty choice's prompt alone (`ChoicePrompt`). */
  const locale = useMetadataLocale();
  /** The words the memoised loaders below read at call time, so a language switch does not refetch. */
  const sayRef = React.useRef(say);
  React.useEffect(() => { sayRef.current = say; }, [say]);

  const [rows, setRows] = React.useState<DatasourceRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState<string | null>(null);
  // objectui#13333 — the row whose delete is being confirmed (in-app dialog).
  const [confirmDelete, setConfirmDelete] = React.useState<DatasourceRow | null>(null);
  /**
   * The objects bound to the datasource whose delete is being confirmed, keyed
   * by its name so an answer for an earlier row is never drawn under a later one.
   */
  const [bound, setBound] = React.useState<({ datasource: string } & Holding) | null>(null);

  /**
   * Fetch + unwrap the declared response envelope.
   *
   * framework#3843 moved `/api/v1/datasources/*` onto `BaseResponseSchema`, so
   * every body is now `{ success, data }` / `{ success: false, error: { code,
   * message } }`. Unwrapping here keeps all nine call sites below reading their
   * payload key unchanged (`data.datasources`, `data.drivers`, `data.tables`,
   * `{ draft }`, …) — the keys did not change, only their depth.
   *
   * Both shapes are accepted on purpose, error and success alike. This is the
   * same tolerance the console already carries for framework#3689 (the
   * attachment openers' `body?.url ?? body?.data?.url`), and it exists so the
   * two repos are not coupled by merge order: a console on either side of the
   * framework change talks to a backend on either side of it. It is a migration
   * device, not a permanent second contract — the producer is the authority
   * (framework Prime Directive #12).
   */
  const api = React.useCallback(
    async (path: string, init?: RequestInit) => {
      const res = await authFetch(`${SERVER}${path}`, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...init });
      const text = await res.text();
      let body: any = text;
      try { body = JSON.parse(text); } catch { /* keep text */ }
      if (!res.ok) {
        // `error` is `{ code, message }` post-objectstack-ai/objectstack#3843 and was a bare string
        // before it; without the first read this threw "[object Object]".
        const detail =
          (body && typeof body.error === 'object' && body.error?.message) ||
          (body && typeof body.error === 'string' ? body.error : undefined) ||
          (body && body.message) ||
          `HTTP ${res.status}`;
        const code = body && typeof body.error === 'object' && typeof body.error?.code === 'string' ? body.error.code : undefined;
        // objectstack#32305: the reason, the hint and the facts travel with the line.
        const rawDetails = body && typeof body.error === 'object' ? body.error?.details : undefined;
        const details = rawDetails && typeof rawDetails === 'object' && !Array.isArray(rawDetails) ? (rawDetails as RefusalDetails) : undefined;
        throw Object.assign(new Error(detail), { status: res.status, code, ...(details ? { details } : {}) }) as DatasourceRequestError;
      }
      return body && typeof body.success === 'boolean' && 'data' in body ? body.data : body;
    },
    [authFetch],
  );

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const data = await api('/api/v1/datasources');
      setRows(Array.isArray(data?.datasources) ? data.datasources : []);
    } catch (err) {
      refusalToast(sayRef.current('loadFailed', { error: (err as Error).message }), err);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, [api]);

  React.useEffect(() => { void load(); }, [load]);

  const test = async (name: string) => {
    setBusy(`test:${name}`);
    try {
      const r = await api(`/api/v1/datasources/${encodeURIComponent(name)}/test`, { method: 'POST', body: '{}' });
      // A 200 `{ ok: false, error }` is a failed probe, so it is reported as a
      // failure with the server's text as given (objectui#13207).
      if (r?.ok === false) toast.error(`${name}: ${r?.error ?? say('failed')}`);
      else if (r?.latencyMs != null) toast.success(say('rowTestOkLatency', { name, latency: r.latencyMs }));
      else toast.success(say('rowTestOk', { name }));
      void load();
    } catch (err) {
      refusalToast(`${name}: ${(err as Error).message}`, err);
    } finally {
      setBusy(null);
    }
  };

  /**
   * What the server would refuse the delete of `name` for: the objects on it
   * and the packages whose default datasource it is (objectstack#47784). The
   * server names them, the metadata list gives their labels. Where the server
   * names none, an object that names the datasource itself still counts.
   */
  const readHolding = async (name: string): Promise<Holding> => {
    const [detail, listed] = await Promise.all([
      api(`/api/v1/datasources/${encodeURIComponent(name)}`).catch(() => null),
      (async () => metaClient.list<{ name?: unknown; label?: unknown; datasource?: unknown }>('object'))().catch(() => []),
    ]);
    const held = texts(detail?.datasource?.boundObjects);
    const labels = new Map(listed.map((o) => [o?.name, o?.label]));
    const names = held.length
      ? held
      : listed.filter((o) => o?.datasource === name && typeof o.name === 'string').map((o) => o.name as string);
    return {
      objects: names.map((object) => {
        const label = labels.get(object);
        return { name: object, ...(typeof label === 'string' && label ? { label } : {}) };
      }),
      packages: texts(detail?.datasource?.boundPackages),
    };
  };

  /**
   * What to do about the packages whose default datasource it is, if any. An app
   * is uninstalled; the platform's own packages let go once it is switched off.
   */
  const packagesText = (packages: string[]) =>
    packages.length ? say('deleteBoundPackages', { packages: joinNames(packages, say('boundObjectSeparator')) }) : '';

  const openDeleteConfirm = (row: DatasourceRow) => {
    setConfirmDelete(row);
    setBound(null);
    // A failed read leaves the confirm as it was: the server still judges the delete.
    void readHolding(row.name).then((holding) => setBound({ datasource: row.name, ...holding }));
  };

  const remove = async (name: string) => {
    setBusy(`del:${name}`);
    try {
      await api(`/api/v1/datasources/${encodeURIComponent(name)}`, { method: 'DELETE' });
      toast.success(say('deleted', { name }));
      void load();
    } catch (err) {
      // The bound-object refusal is told by its `details.reason` (objectstack#32305),
      // never by its status: every refusal of the family is a 400. Its
      // `details.objects` carries names only, so the objects are read now for
      // their labels and named in the console's language. Any other failure,
      // and a bound-object refusal the read names no object for, keeps the
      // server's own line and hint.
      const { objects, packages: defaultOf } = refusalReason(err) === 'objects_bound' ? await readHolding(name) : NOTHING_HELD;
      if (objects.length) {
        const list = joinNames(objects.map(objectText), say('boundObjectSeparator'));
        toast.error(defaultOf.length
          ? `${say('deleteHeldRefused', { name, objects: list })} ${packagesText(defaultOf)}`
          : say('deleteBoundRefused', { name, objects: list }));
      } else {
        refusalToast(say('deleteFailed', { name, error: (err as Error).message }), err);
      }
    } finally {
      setBusy(null);
    }
  };

  // ── Connection editor (create / edit) ─────────────────────────────────────
  const [drivers, setDrivers] = React.useState<DriverEntry[]>([]);
  const [editorOpen, setEditorOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<string | null>(null);
  const [form, setForm] = React.useState<EditorForm | null>(null);
  const [hasSecret, setHasSecret] = React.useState(false);
  const [savingEditor, setSavingEditor] = React.useState(false);
  const [testMsg, setTestMsg] = React.useState<({ ok: boolean } & InlineRefusal) | null>(null);
  const [testingDraft, setTestingDraft] = React.useState(false);
  /** A create refused for want of a package (objectstack#39398), shown as a pick of the writable packages. */
  const [landing, setLanding] = React.useState<DatasourceLanding | null>(null);
  /** The packages the New datasource form offers (objectstack#43582); `null` while no create is open. */
  const [packages, setPackages] = React.useState<DatasourcePackages | null>(null);
  /** The New package dialog stands in for the editor while open; the form keeps what was typed. */
  const [creatingPackage, setCreatingPackage] = React.useState(false);

  const ensureDrivers = React.useCallback(async (): Promise<DriverEntry[]> => {
    if (drivers.length) return drivers;
    try {
      const data = await api('/api/v1/datasources/drivers');
      const list = Array.isArray(data?.drivers) ? (data.drivers as DriverEntry[]) : [];
      setDrivers(list);
      return list;
    } catch (err) {
      refusalToast(sayRef.current('loadDriversFailed', { error: (err as Error).message }), err);
      return [];
    }
  }, [api, drivers]);

  /** The sentence under the Schema mode select for the mode now selected (objectstack#30327). */
  const selectedModeHint = SCHEMA_MODES.find((m) => m.value === form?.schemaMode)?.hintKey;

  const selectedDriver = React.useMemo(
    () => drivers.find((d) => d.id === form?.driver),
    [drivers, form?.driver],
  );

  const openCreate = async () => {
    const [list, offered] = await Promise.all([ensureDrivers(), readDatasourcePackages()]);
    const first = list.find((d) => d.id !== 'memory') ?? list[0];
    setEditing(null);
    setHasSecret(false);
    setTestMsg(null);
    setLanding(null);
    setForm({
      name: '',
      label: '',
      driver: first?.id ?? '',
      schemaMode: NEW_DATASOURCE_SCHEMA_MODE,
      storedSchemaMode: null,
      config: defaultConfig(first),
      secret: '',
      packageId: initialDatasourcePackage(offered, addressedPackage()),
    });
    setPackages(offered);
    setCreatingPackage(false);
    setEditorOpen(true);
  };

  /** A package created from the form becomes its owning package, read back from the list. */
  const onPackageCreated = async (id: string) => {
    const read = await readDatasourcePackages();
    // The list may still be unreadable: the package just created is then the one on offer.
    const offered: DatasourcePackages = 'error' in read
      ? { options: [{ id, name: id, writable: true, namespace: null }] }
      : read;
    setPackages(offered);
    setForm((f) => (f ? { ...f, packageId: initialDatasourcePackage(offered, id) } : f));
    setLanding(null);
  };

  const openEdit = async (row: DatasourceRow) => {
    const list = await ensureDrivers();
    setBusy(`edit:${row.name}`);
    try {
      const data = await api(`/api/v1/datasources/${encodeURIComponent(row.name)}`);
      const ds = data?.datasource ?? {};
      setEditing(row.name);
      setHasSecret(Boolean(ds.hasSecret));
      setTestMsg(null);
      setLanding(null);
      setForm({
        name: ds.name ?? row.name,
        label: ds.label ?? '',
        driver: ds.driver ?? row.driver ?? (list[0]?.id ?? ''),
        schemaMode: ds.schemaMode ?? 'managed',
        storedSchemaMode: ds.schemaMode ?? 'managed',
        config: { ...(ds.config ?? {}) },
        secret: '',
        packageId: '',
      });
      setPackages(null);
      setCreatingPackage(false);
      setEditorOpen(true);
    } catch (err) {
      refusalToast(say('openFailed', { name: row.name, error: (err as Error).message }), err);
    } finally {
      setBusy(null);
    }
  };

  const onDriverChange = (id: string) => {
    const next = drivers.find((d) => d.id === id);
    setForm((f) => {
      if (!f) return f;
      // A mode the new driver is not offered (managed, on a federation-only
      // driver) moves to the mode a new datasource starts on.
      const offered = schemaModesFor(next).some((m) => m.value === f.schemaMode);
      const schemaMode = offered ? f.schemaMode : NEW_DATASOURCE_SCHEMA_MODE;
      return { ...f, driver: id, schemaMode, config: defaultConfig(next), secret: '' };
    });
    setTestMsg(null);
  };

  const setConfigValue = (key: string, value: unknown) =>
    setForm((f) => (f ? { ...f, config: { ...f.config, [key]: value } } : f));

  /**
   * Assemble the request body, splitting the credential into `secret`.
   *
   * `external` (objectui#11368). `DatasourceSchema` requires an `external`
   * block whenever `schemaMode` is not `managed`, and the admin door judges
   * the record it will persist against that schema (objectstack#21133), so a
   * federated Save without the block answers `400`. The form edits no
   * federation setting, so the block it brings into being is `{}`: every
   * member is optional or defaulted, and none is invented here. Whether the
   * record is valid stays the door's call; a refusal reaches the user as the
   * door's own message (`saveEditor`).
   *
   * An edit sends the block only when the stored record was `managed`. The
   * door's `PATCH` keeps the stored `external` whole when the patch omits it,
   * and REPLACES it, keeping only `credentialsRef`, when the patch carries
   * one. `GET /datasources/:name` serves no `external` at all, so the editor
   * cannot echo a stored federation policy back: sending `{}` over a
   * federated record would wipe a policy written elsewhere (`allowWrites`,
   * `allowedSchemas`, …). A stored `managed` record may carry only
   * `credentialsRef` in that block (`DatasourceSchema` refuses any other
   * non-default member there), and the door carries that across.
   */
  const draftBody = (f: EditorForm) => {
    const body: Record<string, unknown> = {
      label: f.label || undefined,
      driver: f.driver,
      schemaMode: f.schemaMode,
      config: requestConfig(f),
    };
    if (f.schemaMode !== 'managed' && (f.storedSchemaMode === null || f.storedSchemaMode === 'managed')) {
      body.external = {};
    }
    if (f.secret) body.secret = f.secret;
    return body;
  };

  /** The config a request sends: a new datasource's empty boxes take their defaults (`withBoxDefaults`). */
  const requestConfig = (f: EditorForm) =>
    f.storedSchemaMode === null ? withBoxDefaults(drivers.find((d) => d.id === f.driver), f.config) : f.config;

  const testDraft = async () => {
    if (!form) return;
    setTestingDraft(true);
    setTestMsg(null);
    try {
      const r = await api('/api/v1/datasources/test', { method: 'POST', body: JSON.stringify({ driver: form.driver, config: requestConfig(form), ...(form.secret ? { secret: form.secret } : {}) }) });
      const res = r?.result ?? r;
      if (res?.ok === false) setTestMsg({ ok: false, text: res?.error ?? say('connectionFailed') });
      else if (res?.latencyMs != null) setTestMsg({ ok: true, text: say('connectionOkLatency', { latency: res.latencyMs }) });
      else setTestMsg({ ok: true, text: say('connectionOk') });
    } catch (err) {
      setTestMsg({ ok: false, text: (err as Error).message, hint: refusalHint(err) });
    } finally {
      setTestingDraft(false);
    }
  };

  /**
   * Save the editor. A create is saved in the form's owning package
   * (objectstack#43582), or in `intoPackage`, the one picked from a refusal
   * that named the packages (objectstack#39398).
   */
  const saveEditor = async (intoPackage: string | undefined = form?.packageId || undefined) => {
    if (!form) return;
    setSavingEditor(true);
    setLanding(null);
    try {
      if (editing) {
        await api(`/api/v1/datasources/${encodeURIComponent(editing)}`, { method: 'PATCH', body: JSON.stringify(draftBody(form)) });
        toast.success(say('updated', { name: editing }));
      } else {
        await api('/api/v1/datasources', {
          method: 'POST',
          body: JSON.stringify({ name: form.name, ...draftBody(form), ...(intoPackage ? { package: intoPackage } : {}) }),
        });
        toast.success(say('created', { name: form.name }));
      }
      setEditorOpen(false);
      void load();
    } catch (err) {
      const refusedLanding = editing ? undefined : datasourceLandingRefusal(err);
      if (refusedLanding) setLanding(refusedLanding);
      else refusalToast(say('saveFailed', { error: (err as Error).message }), err);
    } finally {
      setSavingEditor(false);
    }
  };

  const nameValid = editing ? true : /^[a-z_][a-z0-9_]*$/.test(form?.name ?? '');
  // A create waits for its package, except where the list could not be read: the server then names them.
  const packageChosen = !!editing || !packages || 'error' in packages || !!form?.packageId;
  const canSave = !!form && !!form.driver && nameValid && packageChosen && !savingEditor;

  // ── Sync dialog ──────────────────────────────────────────────────────────
  const [syncName, setSyncName] = React.useState<string | null>(null);
  const [tables, setTables] = React.useState<RemoteTable[] | null>(null);
  /** The refused remote-tables read's line and hint, drawn in the dialog instead of the empty-datasource copy. */
  const [syncError, setSyncError] = React.useState<InlineRefusal | null>(null);
  /** Which datasource's Sync dialog is open now, read when a slow introspection settles. */
  const syncNameRef = React.useRef<string | null>(null);
  React.useEffect(() => { syncNameRef.current = syncName; }, [syncName]);
  /** Counts introspections, so a refusal is drawn only in the dialog that asked for it. */
  const syncSeqRef = React.useRef(0);
  /** The ticked rows, held as the listed tables: two schemas may hold a table of one name (objectstack#43211). */
  const [selected, setSelected] = React.useState<Set<RemoteTable>>(new Set());
  const [syncing, setSyncing] = React.useState(false);
  /** Whose rows the ticked tables hold, asked where organizations are kept apart (objectstack#44402). */
  const syncScope = useOrganizationScope();
  /** What the last Sync run created; while set, the open dialog shows it instead of the table list. */
  const [syncResult, setSyncResult] = React.useState<SyncResult | null>(null);
  const closeSync = () => {
    setSyncName(null);
    setSyncResult(null);
  };

  const openSync = async (name: string) => {
    setSyncName(name);
    syncNameRef.current = name;
    const seq = ++syncSeqRef.current;
    setSyncResult(null);
    setTables(null);
    setSyncError(null);
    setSelected(new Set());
    syncScope.setValue(undefined);
    try {
      const data = await api(`/api/v1/datasources/${encodeURIComponent(name)}/remote-tables`);
      setTables(Array.isArray(data?.tables) ? data.tables : []);
    } catch (err) {
      // A refusal is not an empty datasource (objectui#13207): the open dialog
      // shows the envelope's message; a toast reports it only when the dialog
      // was closed before the refusal arrived.
      const message = (err as Error).message;
      if (syncNameRef.current === name && syncSeqRef.current === seq) setSyncError({ text: message, hint: refusalHint(err) });
      else refusalToast(say('introspectFailed', { name, error: message }), err);
    }
  };

  const toggle = (t: RemoteTable) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t); else next.add(t);
      return next;
    });

  const runSync = async () => {
    if (!syncName || selected.size === 0 || !syncScope.ready) return;
    const { organizationScope } = syncScope;
    setSyncing(true);
    const created: BoundObject[] = [];
    const failures: string[] = [];
    const failed: unknown[] = [];
    for (const table of selected) {
      try {
        // objectstack#38149 — the import door, never a client save naming no
        // package: the server lands the object in the datasource's package.
        const { object } = await api(
          `/api/v1/datasources/${encodeURIComponent(syncName)}/external/tables/${encodeURIComponent(table.name)}/import`,
          {
            method: 'POST',
            body: JSON.stringify({
              ...(table.schema ? { remoteSchema: table.schema } : {}),
              ...(organizationScope ? { organizationScope } : {}),
            }),
          },
        );
        const label = object.definition?.label;
        created.push({ name: String(object.name), label: typeof label === 'string' ? label : undefined });
      } catch (err) {
        failures.push(`${remoteTableLabel(table)}: ${(err as Error).message}`);
        failed.push(err);
      }
    }
    setSyncing(false);
    if (failures.length) refusalToast(say('syncFailed', { failures: failures.join('; ') }), ...failed);
    // The dialog stays open on what was created, with the steps left (objectstack#30328).
    if (created.length) setSyncResult({ datasource: syncName, objects: created });
    else closeSync();
  };

  const renderField = (key: string, prop: JsonProp) => {
    const label = prop.title || key;
    const required = (selectedDriver?.configSchema?.required ?? []).includes(key);
    if (isPassword(prop)) {
      return (
        <div key={key} className="space-y-1">
          <Label className="text-xs">{label}{required && !editing ? ' *' : ''}</Label>
          <Input
            type="password"
            value={form?.secret ?? ''}
            placeholder={editing && hasSecret ? `•••••••• ${say('secretKeep')}` : ''}
            onChange={(e) => setForm((f) => (f ? { ...f, secret: e.target.value } : f))}
          />
          {prop.description && <p className="text-[11px] text-muted-foreground">{prop.description}</p>}
        </div>
      );
    }
    const value = form?.config[key];
    if (prop.type === 'boolean') {
      return (
        <div key={key} className="flex items-center justify-between gap-2 py-1">
          <div>
            <Label className="text-xs">{label}</Label>
            {prop.description && <p className="text-[11px] text-muted-foreground">{prop.description}</p>}
          </div>
          <Switch checked={Boolean(value)} onCheckedChange={(c) => setConfigValue(key, c)} />
        </div>
      );
    }
    if (Array.isArray(prop.enum)) {
      // An unset enum (Turso's optional `mode`, say) shows the prompt
      // `SchemaForm`'s enum selects show, in the designer's locale
      // (objectui#11252).
      // objectui#13353 — the driver-config schema declares no per-option label,
      // so each option's text is built from its raw value with `humanizeKey`,
      // the helper `SchemaForm`'s enum selects use (`off` → "Off",
      // `read_only` → "Read Only", `fullSync` → "Full Sync"). The value the
      // form saves stays the raw enum member.
      return (
        <div key={key} className="space-y-1">
          <Label className="text-xs">{label}{required ? ' *' : ''}</Label>
          <Select value={value != null ? String(value) : ''} onValueChange={(v) => setConfigValue(key, v)}>
            <SelectTrigger className="text-start"><SelectValue placeholder={<ChoicePrompt locale={locale} />} /></SelectTrigger>
            <SelectContent>
              {prop.enum.map((opt) => <SelectItem key={String(opt)} value={String(opt)}>{humanizeKey(String(opt))}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      );
    }
    const isNum = prop.type === 'number' || prop.type === 'integer';
    return (
      <div key={key} className="space-y-1">
        <Label className="text-xs">{label}{required ? ' *' : ''}</Label>
        <Input
          type={isNum ? 'number' : 'text'}
          // A path, a host or a schema name reads left to right on every page. Its end is the
          // side an Arabic page starts from, where the label stands.
          dir="ltr"
          className="rtl:text-end"
          value={value != null ? String(value) : ''}
          // A new datasource's default is the placeholder, sent when the box is left empty (objectstack#30331).
          placeholder={!editing && prop.default !== undefined ? String(prop.default) : undefined}
          onChange={(e) => setConfigValue(key, isNum ? (e.target.value === '' ? undefined : Number(e.target.value)) : e.target.value)}
        />
        {prop.description && <p className="text-[11px] text-muted-foreground">{prop.description}</p>}
      </div>
    );
  };

  const { objects: confirmBound, packages: confirmPackages } =
    confirmDelete && bound?.datasource === confirmDelete.name ? bound : NOTHING_HELD;

  return (
    // ADR-0167 D1 (objectstack#41436): a settings page is a column page, its
    // title the one `h1` in a centred 960px column (it holds a table); the bar names it.
    <ConsoleColumnPage
      title={say('title')}
      subtitle={say('subtitle')}
      icon={<Database className="h-4 w-4" />}
      refresh={{ onRefresh: () => void load(), label: say('refresh'), busy: loading }}
      actions={
        <Button size="sm" onClick={() => void openCreate()}>
          <Plus className="me-1.5 h-4 w-4" /> {say('new')}
        </Button>
      }
      width={960}
    >

      {loading ? (
        <div className="flex items-center gap-2 py-12 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {say('loading')}</div>
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-dashed bg-muted/20 py-16 text-center text-sm text-muted-foreground">
          {/* The action's name stands where each language puts it. */}
          {say('empty', { action: say('new') }).split(say('new')).map((part, i, arr) => (
            <React.Fragment key={i}>
              {part}
              {i < arr.length - 1 && <span className="font-medium">{say('new')}</span>}
            </React.Fragment>
          ))}
        </div>
      ) : (
        <div className="divide-y rounded-lg border bg-card">
          {rows.map((ds) => {
            const isCode = ds.origin === 'code';
            return (
              <div key={ds.name} className="flex items-center gap-3 px-4 py-3 max-sm:flex-wrap max-sm:justify-end max-sm:gap-y-2">
                <Database className="h-4 w-4 shrink-0 text-muted-foreground" />
                {/* On a phone the buttons take the line below: a translated label left the text no room. */}
                <div className="min-w-0 flex-1 max-sm:basis-[calc(100%-1.75rem)]">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <span className="font-medium">{datasourceTitle(ds, say)}</span>
                    <code className="text-[11px] text-muted-foreground">{ds.name}</code>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                    <span className="rounded bg-muted px-1.5 py-0.5 font-mono">{ds.driver}</span>
                    <StatusChip status={ds.status} reason={ds.statusReason} say={say} />
                    {ds.origin && <span>· {originText(ds.origin, say)}</span>}
                  </div>
                  {ds.statusReason && (ds.status === 'error' || ds.status === 'blocked') && (
                    <div className="mt-0.5 truncate text-[11px] text-muted-foreground" title={ds.statusReason}>
                      {ds.statusReason}
                    </div>
                  )}
                  {explainsNoSync(ds) && (
                    <div className="mt-0.5 text-[11px] text-muted-foreground" data-testid="datasource-no-sync-note">
                      {say('noSyncManaged')}
                    </div>
                  )}
                </div>
                <Button variant="ghost" size="sm" disabled={busy === `test:${ds.name}`} onClick={() => void test(ds.name)}>
                  {busy === `test:${ds.name}` ? <Loader2 className="me-1.5 h-4 w-4 animate-spin" /> : <Plug className="me-1.5 h-4 w-4" />} {say('test')}
                </Button>
                {offersSync(ds) && (
                  <Button variant="secondary" size="sm" onClick={() => void openSync(ds.name)}>
                    <Boxes className="me-1.5 h-4 w-4" /> {say('sync')}
                  </Button>
                )}
                {!isCode && (
                  // One group, so that a narrow row never leaves one of the two on a line of its own.
                  <div className="flex shrink-0 items-center gap-3">
                    <Button variant="ghost" size="icon" className="h-8 w-8" title={say('edit')} disabled={busy === `edit:${ds.name}`} onClick={() => void openEdit(ds)}>
                      {busy === `edit:${ds.name}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Pencil className="h-4 w-4" />}
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive" title={say('delete')} disabled={busy === `del:${ds.name}`} onClick={() => openDeleteConfirm(ds)}>
                      {busy === `del:${ds.name}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Create / edit connection */}
      <Dialog open={editorOpen && !creatingPackage} onOpenChange={(o) => { if (!o && !creatingPackage) setEditorOpen(false); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader className="px-6 sm:ps-0">
            <DialogTitle className="leading-snug">
              {editing ? say('editTitle', { name: editing }) : say('new')}
            </DialogTitle>
            <DialogDescription>
              {editing ? say('editDescription') : say('newDescription')}
            </DialogDescription>
          </DialogHeader>

          {form && (
            <div className="max-h-[60vh] space-y-3 overflow-y-auto pe-1">
              {!editing && (
                <div className="space-y-1">
                  <Label className="text-xs">{say('name')} *</Label>
                  <Input
                    value={form.name}
                    placeholder="my_database"
                    dir="ltr"
                    className="rtl:text-end"
                    onChange={(e) => setForm((f) => (f ? { ...f, name: e.target.value } : f))}
                  />
                  {!nameValid && form.name.length > 0 && (
                    <p className="text-[11px] text-destructive">{say('nameInvalid')}</p>
                  )}
                </div>
              )}

              <div className="space-y-1">
                <Label className="text-xs">{say('label')}</Label>
                <Input value={form.label} placeholder={say('labelPlaceholder')} onChange={(e) => setForm((f) => (f ? { ...f, label: e.target.value } : f))} />
              </div>

              {!editing && packages && (
                <DatasourcePackageField
                  packages={packages}
                  value={form.packageId}
                  onChange={(id) => setForm((f) => (f ? { ...f, packageId: id } : f))}
                  onCreateNew={() => setCreatingPackage(true)}
                />
              )}

              <div className="space-y-1">
                <Label className="text-xs">{say('driver')} *</Label>
                <Select value={form.driver} onValueChange={onDriverChange} disabled={!!editing}>
                  <SelectTrigger className="text-start"><SelectValue placeholder={say('driverPlaceholder')} /></SelectTrigger>
                  <SelectContent>
                    {drivers.map((d) => <SelectItem key={d.id} value={d.id}>{d.label}</SelectItem>)}
                  </SelectContent>
                </Select>
                {selectedDriver?.description && <p className="text-[11px] text-muted-foreground">{selectedDriver.description}</p>}
              </div>

              {/* Driver-specific connection fields */}
              {Object.entries(selectedDriver?.configSchema?.properties ?? {}).map(([k, p]) => renderField(k, p))}

              <div className="space-y-1">
                <Label className="text-xs">{say('schemaMode')}</Label>
                <Select value={form.schemaMode} onValueChange={(v) => setForm((f) => (f ? { ...f, schemaMode: v } : f))}>
                  <SelectTrigger className="text-start"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {schemaModesFor(selectedDriver).map((m) => <SelectItem key={m.value} value={m.value}>{say(m.labelKey)}</SelectItem>)}
                  </SelectContent>
                </Select>
                {selectedDriver?.federationOnly === true && (
                  <p className="text-[11px] text-muted-foreground" data-testid="datasource-schema-mode-federation-only">{say('schemaModeFederationOnly')}</p>
                )}
                {selectedModeHint && (
                  <p className="text-[11px] text-muted-foreground" data-testid="datasource-schema-mode-hint">{say(selectedModeHint)}</p>
                )}
              </div>

              {testMsg && (
                <div className={'text-xs ' + (testMsg.ok ? 'text-emerald-600' : 'text-destructive')}>
                  <div className="flex items-center gap-1.5">
                    {testMsg.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                    {testMsg.text}
                  </div>
                  <RefusalHint hint={testMsg.hint} />
                </div>
              )}

              {landing && (
                <DatasourceLandingPick landing={landing} busy={savingEditor} onPick={(id) => void saveEditor(id)} />
              )}
            </div>
          )}

          {/* The three labels do not fit one row in every language; Cancel and Save move down together. */}
          <DialogFooter className="gap-2 sm:flex-wrap sm:justify-between">
            <Button variant="ghost" size="sm" disabled={!form?.driver || testingDraft} onClick={() => void testDraft()}>
              {testingDraft ? <Loader2 className="me-1.5 h-4 w-4 animate-spin" /> : <Plug className="me-1.5 h-4 w-4" />} {say('testConnection')}
            </Button>
            <div className="flex items-center gap-2 sm:ms-auto">
              <Button variant="ghost" size="sm" onClick={() => setEditorOpen(false)}>{say('cancel')}</Button>
              <Button size="sm" disabled={!canSave} onClick={() => void saveEditor()}>
                {savingEditor && <Loader2 className="me-1.5 h-4 w-4 animate-spin" />}
                {editing ? say('saveChanges') : say('create')}
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <CreatePackageDialog
        open={editorOpen && creatingPackage}
        onOpenChange={(open) => { if (!open) setCreatingPackage(false); }}
        onCreated={(id) => void onPackageCreated(id)}
      />

      {/* Sync objects */}
      <Dialog open={!!syncName} onOpenChange={(o) => { if (!o) closeSync(); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader className="px-6 sm:ps-0">
            <DialogTitle className="leading-snug">{say('syncTitle', { name: syncName ?? '' })}</DialogTitle>
            <DialogDescription>{say('syncDescription')}</DialogDescription>
          </DialogHeader>
          {syncResult ? (
            <SyncResultNote result={syncResult} />
          ) : syncError != null ? (
            <div role="alert" className="py-8 text-center text-sm text-destructive">
              {syncError.text}
              <RefusalHint hint={syncError.hint} className="mx-auto max-w-md text-start" />
            </div>
          ) : tables == null ? (
            <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {say('introspecting')}</div>
          ) : tables.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">{say('noRemoteTables')}</p>
          ) : (
            <div className="max-h-[50vh] space-y-1 overflow-y-auto">
              {tables.map((table) => {
                const key = remoteTableLabel(table);
                return (
                  <label key={key} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-accent">
                    <input type="checkbox" checked={selected.has(table)} onChange={() => toggle(table)} className="h-4 w-4" />
                    <span className="flex-1">{key}</span>
                    {table.columnCount != null && (
                      <span className="text-[11px] text-muted-foreground">
                        {say('columnCount', { count: table.columnCount })}
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          )}
          {!syncResult && syncError == null && selected.size > 0 && (
            <OrganizationScopeChoice state={syncScope} tables={[...selected]} disabled={syncing} />
          )}
          <div className="mt-2 flex items-center justify-end gap-2">
            {syncResult ? (
              <Button size="sm" onClick={closeSync}>{say('close')}</Button>
            ) : (
              <>
                <Button variant="ghost" size="sm" onClick={closeSync}>{say('cancel')}</Button>
                <Button size="sm" disabled={syncing || selected.size === 0 || !syncScope.ready} onClick={() => void runSync()}>
                  {syncing ? <Loader2 className="me-1.5 h-4 w-4 animate-spin" /> : <Boxes className="me-1.5 h-4 w-4" />}
                  {selected.size === 0
                    ? say('createObjectsNone')
                    : say('createObjects', { count: selected.size })}
                </Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete a datasource — names it by label and name (objectui#13333), and
          lists the objects that still use it, which the server refuses the delete for. */}
      <AlertDialog open={confirmDelete !== null} onOpenChange={(o) => { if (!o) setConfirmDelete(null); }}>
        <AlertDialogContent data-testid="datasource-delete-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirmDelete && say('deleteTitle', { item: confirmDelete.label || confirmDelete.name })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDelete && (confirmBound.length
                ? say(confirmPackages.length ? 'deleteHeldBody' : 'deleteBoundBody', { name: confirmDelete.name })
                : say('deleteBody', { name: confirmDelete.name }))}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {confirmBound.length > 0 && (
            <ul data-testid="datasource-delete-bound" className="max-h-48 list-disc space-y-0.5 overflow-y-auto ps-5 text-sm">
              {confirmBound.map((o) => <li key={o.name}>{objectText(o)}</li>)}
            </ul>
          )}
          {confirmPackages.length > 0 && (
            <p data-testid="datasource-delete-packages" className="text-sm text-muted-foreground">{packagesText(confirmPackages)}</p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="datasource-delete-cancel">{say('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="datasource-delete-confirm"
              onClick={() => {
                const row = confirmDelete;
                setConfirmDelete(null);
                if (row) void remove(row.name);
              }}
            >
              {say('delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ConsoleColumnPage>
  );
}
