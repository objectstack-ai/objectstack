---
'@objectstack/cli': minor
'@objectstack/metadata': patch
'@objectstack/objectql': patch
---

feat(cli): `os package install FILE` sends each action once, and `os build` writes the artifact without indentation

Clause-②: no
Metadata-protocol: none
Skills-docs: none — no published skill describes the layout of the artifact file

An action with an `objectName` stands twice in `dist/objectstack.json`, with its whole handler: in the top-level `actions` and in its object's `actions`. `os package install FILE` now sends it once, and the server puts it on its object, as released 19.0 and 19.1 servers do. For HotERP, with 215 actions, the body goes from 21.3 MB to 14.6 MB. The file loses its indentation, which takes it from 25.6 MB to 21.3 MB, and keeps both copies.

- An object is sent with its own `actions` when a server would not put back the same list: when it declares an action of its own, or when another action of the artifact has the same name.
- A dry run and an upgrade find no difference between an app installed from one shape and a file in the other.
- `os package publish` still sends the artifact as it is built.
- The general request limit of a server is unchanged: a body over 10 MiB still needs `OS_HTTP_MAX_BODY_BYTES`.
- **On a 19.1 server**, a button that an administrator customized moves behind the buttons of equal `order` at the next install. It works as before, and a declared `order` still decides. From this version on the server keeps its place.
- **On a 19.0 server**, the customized button is now shown on the object, which 19.0 did not do before. When the customization is removed, the button keeps the customized text until the server restarts.
- A server that boots from an artifact whose objects lack their bound actions now lists the actions on the objects in the metadata service too, not only in what it serves.
