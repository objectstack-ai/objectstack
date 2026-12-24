---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(console): a shared view can be saved on a list of a system app, such as Setup › Users

Clause-②: no
Metadata-protocol: none

- **Saving.** On a list of an app the platform ships (Users, Organizations, Teams), an administrator could not save a shared view: the Console refused it and pointed to My views. It is now saved as in any other app. It goes into the organization customization package, which is created on first use, because an app the platform ships has no customization package of its own. A person the server does not let write that package is told the server's reason, and nothing is written.
- **Draft preview bar.** In an app the platform ships, the bar counts, lists and publishes the drafts of the organization customization package. That is every draft of it, a position or a permission set too, because one publish promotes the whole package. The bar of a business app is unchanged.
- **Unchanged.** A report, a dashboard, a page and a shared import mapping made in such an app are still refused, in the same words. So is a change to a view the platform ships.

Nothing to migrate.
