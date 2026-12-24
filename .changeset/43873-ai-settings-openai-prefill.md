---
'@objectstack/service-settings': patch
---

fix(service-settings): the AI settings page no longer prefills OpenAI models that stop on 2027-01-14

Clause-②: no
Metadata-protocol: none

OpenAI shuts down `gpt-4o` and `gpt-4o-mini` on 2027-01-14 and names `gpt-6-luna` as the replacement. The AI settings page prefilled them for three providers. The prefill of the **Model** field changed as follows:

| Provider | Before | Now |
|:---|:---|:---|
| OpenAI | `gpt-4o` | `gpt-6-luna` |
| Cloudflare AI Gateway | `openai/gpt-4o-mini` | `openai/gpt-6-luna` |
| OpenRouter | `openai/gpt-4o-mini` | `openai/gpt-6-luna` |

The example in the Cloudflare help text changed with it, in every language that gives one.

**A saved model is kept.** Nothing stored is rewritten, and a value set through an `OS_AI_*_MODEL` variable stays in effect. If you saved `gpt-4o` or `gpt-4o-mini`, change it on the page before 2027-01-14.

**A model that was never saved follows the new prefill**, because the page serves the prefill as the value until one is saved. If you want another model, save it.
