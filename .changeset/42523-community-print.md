---
'@objectstack/spec': minor
'@objectstack/core': minor
'@objectstack/cli': minor
'@objectstack/verify': minor
'@objectstack/service-print': minor
'@objectstack/skills': minor
---

feat(print): every served boot composes the print service, so a print button reaches its door on the official image

Clause-②: yes (widening)
Metadata-protocol: added

`print` is a new platform capability token, on the always-on slate. `os start`, `os dev` and `os serve` now compose `PrintServicePlugin` (`@objectstack/service-print`) for every app, without the app asking; `--preset minimal` composes none. `@objectstack/cli` and `@objectstack/verify` depend on the package, so the official image carries the provider. That brings `playwright-core`, the driver library only: no browser is installed, downloaded or detected anywhere. With no engine configured the library is never loaded; with one configured, the boot probes the engine, so the library loads at start.

- **No engine configured.** The print door is mounted on every boot, so a print answers `503 SERVICE_UNAVAILABLE` instead of the transport's `404 Not found`. The console reads that answer and opens the record's print page for the browser's own print. The `503` sentence for a deployment where no engine was ever configured is new (`print_engine_unconfigured`): "Records cannot be printed to a file: printing is not set up on this deployment. Ask an administrator to set it up." (zh-CN: 「无法将记录打印为文件：此部署尚未设置打印，请联系管理员设置。」). An engine that is set up and not ready keeps the existing sentence. The code and status are the same for both.
- **Boot line.** With no engine configured, `PrintServicePlugin` now logs its remedy once at `info`, not `warn`: every deployment that does not print would otherwise warn on every start. A misconfigured or unreachable engine still warns.
- **An app that lists the plugin itself.** It keeps that one instance, with its options; the boot composes no second. Nothing to change in such an app, and it may drop the entry.
- **Printing to a PDF** still needs the operator's own engine: `OS_PRINT_CHROMIUM_PATH` (a Chromium in the operator's image) or `OS_PRINT_BROWSER_ENDPOINT` (a browser service they run), with `OS_PRINT_CONSOLE_URL`.
- **Skills.** `objectstack-platform`'s `requires:` table lists `print` (always-on, `@objectstack/service-print`) with its engine variables and the browser-print fallback, and `objectstack-project`'s generated platform catalog carries the token.
