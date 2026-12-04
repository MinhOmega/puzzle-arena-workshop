<!-- SPDX-FileCopyrightText: 2026 Vo Ngoc Quang Minh -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Review checklist (approvers)

Approving a version means: "I read this code and I am fine with it running in players' browsers and on
deployment servers". The validator is a quality gate, not a security boundary. Read every code file in full.

## Before merging the PR
- [ ] CI is green: `scope` (one game, nothing else) and `game-check` (full run). Read the job summary,
      including the warnings.
- [ ] The PR is from the author named in `game.json` (`github`), or the author confirmed it.
- [ ] **engine.ts**
  - [ ] the rules match DIFFICULTY.md and the tagline;
  - [ ] no obfuscated code, no long encoded strings or arrays that are not obviously game data;
  - [ ] no indirect global access (`globalThis` via `Function`/`constructor`/`this`, `Reflect`, computed property
        tricks) and no prototype changes;
  - [ ] no behaviour that depends on player id, time or "special" seeds (backdoors);
  - [ ] the generator really guarantees solvability (DIFFICULTY.md strategy).
- [ ] **View.tsx**
  - [ ] no network, storage, cookies, `document`/`window` beyond input listeners, no `dangerouslySetInnerHTML`,
        no `<a href>` or redirects;
  - [ ] no hidden or invisible UI, no text asking for personal data;
  - [ ] Astryx chrome, tokens and SVG board (the validator checks most of it).
- [ ] **meta.ts / copy**: natural Vietnamese, nothing offensive, nothing misleading.
- [ ] **game.json**: the licence fits the deployments that will install the game; the screenshots are real.
- [ ] **assets/**: the author's own work or properly licensed (`assets/LICENSE.md`); no trademarks; SVGs without
      scripts.
- [ ] **Originality**: not a recreation of a branded game (name, characters, art, music, levels, look).
- [ ] **Update of an existing game**: read the whole diff since the last approved version
      (`git diff <id>@<prev>..<merge-commit> -- games/<id>/`), not just the PR description.
- [ ] Played it: `/dev/<id>` in a Puzzle Arena checkout, at easy and level 150, on a phone width, in spectator
      mode.

## Approve (after merge)
1. Actions → **approve** → Run workflow with `game` = id and `commit` = the merge commit SHA on main.
2. Confirm the `approval` environment gate (owner).
3. Review and merge the generated `registry: approve <id>@<version>` PR (author `github-actions[bot]`). It changes
   only `registry/approved.json` and `README.md`. Its two required checks are reported as commit statuses by the
   approve run, so a normal code-owner review merges it: do **not** use the admin bypass. Installers only see the
   approval once it is on main.

## Revoke
See [SECURITY.md](SECURITY.md). Revoke first, investigate after: a revoked version can no longer be installed, and
`game:verify --online` fails for deployments that still have it.
