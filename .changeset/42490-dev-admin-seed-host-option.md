---
'@objectstack/plugin-auth': patch
---

feat(plugin-auth): a host can turn off the development admin seed for one kernel with `devAdminSeed: false`

Clause-②: yes (widening)
Metadata-protocol: none

`AuthPlugin` accepts one more instance option, `devAdminSeed`. With `devAdminSeed: false`, the kernel never runs the development admin seed (`admin@objectos.ai` on an empty database) and never creates the stack's `demoStaff`, whatever `NODE_ENV` or `OS_SEED_ADMIN` say. The `demo-staff` service reports `armed: false`, so the application seed does not wait for demo accounts, and the boot logs one `info` line saying the host turned the seed off.

`true` or no option keeps today's behaviour: the seed and the demo accounts are decided by the environment, as before.

The option is for a host that runs several kernels in one process under `NODE_ENV=development`, where the process environment cannot speak for one kernel. Such a host provisions its own accounts, and a seeded admin already holding the address would block them.
