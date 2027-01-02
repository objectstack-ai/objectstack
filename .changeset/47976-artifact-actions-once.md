---
'@objectstack/cli': patch
'@objectstack/metadata': patch
'@objectstack/objectql': patch
---

feat(cli): `os package install FILE` sends each action once, and `os build` writes the artifact without indentation

Clause-②: no
Metadata-protocol: none
Skills-docs: none — no published skill describes the layout of the artifact file

An action with an `objectName` stands twice in `dist/objectstack.json`, with its whole handler: in the top-level `actions` and in its object's `actions`. `os package install FILE` now sends it once to a server of 19.1.0 or newer, which puts it on its object. An older server still gets the file as before; the command reads the version from `GET /api/v1/discovery`, and a pre-release or an unreadable version counts as older. For HotERP, with 215 actions, the body goes from 21.3 MB to 14.6 MB. The file loses its indentation, which takes it from 25.6 MB to 21.3 MB, and keeps both copies.

- An object is sent with its own `actions` when a server would not put back the same list: when it declares an action of its own, or when another action of the artifact has the same name.
- A dry run and an upgrade find no difference between an app installed from one shape and a file in the other.
- `os package publish` still sends the artifact as it is built.
- The general request limit of a server is unchanged, 10 MiB by default. A package install is read under a limit of its own, 32 MiB.
- **On a 19.1 server**, a button that an administrator customized moves behind the buttons of equal `order` at the next install. It works as before, and a declared `order` still decides. From this version on the server keeps its place.
- When an older server refuses the file for its size, the command names the upgrade.
- A server that boots from an artifact whose objects lack their bound actions now lists the actions on the objects in the metadata service too, not only in what it serves.
