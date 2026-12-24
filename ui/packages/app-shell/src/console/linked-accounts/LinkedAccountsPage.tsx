// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The account app's "Linked accounts" page (`account:linked_accounts`,
 * framework ADR-0166 D5): the ways the signed-in person can sign in, with the
 * identities linked to their account each unlinkable by them, and the methods
 * the deployment serves that they have not linked, each linkable by them.
 *
 * The rows are better-auth's own (`listLinkedAccounts()`); the methods are the
 * enabled `socialProviders` `/auth/config` serves, so the page names no vendor.
 * The password row is drawn as "Password" and is never unlinkable: it is not a
 * linked account, and the password is managed on the profile page.
 *
 * - Unlink asks first, naming the method and the account. The last way in
 *   (one row left, password included) is not offered: better-auth refuses it.
 *   A session older than better-auth's fresh age is refused
 *   (`SESSION_NOT_FRESH`): the page says why, that nothing changed, and offers
 *   to sign in again, which brings the person back here.
 * - Link starts only on the person's own press (ADR-0166 D6 T2), and both a
 *   finished and a refused link return here; a refusal arrives as `?error=`
 *   with the method as `?link=`, and the page says it was not linked.
 * - `?link=<id>` (the sign-in page sends it after a sign-in was refused
 *   because that method was not linked, D3) asks whether to link that method;
 *   "Not now" only takes `?link=` off the address. An empty `link` points at
 *   the list, and an id the deployment does not serve says no link was
 *   started, without showing the value. See `linkedAccountsModel.ts`.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, Info, KeyRound, Link2, Lock } from 'lucide-react';
import { LINK_PROVIDER_PARAM, refusalReturnURL, useAuth, type LinkedAccount } from '@object-ui/auth';
import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
} from '@object-ui/components';
import { formatDate } from '@object-ui/core';
import { useDisplayLocale, useObjectTranslation } from '@object-ui/i18n';
import { useSettingsPagesNamespace } from '@object-ui/i18n/namespaces/settings-pages';
import { I18nNamespaceGate } from '../../components/I18nNamespaceGate.js';
import { ColumnPage as ConsoleColumnPage } from '../../layout/ColumnPage.js';
import {
  linkArrival,
  linkedAccountsView,
  linkRefusal,
  pageReturnURL,
  refusalCode,
  servedProviders,
  SESSION_NOT_FRESH,
  type LinkedRow,
  type ServedProvider,
} from './linkedAccountsModel.js';

type Load =
  | { readonly state: 'loading' }
  | { readonly state: 'failed' }
  | { readonly state: 'read'; readonly accounts: LinkedAccount[]; readonly served: ServedProvider[] };

/** The dialog in front of the page: unlink's confirmation, or its "sign in again". */
type Dialog = { readonly kind: 'confirm'; readonly row: LinkedRow } | { readonly kind: 'signInAgain'; readonly row: LinkedRow };

/** A method's tile: the first letter of its name, since `/auth/config` serves no icon to every client. */
function ProviderTile({ name }: { name: string }) {
  return (
    <span
      aria-hidden="true"
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border bg-muted text-sm font-semibold text-muted-foreground"
    >
      {Array.from(name.trim())[0]?.toUpperCase() ?? '?'}
    </span>
  );
}

/**
 * Its strings are the lazy `settings-pages` i18n namespace's, so the page body
 * renders under `I18nNamespaceGate`, waiting on `useSettingsPagesNamespace()`.
 */
export function LinkedAccountsPage() {
  const settingsPagesNamespace = useSettingsPagesNamespace();
  return (
    <I18nNamespaceGate name="settings-pages" namespace={settingsPagesNamespace} className="mx-auto max-w-3xl">
      <LinkedAccountsPageBody />
    </I18nNamespaceGate>
  );
}

function LinkedAccountsPageBody() {
  const { t } = useObjectTranslation();
  const displayLocale = useDisplayLocale();
  const { user, getAuthConfig, listLinkedAccounts, unlinkAccount, linkSocialAccount, signOut } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const read = useCallback(async () => {
    if (typeof listLinkedAccounts !== 'function') throw new Error('no linked-accounts read');
    const [accounts, config] = await Promise.all([
      listLinkedAccounts(),
      typeof getAuthConfig === 'function' ? getAuthConfig() : Promise.resolve(undefined),
    ]);
    return { accounts, served: servedProviders(config?.socialProviders) };
  }, [listLinkedAccounts, getAuthConfig]);

  useEffect(() => {
    let cancelled = false;
    read()
      .then((r) => !cancelled && setLoad({ state: 'read', ...r }))
      .catch(() => !cancelled && setLoad({ state: 'failed' }));
    return () => {
      cancelled = true;
    };
  }, [read]);

  const view = useMemo(
    () => (load.state === 'read' ? linkedAccountsView(load.accounts, load.served) : null),
    [load],
  );

  // ADR-0167 D1 / D3 (objectstack#41436) — a settings page is a column page:
  // the frame draws the 48px bar and the page's `h1` in the centred column.
  const frame = {
    title: t('linkedAccounts.title'),
    subtitle: t('linkedAccounts.subtitle'),
    icon: <Link2 className="h-5 w-5" aria-hidden="true" />,
    width: 720,
  } as const;

  if (load.state !== 'read' || !view) {
    return (
      <ConsoleColumnPage {...frame} data-testid="linked-accounts-page">
        <div>
          {load.state === 'loading' ? (
            <p className="text-sm text-muted-foreground" data-testid="linked-accounts-loading">
              {t('linkedAccounts.loading')}
            </p>
          ) : (
            <Alert variant="destructive" data-testid="linked-accounts-load-failed">
              <AlertDescription>{t('linkedAccounts.loadFailed')}</AlertDescription>
            </Alert>
          )}
        </div>
      </ConsoleColumnPage>
    );
  }

  const name = user?.name || user?.email || '';
  const email = user?.email ?? '';
  const link = searchParams.get(LINK_PROVIDER_PARAM);
  const refusal = linkRefusal(searchParams.get('error'), link, load.served);
  const arrival = refusal ? ({ kind: 'none' } as const) : linkArrival(link, view);
  const highlighted = arrival.kind === 'confirm' ? arrival.provider.id : null;

  const dropParams = (...names: string[]) =>
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        names.forEach((n) => next.delete(n));
        return next;
      },
      { replace: true },
    );

  const startLink = async (provider: ServedProvider) => {
    if (typeof linkSocialAccount !== 'function' || busy) return;
    setBusy(true);
    setActionError(null);
    const back = pageReturnURL(window.location);
    try {
      // Success = the browser is on its way to the provider; stay busy.
      await linkSocialAccount(provider.id, { callbackURL: back, errorCallbackURL: refusalReturnURL(back, provider.id) });
    } catch {
      setActionError(t('linkedAccounts.linkFailed', { provider: provider.name }));
      setBusy(false);
    }
  };

  const confirmUnlink = async (row: LinkedRow) => {
    if (typeof unlinkAccount !== 'function') return;
    setBusy(true);
    setActionError(null);
    try {
      await unlinkAccount(row.account.id);
      setDialog(null);
      setLoad({ state: 'read', ...(await read()) });
    } catch (err) {
      if (refusalCode(err) === SESSION_NOT_FRESH) {
        setDialog({ kind: 'signInAgain', row });
      } else {
        setDialog(null);
        setActionError(t('linkedAccounts.unlinkFailed', { provider: row.name }));
      }
    } finally {
      setBusy(false);
    }
  };

  const signInAgain = async () => {
    setBusy(true);
    try {
      await signOut();
    } finally {
      navigate(`/login?redirect=${encodeURIComponent(location.pathname)}`, { replace: true });
    }
  };

  const linkedOn = ({ createdAt }: LinkedAccount) =>
    createdAt && !Number.isNaN(new Date(createdAt).getTime())
      ? t('linkedAccounts.linkedOn', {
          date: formatDate(createdAt, undefined, { locale: displayLocale, alwaysShowYear: true }),
        })
      : t('linkedAccounts.linked');

  return (
    <ConsoleColumnPage {...frame} data-testid="linked-accounts-page">
      <div className="space-y-6">
        {refusal && (
          <Alert variant="destructive" data-testid="linked-accounts-link-refused">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>
              {refusal.providerName
                ? t('linkedAccounts.refusedTitle', { provider: refusal.providerName })
                : t('linkedAccounts.refusedTitleGeneric')}
            </AlertTitle>
            <AlertDescription>{t(refusal.key, { defaultValue: refusal.defaultValue })}</AlertDescription>
          </Alert>
        )}
        {actionError !== null && (
          <Alert variant="destructive" data-testid="linked-accounts-action-failed">
            <AlertDescription>{actionError}</AlertDescription>
          </Alert>
        )}

        {arrival.kind === 'confirm' && (
          <Card className="border-primary/40 bg-primary/5" data-testid="linked-accounts-link-confirm">
            <CardContent className="flex gap-4 pt-6">
              <ProviderTile name={arrival.provider.name} />
              <div className="space-y-3">
                <h2 className="text-base font-semibold">
                  {t('linkedAccounts.confirmTitle', { provider: arrival.provider.name })}
                </h2>
                <p className="text-sm">
                  {t('linkedAccounts.confirmBody', { provider: arrival.provider.name, name, email })}
                </p>
                <p className="text-xs text-muted-foreground">{t('linkedAccounts.confirmNotYou')}</p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    data-testid="linked-accounts-link-confirm-start"
                    disabled={busy}
                    onClick={() => void startLink(arrival.provider)}
                  >
                    <Link2 className="me-1 h-4 w-4" aria-hidden="true" />
                    {t('linkedAccounts.confirmLink', { provider: arrival.provider.name })}
                  </Button>
                  <Button
                    variant="outline"
                    data-testid="linked-accounts-link-confirm-dismiss"
                    disabled={busy}
                    onClick={() => dropParams(LINK_PROVIDER_PARAM)}
                  >
                    {t('linkedAccounts.confirmDismiss')}
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        )}
        {arrival.kind === 'choose' && (
          <Alert data-testid="linked-accounts-link-choose">
            <Info className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>{t('linkedAccounts.chooseTitle')}</AlertTitle>
            <AlertDescription>{t('linkedAccounts.chooseBody')}</AlertDescription>
          </Alert>
        )}
        {arrival.kind === 'unknown' && (
          <Alert data-testid="linked-accounts-link-unknown">
            <Info className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>{t('linkedAccounts.unknownTitle')}</AlertTitle>
            <AlertDescription>{t('linkedAccounts.unknownBody')}</AlertDescription>
          </Alert>
        )}

        <Card className="overflow-hidden" data-testid="linked-accounts-yours">
          <CardContent className="p-0">
            <div className="space-y-1 border-b p-4 sm:px-6">
              <h2 className="text-base font-semibold">{t('linkedAccounts.yoursTitle')}</h2>
              <p className="text-sm text-muted-foreground">{t('linkedAccounts.yoursHint', { name, email })}</p>
            </div>
            <ul className="divide-y">
              {view.password && (
                <li className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4 sm:px-6" data-testid="linked-accounts-password">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border" aria-hidden="true">
                    <KeyRound className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{t('linkedAccounts.password')}</span>
                      <Badge variant="secondary">{t('linkedAccounts.passwordSet')}</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">{t('linkedAccounts.passwordHint', { email })}</p>
                  </div>
                  <span className="flex basis-full items-center gap-1 pl-[3.25rem] text-xs text-muted-foreground sm:basis-auto sm:pl-0">
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    {t('linkedAccounts.passwordNotUnlinkable')}
                  </span>
                </li>
              )}
              {view.linked.map((row) => (
                <li
                  key={row.account.id}
                  className="flex flex-wrap items-center gap-4 p-4 sm:px-6"
                  data-testid={`linked-accounts-linked-${row.account.providerId}`}
                >
                  <ProviderTile name={row.name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{row.name}</span>
                      <Badge variant="outline" className="border-emerald-300 text-emerald-700">
                        {t('linkedAccounts.linkedBadge')}
                      </Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">{linkedOn(row.account)}</p>
                    {view.lastWayIn && (
                      <p className="mt-1 text-xs text-muted-foreground" data-testid="linked-accounts-last-way-in">
                        {t('linkedAccounts.lastWayIn')}
                      </p>
                    )}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || view.lastWayIn}
                    data-testid={`linked-accounts-unlink-${row.account.providerId}`}
                    onClick={() => setDialog({ kind: 'confirm', row })}
                  >
                    {t('linkedAccounts.unlink')}
                  </Button>
                </li>
              ))}
              {view.linked.length === 0 && (
                <li className="p-4 text-sm text-muted-foreground sm:px-6" data-testid="linked-accounts-none-linked">
                  {t('linkedAccounts.noneLinked')}
                </li>
              )}
            </ul>
          </CardContent>
        </Card>

        <Card className="overflow-hidden" data-testid="linked-accounts-offered">
          <CardContent className="p-0">
            <div className="space-y-1 border-b p-4 sm:px-6">
              <h2 className="text-base font-semibold">{t('linkedAccounts.offeredTitle')}</h2>
              <p className="text-sm text-muted-foreground">{t('linkedAccounts.offeredHint')}</p>
            </div>
            <ul className="divide-y">
              {view.offered.map((provider) => (
                <li
                  key={provider.id}
                  className={`flex items-center gap-4 p-4 sm:px-6${highlighted === provider.id ? ' bg-primary/5 ring-1 ring-inset ring-primary/40' : ''}`}
                  data-testid={`linked-accounts-offered-${provider.id}`}
                >
                  <ProviderTile name={provider.name} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">{provider.name}</span>
                      <Badge variant="outline">{t('linkedAccounts.offeredBadge')}</Badge>
                    </div>
                    <p className="text-sm text-muted-foreground">{t('linkedAccounts.notLinked')}</p>
                  </div>
                  <Button
                    size="sm"
                    disabled={busy}
                    data-testid={`linked-accounts-link-${provider.id}`}
                    aria-label={t('linkedAccounts.confirmLink', { provider: provider.name })}
                    onClick={() => void startLink(provider)}
                  >
                    <Link2 className="me-1 h-4 w-4" aria-hidden="true" />
                    {t('linkedAccounts.link')}
                  </Button>
                </li>
              ))}
              {view.offered.length === 0 && (
                <li className="p-4 text-sm text-muted-foreground sm:px-6" data-testid="linked-accounts-none-offered">
                  {t('linkedAccounts.noneOffered')}
                </li>
              )}
            </ul>
          </CardContent>
        </Card>

        <p className="text-xs text-muted-foreground">{t('linkedAccounts.footer')}</p>
      </div>

      <AlertDialog open={dialog !== null} onOpenChange={(open) => !open && !busy && setDialog(null)}>
        <AlertDialogContent data-testid={dialog ? `linked-accounts-dialog-${dialog.kind}` : undefined}>
          {dialog?.kind === 'confirm' && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('linkedAccounts.unlinkTitle', { provider: dialog.row.name })}</AlertDialogTitle>
                <AlertDialogDescription>
                  {t('linkedAccounts.unlinkBody', { provider: dialog.row.name, name, email })}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>{t('linkedAccounts.cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  data-testid="linked-accounts-unlink-confirm"
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  disabled={busy}
                  onClick={(e) => {
                    e.preventDefault();
                    void confirmUnlink(dialog.row);
                  }}
                >
                  {t('linkedAccounts.unlink')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
          {dialog?.kind === 'signInAgain' && (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t('linkedAccounts.signInAgainTitle')}</AlertDialogTitle>
                <AlertDialogDescription>{t('linkedAccounts.signInAgainBody')}</AlertDialogDescription>
              </AlertDialogHeader>
              <p className="text-sm text-muted-foreground">
                {t('linkedAccounts.signInAgainNothingChanged', { provider: dialog.row.name })}
              </p>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={busy}>{t('linkedAccounts.cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  data-testid="linked-accounts-sign-in-again"
                  disabled={busy}
                  onClick={(e) => {
                    e.preventDefault();
                    void signInAgain();
                  }}
                >
                  {t('linkedAccounts.signInAgain')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
    </ConsoleColumnPage>
  );
}
