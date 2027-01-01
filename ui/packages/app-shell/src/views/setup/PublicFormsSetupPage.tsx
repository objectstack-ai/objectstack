// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → Configuration → Public forms (objectstack#36444): every public form
 * of the environment, with its object and address; switch it on or off, copy
 * its address, open it in a new tab. For system administrators only: the page
 * asks the capability its Setup entry asks ({@link PUBLIC_FORMS_CAPABILITY}).
 *
 * A switch writes the form's metadata, which the server lets only an author
 * (`manage_metadata`, {@link AUTHORING_CAPABILITY}) do: without it the
 * switches are shown off-limits, with a sentence saying why, rather than
 * answering every flip with the server's refusal.
 *
 * Operations only: a form is designed (created, deleted, its fields and title
 * changed) in Studio, and with no form listed the page links there, for a
 * reader who may open Studio; anyone else is told whom to ask
 * (objectstack#47393). Which forms are listed and where a switch is saved are
 * `publicForms.ts`'s.
 *
 * A switch-on the server refuses because another form holds the address
 * (`409 FORM_ADDRESS_TAKEN`) is said with both names: the form being switched
 * on and the form that holds its address (objectstack#37087). The holder is
 * read from the environment's forms, by `publicForms.ts`'s rule.
 *
 * Each row also says where a submission goes (objectstack#40327): the
 * assignment rules and notifying flows on the form's object, by name, or that
 * there are none, with a link to the recipe that sets them up. Which ones
 * count is `publicForms.ts`'s ({@link afterSubmitOf}). The rules and flows are
 * read beside the forms; a failed read says the line cannot be read, never
 * that there is nothing, and leaves the rest of the page as it is.
 *
 * For a reader who may open Studio, the page and each row link to where the
 * forms are designed, and each link brings them back here (`setupArrival`,
 * objectstack#47493). A page Studio opened (`?studio=`) draws the way back to it. A form that
 * names no package has no row link: Studio opens a form in its package.
 *
 * The address is the router's answer for the anonymous form route `/f/:slug`
 * (`useHref`, which prefixes the console's basename), as Studio's page builds
 * it (objectui#11769), so it follows the mount the console runs under.
 */

import * as React from 'react';
import { Link, useHref, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { AlertCircle, ArrowUpRight, ExternalLink, FormInput, Link2, Loader2, RefreshCw } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Skeleton,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@object-ui/components';
import { useObjectTranslation } from '@object-ui/i18n';
import { useSettingsPagesNamespace } from '@object-ui/i18n/namespaces/settings-pages';
import { usePermissions } from '@object-ui/permissions';
import { useMetadata } from '@object-ui/react';
import { useAdapter } from '../../providers/AdapterProvider.js';
import { I18nNamespaceGate } from '../../components/I18nNamespaceGate.js';
import { ColumnPage as ConsoleColumnPage } from '../../layout/ColumnPage.js';
import { useMetadataClient } from '../metadata-admin/useMetadata.js';
import { formatMetadataError } from '@object-ui/data-objectstack';
import { AUTHORING_CAPABILITY } from '../../hooks/useCanAuthorMetadata.js';
import { PUBLIC_FORMS_CAPABILITY } from './publicFormsRef.js';
import {
  PublicFormSwitchRefusal,
  afterSubmitOf,
  isAddressTakenRefusal,
  readAfterSubmitSources,
  markShippedOff,
  refusedAddressHolderOf,
  publicFormRowsOf,
  switchPublicForm,
  type AfterSubmitItem,
  type AfterSubmitSources,
  type PublicAddressHolder,
  type PublicFormRow,
} from './publicForms.js';
import { addressHolderShownName } from '../studio-design/publicForm/publicFormDesign.js';
import type { ListedPackageSummary } from '../studio-design/packages-io.js';
import { fetchListedPackageSummaries } from '../studio-design/packageSummaryRead.js';
import { setupArrival } from '../studio-design/setupCounterpart.js';
import { STUDIO_ALL_PACKAGES_SEGMENT, studioItemPath, studioMetadataTypePath } from '../studio-design/studioAddress.js';
import { STUDIO_ENTRY_CAPABILITY } from './studioCounterpartLine.js';
import { StudioReturnButton, useStudioReturnPath } from '../StudioReturnButton.js';

/**
 * The recipe that routes a submission to an owner and tells them: an assignment
 * rule plus a flow on the record's creation (#39527 ruling C, PR #39603).
 */
export const AFTER_SUBMIT_RECIPE_URL =
  'https://objectstack.ai/docs/automation/queues-and-assignment-rules#tell-the-person-who-received-it';

/** The anonymous form route, as the console's router declares it (`/f/:slug`). */
const PUBLIC_FORM_ROUTE = '/f';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/** The sentence for a switch the console refused before writing. */
function refusalText(t: Translate, err: PublicFormSwitchRefusal): string {
  switch (err.reason) {
    case 'no-package':
      return t('publicFormsSetup.refusalNoPackage');
    case 'no-version':
      return t('publicFormsSetup.refusalNoVersion');
    case 'shipped-off':
      return t('publicFormsSetup.refusalShippedOff');
    default:
      return t('publicFormsSetup.refusalLoadFailed');
  }
}

/**
 * The sentence for a write the server refused: business words, never the
 * server's own message (that goes to the console log for whoever debugs it).
 */
function serverRefusalText(t: Translate, err: unknown): string {
  const e = err as { status?: unknown; statusCode?: unknown } | null | undefined;
  if (e?.status === 403 || e?.statusCode === 403) return t('publicFormsSetup.refusalForbidden');
  console.warn('[public forms] switch refused:', formatMetadataError(err));
  return t('publicFormsSetup.refusalServer');
}

/**
 * The sentence for a switch-on refused because another form holds the address:
 * it names that form as {@link addressHolderShownName} does. With no holder
 * read, it says another form holds the address, and names none.
 */
function addressTakenText(t: Translate, row: PublicFormRow, read: HolderRead | null): string {
  if (!read) return t('publicFormsSetup.refusalAddressTakenUnknown');
  return t('publicFormsSetup.refusalAddressTaken', { holder: addressHolderShownName(read.holder, row, read.packageNames) });
}

/** The holder of an address, with the package list its package's display name is read from (`null`: unreadable). */
interface HolderRead {
  holder: PublicAddressHolder;
  packageNames: ReadonlyMap<string, ListedPackageSummary> | null;
}

/** What each row's 提交后 line is read from, or `null` when it could not be read. */
type RoutingRead = AfterSubmitSources | null;

type Read = { kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; rows: PublicFormRow[]; routing: RoutingRead };

/**
 * `items` as one list in `language` ("Web leads and Event leads", 「网站线索和活动线索」),
 * else comma-joined. `Intl.ListFormat` is ES2021, typed here since the
 * package's `lib` is ES2020 (as `designAffordances.tsx` in plugin-dashboard
 * reads it). The `conjunction` type always joins with a word; the `unit` type
 * that runs Chinese names together (`approverIdentity.ts`) is not used.
 */
function listOf(items: string[], language: string | undefined): string {
  const ListFormat = (Intl as unknown as {
    ListFormat?: new (locale?: string, options?: { style: string; type: string }) => { format(list: string[]): string };
  }).ListFormat;
  if (!ListFormat) return items.join(', ');
  try {
    return new ListFormat(language || undefined, { style: 'long', type: 'conjunction' }).format(items);
  } catch {
    return items.join(', ');
  }
}

/**
 * A row's 提交后 line: the rules and flows on its object by name, or that there
 * are none; and, when either is missing or the read failed, the recipe's link.
 */
function AfterSubmitLine({ row, routing }: { row: PublicFormRow; routing: RoutingRead }) {
  const { t, language } = useObjectTranslation();
  if (!row.object) return null;
  const names = (items: AfterSubmitItem[]): string => listOf(items.map((item) => item.label), language);
  let sentence: string;
  let complete = false;
  if (routing === null) {
    sentence = t('publicFormsSetup.afterSubmitUnreadable');
  } else {
    const { rules, flows } = afterSubmitOf(row.object, routing);
    complete = rules.length > 0 && flows.length > 0;
    sentence = t('publicFormsSetup.afterSubmit', {
      owner: rules.length > 0 ? t('publicFormsSetup.afterSubmitRules', { names: names(rules) }) : t('publicFormsSetup.afterSubmitNoRule'),
      notify: flows.length > 0 ? t('publicFormsSetup.afterSubmitFlows', { names: names(flows) }) : t('publicFormsSetup.afterSubmitNoFlow'),
    });
  }
  return (
    <p
      // A floor on the line's width: on a phone the table scrolls sideways
      // rather than folding the sentence a word per line.
      className="mt-0.5 min-w-[11rem] max-w-[17rem] text-xs font-normal text-muted-foreground"
      data-testid={`public-form-after-submit-${row.name}`}
      data-unreadable={routing === null ? 'true' : undefined}
    >
      {sentence}
      {complete ? null : (
        <>
          {' '}
          <a
            href={AFTER_SUBMIT_RECIPE_URL}
            target="_blank"
            rel="noreferrer"
            className="whitespace-nowrap text-primary underline underline-offset-2"
            data-testid={`public-form-after-submit-howto-${row.name}`}
          >
            {t('publicFormsSetup.afterSubmitHowTo')}
          </a>
        </>
      )}
    </p>
  );
}

/**
 * Its strings are the lazy `settings-pages` i18n namespace's, so the page body
 * renders under `I18nNamespaceGate`, waiting on `useSettingsPagesNamespace()`.
 */
export function PublicFormsSetupPage() {
  const settingsPagesNamespace = useSettingsPagesNamespace();
  return (
    <I18nNamespaceGate name="settings-pages" namespace={settingsPagesNamespace} className="mx-auto max-w-5xl">
      <PublicFormsSetupPageBody />
    </I18nNamespaceGate>
  );
}

function PublicFormsSetupPageBody() {
  const { t } = useObjectTranslation();
  const { hasCapabilities } = usePermissions();
  const allowed = hasCapabilities([PUBLIC_FORMS_CAPABILITY]);
  return (
    // ADR-0167 D1 (objectstack#41436): a settings page is a column page, its
    // title the one `h1` in a centred 960px column (it holds a table); the bar names it.
    <ConsoleColumnPage
      title={t('publicFormsSetup.title')}
      subtitle={t('publicFormsSetup.subtitle')}
      icon={<FormInput className="h-4 w-4" aria-hidden="true" />}
      width={960}
      bodyClassName="space-y-4"
      data-testid="public-forms-setup-page"
    >
        {allowed ? (
          <PublicFormsSetupBody />
        ) : (
          <Alert data-testid="public-forms-not-allowed">
            <AlertDescription>{t('publicFormsSetup.notAllowed')}</AlertDescription>
          </Alert>
        )}
    </ConsoleColumnPage>
  );
}

function PublicFormsSetupBody() {
  const { t } = useObjectTranslation();
  const adapter = useAdapter();
  const metadata = useMetadata();
  const metadataClient = useMetadataClient();
  const { hasCapabilities } = usePermissions();
  const canSwitch = hasCapabilities([AUTHORING_CAPABILITY]);
  const opensStudio = hasCapabilities([STUDIO_ENTRY_CAPABILITY]);
  const backToStudio = useStudioReturnPath();
  const { pathname, search } = useLocation();
  const arrival = setupArrival(`${pathname}${search}`);
  const [read, setRead] = React.useState<Read>({ kind: 'loading' });
  const [busy, setBusy] = React.useState<string | null>(null);
  const [nonce, setNonce] = React.useState(0);
  const objects = metadata.objects;
  // The read re-runs when an object's label changes, keyed on the labels
  // themselves: `metadata.objects` may be a new array on every render.
  const objectLabelsKey = JSON.stringify(
    (objects ?? []).map((o: { name?: unknown; label?: unknown } | null) => [o?.name, o?.label]),
  );

  React.useEffect(() => {
    let live = true;
    const client: any = (adapter as any)?.getClient?.();
    setRead({ kind: 'loading' });
    (async () => {
      try {
        if (!client?.meta?.getItems) throw new Error('meta.getItems is not available on this client');
        const answer = await client.meta.getItems('form');
        // A form with no label or title is named by its object's label.
        const objectLabelOf = (name: string): string | undefined => {
          const found = (objects ?? []).find((o: { name?: unknown } | null) => o?.name === name) as
            | { label?: unknown }
            | undefined;
          return typeof found?.label === 'string' ? found.label : undefined;
        };
        // Where a submission goes is read beside the forms; its failure is the line's, never the page's.
        const routingRead: Promise<RoutingRead> = readAfterSubmitSources(client).catch(
          (err) => {
            console.warn('[public forms] assignment rule / flow read failed:', formatMetadataError(err));
            return null;
          },
        );
        const [rows, routing] = await Promise.all([
          markShippedOff(publicFormRowsOf(answer, objectLabelOf), metadataClient as any),
          routingRead,
        ]);
        if (live) setRead({ kind: 'ready', rows, routing });
      } catch (err) {
        // The server's own words go to the console log; the page says it in business words.
        console.warn('[public forms] list read failed:', formatMetadataError(err));
        if (live) setRead({ kind: 'failed' });
      }
    })();
    return () => {
      live = false;
    };
  }, [adapter, metadataClient, nonce, objectLabelsKey]);

  const objectLabel = React.useCallback(
    (name: string | undefined) => {
      if (!name) return null;
      const found = (metadata.objects ?? []).find((o: { name?: unknown } | null) => o?.name === name) as
        | { label?: unknown }
        | undefined;
      return typeof found?.label === 'string' && found.label ? found.label : name;
    },
    [metadata.objects],
  );

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const formPath = useHref(PUBLIC_FORM_ROUTE);
  const addressOf = (slug: string) => `${origin}${formPath}/${slug}`;

  const copy = async (address: string) => {
    try {
      await navigator.clipboard.writeText(address);
      toast.success(t('publicFormsSetup.copied'));
    } catch {
      toast.error(t('publicFormsSetup.clipboardUnavailable'));
    }
  };

  /** The form the refusal names as holding `row`'s address, with the package list; `null` when the refusal names none. */
  const readAddressHolder = async (row: PublicFormRow, err: unknown): Promise<HolderRead | null> => {
    const holder = refusedAddressHolderOf(err, read.kind === 'ready' ? read.rows : []);
    if (!holder) return null;
    // Only a holder sharing the row's title is named with its package.
    const packageNames = holder.title === row.title ? await fetchListedPackageSummaries().catch(() => null) : null;
    return { holder, packageNames };
  };

  const flip = async (row: PublicFormRow, on: boolean) => {
    setBusy(row.name);
    try {
      const outcome = await switchPublicForm(row, on, metadataClient as any, { dataSource: adapter as any });
      if (outcome === 'pending-draft') {
        toast.error(t('publicFormsSetup.pendingDraft', { name: row.title }));
        return;
      }
      if (typeof outcome === 'object') {
        toast.success(t('publicFormsSetup.switchedOnEarlierVersion', { name: row.title, version: outcome.basedOn }));
      } else {
        toast.success(t(on ? 'publicFormsSetup.switchedOn' : 'publicFormsSetup.switchedOff', { name: row.title }));
      }
      // The row reads back as the server now serves it.
      setRead((prev) =>
        prev.kind === 'ready'
          ? { ...prev, rows: prev.rows.map((r) => (r.name === row.name ? { ...r, on } : r)) }
          : prev,
      );
      setNonce((n) => n + 1);
    } catch (err) {
      if (isAddressTakenRefusal(err)) {
        // The server's own words (they name both forms and their packages) go to the console log.
        console.warn('[public forms] switch refused:', formatMetadataError(err));
        const message = addressTakenText(t, row, await readAddressHolder(row, err));
        toast.error(t('publicFormsSetup.switchFailed', { name: row.title, message }));
        return;
      }
      const message = err instanceof PublicFormSwitchRefusal ? refusalText(t, err) : serverRefusalText(t, err);
      toast.error(t('publicFormsSetup.switchFailed', { name: row.title, message }));
      if (err instanceof PublicFormSwitchRefusal && err.reason === 'shipped-off') setNonce((n) => n + 1);
    } finally {
      setBusy(null);
    }
  };

  const refresh = (
    <Button
      variant="outline"
      size="sm"
      onClick={() => setNonce((n) => n + 1)}
      disabled={read.kind === 'loading'}
      data-testid="public-forms-refresh"
    >
      <RefreshCw className={`h-3.5 w-3.5 ${read.kind === 'loading' ? 'animate-spin' : ''}`} />
      <span className="ms-1.5">{t('publicFormsSetup.refresh')}</span>
    </Button>
  );

  if (read.kind === 'loading') {
    return (
      <div className="space-y-2" data-testid="public-forms-loading">
        <Skeleton className="h-8 w-full" />
        <Skeleton className="h-8 w-full" />
      </div>
    );
  }
  if (read.kind === 'failed') {
    return (
      <Alert variant="destructive" data-testid="public-forms-load-failed">
        <AlertCircle className="h-4 w-4" />
        <AlertDescription className="flex flex-wrap items-center gap-2">
          {t('publicFormsSetup.loadFailed')}
          {refresh}
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 basis-full text-sm text-muted-foreground lg:flex-1 lg:basis-0">{t('publicFormsSetup.designHint')}</p>
        <div className="flex flex-wrap items-center gap-2">
          {/* One door to Studio at a time: the way back stands where the way in would. */}
          {backToStudio && opensStudio && <StudioReturnButton to={backToStudio} variant="back" />}
          {/* An empty page draws its own, below. */}
          {opensStudio && !backToStudio && read.rows.length > 0 && (
            <Button asChild variant="outline" size="sm">
              <Link to={studioMetadataTypePath(STUDIO_ALL_PACKAGES_SEGMENT, 'form')} state={arrival} data-testid="public-forms-new-in-studio">
                {t('publicFormsSetup.newInStudio')}
                <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden="true" />
              </Link>
            </Button>
          )}
          {refresh}
        </div>
      </div>
      {!canSwitch && (
        <Alert data-testid="public-forms-no-switch">
          <AlertDescription>{t('publicFormsSetup.noSwitchPermission')}</AlertDescription>
        </Alert>
      )}
      {read.rows.length === 0 ? (
        <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground" data-testid="public-forms-empty">
          <p className="font-medium text-foreground">{t('publicFormsSetup.emptyTitle')}</p>
          <p className="mt-1">{t(opensStudio ? 'publicFormsSetup.emptyBody' : 'publicFormsSetup.emptyBodyNoStudio')}</p>
          {opensStudio && !backToStudio && (
            <Button asChild variant="outline" size="sm" className="mt-3">
              <Link to={studioMetadataTypePath(STUDIO_ALL_PACKAGES_SEGMENT, 'form')} state={arrival} data-testid="public-forms-empty-studio">
                {t('publicFormsSetup.emptyAction')}
              </Link>
            </Button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table data-testid="public-forms-table">
            <TableHeader>
              <TableRow>
                <TableHead>{t('publicFormsSetup.columnName')}</TableHead>
                <TableHead>{t('publicFormsSetup.columnObject')}</TableHead>
                <TableHead>{t('publicFormsSetup.columnAddress')}</TableHead>
                <TableHead>{t('publicFormsSetup.columnStatus')}</TableHead>
                <TableHead className="text-end">{t('publicFormsSetup.columnActions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {read.rows.map((row) => {
                const address = addressOf(row.slug);
                const label = objectLabel(row.object);
                return (
                  <TableRow
                    key={row.name}
                    data-testid={`public-form-row-${row.name}`}
                    data-on={row.on ? 'true' : 'false'}
                    data-shipped-off={row.shippedOff ? 'true' : undefined}
                    data-unknown={row.unknown ? 'true' : undefined}
                  >
                    <TableCell className="font-medium">
                      {row.title}
                      <AfterSubmitLine row={row} routing={read.routing} />
                    </TableCell>
                    <TableCell>{label ? <Badge variant="secondary">{label}</Badge> : null}</TableCell>
                    <TableCell>
                      <code className="whitespace-nowrap text-xs text-muted-foreground">{address}</code>
                    </TableCell>
                    <TableCell>
                      <div className="inline-flex items-center gap-2">
                        <Switch
                          checked={row.on}
                          disabled={busy !== null || !canSwitch || !!row.shippedOff || !!row.unknown}
                          onCheckedChange={(next) => void flip(row, next)}
                          aria-label={t(row.on ? 'publicFormsSetup.switchOffLabel' : 'publicFormsSetup.switchOnLabel', {
                            name: row.title,
                          })}
                          data-testid={`public-form-switch-${row.name}`}
                        />
                        <span className="text-xs text-muted-foreground">
                          {busy === row.name ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : row.on ? (
                            t('publicFormsSetup.on')
                          ) : row.shippedOff ? (
                            <span data-testid={`public-form-shipped-off-${row.name}`}>{t('publicFormsSetup.shippedOff')}</span>
                          ) : row.unknown ? (
                            <span data-testid={`public-form-unknown-${row.name}`}>{t('publicFormsSetup.statusUnknown')}</span>
                          ) : (
                            t('publicFormsSetup.off')
                          )}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-end">
                      <div className="inline-flex">
                        {opensStudio && row.packageId && (
                          <Button variant="ghost" size="sm" className="gap-1 px-2" asChild>
                            <Link
                              to={studioItemPath(row.packageId, 'form', row.name)}
                              state={arrival}
                              aria-label={t('publicFormsSetup.designLabel', { name: row.title })}
                              title={t('publicFormsSetup.designLabel', { name: row.title })}
                              data-testid={`public-form-design-${row.name}`}
                            >
                              {t('publicFormsSetup.design')}
                              <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden="true" />
                            </Link>
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          className="px-2"
                          title={t('publicFormsSetup.copy')}
                          aria-label={t('publicFormsSetup.copy')}
                          onClick={() => void copy(address)}
                          data-testid={`public-form-copy-${row.name}`}
                        >
                          <Link2 className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="px-2"
                          asChild
                          title={t('publicFormsSetup.open')}
                          data-testid={`public-form-open-${row.name}`}
                        >
                          <a href={address} target="_blank" rel="noreferrer" aria-label={t('publicFormsSetup.open')}>
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
