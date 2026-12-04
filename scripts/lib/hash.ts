// SPDX-FileCopyrightText: 2026 Vo Ngoc Quang Minh
// SPDX-License-Identifier: Apache-2.0

/**
 * sha256-tree-v1: the content hash of a game directory. MUST stay byte-identical with the Puzzle Arena SDK
 * (scripts/game-pack.ts hashFiles, scripts/game-workshop.ts treeHash): both repos test the same golden vector.
 *
 *   treeHash = "sha256:" + hex(sha256( Σ over files sorted by path (JS string order):  path + "\0" + hex(sha256(bytes)) + "\n" ))
 *
 * Paths are relative to games/<id>/, use "/" separators, and are UTF-8. Directories, symlinks and .DS_Store are not
 * part of the tree (symlinks are rejected).
 */
import {createHash} from 'node:crypto';
import {lstatSync, readdirSync, readFileSync} from 'node:fs';
import {join, relative, sep} from 'node:path';

export interface FileEntry {
  path: string;
  size: number;
  sha256: string;
}

export const sha256Hex = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex');

const byPath = (a: {path: string}, b: {path: string}) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** tree hash from per-file digests (lets the registry be verified without the files) */
export function treeHashOf(entries: readonly {path: string; sha256: string}[]): string {
  const lines = entries.slice().sort(byPath).map((f) => `${f.path}\0${f.sha256}\n`).join('');
  return `sha256:${sha256Hex(lines)}`;
}

export function listTree(dir: string, base = dir, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    if (name === '.DS_Store') continue;
    const p = join(dir, name);
    const st = lstatSync(p);
    if (st.isSymbolicLink()) throw new Error(`symlink not allowed in a game: ${relative(base, p)}`);
    if (st.isDirectory()) listTree(p, base, out);
    else out.push(relative(base, p).split(sep).join('/'));
  }
  return out.sort();
}

export function hashDir(dir: string): {treeHash: string; files: FileEntry[]} {
  const files = listTree(dir).map((path) => {
    const data = readFileSync(join(dir, ...path.split('/')));
    return {path, size: data.length, sha256: sha256Hex(data)};
  });
  return {treeHash: treeHashOf(files), files};
}
