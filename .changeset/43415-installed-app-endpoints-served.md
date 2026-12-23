---
'@objectstack/metadata': patch
'@objectstack/rest': patch
---

fix(metadata): the endpoints an app declares are served while it is installed and enabled, without a restart

Clause-②: no
Metadata-protocol: none

Who sees it: an administrator who installs apps on a running server, and the author of an app that declares endpoints (`apis:`).

- **An installed app's endpoints now answer.** Before, every one of them answered `404`, after the install and after a restart. Now they are served from the install on, follow an upgrade that adds, drops or moves one, and stop with the uninstall. `GET /api/v1/meta/api` and `GET /api/v1/openapi.json` list them for exactly that time. The caller needs the same sign-in and the same permissions as for any other endpoint. The modules of a server that boots from a configuration with `packages[]` are served too.
- **Not yet: an endpoint that needs no sign-in.** An installed app's endpoint with `authRequired: false` still answers `404` and is not listed, and the server log names it. The app's other endpoints are served. The same endpoint in a package the server boots with is served as before.
- **Disabling a package stops all its endpoints.** Before, an endpoint of a disabled package that reads another package's object went on answering. Every endpoint of a disabled package now answers `404 ENDPOINT_NOT_FOUND`, and enabling the package brings them back.
- **Two packages that declare one method and path.** This can happen only between packages that share a namespace. A package the server booted with keeps the route against an installed app, whatever the endpoints are called. Between two installed apps, or two booted packages, the endpoint whose `name` sorts first keeps it, as before. The server log names the one that is not served: give it another path.
- An installed app's declarations are judged by the same rules as at build. One that fails is left out and named in the server log with its package and the reason; the rest of the app is served.
