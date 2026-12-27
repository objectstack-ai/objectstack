---
'@objectstack/service-automation': patch
---

fix(service-automation)!: a flow registered in code uses only a stored credential that names no package

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes and nothing is rewritten; what narrows is which stored flow credential a flow registered in code uses, and the credential is set in the code or saved again by hand -->

A flow registered in code uses only a stored credential that names no package. A flow credential belongs to one flow of one package.

**BREAKING** for a flow registered in code, whose name no package holds. No switch restores the old behaviour.

Who has to act: a host that registers a flow in code and set its credential (the secret of an inbound webhook, or the signing secret of an `http` step) by saving a flow of that name in a package. Do one of these:

- Put the credential in the code that registers the flow: `config.secret` or `config.secretRef` on the start node of an inbound webhook, `config.signingSecret` on the `http` step.
- Save the whole flow, with its credential, in a writable package. It is then that package's flow, and uses that package's credential.

A new flow cannot be saved without a package, so the credential alone cannot be saved again that way.

What you see until then: a warning in the log names the flow and the step, once for each step. An inbound webhook flow with no secret of its own is refused when it is registered, and an `http` step with no signing secret of its own sends its request unsigned.

Unchanged: a flow whose name a package or the environment holds, a flow a package stores, a stored credential that names no package, and a host with no package registry. No stored credential is changed or deleted.
