---
'@objectstack/metadata-protocol': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(console): the agent skill picker counts a built-in skill hidden behind a package's skill of the same name, as the publish door does

Clause-②: yes
Metadata-protocol: none

When a package holds its own skill under a built-in skill's name, the served skill list shows only the package's. Studio's agent skill picker read only that list, so it disagreed with the publish door, which reads the built-in skills directly:

- **A dependency of the agent's app holds the name.** The picker offered the dependency's skill, and the door then refused the agent for two holders. The picker now flags the name as shared by several skills and no longer offers it.
- **Only a package the app does not depend on holds it.** The picker did not offer the name. On an agent that already named it, the picker said the skill is not available to the app and advised adding a dependency, which would make every run fail. The picker now offers the built-in skill, which the door admits.

`GET /meta/skill?package=_platform` now lists the platform's own skills as the publish door reads them (from the registry and the metadata store), including each one the served list hides. It is the skill list door: the same callers may read it, and `instructions` is withheld from the same callers. Before, it answered an empty list, because no package can have that id. The list without `?package=`, and a list scoped to a package, answer what they answered before. If the picker cannot read the built-in skills, or the server predates this list, it judges by the served list alone, as before.

The picker's hint for a name several skills share now says that the built-in skills are within the agent's reach too, in English and Chinese. Nothing to migrate.
