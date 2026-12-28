---
'@objectstack/skills': patch
---

docs(skills): objectstack-platform's Programmatic Bootstrap example registers plugins with `runtime.use()`

Clause-②: no
Metadata-protocol: none

The example in `references/bootstrap.md` told an agent not to call `runtime.use()`, because it did not wait for the kernel. That stopped being true when `start()` began waiting for every plugin handed to `use()`. The example now chains `new Runtime().use(...).use(...).start()` with no `await` on `use()`, and says that `start()` rejects when a plugin is refused. It also says the one case that still needs the kernel's own call: a host that boots with `getKernel().bootstrap()` instead of `start()` registers with `await getKernel().use(plugin)`. The file is the size it was. Nothing an author can write changes.
