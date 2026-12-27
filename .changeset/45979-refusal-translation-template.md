---
'@objectstack/lint': minor
'@objectstack/runtime': minor
'@objectstack/spec': minor
---

fix(lint,runtime)!: a refusal's translation that cannot be filled is refused by `os validate`, and never shows its braces

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: follow-up owed — `content/docs/automation/hooks.mdx` and `content/docs/ui/translations.mdx` say a translation keeps the entry's holes, but not that `os validate` judges them or that the declared sentence is the fallback

<!-- adr-0087: registered refusal-translation-template-judged -->

A hook or an action that declares `refusals` answers in the caller's language: the translation is picked first, then its `{{ }}` holes are filled. A slip in the translation alone, such as `{{ unit | uper }}`, passed every check, and the reader of that language got the sentence with its braces.

- **At run time** a translation whose holes do not render now falls back to the declared sentence, filled, as a declared text (`texts`) already does. The server log names the key and the locale. The code and the status do not change.
- **`os validate`, `os lint` and `os build`** judge the translated sentence as they judge the declared one.

**BREAKING.** These commands now refuse, as `expression-invalid`, a translated refusal sentence (`hooks.HOOK.refusals.CODE.message`, the same under `objects.OBJECT._actions.ACTION` and `globalActions.ACTION`, and each `.reasons.REASON.message`) that has:

- an unknown formatter, logic, an empty hole, or `currency` with no code;
- a hole over a name the entry's `params` does not declare, or any hole where the entry declares no `params`;
- a single-brace `{name}` token.

Fix: copy the hole from the declared sentence. FROM `{{ unit | uper }}` TO `{{ unit | upper }}`; FROM `{{ item }}` TO a name in the entry's `params`. The finding names the locale, the key and the hole. No switch restores the old behaviour. A translation of a refusal the stack does not declare is not judged here, and stored translations are neither rewritten nor refused.
