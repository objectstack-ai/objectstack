---
'@objectstack/metadata': minor
'@objectstack/objectql': minor
'@objectstack/spec': minor
'@objectstack/runtime': patch
'@object-ui/app-shell': minor
---

fix(views): a list an app adds to another package's object no longer becomes that object's default list

Clause-②: yes (widening)
Metadata-protocol: semantic

A view container with only `listViews`, on an object of another package (for example `sys_approval_request`), used to make its first list the default list of the object for everybody once the app was loaded from source or from its artifact. It now adds its lists and names no default, and the Console opens the object on its own first list, with the added lists after it in the view switcher. An object that has no list of its own opens on the first added list, as before.

A list that an administrator shares on an object with lists of its own, without making it the default, now comes after them in the switcher too; it used to come first and open.

Unchanged: a container that writes `list` names the default list wherever its object lives, and a container on an object of its own package with no `list` still makes its first `listViews` entry the default.

If your app relied on its list being the default of another package's object, write that list as `list` in the app's source (a container saved in a running environment never names the default of an object that another package ships):

```ts
// before: the first of `listViews` became the default
defineView({ object: 'sys_approval_request', listViews: { closed: { /* … */ } } })
// now: say so
defineView({ object: 'sys_approval_request', list: { name: 'closed', /* … */ } })
```

`@objectstack/metadata/view-container` also exports `expandPackagedViewContainer` and `packageBodyDeclaresObject`, the one rule every source loader uses. `partitionAssembledViewArtifacts` in `@objectstack/spec` takes the importing side's expansion as an optional second argument, and the package export passes that rule, so an exported package does not carry an added list twice.
