// SPDX-FileCopyrightText: 2026 Vo Ngoc Quang Minh
// SPDX-License-Identifier: Apache-2.0

import {after, describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {hashDir, sha256Hex, treeHashOf} from './lib/hash.ts';
import {approve, latestApproved, revoke, verifyAppendOnly, verifyRegistry, type CheckReport, type Registry, type Reviewers} from './lib/registry.ts';
import {checkGameJsonFile, licenseProblem} from './lib/game-json.ts';
import {DEPENDABOT, REGISTRY_BOT, main, registryPrProblems, renderCodeowners, scope} from './workshop.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const temps: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'ws-test-'));
  temps.push(d);
  return d;
};
after(() => temps.forEach((d) => rmSync(d, {recursive: true, force: true})));

const SHA = (c: string) => c.repeat(40);
const reviewers: Reviewers = {approvers: ['MinhOmega', 'alice'], maintainers: ['MinhOmega'], minApprovals: 1, allowSelfApproval: true};
const report = (over: Partial<CheckReport> = {}): CheckReport => ({
  ok: true,
  id: 'acme--river',
  quick: false,
  validatorVersion: 2,
  sdkVersion: 1,
  summary: {pass: 44, fail: 0, warn: 0, skip: 2},
  metrics: {engineVersion: 1},
  rules: [
    {id: 'structure.game-json', status: 'pass', message: 'ok'},
    {id: 'tests.module', status: 'pass', message: 'ok'},
  ],
  ...over,
});
const files = (n: string) => [
  {path: 'engine.ts', size: 1, sha256: sha256Hex(`e${n}`)},
  {path: 'game.json', size: 1, sha256: sha256Hex(`g${n}`)},
];
const emptyReg = (): Registry => ({schemaVersion: 1, hashAlgorithm: 'sha256-tree-v1', games: {}});
const input = (n: string, over: Record<string, unknown> = {}) => {
  const fs = files(n);
  return {id: 'acme--river', commit: SHA(n), files: fs, treeHash: treeHashOf(fs), report: report(), approvers: ['MinhOmega'], gameJson: {license: 'MIT', github: 'acme'}, sdkCommit: SHA('f'), at: '2026-12-04T00:00:00.000Z', ...over};
};

describe('tree hash (sha256-tree-v1)', () => {
  it('matches the golden vector shared with the Puzzle Arena SDK', () => {
    const fs = [['b/c.ts', 'x'], ['a.txt', 'hello\n'], ['assets/π.json', '{}']].map(([path, data]) => ({path: path!, sha256: sha256Hex(data!)}));
    assert.equal(treeHashOf(fs), 'sha256:60bc1adf3f13c6e18928b5332bcfe5d64b57475b939a269d09eafe1876a9c948');
  });
  it('hashDir agrees with treeHashOf and ignores .DS_Store', () => {
    const d = tmp();
    mkdirSync(join(d, 'assets'));
    writeFileSync(join(d, 'a.txt'), 'hello\n');
    writeFileSync(join(d, 'assets/x.json'), '{}');
    writeFileSync(join(d, '.DS_Store'), 'junk');
    const h = hashDir(d);
    assert.deepEqual(h.files.map((f) => f.path), ['a.txt', 'assets/x.json']);
    assert.equal(h.treeHash, treeHashOf(h.files));
  });
});

describe('PR scope', () => {
  it('accepts one game, rejects two games, registry edits and removals by contributors', () => {
    const exists = 'example--home-tiles';
    assert.deepEqual(scope([`games/${exists}/engine.ts`, `games/${exists}/assets/a.png`], 'someone', ['MinhOmega']), {game: exists, error: null, kind: 'game'});
    assert.match(scope([`games/${exists}/engine.ts`, 'games/acme--b/engine.ts'], 'someone', ['MinhOmega']).error!, /one game per PR/);
    assert.match(scope([`games/${exists}/engine.ts`, 'registry/approved.json'], 'someone', ['MinhOmega']).error!, /only change files inside one games/);
    assert.match(scope(['games/acme--gone/engine.ts'], 'someone', ['MinhOmega']).error!, /removed/);
    assert.deepEqual(scope(['README.md', 'scripts/workshop.ts'], 'MinhOmega', ['MinhOmega']), {game: null, error: null, kind: 'infra'});
    // a new game exists only in the PR head (the job runs the base scripts on the extracted head)
    const head = tmp();
    mkdirSync(join(head, 'games/acme--new'), {recursive: true});
    assert.deepEqual(scope(['games/acme--new/engine.ts'], 'someone', ['MinhOmega'], head), {game: 'acme--new', error: null, kind: 'game'});
  });
});

describe('bot PRs (approve-workflow registry PRs, Dependabot)', () => {
  const RF = ['registry/approved.json', 'README.md'];
  it('registry PRs: only the bot, only a registry/<id>-v<n> branch, only approved.json + README', () => {
    assert.deepEqual(scope(RF, REGISTRY_BOT, [], ROOT, 'registry/acme--river-v2'), {game: null, error: null, kind: 'registry'});
    assert.match(scope(RF, REGISTRY_BOT, [], ROOT, 'main').error!, /registry\/<id>-v<version> branch/);
    assert.match(scope(RF, REGISTRY_BOT, [], ROOT, 'registry/acme--river-v2; rm').error!, /branch/);
    assert.match(scope([...RF, 'scripts/workshop.ts'], REGISTRY_BOT, [], ROOT, 'registry/acme--river-v2').error!, /also changed: scripts\/workshop\.ts/);
    assert.match(scope([...RF, 'games/acme--river/engine.ts'], REGISTRY_BOT, [], ROOT, 'registry/acme--river-v2').error!, /may only change/);
    assert.match(scope(['README.md'], REGISTRY_BOT, [], ROOT, 'registry/acme--river-v2').error!, /must change registry\/approved\.json/);
    // anyone else on a registry/* branch is a contributor: registry edits refused
    assert.match(scope(RF, 'mallory', ['MinhOmega'], ROOT, 'registry/acme--river-v2').error!, /only change files inside one games/);
  });
  it('Dependabot: only workflow files', () => {
    assert.deepEqual(scope(['.github/workflows/check.yml'], DEPENDABOT, []), {game: null, error: null, kind: 'infra'});
    assert.match(scope(['.github/workflows/check.yml', 'scripts/workshop.ts'], DEPENDABOT, []).error!, /may only change/);
    assert.match(scope(['registry/approved.json'], DEPENDABOT, []).error!, /may only change/);
  });
  it('registryPrProblems: exactly one appended version matching the branch, append-only', () => {
    const base = emptyReg();
    approve(base, reviewers, input('a'));
    const next = JSON.parse(JSON.stringify(base)) as Registry;
    approve(next, reviewers, input('b', {report: report({metrics: {engineVersion: 2}})}));
    assert.deepEqual(registryPrProblems(RF, 'registry/acme--river-v2', base, next), []);
    assert.match(registryPrProblems(RF, 'registry/acme--river-v3', base, next).join(), /branch name says acme--river@3/);
    assert.match(registryPrProblems(RF, 'registry/acme--river-v2', emptyReg(), next).join(), /exactly one approved version \(adds 2\)/);
    const tampered = JSON.parse(JSON.stringify(next)) as Registry;
    tampered.games['acme--river']!.versions[0]!.approvedBy = ['someone-else'];
    assert.match(registryPrProblems(RF, 'registry/acme--river-v2', base, tampered).join(), /modified/);
  });
  it('CLI registry-pr-check on a fixture: what the approve workflow runs before posting statuses', () => {
    const root = tmp();
    for (const p of ['README.md', 'reviewers.json', 'registry', 'games', '.github']) cpSync(join(ROOT, p), join(root, p), {recursive: true});
    process.env.WORKSHOP_ROOT = root;
    try {
      const base = join(root, 'approved.base.json');
      cpSync(join(root, 'registry/approved.json'), base);
      const reg = JSON.parse(readFileSync(base, 'utf8')) as Registry;
      const id = Object.keys(reg.games)[0] ?? 'example--home-tiles';
      const next = (reg.games[id]?.versions.at(-1)?.version ?? 0) + 1;
      const rep = join(root, 'check.json');
      writeFileSync(rep, JSON.stringify(report({id, metrics: {engineVersion: next}})));
      assert.equal(main(['approve', '--game', id, '--commit', SHA('e'), '--dir', join(root, 'games', id), '--report', rep, '--approver', 'MinhOmega', '--sdk-commit', SHA('d'), '--at', '2026-12-05T10:00:00.000Z'], () => {}), 0);
      const changed = join(root, 'changed.txt');
      writeFileSync(changed, 'registry/approved.json\nREADME.md\n');
      const args = ['registry-pr-check', '--changed', changed, '--base', base, '--head-ref', `registry/${id}-v${next}`];
      assert.equal(main(args, () => {}), 1); // README gallery not regenerated yet
      main(['gallery'], () => {});
      assert.equal(main(args, () => {}), 0);
      writeFileSync(changed, 'registry/approved.json\nREADME.md\nscripts/workshop.ts\n');
      assert.equal(main(args, () => {}), 1);
    } finally {
      delete process.env.WORKSHOP_ROOT;
    }
  });
});

describe('game.json licence', () => {
  it('requires one OSI-approved SPDX id', () => {
    assert.equal(licenseProblem('MIT'), null);
    assert.equal(licenseProblem('GPL-3.0-only'), null);
    assert.match(licenseProblem(undefined)!, /required/);
    assert.match(licenseProblem('CC-BY-NC-4.0')!, /not an OSI-approved/);
    assert.match(licenseProblem('Proprietary')!, /not an OSI-approved/);
    assert.match(licenseProblem('MIT OR Apache-2.0')!, /one id/);
  });
  it('check-game-json: id, handle and licence; copyleft is a note', () => {
    const root = tmp();
    const write = (g: object) => {
      mkdirSync(join(root, 'games/acme--x'), {recursive: true});
      writeFileSync(join(root, 'games/acme--x/game.json'), JSON.stringify(g));
    };
    assert.match(checkGameJsonFile(join(root, 'games'), 'acme--x').problems.join(), /is required/);
    write({id: 'acme--x', github: 'acme'});
    assert.match(checkGameJsonFile(join(root, 'games'), 'acme--x').problems.join(), /"license" is required/);
    write({id: 'acme--y', github: 'acme', license: 'MIT'});
    assert.match(checkGameJsonFile(join(root, 'games'), 'acme--x').problems.join(), /"id" must be 'acme--x'/);
    write({id: 'acme--x', github: 'acme', license: 'MPL-2.0'});
    const r = checkGameJsonFile(join(root, 'games'), 'acme--x');
    assert.deepEqual(r.problems, []);
    assert.match(r.notes.join(), /copyleft/);
    process.env.WORKSHOP_ROOT = root;
    try {
      write({id: 'acme--x', github: 'acme', license: 'CC-BY-NC-4.0'});
      assert.equal(main(['check-game-json', 'acme--x'], () => {}), 1);
      write({id: 'acme--x', github: 'acme', license: 'Apache-2.0'});
      assert.equal(main(['check-game-json', 'acme--x'], () => {}), 0);
    } finally {
      delete process.env.WORKSHOP_ROOT;
    }
  });
  it('approval refuses a non-OSI licence', () => {
    assert.throws(() => approve(emptyReg(), reviewers, input('a', {gameJson: {license: 'CC-BY-NC-4.0', github: 'acme'}})), /not an OSI-approved/);
  });
});

describe('registry', () => {
  it('approves, keeps versions increasing, refuses non-approvers and quick/failing reports', () => {
    const reg = emptyReg();
    const v1 = approve(reg, reviewers, input('a'));
    assert.equal(v1.tag, 'acme--river@1');
    assert.deepEqual(verifyRegistry(reg), []);
    assert.throws(() => approve(reg, reviewers, input('b')), /not greater than the last approved/);
    assert.throws(() => approve(reg, reviewers, input('b', {report: report({metrics: {engineVersion: 2}}), approvers: ['mallory']})), /not an approver/);
    assert.throws(() => approve(reg, reviewers, input('b', {report: report({quick: true, metrics: {engineVersion: 2}})})), /FULL check/);
    assert.throws(() => approve(reg, reviewers, input('b', {report: report({metrics: {engineVersion: 2}, rules: [{id: 'structure.game-json', status: 'pass', message: ''}, {id: 'tests.module', status: 'skip', message: '--no-tests'}]})})), /engine\.test\.ts/);
    assert.throws(() => approve(reg, reviewers, input('b', {report: report({ok: false, metrics: {engineVersion: 2}})})), /not passing/);
    assert.throws(() => approve(reg, reviewers, input('b', {treeHash: 'sha256:' + '0'.repeat(64), report: report({metrics: {engineVersion: 2}})})), /does not match/);
    approve(reg, reviewers, input('b', {report: report({metrics: {engineVersion: 2}})}));
    assert.equal(latestApproved(reg, 'acme--river')!.version, 2);
  });

  it('enforces minApprovals and self-approval settings', () => {
    const strict: Reviewers = {...reviewers, minApprovals: 2, allowSelfApproval: false};
    assert.throws(() => approve(emptyReg(), strict, input('a', {approvers: ['MinhOmega']})), /needs 2 approval/);
    assert.throws(() => approve(emptyReg(), strict, input('a', {approvers: ['MinhOmega', 'alice'], gameJson: {license: 'MIT', github: 'alice'}})), /other than the author/);
    assert.equal(approve(emptyReg(), strict, input('a', {approvers: ['MinhOmega', 'alice']})).approvedBy.length, 2);
  });

  it('revocation marks instead of deleting; append-only catches edits and removals', () => {
    const base = emptyReg();
    approve(base, reviewers, input('a'));
    const next = JSON.parse(JSON.stringify(base)) as Registry;
    revoke(next, reviewers, 'acme--river@1', 'MinhOmega', 'exfiltrates data', '2026-12-05T00:00:00.000Z');
    assert.deepEqual(verifyAppendOnly(base, next), []);
    assert.equal(latestApproved(next, 'acme--river'), null);
    assert.throws(() => revoke(next, reviewers, 'acme--river@1', 'MinhOmega', 'again', '2026-12-05T00:00:00.000Z'), /already revoked/);
    assert.throws(() => revoke(next, reviewers, 'acme--river@1', 'mallory', 'x', '2026-12-05T00:00:00.000Z'), /may not revoke/);

    const edited = JSON.parse(JSON.stringify(next)) as Registry;
    edited.games['acme--river']!.versions[0]!.treeHash = 'sha256:' + 'f'.repeat(64);
    assert.match(verifyAppendOnly(next, edited).join(), /modified/);
    const unrevoked = JSON.parse(JSON.stringify(next)) as Registry;
    delete unrevoked.games['acme--river']!.versions[0]!.revoked;
    assert.match(verifyAppendOnly(next, unrevoked).join(), /revocation was changed or removed/);
    assert.match(verifyAppendOnly(next, emptyReg()).join(), /game removed/);
  });

  it('verifyRegistry catches a tampered files list', () => {
    const reg = emptyReg();
    approve(reg, reviewers, input('a'));
    reg.games['acme--river']!.versions[0]!.files[0]!.sha256 = sha256Hex('evil');
    assert.match(verifyRegistry(reg).join(), /treeHash does not match its files list/);
  });
});

describe('CLI on a fixture workshop', () => {
  it('approve → gallery → revoke → gallery, CODEOWNERS in sync', () => {
    const root = tmp();
    for (const p of ['README.md', 'reviewers.json', 'registry', 'games', '.github']) cpSync(join(ROOT, p), join(root, p), {recursive: true});
    // start from an empty registry (the committed one already approves the example)
    writeFileSync(join(root, 'registry/approved.json'), JSON.stringify(emptyReg()));
    process.env.WORKSHOP_ROOT = root;
    try {
      const out: string[] = [];
      const run = (...args: string[]) => main(args, (s) => out.push(s));
      const id = 'example--home-tiles';
      const gameDir = join(root, 'games', id);
      const rep = join(root, 'check.json');
      writeFileSync(rep, JSON.stringify(report({id})));
      assert.equal(run('approve', '--game', id, '--commit', SHA('c'), '--dir', gameDir, '--report', rep, '--approver', 'MinhOmega', '--sdk-commit', SHA('d'), '--at', '2026-12-04T10:00:00.000Z'), 0);
      const reg = JSON.parse(readFileSync(join(root, 'registry/approved.json'), 'utf8')) as Registry;
      assert.equal(reg.games[id]!.versions[0]!.treeHash, hashDir(gameDir).treeHash);
      assert.equal(run('verify-registry'), 0);
      assert.equal(run('gallery'), 0);
      let readme = readFileSync(join(root, 'README.md'), 'utf8');
      assert.match(readme, /✅ v1 `cccccccccccc`/);
      assert.match(readme, /npm run game:install -- example--home-tiles@1/);
      assert.equal(run('gallery', '--check'), 0);
      assert.equal(run('revoke', `${id}@1`, '--by', 'MinhOmega', '--reason', 'test', '--at', '2026-12-04T11:00:00.000Z'), 0);
      assert.equal(run('gallery', '--check'), 1);
      run('gallery');
      readme = readFileSync(join(root, 'README.md'), 'utf8');
      assert.match(readme, /⛔ revoked/);
      assert.equal(run('codeowners', '--check'), 0);
    } finally {
      delete process.env.WORKSHOP_ROOT;
    }
  });

  it('the committed CODEOWNERS, registry and gallery are in sync', () => {
    assert.equal(readFileSync(join(ROOT, '.github/CODEOWNERS'), 'utf8'), renderCodeowners(['MinhOmega'], ['MinhOmega']));
    assert.equal(main(['verify-registry'], () => {}), 0);
    assert.equal(main(['gallery', '--check'], () => {}), 0);
  });
});
