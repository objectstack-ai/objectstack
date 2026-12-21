---
'@objectstack/spec': patch
---

fix(spec): the 19.1 title move splits a bare child entry per relationship, and its notice says a written `[{ list, label }, '*']` moves that list's tab first

Clause-②: no
Metadata-protocol: none

Two edges of the conversion `field-title-keys-to-parent` (`os migrate meta --from 18`, stored rows and built artifacts), which moves a relationship field's `relatedListTitle` to the parent's `relatedLists` entry `label`. No key, value or metadata type changes; only what the conversion writes.

- **Two titled relationships from one child, beside a bare child entry.** A bare `child` entry names every relationship that child holds to the parent, so a `label` on it titles all of them. The conversion used to put the first FK's title on the bare entry and drop the second, so both lists showed the first title. It now splits the bare entry in place into one entry per relationship (`child.field`, in field order, which is the order the bare entry drew them), counting the child's relationships across the stack: those its object declares and those an extension of it adds and titles each from its own FK. A FK with no title gets a bare `child.field` entry, so its list keeps the child's plural label. The bare entry's `columns` are copied onto every split entry. A bare entry that already declares its own `label` is not split: that label stands for every list, as before. A relationship the parent already names by its own entry keeps that entry.
- **A parent with no `relatedLists`.** The conversion writes `[{ list, label }, '*']`. A label is carried only by an entry that names the list, and a named list draws before `'*'`, so the titled list's tab now stands FIRST; every other list keeps its automatic order after it. The automatic position is not expressible here, so the order changes. The changeset of #41414 said every other list keeps its place, which is true of the others but not of the titled one. The conversion's notice now says the tab moves first and how to keep another order: name the lists that should come before it, ahead of the titled entry. A parent that declares `relatedLists` with `'*'` keeps its order: the entry goes just before `'*'`.
