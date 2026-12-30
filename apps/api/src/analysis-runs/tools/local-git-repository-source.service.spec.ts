import { LocalGitRepositorySource } from './local-git-repository-source.service.js';

describe('LocalGitRepositorySource', () => {
  const source = new LocalGitRepositorySource();
  const context = {
    source: 'working_tree' as const,
    repository: 'sample',
    title: 'Local change',
    changedFiles: [
      { path: 'src/service.ts', status: 'modified' as const, additions: 1, deletions: 0, content: 'export function checkAccess() { return true; }' },
      { path: 'src/deleted.ts', status: 'deleted' as const, additions: 0, deletions: 4 },
    ],
  };

  it('provides normalized metadata and bounded changed files', async () => {
    await expect(source.getChangeMetadata(context, {})).resolves.toMatchObject({ source: 'working_tree', repository: 'sample', title: 'Local change' });
    await expect(source.getChangedFiles(context, {})).resolves.toEqual([
      { path: 'src/service.ts', status: 'modified', additions: 1, deletions: 0 },
      { path: 'src/deleted.ts', status: 'deleted', additions: 0, deletions: 4 },
    ]);
  });

  it('reads only included changed-file contents and searches the bounded snapshot', async () => {
    await expect(source.getFileContent(context, { path: 'src/service.ts' })).resolves.toMatchObject({ content: 'export function checkAccess() { return true; }' });
    await expect(source.searchRepository(context, { query: 'checkAccess' })).resolves.toMatchObject([{ path: 'src/service.ts', line: 1 }]);
    await expect(source.getFileContent(context, { path: 'src/deleted.ts' })).rejects.toMatchObject({ code: 'file_not_found' });
    await expect(source.getFileContent(context, { path: '../secret' })).rejects.toMatchObject({ code: 'invalid_arguments' });
  });
});
