---
'@objectstack/hono': patch
---

feat(hono): `createHonoApp` takes a host-supplied transport peer reader

Clause-②: yes (widening)
Metadata-protocol: none

`createHonoApp` gains a `transportPeerAddress` option: a function that returns the connecting peer's address for a request. A host on a runtime without a Node socket (Bun, Deno, Cloudflare Workers, Vercel and other edge runtimes) supplies the transport peer here, in code, typically from its runtime's Hono `getConnInfo` helper:

```ts
import { getConnInfo } from 'hono/deno';

const app = createHonoApp({ kernel, transportPeerAddress: (c) => getConnInfo(c).remote.address });
```

Supplied, it is the only source of the peer this app hands the auth service. An answer that is not a non-empty string, or a throw, means "no peer"; a value that is not a function makes `createHonoApp` throw. Unset, the peer is the Node socket, read exactly as before, so a Node host changes nothing. The package README maps each runtime to its helper.
