---
'@objectstack/platform-objects': patch
'@objectstack/service-settings': patch
---

Setup's platform-owned entries sit in their new groups, in the new order, under the new names; every old name stays searchable

Clause-②: no
Metadata-protocol: none

Setup's navigation was regrouped into ten groups (#39050). The entries `@objectstack/platform-objects` contributes now name the new group ids directly, so none of them draws the `nav_contribution_group_renamed` notice:

- **Users & Organization:** Company Information (first), Users, Invitations, Teams, Business Units, Organizations, then the active organization's page.
- **Access & Sharing:** Positions and Permissions. **Apps & AI:** Installed Apps, AI Model Service. **Audit & Data:** Recycle Bin, Data Retention, File Storage. **Company Settings:** Language & Region, Working Calendars, Holidays & Workday Swaps. **Currency & Units:** Exchange Rates, Units of Measure, Standard Unit Decimals. **Notifications:** Email Channel, SMS Channel, Delivery Log. **Login & Security:** Sign-in Methods, Access policy, Active Sessions. **Integrations & Developer:** API Keys, OAuth Applications, Public Forms.

Renamed, in every shipped locale: Packages → Installed Apps, Company → Company Information, Localization → Language & Region, Standard Unit Settings → Standard Unit Decimals, Calendar Exceptions → Holidays & Workday Swaps, Mail Delivery → Email Channel, SMS Delivery → SMS Channel, Authentication → Sign-in Methods, AI & Embedder → AI Model Service, Data Lifecycle → Data Retention, Notification Events → Delivery Log, Sessions → Active Sessions. The translated locales also rename four entries other packages contribute: Position Holders, Permission Set Assignment, Record Shares and Queues (their English label changes with each plugin's own entry).

Every renamed entry keeps its former name as a search alias (`keywords`): the source-language name on the entry, each locale's former name on that locale's bundle entry. Business Units carries Department / Organization Structure / Division (部门 / 组织架构 / 事业部), and each group that took a retired group over carries that group's former name.

The settings pages' own titles, and their cards on the settings hub, carry the same new names in every shipped locale (`@objectstack/service-settings`), so a page opens under the name its Setup entry shows: Mail Delivery → Email Channel, Localization → Language & Region, and likewise for Company, Authentication, SMS Delivery, AI & Embedder and Data Lifecycle.

"All Settings" (`nav_settings_hub`) left the navigation: every settings page has its own entry, and the command palette finds them. Its address, `/apps/setup/system/settings`, still opens the settings hub.

No action needed: nothing an app author writes changes. A third-party contribution that still names a retired group id keeps landing in the group that took it over.
