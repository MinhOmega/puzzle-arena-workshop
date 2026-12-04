// SPDX-FileCopyrightText: 2026 Vo Ngoc Quang Minh
// SPDX-License-Identifier: Apache-2.0

/**
 * game.json checks done by the workshop itself, independent of the SDK version pinned in sdk.json: a PR or an
 * approval is refused when the licence is missing or not OSI-approved, whatever the validator says.
 */
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';

/** OSI-approved SPDX identifiers (https://opensource.org/licenses), the same list as the SDK validator */
export const OSI_LICENSES = new Set([
  '0BSD', 'AFL-3.0', 'AGPL-3.0-only', 'AGPL-3.0-or-later', 'Apache-2.0', 'Artistic-2.0', 'BlueOak-1.0.0', 'BSD-1-Clause',
  'BSD-2-Clause', 'BSD-2-Clause-Patent', 'BSD-3-Clause', 'BSL-1.0', 'CDDL-1.0', 'CECILL-2.1', 'ECL-2.0', 'EPL-1.0',
  'EPL-2.0', 'EUPL-1.2', 'GPL-2.0-only', 'GPL-2.0-or-later', 'GPL-3.0-only', 'GPL-3.0-or-later', 'ISC',
  'LGPL-2.1-only', 'LGPL-2.1-or-later', 'LGPL-3.0-only', 'LGPL-3.0-or-later', 'MIT', 'MIT-0', 'MPL-2.0', 'MS-PL',
  'MulanPSL-2.0', 'NCSA', 'OSL-3.0', 'PostgreSQL', 'UPL-1.0', 'Unlicense', 'Zlib',
]);
const COPYLEFT_RE = /^(AGPL|GPL|LGPL|MPL|EPL|EUPL|CDDL|OSL|CECILL|MS-RL)/;
const GITHUB_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;

export function licenseProblem(license: unknown): string | null {
  if (license === undefined || license === null || license === '') return 'game.json: "license" is required (an OSI-approved SPDX id, e.g. MIT, Apache-2.0, BSD-3-Clause)';
  if (typeof license !== 'string') return 'game.json: "license" must be a string SPDX id';
  if (!OSI_LICENSES.has(license)) return `game.json: license '${license}' is not an OSI-approved SPDX id (one id, e.g. MIT, Apache-2.0, BSD-3-Clause; see CONTRIBUTING.md)`;
  return null;
}

export const isCopyleft = (license: string) => COPYLEFT_RE.test(license);

/** problems with games/<id>/game.json (empty = fine); notes are informational */
export function checkGameJsonFile(gamesDir: string, id: string): {problems: string[]; notes: string[]} {
  const p = join(gamesDir, id, 'game.json');
  if (!existsSync(p)) return {problems: [`games/${id}/game.json is required (CONTRIBUTING.md)`], notes: []};
  let g: Record<string, unknown>;
  try {
    g = JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
  } catch (e) {
    return {problems: [`games/${id}/game.json is not valid JSON: ${e instanceof Error ? e.message : String(e)}`], notes: []};
  }
  const problems: string[] = [], notes: string[] = [];
  if (g.id !== id) problems.push(`game.json: "id" must be '${id}' (the folder name)`);
  if (typeof g.github !== 'string' || !GITHUB_RE.test(g.github)) problems.push('game.json: "github" must be your GitHub handle');
  const lic = licenseProblem(g.license);
  if (lic) problems.push(lic);
  else if (isCopyleft(g.license as string)) notes.push(`licence ${g.license} is copyleft: deployments that serve the game must meet its source-sharing terms`);
  return {problems, notes};
}
