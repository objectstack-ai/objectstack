---
'@objectstack/spec': minor
---

fix(spec): `devPlugins` takes the plugin forms the docs show

Clause-②: yes (widening)
Metadata-protocol: added
Skills-docs: none — no published skill teaches the form of a `devPlugins` entry

- `devPlugins` in `defineStack` takes a plugin instance (`new DevToolsPlugin()`), a plugin object with `init`, and another stack definition, as `plugins` does. All three were refused with "Invalid input" while the plugin page showed them.
- A package name and a package manifest are taken as before. A mistyped key in a manifest is still refused by name.
