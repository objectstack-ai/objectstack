---
"@objectstack/service-automation": patch
---

feat(automation): a host can supply the `fetch` connector authorization requests are sent with

Clause-②: yes (widening)
Metadata-protocol: none

`AutomationServicePlugin` takes a new optional option, `connectorAuthFetch`. The service sends these requests with it:

- the token request of an `oauth2` connector instance: client credentials, code exchange and refresh;
- the exchange of an `app-credential` instance;
- the discovery and client registration requests of an `mcp` instance.

```ts
new AutomationServicePlugin({ connectorAuthFetch: myFetch });
```

Without the option the global `fetch` is used, as before. The calls of a connector's own actions are sent by its provider, not with this option.

Connecting an `authorization_code` instance whose provider no installed plugin registers now answers `400 VALIDATION_ERROR` and says which plugin the operator has to install. Reading its connection answers the same when nothing is stored, and a callback that was waiting is refused before its code is used. A stored connection can still be read and revoked.
