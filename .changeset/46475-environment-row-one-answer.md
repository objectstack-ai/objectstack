---
'@objectstack/core': patch
'@objectstack/metadata-protocol': patch
'@objectstack/objectql': patch
---

fix(metadata-protocol)!: a permission set saved into a package is refused or lands the same way, whatever another package has stored under the name

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill describes a permission set that the environment holds under no package

**BREAKING** for a save of a new permission set into a package, where the environment has a set of that name that belongs to no package, and exactly one other package has stored a set of the name too. That save landed. It is now refused with `422 NAMESPACE_CONFLICT`, as it always was without the other package's set, and a disabled package makes no difference. Fix: save the set under another name.

The same rule holds where a stored version goes live. A draft of such a set, saved in an earlier release and not yet published, can no longer be published, and a publish of all the drafts of its package stops at it. Fix: save the set under another name and discard the draft. A revert of a package's commit no longer brings such a set back after it was deleted.

- The environment's set no longer stops a package from editing a set that the package has stored already. Before, such an edit was refused as soon as a second package had stored a set of the name.
- No grant reads another set than before. A set that the refused save stored in an earlier release stays, and its package can edit it again.
- The refusal offers to delete the environment's set only where no package has stored the name, because a delete that names no package removes the package's set first. Beside one package's set it now names the environment as well. Both hold for the refusal of a capability too.
- `@objectstack/core` exports the rule: `packagelessRowOwner` and `packagelessRowStandsAgainst`.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or stored row changes; what narrows is one save at the metadata door, and a set already stored is served and edited as before -->
