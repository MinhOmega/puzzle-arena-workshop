// SPDX-FileCopyrightText: 2026 Vo Ngoc Quang Minh
// SPDX-License-Identifier: Apache-2.0

/**
 * registry/approved.json: the list of approved game versions. Installs trust ONLY this file:
 * an entry pins {commit SHA, treeHash, per-file sha256}, so an install gets byte-for-byte what was approved.
 *
 * Rules (enforced by verifyRegistry / verifyAppendOnly, run in CI and by the approve workflow):
 *  - append-only: an existing version entry never changes, except that `revoked` may be added once;
 *  - versions of a game strictly increase (= engine.version), a version number is never reused, even if revoked;
 *  - treeHash must equal the hash recomputed from `files` (self-consistent, checkable without the files).
 */
import {readFileSync, writeFileSync} from 'node:fs';
import {licenseProblem} from './game-json.ts';
import {treeHashOf, type FileEntry} from './hash.ts';

export const ID_RE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*--[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const SHA_RE = /^[0-9a-f]{40}$/;
export const TREE_RE = /^sha256:[0-9a-f]{64}$/;
const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

export interface Revocation {
  at: string;
  by: string;
  reason: string;
}

export interface ApprovedVersion {
  version: number;
  commit: string;
  tag: string;
  treeHash: string;
  files: FileEntry[];
  approvedBy: string[];
  approvedAt: string;
  check: {ok: boolean; validatorVersion: number; summary: Record<string, number>};
  sdkVersion: number;
  sdkCommit: string;
  license: string;
  author: string;
  revoked?: Revocation;
}

export interface Registry {
  schemaVersion: 1;
  hashAlgorithm: 'sha256-tree-v1';
  games: Record<string, {versions: ApprovedVersion[]}>;
}

export interface Reviewers {
  approvers: string[];
  maintainers: string[];
  minApprovals: number;
  allowSelfApproval: boolean;
}

export const loadJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

export function saveRegistry(path: string, reg: Registry): void {
  const games = Object.fromEntries(Object.keys(reg.games).sort().map((id) => [id, reg.games[id]!]));
  writeFileSync(path, `${JSON.stringify({schemaVersion: reg.schemaVersion, hashAlgorithm: reg.hashAlgorithm, games}, null, 2)}\n`);
}

export function loadReviewers(path: string): Reviewers {
  const r = loadJson<Partial<Reviewers>>(path);
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string' && LOGIN_RE.test(s)) : []);
  const out: Reviewers = {
    approvers: list(r.approvers),
    maintainers: list(r.maintainers),
    minApprovals: Number.isInteger(r.minApprovals) && r.minApprovals! >= 1 ? r.minApprovals! : 1,
    allowSelfApproval: r.allowSelfApproval !== false,
  };
  if (!out.approvers.length) throw new Error('reviewers.json: at least one approver is required');
  if (out.minApprovals > out.approvers.length) throw new Error('reviewers.json: minApprovals exceeds the number of approvers');
  return out;
}

const sameLogin = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** structural + consistency checks of the whole registry; returns problems (empty = valid) */
export function verifyRegistry(reg: Registry): string[] {
  const bad: string[] = [];
  if (reg.schemaVersion !== 1) bad.push(`schemaVersion must be 1`);
  if (reg.hashAlgorithm !== 'sha256-tree-v1') bad.push(`hashAlgorithm must be sha256-tree-v1`);
  for (const [id, g] of Object.entries(reg.games ?? {})) {
    if (!ID_RE.test(id)) bad.push(`${id}: not a valid game id`);
    if (!Array.isArray(g?.versions) || !g.versions.length) {
      bad.push(`${id}: no versions`);
      continue;
    }
    let prev = 0;
    for (const v of g.versions) {
      const at = `${id}@${v.version}`;
      if (!Number.isInteger(v.version) || v.version <= prev) bad.push(`${at}: versions must be integers in strictly increasing order`);
      prev = Math.max(prev, Number(v.version) || 0);
      if (!SHA_RE.test(v.commit)) bad.push(`${at}: commit must be a full 40-hex SHA`);
      if (v.tag !== at) bad.push(`${at}: tag must be '${at}'`);
      if (!TREE_RE.test(v.treeHash)) bad.push(`${at}: bad treeHash`);
      if (!Array.isArray(v.files) || !v.files.length) bad.push(`${at}: files list missing`);
      else {
        for (const f of v.files) {
          if (typeof f.path !== 'string' || !f.path || f.path.startsWith('/') || f.path.split('/').some((s) => s === '..' || s === '' || s === '.')) bad.push(`${at}: unsafe path '${f.path}'`);
          if (!/^[0-9a-f]{64}$/.test(f.sha256)) bad.push(`${at}: bad sha256 for ${f.path}`);
        }
        if (treeHashOf(v.files) !== v.treeHash) bad.push(`${at}: treeHash does not match its files list`);
      }
      if (!Array.isArray(v.approvedBy) || !v.approvedBy.length) bad.push(`${at}: approvedBy is empty`);
      if (Number.isNaN(Date.parse(v.approvedAt))) bad.push(`${at}: approvedAt is not a date`);
      if (!v.check?.ok) bad.push(`${at}: approved without a passing check`);
      if (v.revoked && (!v.revoked.reason || Number.isNaN(Date.parse(v.revoked.at)) || !v.revoked.by)) bad.push(`${at}: revoked needs {at, by, reason}`);
    }
  }
  return bad;
}

/** every entry of `base` must still exist unchanged in `next`; only a `revoked` field may be added */
export function verifyAppendOnly(base: Registry, next: Registry): string[] {
  const bad: string[] = [];
  for (const [id, g] of Object.entries(base.games ?? {})) {
    const ng = next.games?.[id];
    if (!ng) {
      bad.push(`${id}: game removed from the registry (revoke versions instead)`);
      continue;
    }
    g.versions.forEach((v, i) => {
      const nv = ng.versions[i];
      const at = `${id}@${v.version}`;
      if (!nv) return bad.push(`${at}: version removed`);
      const {revoked: r0, ...a} = v;
      const {revoked: r1, ...b} = nv;
      if (JSON.stringify(a) !== JSON.stringify(b)) bad.push(`${at}: approved entry was modified`);
      if (r0 && JSON.stringify(r0) !== JSON.stringify(r1)) bad.push(`${at}: revocation was changed or removed`);
    });
  }
  return bad;
}

export interface CheckReport {
  ok: boolean;
  id: string;
  quick: boolean;
  validatorVersion: number;
  sdkVersion?: number;
  summary: Record<string, number>;
  metrics: {engineVersion?: number};
  rules: {id: string; status: string; message: string; details?: string[]}[];
}

export interface ApproveInput {
  id: string;
  commit: string;
  files: FileEntry[];
  treeHash: string;
  report: CheckReport;
  approvers: string[];
  gameJson: {license?: unknown; github?: unknown; author?: unknown};
  sdkCommit: string;
  at: string;
}

/** append a new approved version; throws with a clear reason when the approval is not allowed */
export function approve(reg: Registry, reviewers: Reviewers, input: ApproveInput): ApprovedVersion {
  const {id, report} = input;
  if (!ID_RE.test(id)) throw new Error(`'${id}' is not a valid game id`);
  if (!SHA_RE.test(input.commit)) throw new Error('commit must be a full 40-hex SHA');
  if (report.id !== id) throw new Error(`the check report is for '${report.id}', not '${id}'`);
  if (!report.ok) throw new Error('the check report is not passing');
  if (report.quick) throw new Error('approval needs a FULL check (not --quick)');
  if (report.rules.find((r) => r.id === 'tests.module')?.status !== 'pass') throw new Error("approval needs the game's own engine.test.ts to have run and passed (no --no-tests)");
  if (!report.rules.some((r) => r.id === 'structure.game-json' && r.status !== 'fail') || !input.files.some((f) => f.path === 'game.json')) {
    throw new Error('game.json is required in the workshop');
  }
  const licence = licenseProblem(input.gameJson.license);
  if (licence) throw new Error(licence);
  const version = report.metrics.engineVersion;
  if (!Number.isInteger(version) || version! < 1) throw new Error('the report has no engine.version');
  const author = typeof input.gameJson.github === 'string' ? input.gameJson.github : '';
  const approvers = [...new Map(input.approvers.map((a) => [a.toLowerCase(), a])).values()];
  for (const a of approvers) if (!reviewers.approvers.some((r) => sameLogin(r, a))) throw new Error(`'${a}' is not an approver (reviewers.json)`);
  const counted = reviewers.allowSelfApproval ? approvers : approvers.filter((a) => !sameLogin(a, author));
  if (counted.length < reviewers.minApprovals) {
    throw new Error(`needs ${reviewers.minApprovals} approval(s) from reviewers.json approvers${reviewers.allowSelfApproval ? '' : ' other than the author'}, got ${counted.length}`);
  }
  if (treeHashOf(input.files) !== input.treeHash) throw new Error('treeHash does not match the files');
  const game = (reg.games[id] ??= {versions: []});
  const last = game.versions.at(-1);
  if (last && version! <= last.version) throw new Error(`version ${version} is not greater than the last approved ${id}@${last.version} (bump engine.version)`);
  if (game.versions.some((v) => v.commit === input.commit && v.treeHash === input.treeHash)) throw new Error('this exact content is already approved');
  const entry: ApprovedVersion = {
    version: version!,
    commit: input.commit,
    tag: `${id}@${version}`,
    treeHash: input.treeHash,
    files: input.files,
    approvedBy: approvers,
    approvedAt: input.at,
    check: {ok: report.ok, validatorVersion: report.validatorVersion, summary: report.summary},
    sdkVersion: report.sdkVersion ?? 1,
    sdkCommit: input.sdkCommit,
    license: String(input.gameJson.license ?? ''),
    author,
  };
  game.versions.push(entry);
  return entry;
}

export function revoke(reg: Registry, reviewers: Reviewers, spec: string, by: string, reason: string, at: string): ApprovedVersion {
  const m = /^(.+)@(\d+)$/.exec(spec);
  if (!m) throw new Error(`expected <id>@<version>, got '${spec}'`);
  const [, id, ver] = m;
  if (!reviewers.approvers.some((r) => sameLogin(r, by)) && !reviewers.maintainers.some((r) => sameLogin(r, by))) throw new Error(`'${by}' may not revoke (reviewers.json)`);
  if (!reason.trim()) throw new Error('a reason is required');
  const v = reg.games[id!]?.versions.find((x) => x.version === Number(ver));
  if (!v) throw new Error(`${spec} is not in the registry`);
  if (v.revoked) throw new Error(`${spec} is already revoked`);
  v.revoked = {at, by, reason: reason.trim()};
  return v;
}

/** latest non-revoked version of each game */
export function latestApproved(reg: Registry, id: string): ApprovedVersion | null {
  const vs = reg.games[id]?.versions ?? [];
  for (let i = vs.length - 1; i >= 0; i--) if (!vs[i]!.revoked) return vs[i]!;
  return null;
}
