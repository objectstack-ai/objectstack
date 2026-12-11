---
'@objectstack/core': patch
'@objectstack/service-messaging': patch
'@objectstack/plugin-approvals': patch
---

fix: the approval Slack DM and the approval e-mail link the request under one deployment-level public origin

Clause-②: yes (widening)
Metadata-protocol: none

A host that set only plugin-approvals' `publicBaseUrl` option got an absolute link in the approval e-mail and a Slack DM with no link at all: the e-mail read the option, the DM read only `OS_AUTH_URL` / `BETTER_AUTH_URL` / `OS_BASE_URL`. With both set to different addresses the two messages pointed at different hosts. And where both read the same environment variable they wrote that address differently: the e-mail kept the value as typed (host case, a default port), the DM normalised it. Both now read one origin, normalised once.

- `@objectstack/core`: new public exports for the deployment's public origin (`packages/core/src/public-origin.ts`). `publicOriginService(ctx)` answers the kernel's resolver on the `public-origin` service slot, creating it on first ask. A plugin that owns a setting naming the deployment's address calls `register(registrant, origin)` in its `init()`; whoever builds a link that leaves the Console calls `resolve()` when it builds it. The answer is the registered origin, else `OS_AUTH_URL`, legacy `BETTER_AUTH_URL`, then `OS_BASE_URL`, normalised once (`normalizePublicOrigin`: scheme and host lower-cased; default port, credentials, query and fragment dropped; sub-path kept; no trailing slash), and never a guessed `localhost`. Also exported: `createPublicOriginService`, `resolveEnvPublicOrigin`, `PublicOriginRegistrationError`, `PUBLIC_ORIGIN_SERVICE`, `PUBLIC_ORIGIN_ENV_NAMES` and the types.
- A deployment has one public origin. `register` throws `PublicOriginRegistrationError` when a second registrant names a different origin (`reason: 'conflict'`, naming both), when the value is not an absolute `http(s)` URL (`'invalid'`), or when it arrives after the origin was already read and would change that answer (`'late'`). Thrown from a plugin's `init()` it fails the boot. Registering the same origin again, in any spelling, is accepted.
- `@objectstack/service-messaging`: `MessagingServicePlugin` mounts the Slack channel with the resolver as its origin, asked on every delivery. A DM's link therefore follows a registered origin, and is absolute where only a registered origin exists. `deploymentOrigin` stays exported and answers what it answered before (the environment's address alone), now through core's chain; a host that mounts `mountSlackChannel` itself and passes no `getPublicOrigin` is unchanged.
- `@objectstack/plugin-approvals`: the `publicBaseUrl` option is registered as the deployment's public origin in `init()`, and the plugin builds its e-mail and action links under the resolver's answer from `start()` on.

What an existing deployment can notice:

- `publicBaseUrl` set, no address in the environment: the Slack DM now carries the link the e-mail carries. Before, it carried the title only.
- `publicBaseUrl` set beside a different `OS_AUTH_URL` / `OS_BASE_URL`: the DM link moves from the environment's address to the option's, the one the e-mail already used.
- The origin in approval e-mail links is now normalised: `https://App.Example.com:443/` is written `https://app.example.com`, and a query string or fragment on the configured value is dropped. A value already written as a plain origin, with or without a sub-path, is unchanged.
- A `publicBaseUrl` that is not an absolute `http(s)` URL used to force relative links even when the environment named an address. It now registers nothing, the plugin warns once at start, and the links fall back to the environment's address, or stay relative when there is none. The warning no longer repeats the rejected value.

Nothing to migrate. Folding plugin-email's and the auth service's own origin chains into the resolver is a separate change.
