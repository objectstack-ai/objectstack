---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
'@objectstack/mcp': patch
'@objectstack/platform-objects': patch
---

feat(console): Connect an AI Assistant is now pick your assistant, three steps, and a Connected panel where each assistant and API key is revoked in place

Clause-②: no
Metadata-protocol: none

Who sees it: everyone who opens Account → Connect an AI Assistant.

- **Before:** one long page: what an assistant can do, the address, a tab per assistant, a collapsed "Advanced: scripts and CI" section for API keys, then the list of what can act as you at the very bottom. "Acts as you" was said three times.
- **Now:** "Which AI assistant do you use?" offers six tiles (remembered on this browser). Three steps follow for the chosen one: copy the address, add it in the assistant, try a request. For Claude a switch picks claude.ai / Desktop or Claude Code; when this system is not at a public HTTPS address, Claude opens on Claude Code, the web way is struck through and the reason is shown in step 2. The Connected panel beside the steps counts and lists the AI assistants and the API keys that still work; Revoke asks in the row itself and takes effect at once. New API key sits at the bottom of the panel: the key must be named, is shown once with a copy button, and the request-header spellings wait behind one button. On a phone the panel moves under the steps and a bar on top says how many are connected. When connecting assistants is turned off, the panel still shows, so earlier access can still be revoked.
- The page's subtitle is now one line on what connecting does; that each assistant acts as you is said once, under the Connected title, in all eleven languages.
- An administrator's view of a person's AI assistants (the user record page) revokes in the row the same way.
