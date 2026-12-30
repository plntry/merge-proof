#!/usr/bin/env node
import { writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { discoverProject, configTemplate, loadProjectConfig } from './project.js';
import { collectChange, isGitRepository } from './git.js';
import { runGates } from './gates.js';
import { initializeGuidance, ROOT_GUIDANCE, API_GUIDANCE, WEB_GUIDANCE, EVAL_GUIDANCE, architectureDoc, developmentDoc, testingDoc, securityDoc, checkManagedFile } from './managed.js';

export const EXIT = { READY: 0, NEEDS_REVIEW: 1, BLOCKED: 2, ERROR: 3 };

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const values = { command, _: [] };
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token.startsWith('--')) { values._.push(token); continue; }
    const key = token.slice(2);
    if (key === 'working-tree' || key === 'staged' || key === 'check' || key === 'write' || key === 'json') values[key] = true;
    else values[key] = rest[++index];
  }
  return values;
}

function writeResult(data, format) {
  if (format === 'json') process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  else process.stdout.write(`${data}\n`);
}

function expectedManaged(root, profile, config) {
  const files = [
    ['AGENTS.md', ROOT_GUIDANCE], ['docs/architecture.md', architectureDoc(profile)],
    ['docs/development.md', developmentDoc(profile)], ['docs/testing.md', testingDoc(profile)],
  ];
  if (profile.applications.some((app) => app.path === 'apps/api')) files.push(['apps/api/AGENTS.md', API_GUIDANCE]);
  if (profile.applications.some((app) => app.path === 'apps/web')) files.push(['apps/web/AGENTS.md', WEB_GUIDANCE]);
  if (config.documentation?.security || profile.frameworks.length || profile.languages.includes('Python')) files.push(['docs/security.md', securityDoc(profile)]);
  return files.map(([file, body]) => [path.join(root, file), body]);
}

async function addEvalGuidance(root, files) {
  try { const details = await stat(path.join(root, 'evals')); if (details.isDirectory()) files.push([path.join(root, 'evals/AGENTS.md'), EVAL_GUIDANCE]); } catch { /* No eval tree. */ }
  return files;
}

async function init(root) {
  const profile = await discoverProject(root);
  let config = await loadProjectConfig(root);
  if (!config) {
    config = configTemplate(profile);
    await writeFile(path.join(root, 'mergeproof.config.json'), `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  }
  await initializeGuidance(root, profile, config);
  return { profile, config };
}

async function apiBaseUrl() {
  const raw = process.env.MERGEPROOF_API_URL ?? 'http://127.0.0.1:3001';
  const url = new URL(raw);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Local analysis requires MERGEPROOF_API_URL to target a loopback host');
  return url;
}

async function consumeSnapshot(response) {
  if (!response.ok || !response.body) throw new Error(`MergeProof API rejected local analysis (${response.status}): ${await response.text()}`);
  const { analysisRunId } = await response.json();
  const base = await apiBaseUrl();
  const eventsUrl = new URL(`/analysis-runs/${analysisRunId}/events`, base);
  const stream = await fetch(eventsUrl);
  if (!stream.ok || !stream.body) throw new Error(`Unable to follow analysis run (${stream.status})`);
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let latest;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';
    for (const event of events) {
      const data = event.split('\n').find((line) => line.startsWith('data:'))?.slice(5).trim();
      if (!data) continue;
      latest = JSON.parse(data);
      if (['completed', 'failed', 'needs_review'].includes(latest.status)) { await reader.cancel(); return { analysisRunId, ...latest }; }
    }
  }
  return { analysisRunId, ...latest };
}

export async function run(argv = process.argv.slice(2), cwd = process.cwd()) {
  const options = parseArgs(argv);
  const root = path.resolve(cwd);
  if (!options.command || options.command === 'help' || options.command === '--help') {
    writeResult('MergeProof\n\nCommands: init, doctor, analyze, check, docs --check|--write\n\nLocal analysis: mergeproof analyze --working-tree|--staged|--base <ref>|--range <base..head> [--task text|--requirements file] [--format json]', 'text');
    return EXIT.READY;
  }
  try {
    if (options.command === 'init') {
      const { profile, config } = await init(root);
      writeResult(options.format === 'json' ? { initialized: true, profile, config } : `MergeProof initialized\nDetected: ${profile.languages.join(', ') || 'generic'}; ${profile.repositoryType}\nCommands: ${Object.values(profile.commands).flat().map((cmd) => cmd.join(' ')).join(', ') || 'none detected'}\nReview optional gates in mergeproof.config.json and mark required gates explicitly.`, options.format);
      return EXIT.READY;
    }
    if (options.command === 'docs') {
      const profile = await discoverProject(root);
      const config = await loadProjectConfig(root);
      if (!config) throw new Error('Run `mergeproof init` to create mergeproof.config.json first');
      if (options.check) {
        const stale = [];
        for (const [file, body] of await addEvalGuidance(root, expectedManaged(root, profile, config))) if (!await checkManagedFile(file, body)) stale.push(path.relative(root, file));
        writeResult(options.format === 'json' ? { upToDate: stale.length === 0, stale } : stale.length ? `Managed documentation is stale:\n${stale.map((file) => `- ${file}`).join('\n')}` : 'Managed documentation is up to date.', options.format);
        return stale.length ? EXIT.NEEDS_REVIEW : EXIT.READY;
      }
      if (options.write) { await initializeGuidance(root, profile, config); writeResult('MergeProof-managed docs and guidance updated.'); return EXIT.READY; }
      throw new Error('Choose `docs --check` or `docs --write`');
    }
    if (options.command === 'doctor') {
      const checks = [];
      checks.push({ id: 'git', status: await isGitRepository(root) ? 'passed' : 'failed', summary: 'Git repository' });
      let profile; let config;
      try { profile = await discoverProject(root); config = await loadProjectConfig(root); checks.push({ id: 'project', status: 'passed', summary: `${profile.repositoryType}; ${profile.languages.join(', ') || 'generic stack'}` }); }
      catch (error) { checks.push({ id: 'project', status: 'failed', summary: error.message }); }
      checks.push({ id: 'config', status: config ? 'passed' : 'failed', summary: config ? 'mergeproof.config.json is valid' : 'Run mergeproof init to create config' });
      if (config && profile) {
        for (const [file, body] of await addEvalGuidance(root, expectedManaged(root, profile, config))) checks.push({ id: `managed:${path.relative(root, file)}`, status: await checkManagedFile(file, body) ? 'passed' : 'failed', summary: 'Managed instructions/docs' });
      }
      const failed = checks.filter((check) => check.status !== 'passed');
      writeResult(options.format === 'json' ? { checks, exitCode: failed.length ? EXIT.NEEDS_REVIEW : EXIT.READY } : checks.map((check) => `${check.status === 'passed' ? '✓' : '✗'} ${check.id}: ${check.summary}`).join('\n'));
      return failed.length ? EXIT.NEEDS_REVIEW : EXIT.READY;
    }
    if (options.command === 'check') {
      const config = await loadProjectConfig(root);
      if (!config) throw new Error('Run `mergeproof init` to create mergeproof.config.json first');
      const gates = await runGates(root, config);
      const requiredFailures = gates.filter((gate) => gate.required && gate.status !== 'passed');
      const output = { gates: gates.map(({ output: _output, ...gate }) => gate), decision: requiredFailures.length ? 'blocked' : 'ready' };
      writeResult(options.format === 'json' ? output : `${gates.map((gate) => `${gate.status === 'passed' ? 'PASS' : gate.status.toUpperCase()} ${gate.id}${gate.required ? ' (required)' : ' (optional)'}: ${gate.summary}`).join('\n') || 'No quality gates configured.'}\nDecision: ${output.decision.toUpperCase()}`);
      return requiredFailures.length ? EXIT.BLOCKED : EXIT.READY;
    }
    if (options.command === 'analyze') {
      const modes = ['working-tree', 'staged'].filter((mode) => options[mode]);
      if (options.base) modes.push('base');
      if (options.range) modes.push('range');
      if (modes.length !== 1) throw new Error('Choose exactly one local analysis mode');
      const config = await loadProjectConfig(root);
      if (!config) throw new Error('Run `mergeproof init` to create mergeproof.config.json first');
      const profile = await discoverProject(root);
      const change = await collectChange(root, modes[0], { base: options.base, range: options.range, task: options.task, requirements: options.requirements });
      const gateResults = await runGates(root, config);
      const api = await apiBaseUrl();
      const { repositoryRoot: _repositoryRoot, ...changeContext } = change;
      const response = await fetch(new URL('/analysis-runs/local', api), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ projectProfile: profile, changeContext, qualityGates: gateResults.map(({ output: _output, ...gate }) => gate) }) });
      const result = await consumeSnapshot(response);
      const [assessmentResponse, findingsResponse] = await Promise.all([
        fetch(new URL(`/analysis-runs/${result.analysisRunId}/assessment`, api)),
        fetch(new URL(`/analysis-runs/${result.analysisRunId}/findings`, api)),
      ]);
      const assessment = assessmentResponse.ok ? await assessmentResponse.json() : null;
      const findings = findingsResponse.ok ? await findingsResponse.json() : [];
      const decision = assessment?.decision ?? (gateResults.some((gate) => gate.required && gate.status !== 'passed') ? 'blocked' : result.status);
      const output = { analysisRunId: result.analysisRunId, decision, riskScore: assessment?.riskScore ?? null, findings, qualityGates: gateResults.map(({ output: _output, ...gate }) => gate), status: result.status };
      writeResult(options.format === 'json' ? output : `MergeProof\n\nChange\n  ${change.source} vs ${change.baseRef ?? 'HEAD'}\n  ${change.changedFiles.length} files changed\n\nQuality Gates\n${gateResults.map((gate) => `  ${gate.id.padEnd(20)} ${gate.status.toUpperCase()}`).join('\n') || '  none configured'}\n\nDecision\n  ${String(decision).toUpperCase()}\nRisk score\n  ${output.riskScore ?? 'pending'}/100\nAnalysis run\n  ${output.analysisRunId}`);
      return decision === 'blocked' ? EXIT.BLOCKED : decision === 'needs_review' ? EXIT.NEEDS_REVIEW : EXIT.READY;
    }
    throw new Error(`Unknown command: ${options.command}`);
  } catch (error) {
    writeResult(`MergeProof error: ${error instanceof Error ? error.message : String(error)}`);
    return EXIT.ERROR;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await run();
