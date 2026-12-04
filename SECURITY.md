<!-- SPDX-FileCopyrightText: 2026 Vo Ngoc Quang Minh -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Security

## Report a malicious, vulnerable or infringing game

Do **not** open a public issue. Use GitHub's private vulnerability reporting (Security → Report a vulnerability)
on this repository, or contact the maintainers listed in `reviewers.json` privately. Include:
- the game id and version (`<id>@<version>`, also in `games.lock.json` of your deployment);
- what it does (exfiltration, crash, cheating backdoor, copyrighted material…) and how to reproduce it.

We aim to acknowledge within 72 hours. Malicious code is revoked immediately, before the investigation ends.

## Revocation

A maintainer runs:

```sh
node scripts/workshop.ts revoke <id>@<version> --by <login> --reason "<short public reason>"
npm run gallery
```

and merges that change to main (the `/registry/` path needs a maintainer review).

- The registry is **append-only**: a revoked version keeps its entry, with `revoked: {at, by, reason}`, so
  deployments can find out what they installed. Version numbers are never reused.
- `game:install` and `game:update` refuse revoked versions.
- `game:verify --online` (run it in the deployment's CI) fails while a revoked version is installed. Remove it or
  update to a newer approved version.
- If every version of a game is revoked, the gallery shows it as ⛔.

## What the workshop guarantees, and what it does not

- An approved version is pinned to a commit SHA, a tree hash and per-file sha256 digests. Installers verify all
  three, so the code you install is exactly the code that was approved.
- Approval means human review plus the automated validator. It does not prove the absence of malicious behaviour.
  Deployments should also apply the runtime limits in the SDK's defence-in-depth notes (CSP connect-src allowlist,
  no network for engines on the server).
- PR checks run untrusted code only with `pull_request` (read-only token, no secrets). The registry is only written
  by the approval workflow's trusted job (docs/APPROVAL.md).
