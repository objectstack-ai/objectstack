---
"@objectstack/scenarios": patch
---

fix(scenarios): the gallery's screenshot boot sends no `owner_id` on an object the build declares without a record owner

Clause-②: no
Metadata-protocol: none

The gallery exporter's screenshot step seeded the booted app without the set of objects whose `ownership` is not `user`, so a seed row holding a user-handle field was sent with `owner_id` set to the admin. The platform refused that whole row (`Unknown field 'owner_id'`), and a record screenshot of it was skipped. The step now passes the same set the runner's own seed uses: such rows load without `owner_id`, and `seed.unowned` names their object.
