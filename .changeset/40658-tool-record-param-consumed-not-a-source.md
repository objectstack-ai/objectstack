---
'@objectstack/lint': minor
---

fix(lint)!: `ai-tool-binding-input-unsourced` no longer counts a parameter a `{ param }` entry consumes as the source of its same-named input

Clause-②: no (narrowing)
Metadata-protocol: narrowed

<!-- adr-0087: not-required (already-registered tool-record-binding-target-checked tool-record-binding-judged-at-publish) those entries register a required action input with no source in a tool record as refused under ai-tool-binding-input-unsourced, at os validate, os lint and os build and at publish; this change serves that same finding where the only candidate source is a same-named parameter a { param } entry already consumes, which the door never passes under its own name, so the entries' surface, replacement and acceptance criteria are this change's -->

**BREAKING** accept-set narrowing of `ai-tool-binding-input-unsourced` (`os validate`, `os lint`, `os build` and the publish door), for one binding shape only. No switch restores the old behaviour.

A tool record's required action input is sourced by a `binding.input` entry, or by the record's own parameter of the same name, which the tool-record door passes through. The door passes a parameter that a `{ param }` entry already maps only under that entry's key, never a second time under its own name. The lint rule still counted such a parameter as the source of the input of its own name, so a record like

```ts
parameters: { type: 'object', properties: { note: { type: 'string' } } },
binding: { type: 'action', objectName: 'crm_case', name: 'close_case', input: { reason: { param: 'note' } } },
```

on an action that requires `note` validated clean, and every call reached the action with no `note` and was refused by the action's param contract. The rule now reports it at `error`, naming `note`, as it reports any other unsourced required input. The door is unchanged.

To keep such a record valid, give the input its own entry: `input: { reason: { param: 'note' }, note: { param: 'note' } }`, or declare a separate parameter for it. A record that already runs is unaffected: one that hits this finding never got the input at call time.
