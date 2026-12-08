---
'@objectstack/platform-objects': patch
'@object-ui/app-shell': patch
---

feat(account-menu): the account menu draws the Account app's declared group, so a package adds a row through `navigationContributions` and the built-in organization rows yield on a cloud-managed environment

Clause-②: no
Metadata-protocol: none

Who sees it: every signed-in person, in the account menu (the avatar at the foot of the sidebar, and the phone's top bar).

- **Before:** the menu's rows were written into the shell. A package had no way to add one, so a cloud-managed environment's My Organizations still opened the platform's own organizations page.
- **Now:** the Account app declares the group `grp_account_menu`, and the menu draws it through the same member gates the sidebar uses. It has three sections, named by id: `grp_account_menu_organization` (My Organizations and Create Organization, shown on a multi-organization deployment that the cloud does not manage), the group's own rows (Account Settings, then any row a package contributes into `grp_account_menu`), and `grp_account_menu_admin` (Setup, for a member who holds `setup.access`). Connect an AI Assistant stays in `grp_account_ai_assistant` and follows the account rows. The rows follow the agreed order: organizations, Account Settings, Connect an AI Assistant, preferences, Setup, Log out.
- **Adding a row:** contribute it to the `account` app through `navigationContributions`, into `grp_account_menu` (account section) or `grp_account_menu_organization` (organization section). The app's lock blocks edits, not contributions: a package can add rows but cannot remove the platform's rows. Identity, the organization switcher, the hidden apps, preferences and Log out stay in the shell, so no metadata can remove Log out.
- **Cloud-managed:** with `features.cloudManaged` on, neither the built-in organization rows nor the built-in switcher are drawn; the cloud's own row, contributed into `grp_account_menu_organization`, comes first.
- **Profile is renamed Account Settings** in the menu (账户设置 in Simplified Chinese). It still opens the profile card. A row that leaves the console, such as an absolute address, shows an arrow and asks before leaving unsaved edits, as every row does.
- The Account app's own sidebar does not repeat `grp_account_menu`. The menu evaluates its rows' predicates in its own scope of the served `features` and the person, so it shows the same rows on every route, Home included.
