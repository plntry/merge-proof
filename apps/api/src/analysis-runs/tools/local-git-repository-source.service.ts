import { Injectable } from '@nestjs/common';
import type { ChangeContext } from '../types/analysis-run.type.js';
import { TOOL_LIMITS } from './tool.constants.js';
import { ToolExecutionError } from './tool.errors.js';
import { repositoryPathSchema, type GetChangeMetadataInput, type GetChangedFilesInput, type GetFileContentInput, type SearchRepositoryInput } from './tool.schemas.js';
import type { ChangedFile, ChangeMetadata, FileContent, RepositorySearchResult } from './tool.types.js';
import type { RepositorySource } from './repository-source.interface.js';

@Injectable()
export class LocalGitRepositorySource implements RepositorySource {
  private assertLocal(context: ChangeContext): void {
    if (context.source === 'pull_request' || !context.changedFiles) {
      throw new ToolExecutionError('invalid_arguments', 'Local repository tools require a local change snapshot.');
    }
  }

  async getChangeMetadata(context: ChangeContext, _input: GetChangeMetadataInput): Promise<ChangeMetadata> {
    this.assertLocal(context);
    return {
      repository: context.repository,
      source: context.source,
      title: context.title ?? 'Local change',
      description: context.description ?? null,
      baseRef: context.baseRef,
      headRef: context.headRef,
    };
  }

  async getChangedFiles(context: ChangeContext, _input: GetChangedFilesInput): Promise<ChangedFile[]> {
    this.assertLocal(context);
    return (context.changedFiles ?? []).slice(0, TOOL_LIMITS.maxChangedFiles).map(({ path, status, additions, deletions }) => ({ path, status, additions, deletions }));
  }

  async getFileContent(context: ChangeContext, input: GetFileContentInput): Promise<FileContent> {
    this.assertLocal(context);
    if (!repositoryPathSchema.safeParse(input.path).success) throw new ToolExecutionError('invalid_arguments', 'File path must be a safe repository-relative path.');
    const file = (context.changedFiles ?? []).find((candidate) => candidate.path === input.path && candidate.status !== 'deleted');
    if (!file || file.content === undefined) throw new ToolExecutionError('file_not_found', 'The requested file is not present in the local change snapshot.');
    return { path: file.path, content: file.content.slice(0, TOOL_LIMITS.maxFileContentLength) };
  }

  async searchRepository(context: ChangeContext, input: SearchRepositoryInput): Promise<RepositorySearchResult[]> {
    this.assertLocal(context);
    const results: RepositorySearchResult[] = [];
    const needle = input.query.toLocaleLowerCase();
    for (const file of context.changedFiles ?? []) {
      if (!file.content) continue;
      for (const [index, line] of file.content.split('\n').entries()) {
        if (line.toLocaleLowerCase().includes(needle)) results.push({ path: file.path, line: index + 1, snippet: line.trim().slice(0, TOOL_LIMITS.maxSearchSnippetLength) });
        if (results.length >= TOOL_LIMITS.maxSearchResults) return results;
      }
    }
    return results;
  }
}
