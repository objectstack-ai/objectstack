---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): after an install into a hosted environment, the page says that the app's open addresses are not known yet, and no longer sends you to a server log

Clause-②: yes (widening)
Metadata-protocol: none

A hosted environment answers an install before it runs the new version, so the addresses that anyone can call without signing in are not known at that moment. The app's marketplace page, and the install of a package from your organization's list, said that they "could not be read" and that "the server log gives the reason". Nothing had failed, and no log had a word about it.

Both now say that the app is installed, that these addresses are not known yet and may exist, and that the app's marketplace page lists them once the app is running. If the page has just installed the app and still cannot read the list once the app is running, it shows the sentence about the server log. On a later visit to the app's page, a list that cannot be read now says "not known yet", where it used to say "could not be read": the page cannot tell the two cases apart. A self-hosted server keeps that sentence in every case.

The new text is translated in all eleven languages.
