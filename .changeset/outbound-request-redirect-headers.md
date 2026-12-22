---
'@objectstack/core': patch
'@objectstack/service-automation': patch
'@objectstack/service-messaging': patch
---

fix(core): a followed redirect to another origin is sent only the headers that describe the request

Clause-②: no
Metadata-protocol: none

The outbound-request guard still follows redirects, and still judges every hop. A webhook delivery or a flow `http` request, inline or `durable: true`, keeps every header while the redirect stays within the origin the url names (scheme, host and port). From the first redirect to another origin on, it is sent `Accept`, `Accept-Language`, `Content-Language`, `Content-Type` and `User-Agent` only: no configured header, no `X-Objectstack-Signature` and no other `X-Objectstack-*` header. The method and the body follow the redirect as before.

**Check your webhooks and flow `http` nodes.** If a receiver redirects to another origin, commonly from `http` to `https` or from `example.com` to `www.example.com`, set the url to the final address. Until then the receiver gets the request without the signature, the delivery headers and the configured headers, and may refuse it. A failure status answered after such a redirect now says so: the delivery's error, or the node's, names both origins and the remedy.
