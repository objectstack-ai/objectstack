---
'@objectstack/service-settings': patch
---

fix(service-settings): the AI settings page prefills and names models their providers still offer

Clause-②: no
Metadata-protocol: none

Four of the models the AI settings page prefilled were ones their provider had retired or listed for shutdown, and its help texts named more of them. The prefill of a provider's **Model** field changed as follows:

| Provider | Before | Now |
|:---|:---|:---|
| Anthropic | `claude-sonnet-4-20250514` | `claude-sonnet-4-6` |
| Google | `gemini-2.0-flash` | `gemini-3.6-flash` |
| DeepSeek | `deepseek-chat` | `deepseek-flash` |
| DashScope | `qwen-plus` | `qwen3.7-plus` |

The prefills of OpenAI, Cloudflare, SiliconFlow and OpenRouter are unchanged. The example models in the help texts are current ones in every language.

**A saved model is kept.** Nothing stored is rewritten, and a value set through an `OS_AI_*_MODEL` variable stays in effect. If you saved one of the retired names, change it on the page.

**A model that was never saved follows the new prefill**, because the page serves the prefill as the value until one is saved. If you want another model, save it.

`deepseek-flash` and `qwen3.7-plus` think before they answer by default, which `deepseek-chat` and `qwen-plus` did not.
