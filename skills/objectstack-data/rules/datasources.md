# Datasources & Federation

A **datasource** (`defineDatasource`, a `*.datasource.ts` file) is a
connection to a data store.
`default` is host-reserved (connected from `OS_DATABASE_URL`; declaring one
named `default` is refused). Declare one under its own name only for a
**separate** or **external** store. Share grants count only on
`sys_record_share`'s datasource under a SQL driver; elsewhere a grant or rule
save is refused `SHARING_NOT_ENABLED` (422), and a `sharingRules` reconcile
aborts on it.

## `schemaMode`

- `managed` (default): ObjectStack owns the schema; DDL + migrations allowed.
- `external`: a DB ObjectStack does **not** own; DDL forbidden; boot mismatch **fails**.
- `validate-only`: like `external`, but a mismatch **warns**.

## Federated (external) objects

<!-- os:check -->
```ts
import { ObjectSchema } from '@objectstack/spec/data';

ObjectSchema.create({
  name: 'ext_customer',
  datasource: 'warehouse',
  sharingModel: 'public_read',
  external: {
    remoteName: 'customers',
    // remoteSchema: 'public', // pg/mysql schema
    columnMap: { cust_no: 'id', cust_region: 'region' }, // remoteColumn → localField
  },
  fields: { id: { type: 'text', required: true }, region: { type: 'text' } },
});
```

A record is opened, edited and linked by `id`: map a remote key of another
name to it, declare the field `id`, not `cust_no`, and send the key as `id` on
create, unless the database generates it. Where it does not and the key is no
uuid, declare `id` with `required: true`: without it, a create that sends no key
stores one the platform made up.

- ❌ `field.columnName` exists on no object: a parse error.
- **Walled posture (`OS_TENANCY_POSTURE=isolated`): every external
  object states its organization scope** — its own `organization_id` field (or
  `columnMap` onto it), `tenancy: { enabled: false }` (shared), or
  `systemFields: { tenant: false }`. None ⇒ the boot is refused by name;
  `tenancy.tenantField` is refused there too.

## Auto-connect (no `onEnable`)

A declared datasource connects at boot when it is **external**
(`schemaMode !== 'managed'`), an object's `datasource` names it, it sets
`autoConnect: true`, or a `datasourceMapping` rule routes an object to it.

⚠️ A `datasourceMapping` rule is **routing**: a target that cannot
be connected fails the boot, and a query against a mapped object throws.

A `default: true` rule makes its datasource the primary database. A database
the operator names (`--database`, `--database-url`, `OS_DATABASE_URL`,
`DATABASE_URL`, `TURSO_DATABASE_URL`, `os dev --fresh`) replaces **that rule's
datasource only**, in every command: its objects, platform ones included,
live in the named database, and records already in the datasource are not
moved. An object placed by name (its `datasource`; a `namespace`, `package`
or `objectPattern` rule) stays put; when every object is, the command stops.
To stay on the declared datasource, name its own database (its `config.url`'s)
in the URL (a production `os serve` whose config brings its own plugins is
refused without `OS_DATABASE_URL`): its password still comes from
`OS_DATASOURCE_<NAME>_PASSWORD`, not the URL. Or name no database: unset a
host's `DATABASE_URL`.

## Credentials

Never inline a password. A code-declared datasource reads one at connect from
`OS_DATASOURCE_<NAME>_PASSWORD` (`NAME` = the name upper-cased) while the host
switch `OS_DATASOURCE_ENV_CREDENTIALS` is `on` (`os serve`/`start`/`dev` default
it on; a library composition is off). Operator caution: an installed package
may declare a datasource of any free name and so read that variable.
`external` may instead name **one** channel, which wins and never falls back
to the variable:

- **`credentialsRef`** — a secret-store handle, resolved at connect, before the
  driver is built.
- **`connector`** — an API-backed datasource (a plugin driver such as
  `@objectstack/driver-odata`) borrows the credential of a `connectors` instance
  with a `provider` and an `auth` other than `none`:
  `schemaMode: 'external', external: { connector: 'erp_api' }`. Refused beside
  `credentialsRef`, on a built-in driver, on a `managed` datasource, and naming
  an undeclared instance.

A missing store, handle, instance or automation service leaves the datasource
**unconnected with a clear error**; an unset connector credential answers `503`.

## Writes

To write, set `datasource.external.allowWrites: true` **and** the object's `external.writable: true`.
