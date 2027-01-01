---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@object-ui/react': patch
---

fix(console): five small faults of Setup addresses, the workbench home, Recent, the language switch and the error screen

Clause-②: yes
Metadata-protocol: none

- A person the Setup app refuses now gets "You don't have access to this app" on Setup's dashboards, pages, reports and component pages opened by address. They used to get the page in another app's frame. Record addresses under Setup are unchanged.
- With the sidebar collapsed, the workbench home draws the "Expand sidebar" button at the start of the greeting's line. It used to lie over the greeting.
- A page, dashboard or report address that does not exist no longer stays in Recent.
- After a language switch, the approvals, notifications and activity on the workbench home are read again in the new language, and dates follow it. Both used to stay in the old language until a reload. The console now announces record writes (`useMutationInvalidationBridge`) from its shell, `ConnectedShell`, instead of from `AppContent`, so pages outside an app hear them too.
- When a part of a page fails to load, the error screen says so in a sentence, under the new key `errors.partNotLoaded` in all 11 language packs. It used to show the script's address.
