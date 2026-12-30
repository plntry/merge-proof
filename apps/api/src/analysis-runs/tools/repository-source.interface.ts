import type {
  ChangedFile,
  FileContent,
  ChangeMetadata,
  RepositorySearchResult,
} from './tool.types.js';
import type {
  GetChangedFilesInput,
  GetFileContentInput,
  GetChangeMetadataInput,
  SearchRepositoryInput,
} from './tool.schemas.js';
import type { ChangeContext } from '../types/analysis-run.type.js';

export const REPOSITORY_SOURCE = Symbol('REPOSITORY_SOURCE');

export interface RepositorySource {
  getChangeMetadata(context: ChangeContext, input: GetChangeMetadataInput): Promise<ChangeMetadata>;
  getChangedFiles(context: ChangeContext, input: GetChangedFilesInput): Promise<ChangedFile[]>;
  getFileContent(context: ChangeContext, input: GetFileContentInput): Promise<FileContent>;
  searchRepository(context: ChangeContext, input: SearchRepositoryInput): Promise<RepositorySearchResult[]>;
}
