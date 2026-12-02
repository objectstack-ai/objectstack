---
'@objectstack/skills': patch
---

docs(skills): objectstack-i18n teaches that a stack may translate the platform's Setup and Account apps

Clause-②: no
Metadata-protocol: none

`os validate` accepts an `apps.setup` or `apps.account` key in a stack's translation bundle and the runtime applies it over the served app, but the published skill said only that a key naming nothing the metadata declares is refused. An AI author asked to translate Setup's menu either declined or declared an app of its own named `setup`. Text only: no schema, rule or runtime behaviour changes here.

`skills/objectstack-i18n/SKILL.md`:

- The verify line keeps its refusal sentence and scopes it: a key naming nothing the metadata declares is refused, except a platform app's.
- The key map gains one note: `apps.setup` and `apps.account` translate the platform apps a stock runtime serves; `os validate` does not judge the `navigation.{id}` ids under them, because the deployment's plugins supply those items, so the ids are read from the served app.

The file does not grow. The new text is paid for inside it: the title line is shortened, the locale check no longer repeats "not an English `defaultLocale`" after naming the two values to declare, and three worked key paths that restated their own sentence are dropped (the child-object `inlineTitle` path, the report block path and the book group path). Each rule those paths illustrated still reads in full.

One eval case is added: a stack that declares no `setup` app translates `apps.setup.label` and `apps.setup.navigation.nav_users.label`, and the answer must write the bundle (the navigation key and the title's `label`) and must not declare an app to carry the key. The existing case about a child grid title and a report block now names the child object, its field and the block in its prompt, since the entry file no longer spells those two paths.
