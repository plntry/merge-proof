import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { readFile, realpath } from 'node:fs/promises';
const exec = promisify(execFile);

async function git(root, args, { maxBuffer = 12 * 1024 * 1024 } = {}) {
  try {
    return await exec('git', args, { cwd: root, timeout: 15000, maxBuffer, encoding: 'buffer', windowsHide: true });
  } catch (error) {
    const message = Buffer.from(error.stderr ?? '').toString('utf8').trim();
    throw new Error(message || `git ${args[0]} failed`);
  }
}

function parseNames(buffer) {
  const fields = buffer.toString('utf8').split('\0').filter(Boolean);
  const files = [];
  for (let index = 0; index < fields.length; index += 1) {
    const status = fields[index];
    if (status.startsWith('R') || status.startsWith('C')) { index += 1; files.push({ status: 'modified', path: fields[index] }); }
    else files.push({ status: status[0] === 'A' ? 'added' : status[0] === 'D' ? 'deleted' : 'modified', path: fields[++index] });
  }
  return files;
}

export async function collectChange(root, mode, { base = 'main', range, requirements, task } = {}) {
  const absoluteRoot = path.resolve(root);
  await git(absoluteRoot, ['rev-parse', '--show-toplevel']);
  let diffArgs; let source; let baseRef; let headRef;
  if (mode === 'working-tree') { diffArgs = ['diff', 'HEAD', '--binary']; source = 'working_tree'; baseRef = 'HEAD'; }
  else if (mode === 'staged') { diffArgs = ['diff', '--cached', '--binary']; source = 'staged'; baseRef = 'HEAD'; }
  else if (mode === 'base') { await validateRef(absoluteRoot, base); diffArgs = ['diff', '--merge-base', base, 'HEAD', '--binary']; source = 'branch'; baseRef = base; }
  else if (mode === 'range') {
    if (!/^[\w./-]+\.\.[\w./-]+$/.test(range ?? '') || range.includes('..', range.indexOf('..') + 2)) throw new Error('Invalid commit range');
    diffArgs = ['diff', range, '--binary']; source = 'commit_range'; [baseRef, headRef] = range.split('..');
    await validateRef(absoluteRoot, baseRef);
    await validateRef(absoluteRoot, headRef);
  } else throw new Error('Choose exactly one of --working-tree, --staged, --base <ref>, or --range <base..head>');
  if (mode !== 'range') headRef = 'HEAD';
  const nameArgs = diffArgs.filter((arg) => arg !== '--binary').concat(['--name-status', '-z', '--find-renames']);
  const [nameResult, diffResult] = await Promise.all([git(absoluteRoot, nameArgs), git(absoluteRoot, diffArgs)]);
  const changed = parseNames(nameResult.stdout);
  if (mode === 'working-tree') {
    const untracked = await git(absoluteRoot, ['ls-files', '--others', '--exclude-standard', '-z']);
    changed.push(...untracked.stdout.toString('utf8').split('\0').filter(Boolean).map((file) => ({ status: 'added', path: file })));
  }
  const changedFiles = [];
  let sourceBytes = 0;
  for (const entry of changed.slice(0, 100)) {
    if (entry.path.startsWith('/') || entry.path.includes('\\') || entry.path.split('/').includes('..')) throw new Error('Git returned an unsafe changed-file path');
    if (/(^|\/)(\.env(?:\.|$)|[^/]*(?:secret|credential|private-key)[^/]*|[^/]+\.(?:pem|key|p12|pfx))$/i.test(entry.path)) throw new Error(`Refusing to send sensitive-looking file ${entry.path}; remove it from the change before local analysis`);
    let content = '';
    if (entry.status !== 'deleted') {
      try {
        const result = mode === 'working-tree'
          ? await readSafeFile(absoluteRoot, entry.path)
          : (await git(absoluteRoot, ['show', mode === 'staged' ? `:${entry.path}` : `${headRef}:${entry.path}`], { maxBuffer: 256 * 1024 })).stdout.toString('utf8');
        content = result.slice(0, 100000);
        if (content.includes('\0')) content = '';
        sourceBytes += Buffer.byteLength(content);
        if (sourceBytes > 750000) throw new Error('Changed-file contents exceed the 750 KB local analysis limit');
      } catch { content = ''; }
    }
    changedFiles.push({ ...entry, additions: 0, deletions: 0, content });
  }
  let diff = diffResult.stdout.toString('utf8').slice(0, 500000);
  if (mode === 'working-tree') {
    const untracked = changed.filter((file) => file.status === 'added' && !nameResult.stdout.toString('utf8').includes(file.path));
    for (const file of untracked) {
      const content = changedFiles.find((item) => item.path === file.path)?.content ?? '';
      diff += `\ndiff --git a/${file.path} b/${file.path}\nnew file mode 100644\n--- /dev/null\n+++ b/${file.path}\n${content.split('\n').map((line) => `+${line}`).join('\n')}\n`;
    }
  }
  if (diffResult.stdout.length > 500000) throw new Error('Change diff exceeds the 500 KB local analysis limit');
  if (changed.length > 100) throw new Error('Local analysis is limited to 100 changed files');
  return { source, repository: path.basename(absoluteRoot), baseRef, headRef, title: `Local ${source.replace('_', ' ')} review`, description: null, requirements: task ?? (requirements ? await import('node:fs/promises').then(({ readFile }) => readFile(path.resolve(absoluteRoot, requirements), 'utf8')) : null), changedFiles, diff, repositoryRoot: absoluteRoot };
}

export async function isGitRepository(root) { try { await git(path.resolve(root), ['rev-parse', '--is-inside-work-tree']); return true; } catch { return false; } }

async function validateRef(root, ref) {
  if (!ref || ref.startsWith('-') || ref.includes('\0')) throw new Error('Invalid Git ref');
  await git(root, ['rev-parse', '--verify', '--end-of-options', ref]);
}

async function readSafeFile(root, relativePath) {
  const resolvedRoot = await realpath(root);
  const resolvedFile = await realpath(path.join(root, relativePath));
  const relative = path.relative(resolvedRoot, resolvedFile);
  if (!relative || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw new Error('Changed file resolves outside the repository root');
  return readFile(resolvedFile, 'utf8');
}
