---
'@objectstack/skills': patch
---

docs(skills): the automation skill gives the timestamped form of `config.signature`, beside the body-only one

Clause-②: no
Metadata-protocol: none

An inbound `api` flow can verify a vendor's own signature header, declared on the start node as `config.signature`. The skills showed one form only, the one for a sender that signs the raw body (DocuSign Connect). An author or agent that copied it for a sender that signs a timestamp with the body, as Stripe does, published without an error and then saw every post refused `401`.

- Recipe 4 of `objectstack-automation/references/integration-recipes.md` now gives both forms: `{ signs: 'body', header: 'X-DocuSign-Signature-1', algorithm: 'hmac-sha256', encoding: 'base64' }` for the raw body, and `{ signs: 'timestamp.body', header: 'Stripe-Signature', algorithm: 'hmac-sha256', encoding: 'hex', timestampElement: 't', digestElement: 'v1' }` for a `t=…,v1=…` header.
- Trap 2 of `objectstack-api/SKILL.md` says that Stripe takes `signs: 'timestamp.body'`, not `'body'`, and points to those recipes.

Neither file grows in tokens: the wording around the new text is shorter, and no rule left either page.
