import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { collectChange } from '../src/git.js';
const exec = promisify(execFile);
async function runGit(root, ...args) { await exec('git', args, { cwd: root }); }

async function repository(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'mergeproof-git-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await runGit(root, 'init', '-b', 'main');
  await runGit(root, 'config', 'user.email', 'mergeproof@example.test');
  await runGit(root, 'config', 'user.name', 'MergeProof Test');
  await writeFile(path.join(root, 'base.txt'), 'base\n');
  await runGit(root, 'add', '.'); await runGit(root, 'commit', '-m', 'initial');
  return root;
}

test('collects working-tree changes, untracked files, and paths with spaces', async (t) => {
  const root = await repository(t);
  await writeFile(path.join(root, 'base.txt'), 'changed\n');
  await writeFile(path.join(root, 'new file.txt'), 'added line\n');
  const result = await collectChange(root, 'working-tree');
  assert.equal(result.source, 'working_tree');
  assert.equal(result.changedFiles.length, 2);
  assert.ok(result.changedFiles.some((file) => file.path === 'new file.txt' && file.content.includes('added line')));
  assert.match(result.diff, /new file mode/);
});

test('collects staged, base-branch, and commit-range changes', async (t) => {
  const root = await repository(t);
  await writeFile(path.join(root, 'base.txt'), 'staged\n');
  await runGit(root, 'add', 'base.txt');
  assert.equal((await collectChange(root, 'staged')).changedFiles.length, 1);
  await runGit(root, 'commit', '-m', 'feature');
  await runGit(root, 'branch', 'feature');
  assert.equal((await collectChange(root, 'base', { base: 'HEAD^' })).source, 'branch');
  const head = (await exec('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim();
  const base = (await exec('git', ['rev-parse', 'HEAD^'], { cwd: root })).stdout.trim();
  const range = await collectChange(root, 'range', { range: `${base}..${head}` });
  assert.equal(range.source, 'commit_range');
  assert.equal(range.changedFiles.length, 1);
});

test('rejects invalid refs and sensitive files', async (t) => {
  const root = await repository(t);
  await assert.rejects(collectChange(root, 'base', { base: '--upload-pack=x' }), /Invalid Git ref/);
  await writeFile(path.join(root, '.env'), 'TOKEN=secret\n');
  await assert.rejects(collectChange(root, 'working-tree'), /sensitive-looking file/);
});
