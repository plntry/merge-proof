import { MockRepositorySource } from './mock-repository-source.service.js';
import { TOOL_LIMITS } from './tool.constants.js';

describe('MockRepositorySource', () => {
  const source = new MockRepositorySource();
  const context = { source: 'pull_request' as const, repository: 'merge-proof', pullRequestNumber: 42 };

  it('returns normalized change metadata and changed files', async () => {
    await expect(source.getChangeMetadata(context, {})).resolves.toMatchObject({ source: 'pull_request', title: 'Add organization credit validation' });
    const files = await source.getChangedFiles(context, {});
    expect(files.length).toBeLessThanOrEqual(TOOL_LIMITS.maxChangedFiles);
  });

  it('returns bounded file and search data from the provider context', async () => {
    const file = await source.getFileContent(context, { path: 'src/reviews/reviews.service.ts' });
    expect(file.content.length).toBeLessThanOrEqual(TOOL_LIMITS.maxFileContentLength);
    const results = await source.searchRepository(context, { query: 'credits' });
    expect(results.length).toBeLessThanOrEqual(TOOL_LIMITS.maxSearchResults);
    expect(results.every((result) => result.snippet.length <= TOOL_LIMITS.maxSearchSnippetLength)).toBe(true);
  });

  it('fails with controlled missing-resource errors', async () => {
    await expect(source.getChangeMetadata({ ...context, repository: 'missing' }, {})).rejects.toMatchObject({ code: 'repository_not_found' });
    await expect(source.getFileContent(context, { path: 'missing.ts' })).rejects.toMatchObject({ code: 'file_not_found' });
  });
});
