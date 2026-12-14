---
'@objectstack/plugin-approvals': patch
---

fix(plugin-approvals): the "no public base URL" warning comes with the first approval e-mail, not at every boot of a stack that sends none

Clause-②: no
Metadata-protocol: none

With no public address configured (none of `OS_AUTH_URL`, `OS_BASE_URL`, or the plugin's `publicBaseUrl` option), every boot warned that approval e-mails would carry a relative link, including every new project's `pnpm run dev` and `pnpm test`, which open no approval request and send no approval e-mail. That warning now comes once, when the first approval e-mail with a relative link is sent. An address that is set but is not an absolute `http(s)` URL is still warned of at boot, naming the variable. Links are built exactly as before.
