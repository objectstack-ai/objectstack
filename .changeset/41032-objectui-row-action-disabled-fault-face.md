---
'@objectstack/skills': patch
---

fix(skills): the objectui guide states the fault direction of a row action's `disabled` as the console draws it

Clause-②: no
Metadata-protocol: none

`guides/schema-expressions.md` of the `objectui` skill said a row action's `disabled` "fails soft (not disabled, warns)" when its predicate cannot be evaluated. The console draws the action disabled in that case, the direction the record header takes, so an action gated on `disabled: !current_user.can(…)` cannot be pressed before the permissions payload has loaded. The guide now says both keys fail closed, each in its own direction: a `visible` that faults hides the action, a `disabled` that faults greys it out, and each is reported once in the console. A field-level `visibleWhen` still fails open.

An agent that followed the old sentence expected a broken `disabled` predicate to leave the action usable. The guide is no longer than it was. Nothing an author can write changes.
