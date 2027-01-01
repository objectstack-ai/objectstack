---
'@objectstack/platform-objects': patch
'@objectstack/plugin-sharing': patch
'@objectstack/plugin-webhooks': patch
'@objectstack/plugin-security': patch
'@objectstack/service-messaging': patch
'@objectstack/service-settings': patch
'@objectstack/cloud-connection': patch
'@objectstack/objectql': patch
'@objectstack/setup': patch
---

feat(setup): Setup's menu puts a company's first-day settings in one group, and logs with logs

Clause-②: yes (widening)
Metadata-protocol: none

- Setup has nine groups instead of ten. Company Settings is second and holds what a company sets once on its first day: Company Information, Branding, Language & Region, the calendars, and the three entries of the former Currency & Units group. Sharing Details, Delivery Log and Notification Events moved to Audit & Data. Calendar subscriptions moved to Integrations & Developer. No page, address or entry name changed, and searching for "Currency & Units", in each language, finds Company Settings.
- The Integrations & Developer group no longer asks for `manage_platform_settings` itself; its entries do. OAuth Applications, Webhooks and HTTP Deliveries had relied on the group and now ask for it on the entry, so the same people see them.
- **Organization administrators see more entries.** Connector Connections, and Slack where the Slack connector is installed, were hidden from them by the group although their own permission allows both. They now appear. Only the menu changes: what a page serves is decided by the server as before.
- **If your package adds an entry to this group**, give the entry its own `requiredPermissions`. Without one, it is now shown to everyone who can open Setup. This also holds for a contribution that still names `group_integrations` or `group_advanced`, which land in this group. To keep the audience you had, add `requiredPermissions: ['manage_platform_settings']` to the item.
- A contribution that names `group_currency_units` lands in Company Settings, with the usual notice to name `group_company`.
