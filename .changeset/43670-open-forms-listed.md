---
'@objectstack/cloud-connection': patch
'@objectstack/rest': patch
'@objectstack/cli': patch
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(cloud-connection): an install also names the public forms an app opens

Clause-②: yes (widening)
Metadata-protocol: none

Who sees it: an administrator who installs or upgrades an app on a running server, and the author of an app that ships a public form.

- **The list of open addresses names the app's public forms.** An install already listed the endpoints an app opens to anyone without signing in. It now also lists each form that anyone can fill in without signing in, as "Public form" and the address of its page, `/_console/f/` and the form's slug: the address that Setup's Public forms page copies. You see it in the same places: `os package install`, the app's marketplace page, an install from your organization's list and the package import in Setup. An upgrade marks a form it opens as new.
- **Only a form that is really open is listed.** The list asks the same rule that serves the form to a visitor. A form that is switched off, by the app or by you in Setup, is not on it. Neither is one that has expired, one whose address another form already holds, or one that cannot take submissions because your server keeps organizations apart.
- **Apps you installed earlier.** At the next start the server adds their open forms to their install records and names them in its log. These forms were open before; nothing new opens.
- **Inbound webhooks are not on the list.** A webhook of an app does not take calls from anyone: every call must carry a signature made with the app's secret, and one without a secret set takes none.
- **If you embed the runtime** and call `openAddressesOfPackages(metadata, registry, packageIds)`, the call works as before and names the endpoints alone. Pass `{ protocol, tenancy }`, your kernel's two services, as a fourth argument to have the forms listed as well. The type `PublicFormServices` is exported with it. `@objectstack/rest` exports `publicFormsOf`, the rule both public form addresses are served by.

An element of `openAddresses` can now have `kind: 'form'`, on the answer of `POST /marketplace/install-local`, on `GET /marketplace/install-local` and on the install record. Its `method` is `GET` and its `path` is the page of the form. If the forms cannot be read, `openAddresses` is `null`, as it is when the endpoints cannot be read.
