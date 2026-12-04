// SPDX-FileCopyrightText: 2026 Vo Ngoc Quang Minh
// SPDX-License-Identifier: Apache-2.0

/**
 * Workshop maintenance CLI (Node ≥ 22.18 runs it directly; no dependencies).
 *
 *   node scripts/workshop.ts hash <dir> [--json]                  tree hash (sha256-tree-v1) + file list
 *   node scripts/workshop.ts scope <changed-files.txt> --actor <login> [--head <extracted PR head>] [--head-ref <branch>]
 *   node scripts/workshop.ts registry-pr-check --changed <files.txt> --base <main's approved.json> --head-ref <branch>
 *        all the required checks' assertions for an approve-workflow registry PR (the workflow then posts them as
 *        commit statuses, because GitHub runs no workflow for a PR opened with GITHUB_TOKEN)
 *        PR scope rule: a contributor PR changes exactly one games/<id>/ and nothing else. Prints `game=<id>`
 *        (for $GITHUB_OUTPUT); exit 1 with the reason otherwise. Maintainers may change infrastructure files.
 *   node scripts/workshop.ts check-game-json <id>       game.json present, id/github valid, licence OSI-approved
 *   node scripts/workshop.ts is-approver <login>
 *   node scripts/workshop.ts approve --game <id> --commit <sha> --dir <games/<id> at that commit> --report <check.json>
 *        --approver <login> [--approver <login>…] --sdk-commit <sha> [--at <iso>]
 *   node scripts/workshop.ts revoke <id>@<version> --by <login> --reason "<text>" [--at <iso>]
 *   node scripts/workshop.ts verify-registry [--base <older approved.json>]
 *   node scripts/workshop.ts gallery [--check]
 *   node scripts/workshop.ts codeowners [--check]
 *   node scripts/workshop.ts summary <check.json>                 markdown for $GITHUB_STEP_SUMMARY
 *
 * Paths are relative to the workshop root (override with WORKSHOP_ROOT for tests).
 */
import {existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkGameJsonFile} from './lib/game-json.ts';
import {hashDir} from './lib/hash.ts';
import {
  ID_RE,
  approve,
  latestApproved,
  loadJson,
  loadReviewers,
  revoke,
  saveRegistry,
  verifyAppendOnly,
  verifyRegistry,
  type CheckReport,
  type Registry,
} from './lib/registry.ts';

const SCRIPT = fileURLToPath(import.meta.url);
/** workshop root (WORKSHOP_ROOT overrides it, read on every call so tests can point it at a fixture) */
export const root = () => resolve(process.env.WORKSHOP_ROOT ?? join(dirname(SCRIPT), '..'));
const REGISTRY = () => join(root(), 'registry/approved.json');
const REVIEWERS = () => join(root(), 'reviewers.json');

class UsageError extends Error {}

function flags(argv: string[]): {pos: string[]; one: (k: string) => string | undefined; many: (k: string) => string[]; has: (k: string) => boolean} {
  const pos: string[] = [];
  const map = new Map<string, string[]>();
  const bools = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith('--')) pos.push(a);
    else if (i + 1 < argv.length && !argv[i + 1]!.startsWith('--')) map.set(a, [...(map.get(a) ?? []), argv[++i]!]);
    else bools.add(a);
  }
  return {pos, one: (k) => map.get(k)?.at(-1), many: (k) => map.get(k) ?? [], has: (k) => bools.has(k)};
}

// ------------------------------------------------------------------ PR scope

/** author of the registry PRs opened by the approve workflow (GITHUB_TOKEN); only workflows of THIS repository with a
 * write token can open a PR under this login: fork PRs and check.yml get a read-only token */
export const REGISTRY_BOT = 'github-actions[bot]';
/** the record job's branch: registry/<id>-v<version> */
export const REGISTRY_BRANCH_RE = /^registry\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*--[a-z][a-z0-9]*(?:-[a-z0-9]+)*-v[1-9]\d*$/;
export const REGISTRY_PR_FILES = new Set(['registry/approved.json', 'README.md']);
/** Dependabot (github-actions ecosystem) may only bump the pinned action SHAs in the workflows */
export const DEPENDABOT = 'dependabot[bot]';

export interface ScopeResult {
  game: string | null;
  error: string | null;
  /** 'game' = one games/<id>/; 'registry' = an approve-workflow registry PR; 'infra' = maintainer or Dependabot */
  kind?: 'game' | 'registry' | 'infra';
}

/**
 * `headRoot`: a checkout/extract of the PR head (the games dir there decides whether a game was removed).
 * `headRef`: the PR's head branch name (only used to recognise the approve workflow's registry PRs).
 * The registry and Dependabot rules only widen WHICH files may change; the job that calls this still runs
 * verify-registry --base / codeowners --check / gallery --check, and every merge still needs a code-owner review.
 */
export function scope(changed: string[], actor: string, maintainers: string[], headRoot: string = root(), headRef = ''): ScopeResult {
  const isMaintainer = maintainers.some((m) => m.toLowerCase() === actor.toLowerCase());
  const files = changed.map((s) => s.trim()).filter(Boolean);
  if (actor === REGISTRY_BOT) {
    if (!REGISTRY_BRANCH_RE.test(headRef)) return {game: null, error: `${REGISTRY_BOT} PRs must come from a registry/<id>-v<version> branch (got '${headRef}')`};
    const extra = files.filter((f) => !REGISTRY_PR_FILES.has(f));
    if (extra.length) return {game: null, error: `a registry PR may only change ${[...REGISTRY_PR_FILES].join(' and ')}; also changed: ${extra.slice(0, 10).join(', ')}`};
    if (!files.includes('registry/approved.json')) return {game: null, error: 'a registry PR must change registry/approved.json'};
    return {game: null, error: null, kind: 'registry'};
  }
  if (actor === DEPENDABOT) {
    const extra = files.filter((f) => !/^\.github\/workflows\/[\w.-]+\.ya?ml$/.test(f));
    if (extra.length || !files.length) return {game: null, error: `Dependabot PRs may only change .github/workflows/*.yml; also changed: ${extra.slice(0, 10).join(', ')}`};
    return {game: null, error: null, kind: 'infra'};
  }
  const games = new Set<string>();
  const other: string[] = [];
  for (const p of files) {
    const m = /^games\/([^/]+)\/.+/.exec(p);
    if (m) games.add(m[1]!);
    else other.push(p);
  }
  if (other.length && !isMaintainer) return {game: null, error: `contributor PRs may only change files inside one games/<id>/ directory; also changed: ${other.slice(0, 10).join(', ')}`};
  if (games.size > 1) return {game: null, error: `one game per PR; this PR changes ${[...games].sort().join(', ')}`};
  if (games.size === 0) return isMaintainer ? {game: null, error: null, kind: 'infra'} : {game: null, error: 'this PR changes no game'};
  const id = [...games][0]!;
  if (!ID_RE.test(id)) return {game: null, error: `games/${id}: the folder name must be a game id '<namespace>--<game>'`};
  if (!existsSync(join(headRoot, 'games', id))) return {game: null, error: `games/${id} was removed: games are retired by revocation (SECURITY.md), not by deleting them`};
  return {game: id, error: null, kind: 'game'};
}

/**
 * Everything the two required checks assert about a registry PR, computed by the TRUSTED scripts of main on the
 * PR's files. The approve workflow runs this before it reports the required check contexts as commit statuses
 * (GitHub starts no workflow for a PR opened with GITHUB_TOKEN). Returns problems (empty = the PR is fine).
 */
export function registryPrProblems(changed: string[], headRef: string, base: Registry, next: Registry): string[] {
  const s = scope(changed, REGISTRY_BOT, [], root(), headRef);
  const problems = s.error ? [s.error] : [];
  problems.push(...verifyRegistry(next), ...verifyAppendOnly(base, next));
  // a registry PR adds exactly one version and nothing else
  const count = (r: Registry) => Object.values(r.games).reduce((n, g) => n + g.versions.length, 0);
  const added = count(next) - count(base);
  if (added !== 1) problems.push(`a registry PR must add exactly one approved version (adds ${added})`);
  const id = /^registry\/(.+)-v(\d+)$/.exec(headRef);
  if (id && next.games[id[1]!]?.versions.at(-1)?.version !== Number(id[2])) problems.push(`the branch name says ${id[1]}@${id[2]} but that is not the version this PR adds`);
  return problems;
}

// ------------------------------------------------------------------ gallery

interface GameJson {
  id?: string;
  name?: string;
  description?: string;
  author?: string;
  github?: string;
  license?: string;
  screenshots?: string[];
}

const md = (s: unknown) => String(s ?? '').replace(/[|<>\n\r]/g, ' ').trim();

export function renderGallery(reg: Registry): string {
  const dir = join(root(), 'games');
  const ids = existsSync(dir) ? readdirSync(dir).filter((d) => statSync(join(dir, d)).isDirectory()).sort() : [];
  const rows: string[] = [];
  for (const id of ids) {
    let g: GameJson = {};
    try {
      g = loadJson<GameJson>(join(dir, id, 'game.json'));
    } catch {
      /* listed as incomplete */
    }
    const versions = reg.games[id]?.versions ?? [];
    const latest = latestApproved(reg, id);
    const status = latest ? `✅ v${latest.version}` : versions.length ? '⛔ revoked' : '⏳ pending review';
    const shot = g.screenshots?.[0] && /^assets\/[\w./-]+$/.test(g.screenshots[0]) ? `<img src="games/${id}/${g.screenshots[0]}" width="96" alt="">` : '';
    const install = latest ? `\`npm run game:install -- ${id}@${latest.version}\`` : '';
    const pin = latest ? `\`${latest.commit.slice(0, 12)}\`` : '';
    rows.push(`| ${shot} | **[${md(g.name) || id}](games/${id}/)**<br>\`${id}\`<br>${md(g.description)} | ${g.github ? `[@${md(g.github)}](https://github.com/${md(g.github)})` : md(g.author)} | ${md(g.license)} | ${status} ${pin} | ${install} |`);
  }
  return [
    '<!-- GALLERY:START (generated by `npm run gallery` from games/*/game.json + registry/approved.json, do not edit) -->',
    '| | Game | Author | License | Status | Install |',
    '|---|---|---|---|---|---|',
    ...(rows.length ? rows : ['| | _no games yet_ | | | | |']),
    '<!-- GALLERY:END -->',
  ].join('\n');
}

export function applyGallery(readme: string, gallery: string): string {
  const re = /<!-- GALLERY:START[\s\S]*?<!-- GALLERY:END -->/;
  if (!re.test(readme)) throw new Error('README.md has no GALLERY:START/END markers');
  return readme.replace(re, gallery);
}

// ------------------------------------------------------------------ CODEOWNERS

export function renderCodeowners(approvers: string[], maintainers: string[]): string {
  const all = (xs: string[]) => xs.map((x) => `@${x}`).join(' ');
  return [
    '# GENERATED from reviewers.json by `npm run codeowners` (CI checks they agree). See docs/APPROVAL.md.',
    '# Every path needs a review from an approver; registry and infrastructure need a maintainer.',
    `*                 ${all(approvers)}`,
    `/registry/        ${all(maintainers)}`,
    `/.github/         ${all(maintainers)}`,
    `/scripts/         ${all(maintainers)}`,
    `/reviewers.json   ${all(maintainers)}`,
    `/sdk.json         ${all(maintainers)}`,
    `/LICENSE          ${all(maintainers)}`,
    `/NOTICE           ${all(maintainers)}`,
    `/REUSE.toml       ${all(maintainers)}`,
    '',
  ].join('\n');
}

// ------------------------------------------------------------------ job summary

export function renderSummary(r: CheckReport): string {
  const icon: Record<string, string> = {pass: '✅', fail: '❌', warn: '⚠️', skip: '➖'};
  const lines = [
    `## game-check: \`${r.id}\` ${r.ok ? '✅ PASS' : '❌ FAIL'}`,
    '',
    `${r.summary.pass ?? 0} pass · ${r.summary.fail ?? 0} fail · ${r.summary.warn ?? 0} warn · ${r.summary.skip ?? 0} skip · validator v${r.validatorVersion} · engine.version ${r.metrics.engineVersion ?? '?'}`,
    '',
    '| | rule | result |',
    '|---|---|---|',
    ...r.rules.map((x) => `| ${icon[x.status] ?? x.status} | \`${x.id}\` | ${md(x.message)}${x.status !== 'pass' && x.details?.length ? `<br>${x.details.slice(0, 8).map(md).join('<br>')}` : ''} |`),
  ];
  return `${lines.join('\n')}\n`;
}

// ------------------------------------------------------------------ main

export function main(argv: string[], out: (s: string) => void = (s) => process.stdout.write(s)): number {
  const [cmd, ...rest] = argv;
  const f = flags(rest);
  switch (cmd) {
    case 'hash': {
      const dir = f.pos[0];
      if (!dir) throw new UsageError('hash <dir>');
      const h = hashDir(resolve(dir));
      out(f.has('--json') ? `${JSON.stringify(h, null, 2)}\n` : `${h.treeHash}\n`);
      return 0;
    }
    case 'scope': {
      const file = f.pos[0];
      const actor = f.one('--actor');
      if (!file || !actor) throw new UsageError('scope <changed-files.txt> --actor <login> [--head <dir>]');
      const head = f.one('--head');
      const r = scope(readFileSync(file, 'utf8').split('\n'), actor, loadReviewers(REVIEWERS()).maintainers, head ? resolve(head) : root(), f.one('--head-ref') ?? '');
      if (r.error) {
        console.error(r.error);
        return 1;
      }
      out(`game=${r.game ?? ''}\nkind=${r.kind ?? ''}\n`);
      return 0;
    }
    case 'registry-pr-check': {
      const changedFile = f.one('--changed'), base = f.one('--base'), headRef = f.one('--head-ref');
      if (!changedFile || !base || !headRef) throw new UsageError('registry-pr-check --changed <files.txt> --base <approved.json of main> --head-ref <branch>');
      const next = loadJson<Registry>(REGISTRY());
      const problems = registryPrProblems(readFileSync(changedFile, 'utf8').split('\n'), headRef, loadJson<Registry>(base), next);
      const readme = readFileSync(join(root(), 'README.md'), 'utf8');
      if (applyGallery(readme, renderGallery(next)) !== readme) problems.push('README gallery is out of date');
      const rv = loadReviewers(REVIEWERS());
      const co = join(root(), '.github/CODEOWNERS');
      if (!existsSync(co) || readFileSync(co, 'utf8') !== renderCodeowners(rv.approvers, rv.maintainers)) problems.push('.github/CODEOWNERS does not match reviewers.json');
      if (problems.length) {
        console.error(problems.join('\n'));
        return 1;
      }
      out(`registry PR OK: ${headRef}\n`);
      return 0;
    }
    case 'require-game-json':
    case 'check-game-json': {
      const id = f.pos[0] ?? '';
      if (!ID_RE.test(id)) throw new UsageError('check-game-json <id>');
      const r = checkGameJsonFile(join(root(), 'games'), id);
      for (const n of r.notes) out(`note: ${n}\n`);
      if (r.problems.length) {
        console.error(r.problems.join('\n'));
        return 1;
      }
      out(`games/${id}/game.json OK (licence ${(loadJson<{license: string}>(join(root(), 'games', id, 'game.json'))).license})\n`);
      return 0;
    }
    case 'is-approver': {
      const who = f.pos[0] ?? '';
      const ok = loadReviewers(REVIEWERS()).approvers.some((a) => a.toLowerCase() === who.toLowerCase());
      if (!ok) console.error(`'${who}' is not an approver in reviewers.json`);
      return ok ? 0 : 1;
    }
    case 'approve': {
      const id = f.one('--game'), commit = f.one('--commit'), dir = f.one('--dir'), report = f.one('--report'), sdkCommit = f.one('--sdk-commit');
      if (!id || !commit || !dir || !report || !sdkCommit) throw new UsageError('approve --game <id> --commit <sha> --dir <dir> --report <check.json> --approver <login> --sdk-commit <sha>');
      const reg = loadJson<Registry>(REGISTRY());
      const {treeHash, files} = hashDir(resolve(dir));
      const entry = approve(reg, loadReviewers(REVIEWERS()), {
        id,
        commit,
        files,
        treeHash,
        report: loadJson<CheckReport>(report),
        approvers: f.many('--approver'),
        gameJson: existsSync(join(dir, 'game.json')) ? loadJson(join(dir, 'game.json')) : {},
        sdkCommit,
        at: f.one('--at') ?? new Date().toISOString(),
      });
      const problems = verifyRegistry(reg);
      if (problems.length) throw new Error(`registry would become invalid: ${problems.join('; ')}`);
      saveRegistry(REGISTRY(), reg);
      out(`approved ${entry.tag} ${entry.treeHash} (commit ${entry.commit}) by ${entry.approvedBy.join(', ')}\n`);
      return 0;
    }
    case 'revoke': {
      const spec = f.pos[0], by = f.one('--by'), reason = f.one('--reason');
      if (!spec || !by || !reason) throw new UsageError('revoke <id>@<version> --by <login> --reason "<text>"');
      const reg = loadJson<Registry>(REGISTRY());
      const v = revoke(reg, loadReviewers(REVIEWERS()), spec, by, reason, f.one('--at') ?? new Date().toISOString());
      saveRegistry(REGISTRY(), reg);
      out(`revoked ${v.tag}: ${v.revoked!.reason}\n`);
      return 0;
    }
    case 'verify-registry': {
      const reg = loadJson<Registry>(REGISTRY());
      const problems = verifyRegistry(reg);
      const base = f.one('--base');
      if (base) problems.push(...verifyAppendOnly(loadJson<Registry>(base), reg));
      if (problems.length) {
        console.error(problems.join('\n'));
        return 1;
      }
      out(`registry OK (${Object.keys(reg.games).length} games, ${Object.values(reg.games).reduce((n, g) => n + g.versions.length, 0)} versions)\n`);
      return 0;
    }
    case 'gallery': {
      const readmePath = join(root(), 'README.md');
      const current = readFileSync(readmePath, 'utf8');
      const next = applyGallery(current, renderGallery(loadJson<Registry>(REGISTRY())));
      if (f.has('--check')) {
        if (next !== current) {
          console.error('README gallery is out of date: run `npm run gallery`');
          return 1;
        }
        return 0;
      }
      if (next !== current) writeFileSync(readmePath, next);
      out('gallery up to date\n');
      return 0;
    }
    case 'codeowners': {
      const r = loadReviewers(REVIEWERS());
      const path = join(root(), '.github/CODEOWNERS');
      const next = renderCodeowners(r.approvers, r.maintainers);
      const current = existsSync(path) ? readFileSync(path, 'utf8') : '';
      if (f.has('--check')) {
        if (current !== next) {
          console.error('.github/CODEOWNERS does not match reviewers.json: run `npm run codeowners`');
          return 1;
        }
        return 0;
      }
      if (current !== next) writeFileSync(path, next);
      out('CODEOWNERS up to date\n');
      return 0;
    }
    case 'summary': {
      const file = f.pos[0];
      if (!file) throw new UsageError('summary <check.json>');
      out(renderSummary(loadJson<CheckReport>(file)));
      return 0;
    }
    default:
      throw new UsageError('commands: hash, scope, registry-pr-check, check-game-json, is-approver, approve, revoke, verify-registry, gallery, codeowners, summary');
  }
}

const isMain = () => {
  try {
    return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(SCRIPT);
  } catch {
    return false;
  }
};
if (isMain()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof UsageError ? `usage: node scripts/workshop.ts ${e.message}` : e instanceof Error ? e.message : String(e));
    process.exitCode = e instanceof UsageError ? 2 : 1;
  }
}
