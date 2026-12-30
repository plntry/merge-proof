import { getChangeMetadataInputSchema, getChangedFilesInputSchema, getFileContentInputSchema, searchRepositoryInputSchema } from './tool.schemas.js';

describe('provider-neutral tool schemas', () => {
  it('uses empty arguments for context-bound metadata and changed-file lookup', () => {
    expect(getChangeMetadataInputSchema.parse({})).toEqual({});
    expect(getChangedFilesInputSchema.parse({})).toEqual({});
    expect(() => getChangeMetadataInputSchema.parse({ repository: 'other' })).toThrow();
  });

  it.each(['', '../secret', 'src/../../secret', '/etc/passwd', '..\\secret'])('rejects unsafe path %j', (path) => {
    expect(() => getFileContentInputSchema.parse({ path })).toThrow();
  });

  it('rejects empty and oversized search queries', () => {
    expect(() => searchRepositoryInputSchema.parse({ query: '' })).toThrow();
    expect(() => searchRepositoryInputSchema.parse({ query: 'x'.repeat(201) })).toThrow();
  });
});
