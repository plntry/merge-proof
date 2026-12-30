import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverProject, configTemplate, loadProjectConfig } from '../src/project.js';
import { writeManagedFile, checkManagedFile } from '../src/managed.js';

test('discovers a Node monorepo and detected commands', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'mergeproof-discovery-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, 'pnpm-workspace.yaml'), 'packages: [apps/*]');
  await writeFile(path.join(root, 'pnpm-lock.yaml'), '');
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'sample', scripts: { build: 'next build', test: 'vitest run' }, devDependencies: { next: '16', vitest: '4', eslint: '9' } }));
  await mkdir(path.join(root, 'apps', 'web'), { recursive: true });
  await writeFile(path.join(root, 'apps', 'web', 'package.json'), JSON.stringify({ name: 'web', scripts: { build: 'next build' }, dependencies: { next: '16', react: '19' } }));
  const profile = await discoverProject(root);
  assert.equal(profile.repositoryType, 'single-project');
  assert.deepEqual(profile.languages, ['JavaScript']);
  assert.ok(profile.frameworks.includes('Next.js'));
  assert.ok(profile.applications.some((app) => app.path === 'apps/web'));
  assert.ok(profile.commands.build.length);
  assert.ok(configTemplate(profile).qualityGates.every((gate) => !gate.required));
});

test('unknown stacks fall back to a useful generic profile', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'mergeproof-generic-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, 'README.md'), 'Unknown stack');
  const profile = await discoverProject(root);
  assert.deepEqual(profile.languages, []);
  assert.equal(profile.repositoryType, 'single-project');
  assert.deepEqual(profile.commands.build, []);
});

test('managed sections preserve human text and are idempotent', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'mergeproof-managed-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'AGENTS.md');
  await writeFile(file, '# Human rules\n\nKeep this section.\n');
  const first = await writeManagedFile(file, 'Generated rules');
  const second = await writeManagedFile(file, 'Generated rules');
  assert.equal(first, second);
  assert.match(await readFile(file, 'utf8'), /Keep this section/);
  assert.equal(await checkManagedFile(file, 'Generated rules'), true);
  assert.equal(await checkManagedFile(file, 'Different'), false);
});

test('validates config gate command argv and required flags', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'mergeproof-config-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(path.join(root, 'mergeproof.config.json'), JSON.stringify({ version: 1, projectName: 'test', qualityGates: [{ id: 'test', category: 'test', command: ['pnpm', 'test'], required: true }] }));
  assert.equal((await loadProjectConfig(root)).qualityGates[0].required, true);
  await writeFile(path.join(root, 'mergeproof.config.json'), '{"version":2}');
  await assert.rejects(loadProjectConfig(root), /invalid/);
});
