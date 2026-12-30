const containsAny = (files, candidates) => candidates.some((candidate) => files.has(candidate));

/** Adapter contract: detect repository evidence and report stack facts without requiring a known framework. */
export const STACK_ADAPTERS = [
  { id: 'node', languages: ['JavaScript'], detect: (files) => containsAny(files, ['package.json', 'pnpm-workspace.yaml', 'yarn.lock', 'package-lock.json']) },
  { id: 'python', languages: ['Python'], detect: (files) => containsAny(files, ['pyproject.toml', 'requirements.txt', 'setup.py', 'Pipfile']) },
  { id: 'go', languages: ['Go'], detect: (files) => files.has('go.mod') },
  { id: 'rust', languages: ['Rust'], detect: (files) => files.has('Cargo.toml') },
  { id: 'java', languages: ['Java'], detect: (files) => containsAny(files, ['pom.xml', 'build.gradle', 'build.gradle.kts']) },
  { id: 'dotnet', languages: ['C#'], detect: (files) => [...files].some((file) => file.endsWith('.csproj') || file.endsWith('.sln')) },
  { id: 'ruby', languages: ['Ruby'], detect: (files) => files.has('Gemfile') },
  { id: 'php', languages: ['PHP'], detect: (files) => files.has('composer.json') },
];

export function detectStacks(files) {
  return STACK_ADAPTERS.filter((adapter) => adapter.detect(files));
}
