---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@objectstack/metadata-protocol': minor
'@objectstack/cli': minor
---

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

**BREAKING**: a view container that names its object only inside its `listViews` now belongs to that object, so it can no longer sit beside the object's own container.

A `views:` container with no top-level `object`, no `list` and no `name` used to be accepted by `os validate` and then dropped when the server started, with every view in it, and a menu entry naming one of them opened the unfiltered list. When every `listViews` entry reads the same object (`data: { provider: 'object', object: 'task' }`), the container now binds to that object: its views are served as `task.KEY`, and the menu entry opens the list you wrote. A container that already bound to an object binds to the same one.

A container that still binds to nothing (its `listViews` read different objects, or one of them names none) gets a warning, `view-container-unbound`, from `os validate`, `os build` and `os lint`. It names the entry, its views and the fix. The server log says the same instead of `Skipping view without a derivable name`.

Two stacks that used to load are now refused, because the container counts:

- **The object already has a container.** `defineStack`, `os validate` and `os build` stop with `View container 'task' is declared twice in views: stack.views[0] and stack.views[1]`. FROM `views: [{ object: 'task', list }, { listViews: { mine } }]` TO `views: [{ object: 'task', list, listViews: { mine } }]`.
- **A menu entry names a view the container does not have.** `os validate`, `os build` and `os lint` report `view-ref-nav-view-missing` with the names the object does have. Correct `viewName`, or remove it to open the default list.

<!-- adr-0087: not-required (already-registered stack-collection-duplicate-entry-refused) that entry registers two `views` containers that bind one object as refused; this change adds one way a container binds, and edits the entry's replacement text to name it -->
