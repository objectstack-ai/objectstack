---
'@objectstack/metadata-protocol': patch
---

docs(metadata-protocol): the `packagedBaseRefusal` TSDoc names the removal's topology split

Clause-②: no
Metadata-protocol: none

The declaration comment on `packagedBaseRefusal` said the `/meta` door never removes a packaged base on any topology. It now says what the code does: on an environment kernel a delete naming no package of a packaged base's stored row is refused `403 NOT_OVERRIDABLE` for every sealed type whose overlay does not merge at read, while on a host-config kernel (no environment id) the types that allow neither an overlay nor runtime creation (`job`, `queue`, `sharing_rule`, `assignment_rule`, `agent`, `api`) take the raw-engine path, which removes the stored row. `refusesPackagelessRemoval` is the one copy of that split. Documentation only; no behaviour changes.
