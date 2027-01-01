// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * AccountMenu — the signed-in person's menu: who they are, the rows the
 * Account app declares for it, the 「Language」 row, the hidden apps and Log
 * out. Theme and the inbox announcement switches live on the Account app's
 * Preferences page, and the platform stage in the help menu (objectstack#39902).
 *
 * One menu, two triggers (objectstack#36112): the phone top bar's avatar
 * (`trigger="avatar"`), and from 768 px up the row at the foot of the app
 * sidebar, the avatar with the person's name (`trigger="sidebar"`), where the
 * desktop draws no top bar.
 *
 * The menu's rows are metadata (objectstack#39901): the Account app's
 * `grp_account_menu` and its `grp_account_ai_assistant`, read as served and
 * gated through the same member gates the sidebar draws with, so a package
 * adds a row through `navigationContributions` and no menu extension point
 * exists (ruling 6937513776). Sections and reserved ids: `accountMenuNav.ts`.
 * The menu mounts its own expression scope over the served `features` and the
 * person, so a row's predicate answers the same on every route, Home included.
 *
 * Shell code, which no metadata can add or take away: the identity header,
 * the built-in organization switcher (off on a cloud-managed environment),
 * the host's entries through {@link AccountMenuSlotProvider} (the console's
 * 「Initial setup」, objectstack#39042), the 「Language」 row that opens
 * {@link LanguageDialog}, the hidden apps and Log out.
 *
 * @module
 */

import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Button,
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuGroup,
  Avatar,
  AvatarImage,
  AvatarFallback,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  cn,
} from '@object-ui/components';
import { LogOut, ChevronsUpDown, ArrowUpRight, Globe } from 'lucide-react';
import { useObjectTranslation } from '@object-ui/i18n';
import { useAuth, getUserInitials } from '@object-ui/auth';
import { resolveHref, resolveNavItemIcon, resolveNavItemLabel, resolveNavKindIcon } from '@object-ui/layout';
import type { NavigationItem } from '@object-ui/types';
import { useMetadata } from '../providers/MetadataProvider.js';
import { useServedAppLabel } from '../hooks/useServedAppLabel.js';
import { appAddressSegment } from '../utils/appRoute.js';
import { getIcon } from '../utils/getIcon.js';
import { offersOrganizationSwitcher, readOrgMenuPosture, useServedFeatures } from '../hooks/useOrgMenuPosture.js';
import { navEntriesShownToMember, useNavMemberGates } from '../hooks/useNavMemberGates.js';
import { useNavActionDispatch } from '../hooks/useNavActionDispatch.js';
import { ExpressionProvider } from '../providers/ExpressionProvider.js';
import { buildExpressionUser } from '../providers/expressionUser.js';
import { accountMenuSections, type AccountMenuSections } from './accountMenuNav.js';
import { postureHasOrgWall } from '../hooks/useTenancyPosture.js';
import { confirmUnsavedLeave } from '../chrome/unsavedEdits.js';
import { WorkspaceSwitcherMenu } from './WorkspaceSwitcher.js';
import { LanguageDialog } from './LanguageDialog.js';
import { declaredSelectorIds, describeUnknownNavName } from '../views/navUnknownName.js';

/**
 * Draws the host's entries in the account menu, after Account Settings and
 * the assistant entry: `DropdownMenuItem`s, or nothing. The menu closes when an
 * entry is chosen, so an entry that opens something keeps that state outside
 * the menu.
 */
export type AccountMenuSlot = () => ReactNode;

const AccountMenuSlotContext = createContext<AccountMenuSlot | null>(null);

/** Provides the host's entries for the account menu. */
export function AccountMenuSlotProvider({ value, children }: { value: AccountMenuSlot | null; children: ReactNode }) {
  return <AccountMenuSlotContext.Provider value={value}>{children}</AccountMenuSlotContext.Provider>;
}

/** The host's entries for the account menu, if any. */
export function useAccountMenuSlot(): AccountMenuSlot | null {
  return useContext(AccountMenuSlotContext);
}

export interface AccountMenuProps {
  /** `avatar`: the top bar's round avatar button. `sidebar`: the sidebar foot's row, avatar and name. */
  trigger: 'avatar' | 'sidebar';
}

/** No `data` / `app` for the menu's scope: one object for every render. */
const NO_SCOPE_INPUT: Record<string, unknown> = {};

/**
 * objectstack#41809 — the Account app as gated before the menu is first
 * opened: no entries, so its rows' `requiresObject` names and API bindings
 * are not read on every route (a `?names=` read of four platform objects,
 * 46 KB on the dev CRM), only once the person reaches for the menu. One copy
 * per served app item.
 */
const UNOPENED_APPS = new WeakMap<object, ServedApp>();
function withoutEntries(app: ServedApp): ServedApp {
  let gated = UNOPENED_APPS.get(app);
  if (!gated) UNOPENED_APPS.set(app, (gated = { ...app, navigation: [], areas: [] }));
  return gated;
}
/** A target that leaves the console: a scheme-qualified address. */
const ABSOLUTE_HREF = /^[a-z][a-z0-9+.-]*:/i;

type ServedApp = Record<string, unknown> & { name: string; icon?: string; navigation?: unknown };

export function AccountMenu({ trigger }: AccountMenuProps) {
  const { user, session } = useAuth();
  const { apps: metadataApps } = useMetadata();
  const features = useServedFeatures();
  // The person, as every console scope binds them, keyed on the session user and its active organization.
  const expressionUser = useMemo(
    () => buildExpressionUser(user, session?.activeOrganizationId),
    [user, session?.activeOrganizationId],
  );
  const accountApp = useMemo(
    () => ((metadataApps ?? []) as ServedApp[]).find((a) => a?.name === 'account' && a.active !== false),
    [metadataApps],
  );
  // The menu's own predicate scope: the frame it sits in may bind no
  // `features` (Home binds none), and a row's predicate names them.
  return (
    <ExpressionProvider
      user={expressionUser}
      app={accountApp ?? NO_SCOPE_INPUT}
      data={NO_SCOPE_INPUT}
      features={features ?? NO_SCOPE_INPUT}
    >
      <AccountMenuView
        trigger={trigger}
        accountApp={accountApp}
        features={features}
      />
    </ExpressionProvider>
  );
}

interface AccountMenuViewProps extends AccountMenuProps {
  accountApp: ServedApp | undefined;
  features: ReturnType<typeof useServedFeatures>;
}

function AccountMenuView({ trigger, accountApp, features }: AccountMenuViewProps) {
  const navigate = useNavigate();
  // The menu's entries navigate from a button, which no page's link guard
  // sees, so each departure asks first while a page holds unsaved edits.
  const leaveTo = (to: string) => confirmUnsavedLeave(() => navigate(to));
  const { t, language } = useObjectTranslation();
  const { appLabel } = useServedAppLabel();
  const hostEntries = useAccountMenuSlot();
  const { apps: metadataApps } = useMetadata();
  const { user, signOut, isAuthEnabled, organizations, activeOrganization } = useAuth();
  const orgPosture = readOrgMenuPosture(features ?? undefined);
  // The built-in switcher: a multi-organization deployment the cloud does not
  // manage, at two or more memberships.
  const showsSwitcher = offersOrganizationSwitcher({
    posture: orgPosture,
    membershipCount: (organizations ?? []).length,
  });

  // The rows the Account app declares for this menu, as this member is shown
  // them. Drawn once the served `features` are in: before, a row whose
  // predicate names a flag would be withheld and then appear. Read from the
  // first time the trigger is reached for (hover, focus, open) on.
  const [reached, setReached] = useState(false);
  const reach = () => setReached(true);
  const gates = useNavMemberGates(accountApp ? (reached ? accountApp : withoutEntries(accountApp)) : NO_SCOPE_INPUT);
  const sections: AccountMenuSections = accountMenuSections(
    features !== undefined && Array.isArray(accountApp?.navigation)
      ? navEntriesShownToMember(accountApp.navigation as NavigationItem[], gates)
      : undefined,
  );
  const accountPackageId =
    typeof accountApp?._packageId === 'string' && accountApp._packageId ? (accountApp._packageId as string) : undefined;
  const dispatchNavAction = useNavActionDispatch(accountPackageId);
  const basePath = accountApp ? `/apps/${appAddressSegment(metadataApps, accountApp)}` : '/apps/account';
  const templateContext = {
    currentUserId: user?.id ?? null,
    currentOrgId: activeOrganization?.id ?? null,
    contextSelectorIds: declaredSelectorIds(accountApp),
    entryData: gates.entryData,
  };

  // The language dialog's open state lives outside the menu content, which
  // unmounts when the row is chosen; focus returns to the menu's trigger.
  const [languageOpen, setLanguageOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  // On a walled deployment the sidebar row names the active organization
  // under the person's name, read-only, as the top bar's indicator did.
  const walledOrganization =
    activeOrganization && postureHasOrgWall(orgPosture.tenancyPosture) ? activeOrganization.name : undefined;
  const accountLabel = t('user.accountMenu', { defaultValue: 'Account menu' });

  /** One metadata row: its icon and label, opening its target as the sidebar would. */
  const navRow = (item: NavigationItem) => {
    const Icon = getIcon(resolveNavKindIcon(item) ?? resolveNavItemIcon(item));
    const label = resolveNavItemLabel(item, t, undefined, language);
    const unknownName = item.type === 'action' ? undefined : resolveHref(item, basePath, templateContext).unknownName;
    if (unknownName !== undefined) {
      // Not `disabled`: the keyboard would skip the row, and its reason with it.
      return (
        <DropdownMenuItem
          key={item.id}
          aria-disabled="true"
          onSelect={(event) => event.preventDefault()}
          className="cursor-not-allowed items-start"
          data-testid={`account-menu-item-${item.id}`}
        >
          <Icon className="me-2 mt-0.5 h-4 w-4 opacity-50" />
          <span className="min-w-0 flex-1">
            <span className="block truncate opacity-50">{label}</span>
            <span className="block text-xs text-muted-foreground">{describeUnknownNavName(unknownName)}</span>
          </span>
        </DropdownMenuItem>
      );
    }
    let open: () => void;
    let leaves = false;
    if (item.type === 'action') {
      open = () => dispatchNavAction(item);
    } else {
      const { href, external, server } = resolveHref(item, basePath, templateContext);
      // A server path leaves the console by a document load, by the url action's rule (objectstack#40204).
      leaves = external || Boolean(server) || ABSOLUTE_HREF.test(href);
      open = external
        ? () => window.open(href, '_blank', 'noopener,noreferrer')
        : leaves
          ? () => confirmUnsavedLeave(() => window.location.assign(href))
          : () => leaveTo(href);
    }
    return (
      <DropdownMenuItem
        key={item.id}
        onClick={open}
        className="cursor-pointer"
        data-testid={`account-menu-item-${item.id}`}
      >
        <Icon className="me-2 h-4 w-4" />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {leaves && <ArrowUpRight className="ms-2 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />}
      </DropdownMenuItem>
    );
  };

  // Hidden apps (App.hidden === true) surface here instead of in the App
  // Switcher; the Account app is the menu itself, so it is not listed. Each
  // links to the app's one address (`appAddressSegment`), never its bare
  // package id, which would open the package's first app instead.
  const hiddenApps = ((metadataApps ?? []) as ServedApp[]).filter(
    (a) => a.active !== false && a.hidden === true && a.name !== 'account',
  );
  const hasOrganizationSection = sections.organization.length > 0 || showsSwitcher;

  const avatar = (size: 'sm' | 'md') => (
    <Avatar className={cn(size === 'sm' ? 'h-7 w-7' : 'h-8 w-8', 'rounded-full shrink-0')}>
      <AvatarImage src={user?.image} alt={user?.name ?? t('user.unnamed', { defaultValue: 'User' })} />
      <AvatarFallback className="rounded-full bg-primary text-primary-foreground text-xs">
        {getUserInitials(user)}
      </AvatarFallback>
    </Avatar>
  );

  const menu = (
    <DropdownMenu onOpenChange={(open) => open && reach()}>
      <DropdownMenuTrigger asChild onPointerEnter={reach} onFocus={reach}>
        {trigger === 'avatar' ? (
          <Button
            ref={triggerRef}
            variant="ghost"
            size="icon"
            className="h-8 w-8 max-md:size-11 shrink-0 rounded-full"
            aria-label={accountLabel}
          >
            {avatar('sm')}
          </Button>
        ) : (
          <SidebarMenuButton
            ref={triggerRef}
            size="lg"
            aria-label={accountLabel}
            data-testid="sidebar-account-menu"
            className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
          >
            {avatar('md')}
            <span className="grid min-w-0 flex-1 text-start leading-tight">
              <span className="truncate text-sm font-medium">{user?.name ?? t('user.unnamed', { defaultValue: 'User' })}</span>
              {walledOrganization && (
                <span className="truncate text-xs text-muted-foreground" data-testid="sidebar-account-organization">
                  {walledOrganization}
                </span>
              )}
            </span>
            <ChevronsUpDown className="ms-auto size-4 shrink-0 text-muted-foreground" aria-hidden />
          </SidebarMenuButton>
        )}
      </DropdownMenuTrigger>
      {/*
       * 44 px rows below `md`, as the app switcher's menu (objectstack#29075).
       * Below `md` the menu is also no wider than the screen less a 1 rem
       * gutter each side: it sizes to its longest line, so an unbounded line
       * (a long label or organization name) would widen it past a phone
       * screen. Capped, long lines wrap and keep their full text.
       */}
      <DropdownMenuContent
        align={trigger === 'avatar' ? 'end' : 'start'}
        side={trigger === 'avatar' ? 'bottom' : 'top'}
        className="min-w-64 rounded-lg max-md:max-w-[calc(100vw-2rem)] max-md:[&_[role=menuitem]]:min-h-11"
        sideOffset={4}
      >
        {/* User identity */}
        <DropdownMenuLabel className="p-0 font-normal">
          <div className="flex items-center gap-2 px-2 py-2">
            <Avatar className="h-8 w-8 rounded-lg">
              <AvatarImage src={user?.image} alt={user?.name ?? t('user.unnamed', { defaultValue: 'User' })} />
              <AvatarFallback className="rounded-lg bg-primary text-primary-foreground">
                {getUserInitials(user)}
              </AvatarFallback>
            </Avatar>
            <div className="grid flex-1 text-start text-sm leading-tight">
              <span className="truncate font-medium">{user?.name ?? t('user.unnamed', { defaultValue: 'User' })}</span>
              <span className="truncate text-xs text-muted-foreground">{user?.email ?? ''}</span>
            </div>
          </div>
        </DropdownMenuLabel>

        {/* Organization: on a walled posture the active one's name, the declared rows, the built-in switcher. */}
        {hasOrganizationSection && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup data-testid="account-menu-organization">
              {walledOrganization && (
                <DropdownMenuLabel
                  className="truncate px-2 py-1 text-xs font-normal text-muted-foreground"
                  data-testid="account-menu-current-organization"
                >
                  {walledOrganization}
                </DropdownMenuLabel>
              )}
              {sections.organization.map(navRow)}
              {showsSwitcher && <WorkspaceSwitcherMenu isGroupPosture={orgPosture.tenancyPosture === 'group'} />}
            </DropdownMenuGroup>
          </>
        )}

        {/* Account: the declared rows, Connect an AI Assistant, Language, the host's entries, the hidden apps. */}
        <DropdownMenuSeparator />
        <DropdownMenuGroup data-testid="account-menu-account">
          {sections.account.map(navRow)}
          {sections.assistant.map(navRow)}
          {/* Icon and label only: the current language shows in the dialog. */}
          <DropdownMenuItem
            onClick={() => setLanguageOpen(true)}
            className="cursor-pointer"
            data-testid="account-menu-language"
          >
            <Globe className="me-2 h-4 w-4" />
            <span className="min-w-0 flex-1 truncate">{t('user.language', { defaultValue: 'Language' })}</span>
          </DropdownMenuItem>
          {hostEntries?.()}
          {hiddenApps.map((app) => {
            const AppIcon = getIcon(app.icon);
            return (
              <DropdownMenuItem
                key={`hidden_app_${app.name}`}
                onClick={() => leaveTo(`/apps/${appAddressSegment(metadataApps, app)}`)}
                className="cursor-pointer"
              >
                <AppIcon className="me-2 h-4 w-4" />
                {appLabel(app)}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>

        {/* Administration: the declared rows (Setup). */}
        {sections.admin.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup data-testid="account-menu-admin">{sections.admin.map(navRow)}</DropdownMenuGroup>
          </>
        )}

        {isAuthEnabled && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => confirmUnsavedLeave(() => signOut())}>
              <LogOut className="me-2 h-4 w-4" />
              {t('user.logout', { defaultValue: 'Log out' })}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const languageDialog = (
    <LanguageDialog open={languageOpen} onOpenChange={setLanguageOpen} returnFocusTo={triggerRef} />
  );
  if (trigger === 'avatar') {
    return (
      <>
        {menu}
        {languageDialog}
      </>
    );
  }
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        {menu}
        {languageDialog}
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
