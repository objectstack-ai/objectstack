---
"create-objectstack": patch
---

fix(create-objectstack): a new app's docker-compose.yml lets people sign in at the server's own address, and keeps uploaded files when the container is replaced

Clause-②: no
Metadata-protocol: none

Who sees it: whoever runs an app made with `npm create objectstack` from its `docker-compose.yml`, and the people who use it.

- **Address.** The file now asks for `OS_BASE_URL` in `.env`, the address people open, and `docker compose up` stops with a message when it is missing. Before, signing in anywhere but `http://localhost:8080` was refused.
- **Uploaded files.** They are kept in a new volume, `appdata`, and the `Dockerfile` creates its directory so that the image's user can write to it. Before, they were lost whenever the container was replaced.
- **An existing project is not changed**: its files were copied when it was made, and its next update still loses the uploaded files. Copy them out first with `docker compose stop app` and `docker compose cp app:/srv/app/.objectstack ./appdata-copy`, then follow "A project created before its compose file had both" in the [self-hosting guide](https://objectstack.ai/docs/deployment/self-hosting#a-project-created-before-its-compose-file-had-both).
