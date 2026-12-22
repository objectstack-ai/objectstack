---
'@objectstack/core': patch
'@objectstack/service-automation': patch
'@objectstack/service-messaging': patch
---

fix(core)!: a followed redirect to another origin is sent only the headers that describe the request

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or published type changes; only the headers a followed redirect carries to another origin do -->

**BREAKING** for a webhook or a flow `http` node whose receiver redirects to another origin (scheme, host or port), commonly from `http` to `https` or from `example.com` to `www.example.com`, shipped as `patch`: no key an author writes changes. A receiver that works today through such a redirect can start refusing the request. Set the url to the receiver's final address.

The outbound-request guard still follows redirects, and still judges every hop. A webhook delivery or a flow `http` request, inline or `durable: true`, keeps every header while the redirect stays within the origin the url names. From the first redirect to another origin on:

- It carries `Accept`, `Accept-Language`, `Content-Language`, `Content-Type` and `User-Agent` only: no configured header, no `X-Objectstack-Signature` and no other `X-Objectstack-*` header.
- **The body is still sent on.** A `307` or `308` repeats the request with its body at the other origin, as before.
- **A refusal ends the delivery.** A `401` or `403` answered after such a redirect is not retried: the delivery is `dead` at once. Its error, or the node's, now names both origins and the remedy.
- **A receiver that answers `2xx` without checking the signature shows no error.** The server log has one warning per attempt, naming both origins.
- **Correcting the webhook's url helps new deliveries only.** Redelivering an existing row sends it to the url stored on that row.
