# @objectstack/service-print

Prints a record's print page to a PDF in headless Chromium, as the requesting
user, and hands the PDF back as a download. A print stores nothing: no file
and no attachment on the record. Keeping a PDF on the record is a separate,
explicit act (an upload, or an action of the app's own).

`os start`, `os dev` and `os serve` compose this plugin on every boot, through
the always-on `print` capability. List it yourself only on a `--preset minimal`
boot or a kernel you compose by hand:

```ts
import { PrintServicePlugin } from '@objectstack/service-print';

plugins: [new PrintServicePlugin()];
```

| Setting | Option | |
|:---|:---|:---|
| `OS_PRINT_CHROMIUM_PATH` | `chromiumPath` | A local Chromium executable (local placement) |
| `OS_PRINT_BROWSER_ENDPOINT` | `browserEndpoint` | A remote browser's DevTools WebSocket endpoint (remote placement) |
| `OS_PRINT_BROWSER_TOKEN` | `browserToken` | A token the remote browser authenticates the connection by, sent as `Authorization: Bearer` on every connection (remote placement only; the token itself, no `Bearer ` prefix) |
| `OS_PRINT_CONSOLE_URL` | `consoleUrl` | The console's URL as that browser reaches it, `/_console` included |

Configure one placement. The plugin probes the engine at startup and reports an
absent, misconfigured or unreachable one once, with the setting to fix. A token
with no remote endpoint, or beside a local executable, is misconfigured. The
endpoint is logged by its scheme and host only; the token is never logged.

A host that boots many kernels against one remote browser passes
`probeAtStart: false`: a boot then opens no browser, `status()` reads `unprobed`,
and the first print opens it. It has no environment variable.

The requesting user's session cookie, and the token, travel in the DevTools
connection: use `wss://` for a remote browser, with `ws://` in two cases only —
a browser on loopback, or one on a private container network this host shares
with it (a compose network, a cluster Service), typically behind a token. Off
that network it stays `wss://`.

```ts
const print = kernel.getService<IPrintService>('print');
const { pdf, filename } = await print.printRecordToPdf({ app, object, recordId, page }, context);
```

A print asks one permission: the caller must be able to read the record.

The page is opened in the caller's language and time zone, so the PDF reads as
the page does on their own screen. The language is the caller's saved one, else
the request's `Accept-Language` when the app lists it, else the organization's.
The time zone is the organization's: the platform saves none per user. A value
the browser refuses is dropped and logged, and the print goes on.

The plugin also mounts `POST /api/v1/print/records` on the kernel's HTTP server:
the same request as a JSON body, printed as the signed-in caller, answering
`200` with the PDF itself (`Content-Type: application/pdf`,
`Content-Disposition: attachment`), which a browser saves as a download. A
refusal is the usual JSON error envelope.

Documentation: [Print Pages](https://objectstack.ai/docs/ui/print-pages).
