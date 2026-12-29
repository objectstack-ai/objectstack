---
'@objectstack/runtime': patch
'@objectstack/mcp': patch
'@objectstack/plugin-approvals': patch
'@object-ui/app-shell': patch
'@object-ui/console': patch
---

fix(runtime,mcp,plugin-approvals,console): four places say what the server does

Clause-②: no
Metadata-protocol: none

- MCP `list_actions` marks a packaged action an administrator turned off with `unavailable`: `code: 'ACTION_DISABLED'`, and the `reason` on the action's full row, the refusal `run_action` already answered. The action was listed as if it could run.
- The console's "Saved views for … could not be loaded" warning is taken down when the signed-in console goes away, so after a session ends it no longer covers the sign-in card.
- The shared-record page names the hidden fields in words ("Internal Notes"), as it names every other field with no label, and no longer by machine name.
- A decision refused through an approval link is logged as a warning with the request and the reason. The page says only that nothing was recorded.

The query documentation now says where records with no value land in a sort on each database. No metadata changed. Nothing to migrate.
