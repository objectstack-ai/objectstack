---
'@object-ui/plugin-form': patch
'@object-ui/app-shell': patch
---

fix(plugin-form): a New form asks for the key of an external record that needs one

Clause-②: yes (widening) — the exported `filterSystemFields` takes an optional third argument, the form's mode, and with `create` keeps the `id` an external object requires
Metadata-protocol: none

An external object maps the key of somebody else's table to `id`, and that key can be a value only the person knows, such as an order number. Every form left `id` out, so a record of such a table could not be given its number in the Console.

- A create form now shows `id`, under its own label ("Order No") and as a required field, when the object is external and declares `id` with `required: true`. What the person types is sent. This holds for the dialog, the drawer and the page form.
- An edit cannot change it: there the id addresses the record. A generated edit form does not show it. A form with its own sections shows what they list, so an edit now draws a listed `id` of an external object locked. Before, a person could type a new key there, and the save left it out without a word.
- A form with its own sections asks for the key on a create only when they list `id`.
- Every other object is unchanged. An object the platform stores keeps an id the platform makes, whatever it declares.
- `filterSystemFields` and `applyAutoLayout` follow the same rule. `filterSystemFields` takes the form's mode as an optional third argument, and without it answers as before.
- The sync wizard gives a table's key the field name the server gives that column anywhere else. A key such as `1st_no`, `_key` or `order__no`, or one past 64 characters, was spelled another way. Saved syncs keep their names.
