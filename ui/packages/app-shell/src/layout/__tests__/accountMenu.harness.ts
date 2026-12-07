/**
 * The Account app as the server serves it to the account menu's tests: its
 * `grp_account_menu` (the declaration `@objectstack/platform-objects` ships,
 * whose reserved ids its own `account-menu-group.test.ts` pins) and the
 * Connect an AI Assistant row `@objectstack/mcp` contributes into
 * `grp_account_ai_assistant` (objectstack#39901).
 */

/** A served navigation entry, as the fixture spells it. */
export interface NavFixture {
  id: string;
  type: string;
  label?: string;
  children?: NavFixture[];
  [key: string]: unknown;
}

/** The served Account app; `organization` / `menu` append contributed rows to those groups. */
export function servedAccountApp(
  extra: { organization?: NavFixture[]; menu?: NavFixture[]; assistant?: boolean } = {},
): { name: string; label: string; hidden: boolean; active: boolean; navigation: NavFixture[] } {
  const multiOrgOnly = 'features.multiOrgEnabled != false && features.cloudManaged != true && features.hostOrganizationMenu != true';
  return {
    name: 'account',
    label: 'Account',
    hidden: true,
    active: true,
    navigation: [
      { id: 'nav_account_profile', type: 'component', label: 'Profile', componentRef: 'account:profile_card' },
      {
        id: 'grp_account_ai_assistant',
        type: 'group',
        label: 'AI Assistant',
        children:
          extra.assistant === false
            ? []
            : [{ id: 'nav_connect_agent', type: 'page', pageName: 'connect_agent', label: 'Connect an AI Assistant', icon: 'bot' }],
      },
      {
        id: 'grp_account_menu',
        type: 'group',
        label: 'Account Menu',
        children: [
          {
            id: 'grp_account_menu_organization',
            type: 'group',
            label: 'Organization',
            children: [
              { id: 'nav_account_menu_organizations', type: 'url', label: 'My Organizations', url: '/organizations?manage=1', icon: 'building-2', visible: multiOrgOnly },
              { id: 'nav_account_menu_create_organization', type: 'url', label: 'Create Organization', url: '/organizations?create=1', icon: 'plus', visible: multiOrgOnly },
              ...(extra.organization ?? []),
            ],
          },
          { id: 'nav_account_menu_settings', type: 'component', label: 'Account Settings', componentRef: 'account:profile_card', icon: 'user' },
          {
            id: 'grp_account_menu_admin',
            type: 'group',
            label: 'Administration',
            children: [
              { id: 'nav_account_menu_setup', type: 'url', label: 'Setup', url: '/apps/setup', icon: 'settings', requiredPermissions: ['setup.access'] },
            ],
          },
          ...(extra.menu ?? []),
        ],
      },
    ],
  };
}

/** The data-testid of a metadata row of the account menu. */
export const menuRow = (id: string) => `account-menu-item-${id}`;
