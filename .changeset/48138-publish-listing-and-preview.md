---
'@objectstack/cli': patch
---

feat(cli)!: `os package publish` fails when the review or approval it asked for did not happen, and `--dry-run` shows what a publish would send

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill teaches these flags

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, metadata value or stored row changes; what narrows is when one command exits 0 -->

- **BREAKING: `--submit` and `--auto-approve` exit 1 when the version is stored without the review or approval.** The control plane can store the version as a draft, or turn an approval into a review, and the command printed that status and exited 0. So a workflow was green over a version the marketplace does not show. It now prints the same summary, says that the version is stored and what did not happen, and exits 1. That holds for `--submit` answered with anything but `pending_review` or `approved`, for `--auto-approve` answered with anything but `approved`, and for an answer without a listing status. A publish with neither flag still ends well as a draft. What to do: read the message. Most often the package's visibility is not `marketplace` (pass `--visibility marketplace`), or a platform admin still has to approve the version. Do not publish the same version number again: it is stored. A workflow that is content with a review passes `--submit` in place of `--auto-approve`.
- **`os package publish --dry-run` works without `--install`.** It prints each request the publish would send, with the listing in every language, the visibility, the owner and the review or approval asked for, and the SHA-256 of the artifact file. It needs no key and sends nothing. Before, it was refused. `--install --dry-run` still prints the environment's upgrade plan.
- An `--icon-file` that cannot be read or is no supported image is now refused before the first request. Before, the package was registered first.
