---
"@objectstack/spec": minor
"@objectstack/core": minor
"@objectstack/runtime": minor
"@objectstack/platform-objects": patch
"@objectstack/metadata-core": patch
---

feat(runtime): a text a hook or an action only shows can be in the language of the person who asked

Clause-②: yes (widening)
Metadata-protocol: added

A declared text (`texts`, asked for with `ctx.text`) was always answered in the organization's language. That is right for a sentence written into a record and wrong for one that is only shown: a person who reads English in a company whose language is Chinese got a refusal in English and the line beside it in Chinese.

An entry of a hook's or an action's `texts` may now say `locale: 'caller'`:

```ts
texts: {
  overdue: { message: '{{ amount }} overdue.', params: ['amount'], locale: 'caller' },
}
```

The text is then in the language the person's refusals are in. When that language has no translation, the person gets what a refusal gives them: the app's fallback language, else the declared `message`. A run with no caller's language (a job, a system write, a run a record change started) gets the organization's. An entry without the key answers as before, whoever asks.

Use it only for a sentence that is shown and never stored, such as a part of an action's answer or a value an `afterFind` hook adds. `locale` takes `'caller'` and nothing else; another value, and the keys `language`, `lang`, `for` and `audience`, are refused with the spelling to write.
