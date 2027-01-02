---
'@objectstack/service-storage': patch
---

fix(service-storage): the upload routes take an API key, as the data API and the file download do

An integration that recorded an expense with an API key was refused `401 AUTH_REQUIRED` when it asked to upload the receipt. Every upload route (`/api/v1/storage/upload/presigned`, `/upload/complete` with `attachTo` and `newVersionOf`, and the chunked upload's start, chunk, progress and finish) now takes the key in each form the data API reads: `x-api-key`, `Authorization: Bearer osk_…` and `Authorization: ApiKey …`.

The upload belongs to the key's owner, in the key's organization, and the key may do what that person may do and no more. A revoked, expired or unused key is refused `403` with its own code, where it was refused `401` before; a key whose owner is banned, does not exist or has left the organization is refused `401`. When the key store cannot be read, the answer is `503`, where it was `401`.

A request that also carries a signed-in session uploads as that person, as before. The attach step of a commit (`attachTo`, `newVersionOf`) is unchanged too: there a key sent beside a session decides, so send one of the two. An upload link and a watermarked copy still take a signed-in session only.

Clause-②: yes (widening)
Metadata-protocol: none
