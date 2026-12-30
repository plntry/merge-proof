import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { detectStacks } from './adapters.js';

const manifestLanguages = new Map([
  ['package.json', 'JavaScript'], ['pyproject.toml', 'Python'], ['requirements.txt', 'Python'],
  ['go.mod', 'Go'], ['Cargo.toml', 'Rust'], ['pom.xml', 'Java'], ['build.gradle', 'Java'],
  ['build.gradle.kts', 'Kotlin'], ['Gemfile', 'Ruby'], ['composer.json', 'PHP'],
]);

async function exists(file) {
  try { await stat(file); return true; } catch { return false; }
}

export async function discoverProject(root) {
  const absoluteRoot = path.resolve(root);
  const rootEntries = await readdir(absoluteRoot, { withFileTypes: true });
  const languages = new Set();
  const frameworks = new Set();
  const buildSystems = new Set();
  const testFrameworks = new Set();
  const lintTools = new Set();
  const formatTools = new Set();
  const packageManagers = new Set();
  const applications = [];
  const commands = { install: undefined, build: [], lint: [], test: [], typecheck: [], e2e: [] };
  const files = new Set(rootEntries.map((entry) => entry.name));

  if (files.has('pnpm-workspace.yaml')) packageManagers.add('pnpm');
  if (files.has('pnpm-lock.yaml')) packageManagers.add('pnpm');
  if (files.has('yarn.lock')) packageManagers.add('yarn');
  if (files.has('package-lock.json')) packageManagers.add('npm');
  if (files.has('poetry.lock')) packageManagers.add('poetry');
  if (files.has('uv.lock')) packageManagers.add('uv');
  if (files.has('Cargo.lock')) packageManagers.add('cargo');
  if (files.has('go.sum')) packageManagers.add('go');

  for (const adapter of detectStacks(files)) {
    for (const language of adapter.languages) languages.add(language);
    buildSystems.add(adapter.id);
  }
  if ([...files].some((file) => file.endsWith('.csproj') || file.endsWith('.sln'))) buildSystems.add('.NET');
  for (const [manifest, language] of manifestLanguages) if (files.has(manifest)) buildSystems.add(manifest === 'package.json' ? 'npm scripts' : manifest);

  let projectName = path.basename(absoluteRoot);
  if (files.has('package.json')) {
    try {
      const packageJson = JSON.parse(await readFile(path.join(absoluteRoot, 'package.json'), 'utf8'));
      projectName = packageJson.name || projectName;
      const scripts = packageJson.scripts || {};
      commands.install = packageManagers.has('pnpm') ? 'pnpm install' : packageManagers.has('yarn') ? 'yarn install' : 'npm install';
      for (const [name, category] of [['build', 'build'], ['lint', 'lint'], ['test', 'test'], ['typecheck', 'typecheck'], ['type-check', 'typecheck'], ['test:e2e', 'e2e']]) {
        if (scripts[name]) commands[category].push(packageManagers.has('pnpm') ? ['pnpm', name] : packageManagers.has('yarn') ? ['yarn', name] : ['npm', 'run', name]);
      }
      if (packageJson.dependencies?.next || packageJson.devDependencies?.next) frameworks.add('Next.js');
      if (packageJson.dependencies?.['@nestjs/core'] || packageJson.devDependencies?.['@nestjs/core']) frameworks.add('NestJS');
      if (packageJson.dependencies?.react || packageJson.devDependencies?.react) frameworks.add('React');
      if (packageJson.devDependencies?.vitest || packageJson.dependencies?.vitest) testFrameworks.add('Vitest');
      if (packageJson.devDependencies?.jest || packageJson.dependencies?.jest) testFrameworks.add('Jest');
      if (packageJson.devDependencies?.eslint || packageJson.dependencies?.eslint) lintTools.add('ESLint');
      if (packageJson.devDependencies?.prettier || packageJson.dependencies?.prettier) formatTools.add('Prettier');
    } catch { /* Invalid manifests are reported by doctor/config checks, not discovery. */ }
  }
  if (files.has('pyproject.toml')) {
    const pyproject = await readFile(path.join(absoluteRoot, 'pyproject.toml'), 'utf8');
    if (/\[tool\.pytest/.test(pyproject) || /pytest/.test(pyproject)) testFrameworks.add('pytest');
    if (/\[tool\.ruff/.test(pyproject) || /ruff/.test(pyproject)) lintTools.add('Ruff');
    if (/\[tool\.mypy/.test(pyproject)) lintTools.add('mypy');
    if (/\[tool\.black/.test(pyproject)) formatTools.add('Black');
    if (/\[tool\.poetry/.test(pyproject)) packageManagers.add('poetry');
  }
  if (files.has('go.mod')) { testFrameworks.add('Go test'); lintTools.add('go vet'); }
  if (files.has('go.mod')) { commands.build.push(['go', 'build', './...']); commands.lint.push(['go', 'vet', './...']); commands.test.push(['go', 'test', './...']); }
  if (files.has('Cargo.toml')) { testFrameworks.add('Cargo test'); commands.build.push(['cargo', 'build']); commands.lint.push(['cargo', 'clippy', '--', '-D', 'warnings']); commands.test.push(['cargo', 'test']); }
  if (files.has('pyproject.toml') || files.has('requirements.txt')) {
    if (testFrameworks.has('pytest')) commands.test.push(['python', '-m', 'pytest']);
    if (lintTools.has('Ruff')) commands.lint.push(['ruff', 'check', '.']);
    if (lintTools.has('mypy')) commands.typecheck.push(['mypy', '.']);
  }
  if ([...files].some((file) => file.endsWith('.csproj') || file.endsWith('.sln'))) { commands.build.push(['dotnet', 'build']); commands.test.push(['dotnet', 'test']); }
  if (files.has('pom.xml')) { commands.build.push(['mvn', 'package']); commands.test.push(['mvn', 'test']); }
  if (files.has('Makefile')) buildSystems.add('Make');
  if (files.has('Dockerfile') || files.has('compose.yml') || files.has('docker-compose.yml')) buildSystems.add('Docker');

  for (const entry of rootEntries.filter((item) => item.isDirectory() && ['apps', 'packages', 'services'].includes(item.name))) {
    const children = await readdir(path.join(absoluteRoot, entry.name), { withFileTypes: true });
    for (const child of children.filter((item) => item.isDirectory())) {
      const directory = path.join(absoluteRoot, entry.name, child.name);
      const names = new Set(await readdir(directory));
      const kinds = [...manifestLanguages.keys()].filter((manifest) => names.has(manifest));
      if (kinds.length) applications.push({ name: `${entry.name}/${child.name}`, path: `${entry.name}/${child.name}`, languages: [...new Set(kinds.map((kind) => manifestLanguages.get(kind)))] });
    }
  }
  if (!applications.length && languages.size) applications.push({ name: projectName, path: '.', languages: [...languages] });
  const nestedApplications = applications.filter((application) => application.path !== '.');
  const repositoryType = files.has('pnpm-workspace.yaml') || files.has('lerna.json') || nestedApplications.length > 1
    ? 'monorepo' : languages.size > 1 || (nestedApplications.length > 0 && languages.size > 0) ? 'multi-project' : 'single-project';
  return {
    projectName, repositoryType, languages: [...languages], frameworks: [...frameworks],
    packageManagers: [...packageManagers], buildSystems: [...buildSystems],
    testFrameworks: [...testFrameworks], lintTools: [...lintTools], formatTools: [...formatTools],
    applications, commands,
  };
}

export function configTemplate(profile) {
  const gates = [];
  for (const category of ['build', 'lint', 'typecheck', 'test', 'e2e']) {
    for (const [index, command] of profile.commands[category].entries()) {
      gates.push({ id: `${category}${profile.commands[category].length > 1 ? `-${index + 1}` : ''}`, category, command, required: false, timeoutMs: 120000 });
    }
  }
  return { version: 1, projectName: profile.projectName, baseBranch: 'main', qualityGates: gates, documentation: { architecture: true, development: true, testing: true, security: false }, rules: [] };
}

export async function loadProjectConfig(root) {
  const file = path.join(root, 'mergeproof.config.json');
  if (!await exists(file)) return undefined;
  const config = JSON.parse(await readFile(file, 'utf8'));
  if (config.version !== 1 || typeof config.projectName !== 'string' || !config.projectName.trim() || !Array.isArray(config.qualityGates) || !Array.isArray(config.rules ?? [])) throw new Error('mergeproof.config.json is invalid: expected version 1, projectName, rules, and qualityGates array');
  for (const gate of config.qualityGates) {
    if (typeof gate.id !== 'string' || !gate.id.trim() || !['build', 'lint', 'typecheck', 'format', 'test', 'integration', 'e2e', 'migration'].includes(gate.category) || !Array.isArray(gate.command) || !gate.command.length || gate.command.some((part) => typeof part !== 'string' || part.includes('\0')) || typeof gate.required !== 'boolean' || (gate.timeoutMs !== undefined && (!Number.isInteger(gate.timeoutMs) || gate.timeoutMs < 100 || gate.timeoutMs > 600000))) throw new Error(`Invalid quality gate: ${gate.id ?? '(missing id)'}`);
  }
  if (config.baseBranch !== undefined && (typeof config.baseBranch !== 'string' || config.baseBranch.startsWith('-'))) throw new Error('Invalid baseBranch in mergeproof.config.json');
  for (const value of config.rules ?? []) if (typeof value !== 'string') throw new Error('Config rules must be strings');
  return config;
}
