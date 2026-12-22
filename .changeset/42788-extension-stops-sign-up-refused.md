---
'@objectstack/metadata-protocol': minor
'@objectstack/cli': minor
'@objectstack/cloud-connection': minor
'@objectstack/spec': patch
---

feat(cli, cloud-connection)!: an object extension that would stop people from signing up is refused at `os validate`, `os build` and install

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: registered object-extension-stops-sign-up-refused -->

**BREAKING** accept-set narrowing of `os validate`, `os build` and the package install door (`POST /api/v1/marketplace/install-local`), for `objectExtensions` of the objects the sign-in library writes (`managedBy: 'better-auth'`: `sys_user`, `sys_account`, `sys_session`, `sys_member` and the rest). The library writes its own columns only. An app whose added field or index those writes cannot satisfy validated, installed and booted clean, and then nobody could sign up or be created. It is now refused, with the field or index, what it stops and the fix. The install door answers `422 VALIDATION_ERROR`, every finding in `details.refusals`, and writes nothing.

Refused, with what to write instead:

- `required: true` or `storage.notNull: true` with no default, an empty default or `defaultValue: 'current_user'` → add a default that is not empty, or drop the setting;
- `requiredWhen` that is true for a new person, with no default → add a default, or change the condition;
- a default the field's own rules refuse, such as one below `min` → a default inside the bounds;
- `unique: true` with a fixed default, or a unique index whose fields hold the same value for every new person → drop the default, or add a field that differs per person, such as `email`.

**An app that works today can be refused.** If a `beforeInsert` hook that your code registers (`onEnable`, a plugin) fills the field, people sign up today, but no declaration shows that hook, so these doors refuse the field. Change one line: give the field a default. The hook still overwrites it.

```ts
// before
employee_code: { type: 'text', label: 'Employee code', required: true }
// after
employee_code: { type: 'text', label: 'Employee code', required: true, defaultValue: 'unset' }
```

A warning, not a refusal: the same missing value where the package itself declares a `beforeInsert` hook on that object, and a condition or default that only a running server can evaluate.

Unchanged: what the server does at boot, an app that is already installed, and every extension of any other object. `@objectstack/metadata-protocol` exports the judge as `judgeExtensionSignUp`.
