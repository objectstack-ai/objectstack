---
'@objectstack/metadata-protocol': minor
'@objectstack/plugin-security': minor
'@objectstack/spec': minor
---

fix(metadata-protocol)!: a position's name has one definition

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered position-second-definition-refused -->

A position's name has one definition per environment: one package holds it, or the environment does (ADR-0150 D7). An assignment carries the name alone.

**BREAKING** for a `position` authored under a name another package or the environment defines:

- Saving it (live or as a draft), publishing it and restoring it through the metadata door are refused `422 NAMESPACE_CONFLICT`, naming the holder, and nothing is written. A package publish and a commit revert list it in their result's `failed` with that code.
- Duplicating a package copies a position whose name carries the source's namespace prefix under the target's. A position the copy cannot rename is listed in the result's `failed`, with the rename that clears it, and the rest is copied.
- A database that stores two definitions of one name is left as it is. One of them is in force, and each boot logs one error that names it, with every holder and the permission sets each one grants. No order between boots is promised, so leave one definition rather than rely on it. An edit of either is refused until one is left.

Migration — FROM: a position under a name another holder defines. TO: a position of its own name. Fix: rename the arriving position (prefix it with your package's namespace) and assign the new name, or delete the other definition first. To change what a position an installed app ships grants, adjust it in Setup. Where the boot reports two definitions, delete the one that is not meant from the package that stores it: the holders of the position are then granted the permission sets of the one left.

Unchanged: the holder edits its own position, moving an item into a package, a position whose `renamedFrom` names an old name, and the refusals of the built-in positions and of a position an installed app ships.
