---
'@objectstack/spec': minor
'@objectstack/objectql': minor
'@objectstack/metadata-protocol': minor
'@objectstack/cli': minor
---

Clause-②: yes (narrowing)
Metadata-protocol: narrowed

**BREAKING**: a view container that names its object only inside its `listViews` now belongs to that object, so it can no longer sit beside the object's own container, and the object it names has to exist.

A `views:` container with no top-level `object`, no `list.data.object`, no `form.data.object` and no `name` used to be accepted by `os validate` and then dropped when the server started, with every view in it, and a menu entry naming one of them opened the unfiltered list. When every `listViews` entry reads the same object (`data: { provider: 'object', object: 'task' }`), the container now binds to that object: its views are served as `task.KEY`, and the menu entry opens the list you wrote. A container that already bound to an object binds to the same one.

A container that still binds to nothing (its `listViews` read different objects, or one of them names none) gets a warning, `view-container-unbound`, from `os validate`, `os build` and `os lint`. It names the entry, its views and the fix. The server log says the same instead of `Skipping view without a derivable name`.

These stacks passed `os validate` before and are refused now, because the container counts:

- **The object already has a container.** `defineStack`, and with it every command that loads the stack, stops with `View container 'task' is declared twice in views: stack.views[0] and stack.views[1]`. The same holds for two containers that both name `task` only inside their `listViews`. FROM `views: [{ object: 'task', list }, { listViews: { mine } }]` TO `views: [{ object: 'task', list, listViews: { mine } }]`.
- **The `listViews` name an object that does not exist.** `os validate`, `os build` and `os lint` report `object-reference-unknown` when neither the stack nor the platform defines the name, also for a container inside one entry of `packages[]`. The usual cause is a missing namespace prefix, and the message names the prefixed object: FROM `object: 'task'` TO `object: 'my_app_task'`. An object of the platform, such as `sys_approval_request`, passes; an unknown name with a platform prefix is a warning (`object-reference-unregistered-platform`).
- **A menu entry names a view the container does not have.** The three commands report `view-ref-nav-view-missing` with the names the object does have. Correct `viewName`, or remove it to open the default list.
- **A list without `data` in the container names a field the object does not have.** Its columns, filter and sort are checked against the object now, and a wrong field is `list-view-field-unknown`, `sort-field-unknown` or `searchable-field-unknown`. The checks that read the field's type run too, for example a sort on a field that cannot be sorted (`sort-field-unsortable`). Correct the field.
- **An action of `type: 'form'` targets one of its lists.** This was the warning `view-ref-form-target-missing` and is the error `view-ref-form-target-kind`. Point `target` at a form.

`os verify` runs the same rules before it starts the app, so it refuses the last four as well.

With `packages[]`, each package body is also judged by itself, with its own views and the objects of `packages[]`. So the four commands refuse two stacks that are right, as they already do when the container writes `object`. #45158 is the card for it; until it is done:

- **A menu entry opens a list that a sibling package gives the same object**, and its own package gives that object a list too: `view-ref-nav-view-missing`, naming only the lists of the entry's own package. The `viewName` is right, so do not change it. Add `requiresObject` to the entry: FROM `{ type: 'object', objectName: 'pp_order', viewName: 'mine' }` TO `{ type: 'object', objectName: 'pp_order', viewName: 'mine', requiresObject: 'pp_order' }`. The commands then no longer check that entry's `viewName`. Or move the entry into an app of the package that declares the list.
- **A list in a package body reads an object that only the top level declares**: `object-reference-unknown`. The name is right, so do not change it. Move the object into an entry of `packages[]`, or move the container to the `views` of the top level.

A package built by an earlier release is not checked again when the server loads it. If it holds two containers for one object, the second one, which used to be dropped, now takes the object's name from the first, replaces a list of the same key and can add a second default list. The app starts as before, and the server log has one warning for that object: it names the package, the two entries (`views[0]` and `views[1]`) and the lists replaced. Merge the two containers and build the package again.

`os i18n check` and `os i18n extract` now count the labels of these views.

<!-- adr-0087: registered view-container-bound-by-its-list-views -->
