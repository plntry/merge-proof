import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { runGates } from '../src/gates.js';

test('runs argv gates without shell interpolation and records status', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'mergeproof-gates-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const passed = await runGates(root, { qualityGates: [{ id: 'pass', category: 'test', command: [process.execPath, '-e', 'process.exit(0)'], required: true, timeoutMs: 5000 }] });
  const failed = await runGates(root, { qualityGates: [{ id: 'fail', category: 'test', command: [process.execPath, '-e', 'process.exit(4)'], required: true, timeoutMs: 5000 }] });
  assert.equal(passed[0].status, 'passed');
  assert.equal(failed[0].status, 'failed');
  assert.equal(failed[0].required, true);
});

test('marks a timed out command as an execution error', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'mergeproof-timeout-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const [result] = await runGates(root, { qualityGates: [{ id: 'slow', category: 'test', command: [process.execPath, '-e', 'setTimeout(()=>{},5000)'], required: true, timeoutMs: 20 }] });
  assert.equal(result.status, 'error');
});
