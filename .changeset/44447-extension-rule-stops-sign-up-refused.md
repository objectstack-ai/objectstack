---
'@objectstack/metadata-protocol': minor
'@objectstack/cli': minor
'@objectstack/cloud-connection': minor
'@objectstack/objectql': patch
'@objectstack/spec': patch
---

feat(cli, cloud-connection)!: a validation rule an object extension adds that would stop every sign-up is refused at `os validate`, `os build` and install

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — `skills/objectstack-data/references/examples-objects.md` already teaches that code adds only optional fields to `sys_user`

<!-- adr-0087: registered object-extension-rule-stops-sign-up-refused -->

**BREAKING** accept-set narrowing of `os validate`, `os build` and the package install door (`POST /api/v1/marketplace/install-local`), for the `validations` of an `objectExtensions` entry on an object the sign-in library writes (`managedBy: 'better-auth'`: `sys_user`, `sys_account`, `sys_session`, `sys_member` and the rest).

The library writes its own columns only, so a rule that asks for a value of an added field refuses every row it creates. These doors judged the fields and indexes of such an extension and not its rules. The package installed, the rule was in force, and the library could create no row of that object: on `sys_user`, nobody could sign up. A restart lifted it on the four objects a sign-up writes (`sys_user`, `sys_account`, `sys_session`, `sys_member`). On any other, such as `sys_organization`, it stays in force until the package is fixed. Such a rule is now refused, with the rule, what it stops and the fix. The install door answers `422 VALIDATION_ERROR`, every finding in `details.refusals`, and writes nothing.

A rule is refused when it runs on an insert with severity `error`, refuses the row the library writes, and reads only what is the same on every new row: fields the package adds, with a fixed default or none.

```ts
// before: refused, nobody could sign up
{ type: 'script', name: 'code_given', message: 'Give the person a code.', condition: 'record.acme_code == null' }
// after: judged only when the person is edited
{ type: 'script', name: 'code_given', message: 'Give the person a code.', condition: 'record.acme_code == null', events: ['update'] }
```

Or give the field a default the rule accepts, or write the rule so that an empty field passes.

A warning, not a refusal: a rule that refuses that row and also reads something that differs between new rows (one of the object's own columns such as `email`, a record a field points to, the signed-in user, the time, a field another package adds), because it may be there to decide who can sign up; and a rule over a field that a `beforeInsert` hook the package declares may fill.

**An app that works today can be refused**, in two cases: only a `beforeInsert` hook that your code registers (`onEnable`, a plugin) satisfies the rule, or only a hook that another package declares does. Your package's declarations show neither hook. Give the field a default the rule accepts. The hook still overwrites it, unless it fills the field only when it is empty.

Unchanged: what the server does at boot, an app that is already installed, and every extension of any other object. In `@objectstack/metadata-protocol`, `judgeExtensionSignUp` takes one more key, `checkRules` (pass `evaluateValidationRules` of `@objectstack/objectql`), and the reading the judge and the boot share is exported as `readsOfExpression`, `readsOfValidationRule` and `extensionDefaultVaries`.
