/**
 * App Management Page
 *
 * Lists all configured applications with search, enable/disable toggle,
 * delete, set-default, and navigation to create/edit pages.
 *
 * ## The writes are real (objectui#4233)
 *
 * Every mutating control here used to carry `// TODO: Replace with real API
 * call when backend supports app management` immediately before a
 * `toast.success(...)`, then `refresh()`. Zero non-GET requests reached the
 * wire, and reloading showed the server unchanged — so the page reported
 * success for work it had not done, and `refresh()` re-rendered the SAME
 * server state underneath the confirmation, which is what made it look like it
 * had worked.
 *
 * The premise of that TODO was measured against `@objectstack/client`
 * 17.0.0-rc.6 and is false: the metadata write surface exists and is the same
 * one the rest of this console already writes through —
 * `PUT /api/v1/meta/:type/:name` (`meta.saveItem`) and
 * `DELETE /api/v1/meta/:type/:name` (`meta.deleteItem`), both gated on
 * `manage_metadata` (ADR-0066 D1). `useNavigationSync` in `@object-ui/app-shell`
 * has been persisting app schemas through `meta.saveItem('app', …)` all along.
 *
 * So each handler now awaits a real mutation and only then reports success; a
 * rejection (403 from the permission gate, 5xx, offline) surfaces the server's
 * own message instead of a lie. This is deliberately the LAST link of
 * objectui#4233's other half: because these controls never wrote, an operator
 * could not set `isDefault` from the UI at all — the app had to be republished
 * through metadata — so the landing bug had no in-product workaround.
 *
 * ## The chrome is keyed, the server's words are not (objectui#4307)
 *
 * Every string this page AUTHORS goes through `t('appManagement.…')`. Every
 * string the SERVER authored is interpolated raw, and the split is deliberate
 * rather than incidental: a refusal like `forbidden: manage_metadata required`
 * is the server's diagnosis of a specific request, so keying it would mean
 * inventing a fixed catalogue of sentences the server does not promise to keep
 * sending. So the failure toasts are keyed **templates with a `{{reason}}`
 * hole** — the frame is localized, what fills it is passed through byte for
 * byte. `AppManagementPage.i18n.test.tsx` pins both halves at once, against a
 * `t` that answers in no natural language at all.
 *
 * ## A write is reported as what the server did with it (objectui#12300)
 *
 * Wiring the writes was not enough: two of them answered 200 for a write that
 * changed nothing the page shows, and the page still said it had worked.
 *
 * - **Delete.** `DELETE /meta/app/:name` resets the app to what its package
 *   ships, by removing the customization overlay row. When there is no such row
 *   the door answers `reset: false` and says so in `message`. Nothing was
 *   removed, so the page says that in a neutral toast, with the server's own
 *   sentence in the `{{reason}}` hole, and never says "deleted".
 * - **Disable, Set default and the bulk toggles.** An app that a package owns
 *   is served from that package's row. A save that names no package lands on a
 *   package-less row the reader never serves, so the app did not change. Each
 *   save now names the owning package (`?package=`, read off the served
 *   `_packageId`), as the console's other package-aware writes do, and a
 *   package-less app sends no scope at all.
 *
 * ## A delete names the package whose row it removes (objectui#12397)
 *
 * Since objectstack#23165, a delete that names no package of an app two
 * packages hold is refused `409 RESOURCE_CONFLICT`: nothing is deleted, and the
 * refusal names `?package=` as the remedy. The page already knows the owner, so
 * Delete sends it the way the saves do, through the client's
 * `DeleteMetaItemOptions.packageId` (objectstack#23293). A package-less app
 * sends no scope, and a refusal is still shown in the server's own words.
 *
 * After every write, whatever it answered, the page re-reads the list, so each
 * row shows the state the server serves. No row is patched locally ahead of
 * that read.
 *
 * ## A refused set-default leaves the default where it was (objectstack#34860)
 *
 * Set default demotes the outgoing default before it promotes the target.
 * When the promote is then refused with a 4xx (a target in a read-only package
 * answers 403), or fails before it is sent, it wrote nothing, so each demotion
 * that landed is put back in its own package scope before the refusal is
 * shown, and the deployment keeps the default it had. A restore that fails too
 * gets its own error toast naming the app that is no longer the default. A
 * failure the server did not answer (or a 5xx) may have been written, so it is
 * not undone: restoring could leave two defaults, and the re-read shows the
 * result.
 *
 * ## A disabled star says why (ux-conventions.disabled-control-reason)
 *
 * The default app's Set-default star is disabled, and it gives its reason,
 * `appManagement.alreadyDefault`, through the console's one disabled-reason
 * pattern (`useDisabledReason` + `DisabledReasonTrigger` from
 * `@object-ui/components`): a focusable wrapper that opens the reason as a
 * tooltip on hover and on focus, and the reason as the accessible description
 * of both the wrapper and the button. A write in flight (`processing`) also
 * disables every star, but that is the page's own transient state, not a fact
 * about the app, so it gives no reason.
 *
 * ## Two apps of one name are two cards (objectstack#43777)
 *
 * Two packages may each ship an app of one name (ADR-0048), and an app is its
 * name and its package. So a card, its selection and its delete confirmation
 * are keyed by both (`appKey`). The key is read off the app alone, never off
 * the list, so a ticked card stays ticked when the app it shared its name with
 * is deleted. Set default demotes every other default, a same-named one
 * included (`isSameApp`); Open goes to the app's own address
 * (`appAddressSegment`); and Edit names the package when the name is shared.
 *
 * ## Every action of an app is inside the screen (objectstack#43883)
 *
 * The list's one column is `minmax(0, 1fr)` (`grid-cols-1`). An implicit column
 * grows to the widest card, and a truncated line still counts at its full
 * length there, so one long description pushed the five actions of every card
 * past the edge, where nothing scrolls to them. Below `sm` a card also draws
 * its actions on a line of their own, 44 px high (`PHONE_TOUCH_ICON`).
 */

import { useState, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Button,
  Card,
  CardContent,
  Badge,
  Input,
  Checkbox,
  useDisabledReason,
  DisabledReasonTrigger,
} from '@object-ui/components';
import {
  Plus,
  LayoutGrid,
  Trash2,
  Pencil,
  ToggleLeft,
  ToggleRight,
  Star,
  ExternalLink,
  Search,
} from 'lucide-react';
import { toast } from 'sonner';
import type { ObjectStackClient } from '@objectstack/client';
import {
  ConsolePageHeader,
  appAddressSegment,
  isSameApp,
  sharesAppName,
  useMetadata,
  useAdapter,
} from '@object-ui/app-shell';
import { useObjectTranslation } from '@object-ui/i18n';
import { errorCodeIs } from '@object-ui/types';
import { resolveKeyedI18nLabel } from '../../utils';

/**
 * The two metadata writes this page needs, named rather than reached for
 * through `any` — these are the calls whose ABSENCE was the defect, so the
 * shape they are called with is part of what this file now guarantees.
 *
 * Taken from the SDK's own declaration rather than restated, so the options
 * bag `saveItem` takes (`packageId` among them) and the `reset` / `message`
 * that `deleteItem` answers with are the client's types, not a local copy.
 */
type MetaWriteClient = Pick<ObjectStackClient['meta'], 'saveItem' | 'deleteItem'>;

/** The stored (untranslated) app at a package: `ObjectStackAdapter.getAuthoredItem`. */
type ReadAuthored = (
  type: string,
  name: string,
  options?: { packageId?: string },
) => Promise<Record<string, unknown> | null>;

interface AdapterWithClient {
  getClient?: () => { meta?: MetaWriteClient } | null | undefined;
  getAuthoredItem?: ReadAuthored;
}

/**
 * The value the server stamps as `_packageId` on a row bound to NO package.
 * It names no package, so it is never sent as a scope: the server's own
 * write path folds a missing binding into it, and its readers treat it as
 * "no package". The console's Studio bridge for an app reads it the same way.
 */
const PACKAGELESS_SENTINEL = 'sys_metadata';

/**
 * The package that owns an app's served row, or `undefined` for an app no
 * package owns.
 */
function owningPackage(app: { _packageId?: unknown }): string | undefined {
  const packageId = app._packageId;
  return typeof packageId === 'string' && packageId !== '' && packageId !== PACKAGELESS_SENTINEL
    ? packageId
    : undefined;
}

/**
 * The one string a card, its selection and its delete confirmation know an app
 * by: its package and its name (objectstack#43777).
 */
function appKey(app: { name?: unknown; _packageId?: unknown }): string {
  return `${owningPackage(app) ?? ''}/${String(app.name ?? '')}`;
}

/**
 * The scope the Edit link names: the app's package when another app has the
 * same name (objectstack#43777), else nothing, as before.
 */
function editScope(apps: Parameters<typeof sharesAppName>[0], app: { _packageId?: unknown }): string {
  const packageId = sharesAppName(apps, app) ? owningPackage(app) : undefined;
  return packageId ? `?package=${encodeURIComponent(packageId)}` : '';
}

/**
 * The failures `saveApp` raises BEFORE its write is sent: nothing reached the
 * server, so nothing was written.
 */
const UNWRITTEN = new WeakSet<object>();

function markUnwritten(e: unknown): Error {
  const error = e instanceof Error ? e : new Error(String(e ?? ''));
  UNWRITTEN.add(error);
  return error;
}

/**
 * Whether a failed save is KNOWN to have written nothing: it failed before its
 * write was sent, or the server answered it with a 4xx refusal (the client
 * puts the status on `httpStatus`). A failure with no answer (a dropped
 * connection, a timeout) or a 5xx may have been written anyway, so it is not.
 */
function wroteNothing(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  if (UNWRITTEN.has(e)) return true;
  const status = (e as { httpStatus?: unknown }).httpStatus;
  return typeof status === 'number' && status >= 400 && status < 500;
}

/**
 * Save one app in the scope it is served from (objectui#12300), with the keys
 * one control owns changed.
 *
 * A package-owned app is saved with `{ packageId }`, which the SDK sends as
 * `?package=`. That is the row the reader serves, so the change is what the
 * next read shows. A package-less app is saved exactly as before, with no
 * fourth argument, because there is no package to name.
 *
 * objectstack#35054 (route D) — the body is the app as its author STORED it,
 * read from the untranslated layers at that same scope, with `patch` over it.
 * The served row this page lists is translated for the console's locale (the
 * app's label and every navigation label), and the door stores a body
 * verbatim, so spreading it stored the translations as the app's source text
 * on every toggle. An app with nothing stored to read is not written: the
 * rejection carries no message, so the toast says the page's own "unknown
 * error".
 */
async function saveApp(
  meta: MetaWriteClient,
  readAuthored: ReadAuthored,
  app: { name: string; _packageId?: unknown },
  patch: Record<string, unknown>,
) {
  const packageId = owningPackage(app);
  let stored: Record<string, unknown> | null;
  try {
    stored = await readAuthored('app', app.name, packageId ? { packageId } : {});
  } catch (e: unknown) {
    throw markUnwritten(e);
  }
  if (!stored) throw markUnwritten(new Error());
  const body = { ...stored, ...patch };
  return packageId
    ? meta.saveItem('app', app.name, body, { packageId })
    : meta.saveItem('app', app.name, body);
}

/**
 * Delete one app's row in the scope it is served from (objectui#12397).
 *
 * The same reading as {@link saveApp}: a package-owned app is deleted with
 * `{ packageId }`, which the SDK sends as `?package=`, so a name two packages
 * hold is not refused for naming neither. A package-less app is deleted with
 * no third argument, because there is no package to name. Never a guess: the
 * scope comes only from the served `_packageId`.
 */
function deleteApp(meta: MetaWriteClient, app: { name: string; _packageId?: unknown }) {
  const packageId = owningPackage(app);
  return packageId
    ? meta.deleteItem('app', app.name, { packageId })
    : meta.deleteItem('app', app.name);
}

/**
 * What the server said, when it said anything — never a swallowed failure.
 *
 * The message is returned UNTRANSLATED by construction (objectui#4307): it is
 * the server's own sentence about this request, and the only localized part is
 * `unknown`, which is what this page says when the server said nothing at all.
 */
function reason(e: unknown, unknown: string): string {
  const message = e instanceof Error ? e.message : String(e ?? '');
  return message || unknown;
}

/**
 * A card's icon button below `sm`: the 44 px touch target the console's other
 * phone pages use. From `sm` up it keeps the 40 px of Button's `icon` size.
 */
const PHONE_TOUCH_ICON = 'h-11 w-11 sm:h-10 sm:w-10';

/**
 * The tap area of a card's checkbox below `sm`: the box keeps its 16 px, and an
 * invisible 44 px `::after` around it takes the tap.
 */
const PHONE_TOUCH_CHECKBOX =
  "max-sm:relative max-sm:after:absolute max-sm:after:left-1/2 max-sm:after:top-1/2 max-sm:after:size-11 max-sm:after:-translate-x-1/2 max-sm:after:-translate-y-1/2 max-sm:after:content-['']";

/**
 * The row's Set-default star. Its own component because the reason is a hook,
 * and the rows are drawn in a loop.
 */
function SetDefaultStar({
  isDefault,
  processing,
  title,
  onSetDefault,
}: {
  isDefault: boolean;
  processing: boolean;
  title: string;
  onSetDefault: () => void;
}) {
  const { t } = useObjectTranslation();
  const reason = useDisabledReason(
    isDefault,
    t('appManagement.alreadyDefault', { defaultValue: 'Already the default app' }),
  );
  return (
    <DisabledReasonTrigger reason={reason}>
      <Button
        variant="ghost"
        size="icon"
        className={PHONE_TOUCH_ICON}
        title={t('appManagement.setDefault', { defaultValue: 'Set as default' })}
        aria-label={t('appManagement.setDefaultNamed', {
          defaultValue: 'Set {{name}} as default',
          name: title,
        })}
        aria-describedby={reason?.id}
        onClick={onSetDefault}
        disabled={processing || isDefault}
      >
        <Star className={`h-4 w-4 ${isDefault ? 'fill-current text-yellow-500' : ''}`} />
      </Button>
    </DisabledReasonTrigger>
  );
}

export function AppManagementPage() {
  const { t } = useObjectTranslation();
  const navigate = useNavigate();
  const { appName } = useParams();
  const basePath = appName ? `/apps/${appName}` : '';
  const { apps, refresh } = useMetadata();
  const adapter = useAdapter();

  /**
   * The metadata write surface, or `null` when this page is mounted without an
   * adapter. Returning `null` rather than throwing keeps the read-only surface
   * (search, badges, navigation) usable; each handler refuses loudly instead —
   * which is the whole point of this card: no control may report success it
   * cannot substantiate.
   */
  const metaClient = useCallback((): MetaWriteClient | null => {
    const client = (adapter as AdapterWithClient | null | undefined)?.getClient?.();
    return client?.meta ?? null;
  }, [adapter]);

  /** The stored app at a package (objectstack#35054); refuses when the adapter cannot read one. */
  const readAuthored = useCallback<ReadAuthored>(async (type, name, options) => {
    const read = (adapter as AdapterWithClient | null | undefined)?.getAuthoredItem;
    if (!read) throw new Error();
    return read.call(adapter, type, name, options);
  }, [adapter]);

  /** The page's own word for "the server told us nothing" — see `reason`. */
  const unknownError = t('appManagement.toast.unknownError', { defaultValue: 'unknown error' });
  // An app its package keeps closed is refused in words for whoever calls the
  // metadata door, with its address in them (objectstack#46632). This page says
  /**
   * One display name for an app, used by every label and toast below.
   *
   * `t` is passed on deliberately: an app's `label` may be objectui's KEYED
   * form (`{ key, defaultValue }`), and the resolver only reaches the pack when
   * it is handed a translator — the same call shape `AppSwitcher` and
   * `DashboardView` already use. Without it a keyed label renders its authoring
   * `defaultValue` on every locale; interpolating `app.label` directly (what
   * these labels did before this page was keyed) renders `[object Object]`.
   */
  const appTitle = useCallback(
    (app: any): string => resolveKeyedI18nLabel(app?.label, t) || app?.name || '',
    [t],
  );

  /**
   * Why a write of `app` failed. An app its package keeps closed is refused in
   * words for whoever calls the metadata door, with its address in them
   * (objectstack#46632). This page says it in its own and names the app, which
   * is not always the one that was clicked; every other refusal stays the
   * server's sentence.
   */
  const reasonOf = useCallback(
    (e: unknown, app: any): string => (errorCodeIs(e, 'NOT_OVERRIDABLE')
      ? t('appManagement.toast.fromPackage', {
          defaultValue: '{{name}} comes with a package and can’t be changed here',
          name: appTitle(app),
        })
      : reason(e, unknownError)),
    [t, appTitle, unknownError],
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);

  /**
   * Filter apps by search query — through the SAME resolver the rows render
   * with (objectui#4343).
   *
   * `label` and `description` are `I18nLabel` in `AppSchema`
   * (`string | Record< string, string >` in `@objectstack/spec` 17.0.0-rc.6), so
   * an authored non-string label is spec-legal. An object is TRUTHY, so the
   * `(app.label || '')` guard this filter used to carry never fired for one — it
   * handed the object straight to `.toLowerCase()`:
   *
   *     TypeError: (l || "").toLowerCase is not a function
   *
   * thrown inside `filter` **during render**, so it took the whole page out
   * rather than degrading search. And only on the first keystroke, because
   * `if (!searchQuery) return true` short-circuits the empty case — the page
   * loaded fine and died the moment anyone used it.
   *
   * The fix is not a wider guard, it is the SAME reading the rows already use:
   * `appTitle` (the one display-name helper #4307 introduced) and the identical
   * `resolveKeyedI18nLabel(…, t)` call the description `< p >` makes below. So
   * search now matches what the operator can actually SEE — the pack's answer
   * for a keyed label rather than its authoring `defaultValue`, and `app.name`
   * wherever the row heading itself falls back to it — and any future widening
   * of the resolver (objectui#4163's inline-locale-map form) reaches search and
   * display in the same commit, instead of leaving this filter behind again.
   */
  const filteredApps = (apps || []).filter((app: any) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      (app.name || '').toLowerCase().includes(q) ||
      appTitle(app).toLowerCase().includes(q) ||
      (resolveKeyedI18nLabel(app.description, t) || '').toLowerCase().includes(q)
    );
  });

  const toggleSelect = useCallback((key: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    if (selectedIds.size === filteredApps.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredApps.map(appKey)));
    }
  }, [selectedIds.size, filteredApps]);

  const handleToggleActive = useCallback(async (app: any) => {
    const meta = metaClient();
    if (!meta) {
      toast.error(t('appManagement.toast.noClient', { defaultValue: 'Cannot reach the metadata service' }));
      return;
    }
    setProcessing(true);
    try {
      const newActive = app.active === false;
      // The stored app with the ONE key this control owns overridden
      // (`saveApp`). Rebuilding a minimal payload instead would drop every
      // field of the app the console does not model.
      await saveApp(meta, readAuthored, app, { active: newActive });
      toast.success(
        newActive
          ? t('appManagement.toast.appEnabled', { defaultValue: '{{name}} enabled', name: appTitle(app) })
          : t('appManagement.toast.appDisabled', { defaultValue: '{{name}} disabled', name: appTitle(app) }),
      );
    } catch (e: unknown) {
      // The frame is localized; `{{reason}}` is the server's own sentence, raw.
      toast.error(t('appManagement.toast.toggleFailed', {
        defaultValue: 'Failed to toggle app status: {{reason}}',
        reason: reasonOf(e, app),
      }));
    } finally {
      // Re-read whatever the write answered: the row shows the served state.
      await refresh();
      setProcessing(false);
    }
  }, [refresh, metaClient, readAuthored, t, appTitle, reasonOf]);

  const handleSetDefault = useCallback(async (app: any) => {
    const meta = metaClient();
    if (!meta) {
      toast.error(t('appManagement.toast.noClient', { defaultValue: 'Cannot reach the metadata service' }));
      return;
    }
    setProcessing(true);
    // The outgoing defaults whose demotion the server ACCEPTED, in order — the
    // ones a failure further on must put back (objectstack#34860).
    const demoted: any[] = [];
    // The app whose write is under way: a refusal is about that one.
    let writing = app;
    try {
      // `isDefault` ROUTES (`resolveLandingPath` rule 1 takes the FIRST match),
      // so it is single-valued in effect but not by construction: leaving the
      // previous holder set would make the landing depend on the order the
      // server happens to list apps in. Demote first, promote second — that
      // ordering is what makes a failure mid-way never leave the deployment
      // with two defaults. A refused write mid-way is then undone below, so it
      // does not leave it with NONE either.
      const outgoing = (apps || []).filter(
        (a: any) => a?.isDefault === true && !isSameApp(a, app),
      );
      // Each app is saved in ITS OWN package's scope: the outgoing default and
      // the incoming one may belong to different packages, or to none.
      for (const prev of outgoing) {
        writing = prev;
        await saveApp(meta, readAuthored, prev, { isDefault: false });
        demoted.push(prev);
      }
      writing = app;
      await saveApp(meta, readAuthored, app, { isDefault: true });
      toast.success(t('appManagement.toast.setDefaultDone', {
        defaultValue: '{{name}} set as default',
        name: appTitle(app),
      }));
    } catch (e: unknown) {
      // objectstack#34860 — when the failed write is KNOWN to have written
      // nothing (refused with a 4xx, e.g. 403 for a target in a read-only
      // package, or failed before it was sent), every demotion that already
      // landed is put back, each in the same package scope it was demoted in,
      // so a refused set-default leaves the default where it was. The failed
      // write changed nothing, so restoring cannot make two defaults.
      // Any other failure (no answer, a 5xx) may have been written, so the
      // promote may have landed and a restore could make two: nothing is
      // undone, and the re-read below shows what the server holds.
      const toRestore = wroteNothing(e) ? demoted : [];
      const unrestored: any[] = [];
      const restoreReasons = new Set<string>();
      for (const prev of toRestore) {
        try {
          await saveApp(meta, readAuthored, prev, { isDefault: true });
        } catch (restoreFailure: unknown) {
          unrestored.push(prev);
          restoreReasons.add(reasonOf(restoreFailure, prev));
        }
      }
      toast.error(t('appManagement.toast.setDefaultFailed', {
        defaultValue: 'Failed to set default app: {{reason}}',
        reason: reasonOf(e, writing),
      }));
      if (unrestored.length > 0) {
        // The restore failed too: the deployment is left without the default
        // it had. Said, never hidden: the operator has to set one. Each app's
        // reason is listed once; identical reasons are said once.
        toast.error(t('appManagement.toast.restoreDefaultFailed', {
          defaultValue: 'Could not restore {{name}} as the default app, so it is no longer the default: {{reason}}',
          name: unrestored.map((a) => appTitle(a)).join(', '),
          reason: [...restoreReasons].join('; '),
        }));
      }
    } finally {
      // Re-read on failure too: the list must show the deployment as it now
      // is, restored or not.
      await refresh();
      setProcessing(false);
    }
  }, [apps, refresh, metaClient, readAuthored, t, appTitle, reasonOf]);

  const handleDelete = useCallback(async (appToDelete: any) => {
    if (confirmDelete !== appKey(appToDelete)) {
      setConfirmDelete(appKey(appToDelete));
      return;
    }
    const meta = metaClient();
    if (!meta) {
      toast.error(t('appManagement.toast.noClient', { defaultValue: 'Cannot reach the metadata service' }));
      return;
    }
    setProcessing(true);
    try {
      const answer = await deleteApp(meta, appToDelete);
      setConfirmDelete(null);
      if (answer.reset === false) {
        // The door found no customization row to remove: the app already is
        // what its package ships, and nothing was deleted. Said neutrally, in
        // the server's own words, which only the frame around them localizes.
        // When the server gives no sentence, the page states what `reset: false`
        // means.
        toast.info(t('appManagement.toast.nothingToDelete', {
          defaultValue: 'Nothing to delete for {{name}}: {{reason}}',
          name: appTitle(appToDelete),
          reason: answer.message || t('appManagement.toast.alreadyAtDefault', {
            defaultValue: 'it is already at its package default',
          }),
        }));
      } else {
        toast.success(t('appManagement.toast.appDeleted', {
          defaultValue: '{{name}} deleted',
          name: appTitle(appToDelete),
        }));
      }
    } catch (e: unknown) {
      toast.error(t('appManagement.toast.deleteFailed', {
        defaultValue: 'Failed to delete app: {{reason}}',
        reason: reasonOf(e, appToDelete),
      }));
    } finally {
      // The list is re-read, never edited: a row leaves only when the server
      // stops serving it.
      await refresh();
      setProcessing(false);
    }
  }, [confirmDelete, refresh, metaClient, t, appTitle, reasonOf]);

  const handleBulkToggle = useCallback(async (active: boolean) => {
    const meta = metaClient();
    if (!meta) {
      toast.error(t('appManagement.toast.noClient', { defaultValue: 'Cannot reach the metadata service' }));
      return;
    }
    setProcessing(true);
    // Report what actually landed. A bulk toggle is N independent writes with
    // no transaction behind them, so "12 apps disabled" after 9 successes and 3
    // permission failures would be the same class of lie this card is closing —
    // just harder to notice.
    let saved = 0;
    const failures: string[] = [];
    try {
      const byKey = new Map((apps || []).map((a: any) => [appKey(a), a]));
      for (const key of selectedIds) {
        const app = byKey.get(key);
        if (!app) continue;
        try {
          await saveApp(meta, readAuthored, app, { active });
          saved += 1;
        } catch (e: unknown) {
          // Keyed for its PUNCTUATION as much as its words — the CJK packs set
          // the bracket pair and the space before it, exactly as
          // `detail.userStatusTitle` does. `{{reason}}` stays the server's.
          failures.push(t('appManagement.toast.bulkFailureEntry', {
            defaultValue: '{{name}} ({{reason}})',
            name: appTitle(app),
            reason: reasonOf(e, app),
          }));
        }
      }
      if (saved > 0) {
        toast.success(
          active
            ? t('appManagement.toast.bulkEnabled', { defaultValue: '{{n}} apps enabled', n: saved })
            : t('appManagement.toast.bulkDisabled', { defaultValue: '{{n}} apps disabled', n: saved }),
        );
        setSelectedIds(new Set());
      }
      if (failures.length > 0) {
        // The joiner is a locale property, not a code constant — same rule (and
        // same past defect) as `validation.formInvalidJoiner`.
        const joiner = t('appManagement.toast.bulkFailureJoiner', { defaultValue: '; ' });
        toast.error(t('appManagement.toast.bulkFailed', {
          defaultValue: 'Failed for {{n}}: {{details}}',
          n: failures.length,
          details: failures.join(joiner),
        }));
      }
    } catch (e: unknown) {
      toast.error(t('appManagement.toast.bulkOperationFailed', {
        defaultValue: 'Bulk operation failed: {{reason}}',
        reason: reason(e, unknownError),
      }));
    } finally {
      await refresh();
      setProcessing(false);
    }
  }, [apps, selectedIds, refresh, metaClient, readAuthored, t, appTitle, reasonOf, unknownError]);

  return (
    <div>
    {/* The console's one page header (objectui#12553), the one an object list,
        a dashboard and the Approvals Inbox draw: the title, the subtitle
        behind the info icon, and New App at the right, in one row across
        the page above the padded body. This page draws no icon, so the header
        draws no chip. New App is `size="sm"`, as every header action is, so
        it does not make this header taller than the others. On a phone the
        header keeps the title and New App in its one row and draws the
        subtitle on a line under it (objectstack#44686). */}
    <ConsolePageHeader
      title={t('appManagement.title', { defaultValue: 'Applications' })}
      subtitle={t('appManagement.subtitle', { defaultValue: 'Manage all configured applications' })}
      actions={
        <Button size="sm" onClick={() => navigate(`${basePath}/create-app`)} data-testid="create-app-btn">
          <Plus className="h-4 w-4 me-2" />
          {t('appManagement.newApp', { defaultValue: 'New App' })}
        </Button>
      }
    />
    <div className="flex flex-col gap-4 p-4 sm:p-6">
      {/* Search & Bulk Actions */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2">
        <div className="relative flex-1 max-w-sm">
          <label htmlFor="app-search" className="sr-only">
            {t('appManagement.searchLabel', { defaultValue: 'Search apps' })}
          </label>
          <Search className="pointer-events-none absolute start-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            id="app-search"
            placeholder={t('appManagement.searchPlaceholder', { defaultValue: 'Search apps…' })}
            value={searchQuery}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
            className="ps-8"
            data-testid="app-search-input"
          />
        </div>
        {selectedIds.size > 0 && (
          <div className="flex items-center gap-2">
            <Badge variant="secondary">
              {t('appManagement.selectedCount', { defaultValue: '{{n}} selected', n: selectedIds.size })}
            </Badge>
            <Button variant="outline" size="sm" className="h-11 sm:h-9" onClick={() => handleBulkToggle(true)} disabled={processing}>
              {t('appManagement.bulkEnable', { defaultValue: 'Enable' })}
            </Button>
            <Button variant="outline" size="sm" className="h-11 sm:h-9" onClick={() => handleBulkToggle(false)} disabled={processing}>
              {t('appManagement.bulkDisable', { defaultValue: 'Disable' })}
            </Button>
          </div>
        )}
      </div>

      {/* Select All */}
      {filteredApps.length > 0 && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Checkbox
            id="select-all-apps"
            checked={selectedIds.size === filteredApps.length && filteredApps.length > 0}
            onCheckedChange={() => toggleSelectAll()}
          />
          <label htmlFor="select-all-apps" className="cursor-pointer">
            {t('appManagement.selectAll', { defaultValue: 'Select all ({{n}})', n: filteredApps.length })}
          </label>
        </div>
      )}

      {/* App List */}
      {filteredApps.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground" data-testid="no-apps-message">
          <LayoutGrid className="h-12 w-12 mx-auto mb-3 opacity-30" />
          <p>{t('appManagement.empty', { defaultValue: 'No apps found.' })}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {filteredApps.map((app: any) => {
            const isActive = app.active !== false;
            const isDefault = app.isDefault === true;
            const key = appKey(app);
            const isDeleting = confirmDelete === key;
            // One resolved display name for the row: the visible heading and
            // all six control labels below name the app the SAME way.
            const title = appTitle(app);

            return (
              <Card
                key={key}
                className={!isActive ? 'opacity-60' : ''}
                data-testid={`app-card-${sharesAppName(apps, app) ? key : app.name}`}
              >
                <CardContent className="flex flex-wrap items-center gap-3 py-3 px-4 sm:flex-nowrap">
                  <Checkbox
                    id={`select-app-${key}`}
                    checked={selectedIds.has(key)}
                    onCheckedChange={() => toggleSelect(key)}
                    aria-label={t('appManagement.selectApp', { defaultValue: 'Select {{name}}', name: title })}
                    className={`shrink-0 ${PHONE_TOUCH_CHECKBOX}`}
                  />
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <LayoutGrid className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium truncate">{title}</span>
                      {isDefault && (
                        <Badge variant="default" className="text-xs">
                          {t('appManagement.defaultBadge', { defaultValue: 'Default' })}
                        </Badge>
                      )}
                      <Badge variant={isActive ? 'secondary' : 'outline'} className="text-xs">
                        {isActive
                          ? t('appManagement.active', { defaultValue: 'Active' })
                          : t('appManagement.inactive', { defaultValue: 'Inactive' })}
                      </Badge>
                    </div>
                    {app.description && (
                      <p className="text-xs text-muted-foreground truncate">{resolveKeyedI18nLabel(app.description, t)}</p>
                    )}
                  </div>
                  <div className="flex w-full items-center justify-end gap-1 shrink-0 sm:w-auto">
                    <Button
                      variant="ghost"
                      size="icon"
                      className={PHONE_TOUCH_ICON}
                      title={t('appManagement.openApp', { defaultValue: 'Open app' })}
                      aria-label={t('appManagement.openAppNamed', { defaultValue: 'Open {{name}}', name: title })}
                      // ADR-0048 — open via the canonical package-id route segment
                      // (falls back to name for runtime apps without a package id,
                      // and for an app its package id does not open).
                      onClick={() => navigate(`/apps/${appAddressSegment(apps, app)}`)}
                    >
                      <ExternalLink className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className={PHONE_TOUCH_ICON}
                      title={t('appManagement.editApp', { defaultValue: 'Edit app' })}
                      aria-label={t('appManagement.editAppNamed', { defaultValue: 'Edit {{name}}', name: title })}
                      onClick={() => navigate(`${basePath}/edit-app/${app.name}${editScope(apps, app)}`)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className={PHONE_TOUCH_ICON}
                      title={isActive
                        ? t('appManagement.disableApp', { defaultValue: 'Disable app' })
                        : t('appManagement.enableApp', { defaultValue: 'Enable app' })}
                      aria-label={isActive
                        ? t('appManagement.disableAppNamed', { defaultValue: 'Disable {{name}}', name: title })
                        : t('appManagement.enableAppNamed', { defaultValue: 'Enable {{name}}', name: title })}
                      onClick={() => handleToggleActive(app)}
                      disabled={processing}
                    >
                      {isActive ? <ToggleRight className="h-4 w-4" /> : <ToggleLeft className="h-4 w-4" />}
                    </Button>
                    <SetDefaultStar
                      isDefault={isDefault}
                      processing={processing}
                      title={title}
                      onSetDefault={() => handleSetDefault(app)}
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      title={isDeleting
                        ? t('appManagement.confirmDelete', { defaultValue: 'Click again to confirm delete' })
                        : t('appManagement.deleteApp', { defaultValue: 'Delete app' })}
                      aria-label={isDeleting
                        ? t('appManagement.confirmDeleteNamed', {
                            defaultValue: 'Confirm delete {{name}}',
                            name: title,
                          })
                        : t('appManagement.deleteAppNamed', { defaultValue: 'Delete {{name}}', name: title })}
                      onClick={() => handleDelete(app)}
                      disabled={processing}
                      className={isDeleting ? `${PHONE_TOUCH_ICON} text-destructive` : PHONE_TOUCH_ICON}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
    </div>
  );
}
