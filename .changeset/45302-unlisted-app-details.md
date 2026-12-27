---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(ui): Details of an installed app the marketplace does not list shows the app instead of a load failure

Clause-②: yes (widening)
Metadata-protocol: none

- Details on an app installed from a file opened a page that only said it could not be loaded. The page now shows what the system knows of the app: its name, description and version, whether it is disabled, or that it was not loaded and why. Uninstall and the sample data actions are there, and nothing offers an update.
- A package that is neither installed nor in the marketplace still reads as not found, now in the reader's language.
- When the marketplace fails for another reason, the page keeps that failure and shows the installed app beside it.
- On a system with no marketplace, the same page names an installed app by its own name instead of its id.
- After an uninstall from that page, the console no longer offers to clear the app's sample data, which needs the app installed.
