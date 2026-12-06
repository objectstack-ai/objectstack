---
'@objectstack/spec': minor
'@objectstack/plugin-auth': minor
'@objectstack/platform-objects': minor
'@object-ui/app-shell': minor
'@object-ui/types': minor
'@object-ui/cli': minor
---

feat(plugin-auth): Account → Security lists your authorized AI assistants, and withdrawing one works with MCP switched off

Clause-②: yes
Metadata-protocol: added

Who sees it: every signed-in person, on any deployment, including one whose administrator switched the MCP server off (`OS_MCP_SERVER_ENABLED=false`).

- **Before:** the only place a person could see and withdraw the AI assistants they authorized was the Connect an AI Assistant page, which ships with MCP and leaves with it. With MCP off the grants stayed in place (and came back to life when MCP was switched on again), and `POST /api/v1/auth/authorized-clients/withdraw` (and its admin twin) answered `500`, because the withdraw read the grant through the OAuth provider's adapter models, which only exist while the provider is mounted.
- **Now:** the withdraw doors read and delete the grant rows through the data engine in the provider's own model and column names, so they answer whether or not the provider is mounted; with MCP on they behave exactly as before (the consent and its refresh family go, and the assistant's token is refused on its next call). `@objectstack/plugin-auth` contributes a new **Account → Security → Authorized AI Assistants** page, served whatever the MCP switch says, listing the same grants as the Connect page, each with a Revoke.
- New page component type `auth:authorized-assistants` (the console widget that draws the person's own list). It takes no props: `ComponentPropsMap` declares it with an empty key set, so any authored key is refused, naming the component. It is placed by plugin-auth's own page; nothing else needs to author it. `@object-ui/types` carries its arm, `AuthAuthorizedAssistantsSchema`, with its TypeScript twin, so `objectui validate` and `safeValidateSchema` accept `{ type: 'auth:authorized-assistants' }` and refuse any key in `properties`, `body` and `children`.
- New translation keys in every `@objectstack/platform-objects` locale: `apps.account.navigation.nav_authorized_assistants` and `pages.authorized_assistants` (label and subtitle).
