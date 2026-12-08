---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the workbench start wizard installs a scenario app with sample data in one click

Clause-②: no
Metadata-protocol: none

Who sees it: administrators who may add apps, on the workbench home of a hosted environment.

- **New:** on an environment with no product app, the workbench's 「Add app」 slot is now the start wizard, 「What do you want to do first?」. It lists the scenario apps the platform flags for it (`GET /api/v1/marketplace/start-scenarios`, through the environment's marketplace proxy): each card shows the app's one line, how many objects it adds, its languages (and says so when it does not ship yours) and that it includes sample data. One click installs it as the environment's own copy with its sample data, through the same install door the package page uses, and opens the copy's app. A refused install says why and links the app's marketplace listing.
- With no scenario to offer (an empty list, a failed read, or a runtime that installs locally) the wizard shows the 「Add app」 entries alone, never an empty list. It links Setup's home for the organization's first-run checklist instead of listing it again.
- Once the environment has a product app, or the administrator closes it, the wizard is one collapsed row that opens it again; with an app installed it can also be hidden for good. The choice is kept per person in this browser.
- Members still read the Dock's line that no app has been set up for them; an administrator without the "Manage Metadata" permission still reads why there is no door.
