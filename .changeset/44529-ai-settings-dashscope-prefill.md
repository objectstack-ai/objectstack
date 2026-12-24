---
'@objectstack/service-settings': patch
---

fix(service-settings): the AI settings page no longer prefills the DashScope model that stops on 2027-03-01

Clause-②: no
Metadata-protocol: none

Alibaba takes `qwen-plus` offline on 2027-03-01 and names `qwen3.7-plus` as the replacement. The **Model** field of DashScope on the AI settings page prefilled `qwen-plus`; it now prefills `qwen3.7-plus`.

**A saved model is kept.** Nothing stored is rewritten, and a value set through `OS_AI_DASHSCOPE_MODEL` stays in effect. If you saved `qwen-plus`, change it on the page before 2027-03-01.

**A model that was never saved follows the new prefill**, because the page serves the prefill as the value until one is saved. If you want another model, save it.

The new model costs more: Alibaba's list price rises from 0.8 to 2 yuan per million input tokens and from 2 to 8 yuan per million output tokens (Beijing region, smallest tier).
