---
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/data-objectstack': patch
'@object-ui/fields': patch
'@object-ui/i18n': patch
'@object-ui/types': patch
---

fix(ui): Setup says, before a grant is saved, that a holder of Manage Metadata counts as an administrator

Clause-②: yes (widening)
Metadata-protocol: none

A holder of `manage_metadata` can change what every permission set and position grants, so give it only to people you would make administrators. No permission behaves differently. The product and the docs now say so:

- **The capability's description** ends with that sentence, in every language Setup ships.
- **Setup shows a short notice before the save** when an administrator turns the capability on in a permission set, or gives a person or a position a set that carries it: the permission set page, the position pages, personal exceptions, and every form that picks a permission set or a position by name (a user's page, Create User, an identity provider's group mapping). It informs. The save stays enabled and nothing new has to be confirmed.
- **The docs** state the rule once, under *Who may build apps is an administrator* on the permission sets page, and the pages that called the holder a builder or a Studio user link to it.

New public surface, all optional:

- `DataSource.listCapabilityCarriers(capability)` in `@object-ui/types`: the permission sets that grant a capability and the positions that grant one of those sets, as they are in force. `ObjectStackAdapter` implements it. A data source without it shows no notice in the pickers.
- `AdministratorCapabilityNotice`, `ADMINISTRATOR_CAPABILITY` and `carriesAdministratorCapability` in `@object-ui/fields`.
