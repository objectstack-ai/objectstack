---
'@object-ui/app-shell': patch
---

fix(studio): a preview test request carries credentials to this server alone

The test request an `api` action's preview sends from Studio now goes out the way the action's click does in the running app: it carries the session credentials only when its target resolves to this server (the page's own origin, or the configured server's), and a request to any other origin carries no Authorization header. Nothing to migrate.
