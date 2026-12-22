---
'@objectstack/cli': patch
'@objectstack/cloud-connection': patch
---

fix(cli): `os package export` no longer prints an install line for a package an install refuses as it is

Clause-②: yes (widening)
Metadata-protocol: none

`os package export` writes every package as the runtime served it, and its closing lines printed an `os package install` line for each one. A package carrying access adjustments of an installed app (usually a `.custom` pair) was listed like the rest, and installing it in another environment was then refused.

- **The exporter.** Each file is still written exactly as served. A package that carries such adjustments gets no install line. A warning names the file and each key with the permission sets, positions or objects it adjusts:
  - a non-empty `permissionExtensions` or `positionExtensions` is refused by every install;
  - an `objectExtensions` row carrying a `sharingModel` is refused unless the target environment already holds the same value.

  The warning says to remove those keys before installing the file, then make the same adjustments in Setup in the target environment (Permission sets, Positions, Access overview).
- **`@objectstack/cloud-connection`.** Exports `pairCarriedAccessAdjustments(body)`, the pure answer of which adjustments a package body carries. The pair install door's two refusals now read the same answer, so the door and the exporter cannot drift. The refusal text is unchanged.
