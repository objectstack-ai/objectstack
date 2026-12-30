---
'@objectstack/core': patch
'@objectstack/cli': patch
'@objectstack/plugin-approvals': patch
'@objectstack/service-automation': patch
'@objectstack/connector-app-docusign': patch
'@objectstack/spec': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

A deployment needs one public address, `OS_BASE_URL`; the approvals plugin's `publicBaseUrl` option is deprecated

Clause-②: no
Metadata-protocol: none

`OS_BASE_URL` is the variable the documentation, the start messages and the Console now name for the deployment's public address. Sign-in, invitation, password reset, approval, e-mail template and connector links are all built under it.

`OS_AUTH_URL` is an older name for the same setting. It keeps working, and a deployment that sets it has nothing to change. When both are set, `OS_AUTH_URL` is still the one used, so no link and no OAuth issuer moves. New: `os serve` warns at start when the two name different addresses, and says which one is in use.

`ApprovalsServicePlugin`'s `publicBaseUrl` option is deprecated. It works as before, with a warning at start. The next major (20) removes it.

FROM: `new ApprovalsServicePlugin({ publicBaseUrl: 'https://app.example.com' })`. TO: `OS_BASE_URL=https://app.example.com` and `new ApprovalsServicePlugin()`. A host that builds several kernels in one process, each on its own address, passes that address to `AuthPlugin`'s `baseUrl`.
