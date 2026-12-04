<!-- SPDX-FileCopyrightText: 2026 Vo Ngoc Quang Minh -->
<!-- SPDX-License-Identifier: Apache-2.0 -->

# Approval: who decides, and how GitHub enforces it

Goal: **no game version can be installed unless an approver (today the repository owner, @MinhOmega) approved
exactly that content**. Contributors can propose; only approvers can publish.

## Reviewer set (configurable)

`reviewers.json`:

| field | meaning |
|---|---|
| `approvers` | GitHub logins allowed to approve game versions |
| `maintainers` | logins allowed to change infrastructure (registry, workflows, scripts, reviewers) and to revoke |
| `minApprovals` | distinct approvers needed per version: the one who runs the workflow plus approvers who approved the PR |
| `allowSelfApproval` | whether an author's own approval counts for their own game. `true` while the owner is the only approver; set `false` once there are community reviewers |

`.github/CODEOWNERS` is generated from it (`npm run codeowners`). CI fails if they disagree. To add a community
reviewer: a maintainer PR that edits `reviewers.json`, regenerates CODEOWNERS and gives the person write access
(they need it to be a code owner and to run the approve workflow).

## The flow

1. **PR** (contributor) changes one `games/<id>/`. `check.yml` runs on `pull_request` with a read-only token:
   - job `scope` runs the scripts of the **base** commit on the PR head's files (as data): one game per PR, nothing
     else changed, `game.json` present with an OSI-approved licence, registry still append-only, CODEOWNERS and
     gallery consistent. A PR cannot weaken these checks by editing `scripts/`;
   - job `game-check` runs the pinned SDK validator (full) on the game, with the report in the job summary.
   A PR that edits `.github/` (and so could change the workflow it runs) is out of scope for contributors and needs
   a maintainer review through CODEOWNERS before it can merge.
2. **Review + merge** (approver): CODEOWNERS review required (rules below). Merging does **not** make the game
   installable.
3. **Approve** (approver): Actions → `approve` → `game`, `commit` = merge commit SHA.
   - The `approval` environment holds the run until the owner confirms it.
   - Job `verify` (read-only): checks that the commit is on main, extracts `games/<id>` at that commit, runs the
     pinned SDK validator (full) and uploads the report.
   - Job `record` (write token, trusted scripts only):
     1. re-extracts the files from the commit and checks they hash the same as the verified copy;
     2. appends `{version, commit, tag, treeHash, files, approvedBy, approvedAt, check, sdkVersion, sdkCommit,
        license, author}` to `registry/approved.json` and checks that the registry stays valid and append-only;
     3. regenerates the gallery;
     4. pushes the tag `<id>@<version>` at the game commit;
     5. runs `registry-pr-check` on its own commit: the same assertions the required checks make, by the scripts of
        main, plus "exactly one new version, matching the branch name";
     6. pushes the branch `registry/<id>-v<version>` and opens the PR `registry: approve <id>@<version>`;
     7. reports the two required check contexts as **commit statuses** on that PR's head (`statuses: write`, only
        in this job). GitHub starts no workflow for a PR opened with `GITHUB_TOKEN`, so without this the required
        checks would never report.
4. **Publish** (maintainer): review and merge that registry PR. Its author is `github-actions[bot]`, so the owner's
   code-owner review counts: no bypass is needed. Installers read `registry/approved.json` from main.

### Bot pull requests

`scope` (in `check.yml`) and `registry-pr-check` accept exactly these, and every one still needs a code-owner
review to merge:

| author | branch | may change | extra checks |
|---|---|---|---|
| `github-actions[bot]` (the approve workflow) | `registry/<id>-v<version>` | `registry/approved.json` (required), `README.md` | registry valid and append-only, exactly one new version matching the branch, gallery and CODEOWNERS in sync |
| `dependabot[bot]` | any | `.github/workflows/*.yml` only (SHA bumps of pinned actions) | the usual registry/CODEOWNERS/gallery checks |

Why this is safe:
- only a workflow of this repository holding a write token can open a PR as `github-actions[bot]`. Fork PRs and
  `check.yml` get a read-only token, and the only job with `pull-requests: write` is `record`, which runs main's
  scripts;
- the statuses are posted by that same job only after `registry-pr-check` passed on the exact commit, and they are
  bound to that commit's SHA. Any later push to the branch has no statuses. If a human pushes, `check.yml` runs
  and re-checks it with the same rules;
- the change is limited to an append to a self-verifying registry, and the owner still reviews it.

If the required checks ever do not appear on a registry PR (e.g. after a manual push), close and reopen the PR as
the owner: a human-triggered event starts `check.yml`, whose `scope` applies the rules above.

Why not a label? Labels on PRs can only drive privileged automation through `pull_request_target`, which runs
with a write token next to untrusted PR code. `workflow_dispatch` can only be started by users with write access,
is checked against `reviewers.json`, and is gated by an environment.

## Going public: DONE (2026-12-04)

Done in this order with the owner's go-ahead, all on 2026-12-04:

| step | result |
|---|---|
| SDK repository | `MinhOmega/puzzle-arena-sdk` @ `177425579a2a6f2eed8a7c4089c06fb6d4ab8bda` ("Puzzle Arena SDK v1", one squashed commit, exported with `sdk-export --release`); CI green; a ruleset blocks force pushes and deletion of `main` |
| SDK pin | `sdk.json` → `177425579a2a6f2eed8a7c4089c06fb6d4ab8bda` |
| workshop repository | `MinhOmega/puzzle-arena-workshop`: `f00b50d` (squashed initial commit) → `8b18166` (`.github/dependabot.yml`) → `a3d9bcd` (registry: approve example--home-tiles@1) |
| checks ran once | test PR touching only `games/example--home-tiles/`: both jobs green |
| settings | applied as below (two deviations from the original plan, documented there) |
| gate test | contributor PRs editing the registry or two games fail `scope` |
| first approval | `approve` run + `approval` environment → tag `example--home-tiles@1` at `8b18166`, registry PR #3 merged (owner review + admin bypass, before bot PRs had a check path) |
| end to end | `game:install -- example--home-tiles@1 --registry github:MinhOmega/puzzle-arena-workshop --dry-run` from Puzzle Arena: every hash matches, game-check PASS |

<details><summary>The order that was followed (for a future re-creation or a fork)</summary>


Nothing is created or pushed until the owner confirms. The order matters. The workshop CI checks out the SDK at the
commit pinned in `sdk.json`, so that commit must already be public. Required status checks can only be selected
after the workflow has run once.

1. **SDK repository.**
   1. Create an empty public repository `MinhOmega/puzzle-arena-sdk` (no README, licence or .gitignore from GitHub).
   2. In the Puzzle Arena checkout, run `node scripts/sdk-export.ts --release`. The audit must pass; it also
      refuses a placeholder copyright.
   3. In `~/projects/puzzle-arena-sdk`, commit the export, add the remote and push `main`.
   4. Check that the SDK's `ci` workflow is green on GitHub.
2. **Pin the SDK in the workshop.**
   1. Put the pushed SDK commit (`git -C ~/projects/puzzle-arena-sdk rev-parse HEAD`, the full 40-hex SHA) into
      `sdk.json` → `commit`. It stays `000…0` until then.
   2. Check it the way CI will: check out that commit into a temp dir, run `npm ci --ignore-scripts`, then
      `node <dir>/scripts/game-check.ts games/example--home-tiles`. It must print `RESULT: PASS`.
3. **Workshop repository.**
   1. Create an empty public repository `MinhOmega/puzzle-arena-workshop`.
   2. Commit locally (with the filled `sdk.json`), add the remote and push `main`.
4. **Let the checks run once.** Open a pull request from a branch that touches only `games/example--home-tiles/`
   (e.g. a typo fix in its DIFFICULTY.md). Both `check` jobs must be green. Close it without merging.
5. **Apply the repository settings below:** Actions, then the `approval` environment, then the branch ruleset (now
   the two check names can be selected), the tag ruleset, Security and Dependabot. Until this step is done the
   repository is public but not yet open to contributors. Do not announce it before.
6. **Verify the gates.**
   - A PR that edits `registry/approved.json` or two games must fail `scope`.
   - A PR without a code-owner review cannot be merged.
7. **First approval.**
   1. Run Actions → `approve` for `example--home-tiles` at the merge commit that contains it.
   2. Confirm the `approval` environment, then merge the generated `registry: approve example--home-tiles@1` PR.
   3. The gallery shows ✅.
8. **End to end from a deployment:**
   `npm run game:install -- example--home-tiles@1 --registry github:MinhOmega/puzzle-arena-workshop --dry-run` in
   the Puzzle Arena checkout. It must verify every hash and pass the validator.

</details>

## Repository settings (as applied)

### Branch ruleset for `main`
- Require a pull request before merging:
  - 1 required approval (raise it with `minApprovals`);
  - **Require review from Code Owners**;
  - dismiss stale approvals when new commits are pushed;
  - require approval of the most recent reviewable push.
- Require status checks to pass, strict (branch up to date): `scope (one game per PR, no registry edits)` and
  `game-check` (the job names of `check.yml`; `approve.yml` → `REQUIRED_CHECKS` must list the same names, because
  it reports them on registry PRs). The check source must accept commit statuses from GitHub Actions: either "any
  source" or the GitHub Actions app, which also posts the record job's statuses.
- Require conversation resolution. Block force pushes. Restrict deletions. Require linear history (optional).
- Bypass list: **Repository role `admin`, mode "pull requests only"** (no direct pushes). Why: the owner is the only
  code owner, and GitHub does not let an author approve their own PR. Without the bypass the owner could not merge
  their own infrastructure PRs.

#### When the admin bypass may be used
- **Only** for PRs authored by the owner: workflows, scripts, docs, `reviewers.json`, `sdk.json`, and revocations
  (`node scripts/workshop.ts revoke …` produces a registry diff that the owner commits).
- Only after both required checks are green (the bypass skips them; it must not be used to skip a failure).
- Write the reason in the PR description ("admin bypass: owner's own infrastructure change").
- **Never** for a contributor's game PR, a Dependabot PR or an approve-workflow registry PR. Their authors are not
  the owner, so a normal code-owner review merges them, and the checks report (registry PRs: commit statuses from
  the approve run).
- Once there is a second approver in `reviewers.json`, owner PRs get a normal review and the bypass becomes an
  emergency-only tool (e.g. a revocation while nobody else is available).

### Tag ruleset for `*@*`
- Block updates and deletions, with **no** bypass: an approval tag never moves and is never removed.
- Creation is **not** restricted. A user-owned repository cannot list the GitHub Actions integration as a bypass
  actor (the API answers 422), so restricting creation would also block the `approve` workflow. Only the owner and
  the `approve` workflow have write access, so they are the only ones who can create tags anyway.

Tags are a convenience for humans. Installs pin the commit SHA and the tree hash, so a moved tag cannot change
what gets installed.

### Environment `approval`
- Required reviewer: @MinhOmega (later: the approvers team). Prevent self-review: off while the owner is the only
  reviewer.
- Deployment branches: `main` only.

### Actions
- Workflow permissions: **read repository contents** by default (the workflows ask for more per job).
- Allow GitHub Actions to create pull requests: on (for the registry PR).
- Fork pull request workflows: require approval for all outside collaborators.
- Allowed actions: GitHub-owned only, pinned by SHA (already pinned in the workflows).
- Secrets: none are needed. Do not add any: `check.yml` runs untrusted code.

### Security
- Private vulnerability reporting: on (SECURITY.md).
- Dependabot for `github-actions`: on, so the pinned SHAs get update PRs, reviewed like code.
