---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): two concurrent unmanaged installs of one package no longer let the failing one remove the other's base

Clause-②: no
Metadata-protocol: none

`importUnmanagedPackage` judged that its target package id was free before it awaited its remaining checks, and wrote the new base only afterwards. Two unmanaged installs of the same package into one environment at the same moment (two tabs, a double submit) could both pass that judgement and both write the base; when one of them then failed on an item, its rollback uninstalled the target id, removing the base, rows and tables the other install had just answered success for.

The target id is now judged again at the base write and claimed there for that install until it settles, rollback included. The install that loses the race is refused `409 RESOURCE_CONFLICT` (`details.targetPackageId`) with nothing written; install again once the other has finished, or name another `targetPackageId`. A rollback also removes the base only while it is still the one its own install wrote: when another install re-installed the id meanwhile, the base is left in place, the failure says so (`details.rolledBack: false`), and the server logs it at `error`.

The claim is held in-process; nothing changes for a single install.
