---
'@object-ui/app-shell': patch
---

fix(studio): the app preview's Open link and its nav route links open the app under the console's base path

Clause-②: no
Metadata-protocol: none

Who sees it: anyone previewing an app in Studio. The preview's **Open** link and each navigation row's route link named the bare router path (`/apps/<app>/…`), so on a console served under `/_console` the new tab left the console and the server answered `404 ENDPOINT_NOT_FOUND`. Both now go through the router, which puts the console's base path in front (`/_console/apps/<app>/`); they still open in a new tab. A navigation row's shown route text is unchanged, and a `url` entry keeps its own address.
