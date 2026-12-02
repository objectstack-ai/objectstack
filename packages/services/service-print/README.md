# @objectstack/service-print

Prints a record's print page to a PDF in headless Chromium, as the requesting
user, and hands the PDF back as a download. A print stores nothing: no file
and no attachment on the record. Keeping a PDF on the record is a separate,
explicit act (an upload, or an action of the app's own).

```ts
import { PrintServicePlugin } from '@objectstack/service-print';

plugins: [new PrintServicePlugin()];
```

| Setting | Option | |
|:---|:---|:---|
| `OS_PRINT_CHROMIUM_PATH` | `chromiumPath` | A local Chromium executable (local placement) |
| `OS_PRINT_BROWSER_ENDPOINT` | `browserEndpoint` | A remote browser's DevTools WebSocket endpoint (remote placement) |
| `OS_PRINT_CONSOLE_URL` | `consoleUrl` | The console's URL as that browser reaches it, `/_console` included |

Configure one placement. The plugin probes the engine at startup and reports an
absent, misconfigured or unreachable one once, with the setting to fix.

```ts
const print = kernel.getService<IPrintService>('print');
const { pdf, filename } = await print.printRecordToPdf({ app, object, recordId, page }, context);
```

A print asks one permission: the caller must be able to read the record.

The plugin also mounts `POST /api/v1/print/records` on the kernel's HTTP server:
the same request as a JSON body, printed as the signed-in caller, answering
`200` with the PDF itself (`Content-Type: application/pdf`,
`Content-Disposition: attachment`), which a browser saves as a download. A
refusal is the usual JSON error envelope.

Documentation: [Print Pages](https://objectstack.ai/docs/ui/print-pages).
