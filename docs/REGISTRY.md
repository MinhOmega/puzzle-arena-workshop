<!-- SPDX-FileCopyrightText: 2026 Vo Ngoc Quang Minh -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Registry format, hashing and installs

## `registry/approved.json`

```jsonc
{
  "schemaVersion": 1,
  "hashAlgorithm": "sha256-tree-v1",
  "games": {
    "acme--river-cross": {
      "versions": [
        {
          "version": 3,                               // = engine.version, strictly increasing, never reused
          "commit": "<40-hex merge commit on main>",  // where the files are read from
          "tag": "acme--river-cross@3",               // convenience only
          "treeHash": "sha256:<64 hex>",              // over games/<id>/ at that commit
          "files": [{"path": "engine.ts", "size": 1234, "sha256": "<64 hex>"}, …],
          "approvedBy": ["MinhOmega"],
          "approvedAt": "2026-12-04T10:00:00.000Z",
          "check": {"ok": true, "validatorVersion": 2, "summary": {"pass": 45, "fail": 0, "warn": 0, "skip": 2}},
          "sdkVersion": 1,
          "sdkCommit": "<SDK commit the check ran with>",
          "license": "MIT",
          "author": "acme",
          "revoked": {"at": "…", "by": "MinhOmega", "reason": "…"}   // only when revoked
        }
      ]
    }
  }
}
```

Invariants (`node scripts/workshop.ts verify-registry [--base old.json]`, run in CI and by the approve workflow):
- append-only: entries never change; only `revoked` may be added, once;
- versions strictly increase, commits are full SHAs, `treeHash` equals the hash of `files`;
- every entry has approvers and a passing, full check.

## sha256-tree-v1

```
treeHash = "sha256:" + hex(sha256( concat over files sorted by path:  path "\0" hex(sha256(bytes)) "\n" ))
```

- `path` is relative to `games/<id>/`, uses `/` and is UTF-8. Files are sorted by JavaScript string order.
- `.DS_Store` is ignored. Symlinks are rejected.
- The SDK (`game:pack`, `game:install`, `game:verify`) and this repo (`scripts/lib/hash.ts`) implement it
  independently. Both test the same golden vector:
  `{"a.txt": "hello\n", "b/c.ts": "x", "assets/π.json": "{}"}` →
  `sha256:60bc1adf3f13c6e18928b5332bcfe5d64b57475b939a269d09eafe1876a9c948`.

## Installing (Puzzle Arena side)

`npm run game:install -- <id>@<version> --registry <spec>`

`<spec>` is either:
- `github:MinhOmega/puzzle-arena-workshop[@<ref>]` (any `github:<owner>/<repo>` mirror works): `approved.json` is read from `<ref>` (default `main`); every file is fetched from
  `https://raw.githubusercontent.com/<owner>/<repo>/<commit>/games/<id>/<path>`, at the pinned commit, never at
  a branch;
- or a local path to a workshop checkout. The files are read from its working tree and must hash to the approved
  value, so check out the approved commit or tag first.

Install steps:
1. look up the entry and refuse unknown or revoked versions;
2. fetch the listed files;
3. check every sha256, then the tree hash;
4. run the full validator (sandboxed);
5. install into `src/games/<id>/` and regenerate the game ids;
6. write `games.lock.json` (`id, version, commit, treeHash, approvedBy, source: "workshop", registry`).

`game:verify` re-hashes installed games against the lock file. With `--online`, it also checks the registry for
revocations.

Trust root: whoever controls `approved.json` on the registry's main branch, which is protected by
docs/APPROVAL.md. A compromised CDN or a moved tag cannot change installed bytes. A compromised registry
maintainer account can: protect it with 2FA and keep the reviewer set small.

## Which SDK the workshop uses

**Referenced, not vendored.** `sdk.json` pins `{repository, commit}` of the public Puzzle Arena SDK repository.
CI checks it out into `.sdk/` at that SHA (`npm ci --ignore-scripts`) and runs its validator. Reasons:
- one implementation of the validator. A vendored copy would drift, and games approved against an old copy
  would not be what deployments check at install time;
- moving to a new SDK is a reviewed one-line PR (`sdk.json`). Each approval records the `sdkCommit` it ran with;
- the workshop stays small: only its own scripts (hashing, scope, registry, gallery) live here.

Locally: `PA_SDK_DIR=<sdk or puzzle-arena checkout> node $PA_SDK_DIR/scripts/game-check.ts games/<id>`.
`sdk.json` holds a placeholder until the SDK repository is published.
