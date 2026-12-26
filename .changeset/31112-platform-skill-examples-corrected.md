---
'@objectstack/skills': patch
---

docs(skills): objectstack-platform's examples are corrected from the source, and three more of them are type-checked

Clause-②: no
Metadata-protocol: none

The fenced TypeScript examples of `objectstack-platform` are what an agent copies when it writes `objectstack.config.ts` or a plugin. Several of them told the agent something the code does not do:

- **`references/bootstrap.md`.** Programmatic Bootstrap registers its plugins with `await kernel.use(...)` on `runtime.getKernel()`: `runtime.use()` does not wait for the kernel's async `use()`, and the example as written failed to start with `Missing critical services: data`. The two stack examples set `sharingModel`, which the security check refuses a custom object without.
- **`references/plugin-hooks.md`.** `loadTranslations` takes the locale first and returns nothing, a caught error is cast for `logger.error`, and the engine hook's argument is typed `HookContext`.
- **`rules/service-registry.md`.** The scoped factory resolves its own dependency and is read with `ctx.getServiceScoped()`: the dependency list is only read for the cycle warning, and a synchronous `getService()` on a scoped or transient service throws. A transient service gets a new instance per `kernel.getServiceAsync()` call.
- **`rules/plugin-lifecycle.md`.** `getService` carries its type argument, so the members used on the next line exist.
- **`references/operations.md`, `references/plugin-development.md`.** The health examples call `getPluginStartupDurations()`, the name the deprecated `getPluginMetrics()` alias points to.

Three more examples now compile against `@objectstack/spec` in the example check: the map-format stack, the `demoStaff` entries and the push configuration. The plugin and service examples import `@objectstack/core`, which that check does not resolve, so they stay unmarked and each file says so once. Each file is the size it was: the corrections are paid for inside the same file by cutting text another section already carries. Nothing an author can write changes.
