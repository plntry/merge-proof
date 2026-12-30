import { readFile, mkdir, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';

const START = '<!-- mergeproof:managed:start -->';
const END = '<!-- mergeproof:managed:end -->';
const ROOT_GUIDANCE = `# MergeProof development contract

MergeProof independently reviews code produced by external developers and coding agents. It is not a code-writing agent.

## Repository structure

- \`apps/api\`: NestJS API, PostgreSQL persistence, BullMQ processing, repository tools, findings, and deterministic merge decisions.
- \`apps/web\`: Next.js review interface and typed API/SSE client.
- \`packages/cli\`: stack discovery, local Git review, project setup, docs, and approved quality-gate execution.
- \`evals\`: deterministic model fixtures and regression cases.

## Architecture and safety

- Keep probabilistic AI analysis separate from deterministic application policy.
- AnalysisProcessor owns queue-level workflow; AnalysisOrchestrator owns multi-agent coordination; ToolCallingAgentRunner owns the model/tool loop; ToolRegistry controls tool execution.
- RepositorySource abstracts fixture, local snapshot, and GitHub data. AgentRun is durable per-agent execution state; ToolCall is audit state.
- Human review never mutates original AI evidence. MergeDecisionEngine remains deterministic. Completed AgentRuns are reused.
- Trace events must never contain secrets, credentials, or source payloads.
- Tests and evals use fake AI by default. Never make paid OpenAI calls accidentally.
- Never give a model shell, filesystem, database, environment, or arbitrary HTTP access. Quality-gate commands come only from reviewed project configuration and run with shell interpolation disabled.
- Validate untrusted boundaries, avoid exposing secrets, and do not blindly change code to satisfy a finding without checking repository evidence.

## Development workflow

Read applicable AGENTS.md files and relevant docs before editing. Inspect existing architecture, reuse established abstractions, and make the smallest coherent change. Add regression tests, update durable docs when behavior or architecture changes, run configured quality gates, then run MergeProof on substantial local changes. Fix supported findings, explain unsupported ones, and re-run affected checks.

Do not introduce unnecessary dependencies or bypass established architecture without a documented reason. Never claim a check passed unless you ran it. Never commit credentials or generated local state.

## Definition of done

Changes have focused tests, required gates pass, MergeProof findings are reviewed, relevant docs are current, and the completion report lists the actual verification performed.`;

const API_GUIDANCE = `# API engineering guidance

NestJS modules group HTTP, orchestration, persistence, and integration boundaries. Controllers validate and route requests; services coordinate behavior; repositories own PostgreSQL queries.

- Keep transaction boundaries explicit and pass the transaction client to repository operations that participate in an atomic workflow.
- Add ordered SQL migrations for durable schema changes; keep them rerunnable where the migration runner expects it.
- Preserve the transactional outbox and BullMQ processing boundary.
- Agent runs are independently durable and leased. Preserve fencing and completed-run reuse.
- ToolRegistry is the only model-facing path to repository sources. Validate paths, bound outputs, set timeouts, and redact credentials.
- Keep provider configuration server-side. Tests, e2e, and evals use mocked providers and must not call paid APIs.
- Add focused unit tests and e2e coverage for externally observable behavior. Run API build, lint, tests, e2e, and evals when relevant.`;

const WEB_GUIDANCE = `# Web engineering guidance

The Next.js app is a review client; PostgreSQL-backed API state is authoritative.

- Keep API calls in the typed client layer and use SSE for live analysis snapshots; close streams on unmount and terminal status.
- Do not duplicate finding or merge-decision rules in the browser.
- Keep components accessible, typed, and focused. Show loading, error, and empty states for asynchronous data.
- Use shared design tokens and follow the installed Next.js documentation for this version.
- Add UI/API-client tests and run web lint, tests, and production build for relevant changes.`;

const EVAL_GUIDANCE = `# Evaluation guidance

- Use scripted fake model responses by default; evals must never require a paid OpenAI call.
- Keep golden fixtures small and tied to explicit requirements and expected findings.
- Protect against false positives as well as false negatives.
- Regressions must fail deterministically. Add cases for corrected behavior and preserve human-review and merge-decision invariants.`;

function replaceManaged(existing, body) {
  const section = `${START}\n${body.trim()}\n${END}`;
  const start = existing.indexOf(START);
  const end = existing.indexOf(END);
  if (start >= 0 && end >= start) return `${existing.slice(0, start)}${section}${existing.slice(end + END.length)}`;
  return `${existing.trim()}\n\n${section}\n`;
}

export async function writeManagedFile(file, body) {
  let existing = '';
  try { existing = await readFile(file, 'utf8'); } catch { /* New file. */ }
  const next = replaceManaged(existing, body);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, next, 'utf8');
  return next;
}

export async function checkManagedFile(file, body) {
  let existing = '';
  try { existing = await readFile(file, 'utf8'); } catch { return false; }
  const start = existing.indexOf(START);
  const end = existing.indexOf(END);
  if (start < 0 || end < start) return false;
  return existing.slice(start + START.length, end).trim() === body.trim();
}

function architectureDoc(profile) {
  return `# Architecture\n\n## Project shape\n\n${profile.projectName} is a ${profile.repositoryType} repository. Detected languages: ${profile.languages.join(', ') || 'not detected'}. Frameworks: ${profile.frameworks.join(', ') || 'not detected'}.\n\n## Applications\n\n${profile.applications.map((app) => `- \`${app.path}\`: ${app.languages.join(', ')}`).join('\n') || '- No application manifests detected; use the generic project workflow.'}\n\n## Architecture invariants\n\nDocument component ownership and dependency direction here as the project evolves. Keep external integrations behind explicit boundaries and keep deterministic policy separate from probabilistic analysis.`;
}

function developmentDoc(profile) {
  const commands = Object.entries(profile.commands).flatMap(([category, items]) => items.map((command) => `- ${category}: \`${command.join(' ')}\``)).join('\n');
  return `# Development\n\n## Detected setup\n\n${profile.commands.install ? `Install dependencies with \`${profile.commands.install}\`.` : 'No package installation command was detected; follow the relevant project toolchain.'}\n\n## Checks detected by MergeProof\n\n${commands || 'No standard build, lint, typecheck, test, or e2e commands were detected.'}\n\nDetected commands are suggestions. Review \`mergeproof.config.json\` and mark gates required only when they are part of the project contract.`;
}

function testingDoc(profile) {
  return `# Testing\n\nDetected test frameworks: ${profile.testFrameworks.join(', ') || 'none detected'}.\n\nUse focused unit tests for local logic, integration tests for persistence and external boundaries, and end-to-end tests for user-visible workflows. Mock network and paid AI providers by default. Keep fixtures representative and deterministic; avoid arbitrary test-count or coverage targets.`;
}

function securityDoc(profile) {
  return `# Security\n\nThis document is generated only when the repository contains security-relevant configuration or the project owner enables security documentation in \`mergeproof.config.json\`.\n\nDocument actual trust boundaries, authentication and authorization behavior, input validation, secret handling, external providers, sensitive data, and known limitations. Do not claim controls that are not implemented.`;
}

export async function initializeGuidance(root, profile, config) {
  await writeManagedFile(path.join(root, 'AGENTS.md'), ROOT_GUIDANCE);
  if (profile.applications.some((app) => app.path === 'apps/api')) await writeManagedFile(path.join(root, 'apps/api/AGENTS.md'), API_GUIDANCE);
  if (profile.applications.some((app) => app.path === 'apps/web')) await writeManagedFile(path.join(root, 'apps/web/AGENTS.md'), WEB_GUIDANCE);
  if (await exists(path.join(root, 'evals'))) await writeManagedFile(path.join(root, 'evals/AGENTS.md'), EVAL_GUIDANCE);
  await writeManagedFile(path.join(root, 'docs/architecture.md'), architectureDoc(profile));
  await writeManagedFile(path.join(root, 'docs/development.md'), developmentDoc(profile));
  await writeManagedFile(path.join(root, 'docs/testing.md'), testingDoc(profile));
  if (config.documentation?.security || profile.frameworks.length || profile.languages.includes('Python')) await writeManagedFile(path.join(root, 'docs/security.md'), securityDoc(profile));
  await mkdir(path.join(root, 'docs/decisions'), { recursive: true });
  const decisionsReadme = path.join(root, 'docs/decisions/README.md');
  try { await readFile(decisionsReadme, 'utf8'); } catch { await writeFile(decisionsReadme, '# Architecture decisions\n\nAdd an ADR here only when it records a meaningful architectural choice. Use `docs/decisions/template.md` as the format.\n', 'utf8'); }
  const template = path.join(root, 'docs/decisions/template.md');
  try { await readFile(template, 'utf8'); } catch { await writeFile(template, '# ADR NNN: Title\n\n- Status: proposed\n\n## Context\n\n## Decision\n\n## Consequences\n\n## Alternatives considered\n', 'utf8'); }
}

async function exists(file) { try { await stat(file); return true; } catch { return false; } }

export { ROOT_GUIDANCE, API_GUIDANCE, WEB_GUIDANCE, EVAL_GUIDANCE, architectureDoc, developmentDoc, testingDoc, securityDoc };
