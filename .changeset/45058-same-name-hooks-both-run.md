---
"@objectstack/objectql": patch
---

fix(objectql): object hooks of one name in two packages both run

Clause-②: no
Metadata-protocol: none

An object hook saved in one package now runs beside another package's hook of the same name. Each runs on the objects it names, once per write, also after a restart and after an edit. Deleting one, or uninstalling its package, stops only that one.

Before, only one of them ran, and nothing said so:

- Beside a hook that another package ships, a saved hook of that name never ran.
- Of two saved hooks of one name, only the one read last ran.

**Check on upgrade.** A saved hook that did not run for this reason starts to run. List the hooks with `GET /api/v1/meta/hook` and look for a name that two packages hold, for example a package and its duplicate: a duplicated package's hook usually keeps its name. If you do not want one, delete it: `DELETE /api/v1/meta/hook/NAME?package=PACKAGE`.

The list leaves out the hooks of a package that is switched off. Such a hook does not run while its package is off (#45495), and starts to run when the package is switched on. `GET /api/v1/packages` shows which packages are off; switch one on to see its hooks.

**Order on one object.** `priority` decides, lower first, whichever package holds the hook. Between a saved hook and a hook of an installed package at the same priority the order is not fixed, and it was not before: it can change with a restart. Set `priority` where the order matters.

**A hook stored with no package** (from an earlier version; a save now needs a package) runs only while no package holds a hook of that name. This is what `GET /api/v1/meta/hook/NAME` serves. Before, the one read last ran.

Unchanged: a stored row that changes the hook its own package ships is not run, and the shipped hook runs. The same holds for a row of that package's customization package, of a package in the same namespace, and of a package that declares no namespace.
