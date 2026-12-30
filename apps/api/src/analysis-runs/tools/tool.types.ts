import type {
  GetChangedFilesInput,
  GetFileContentInput,
  GetChangeMetadataInput,
  SearchRepositoryInput,
} from './tool.schemas.js';
import type { ToolErrorCode } from './tool.errors.js';
import type { AgentType } from '../agents/analysis-agent.types.js';

export const TOOL_NAMES = [
  'getChangeMetadata',
  'getChangedFiles',
  'getFileContent',
  'searchRepository',
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export type ChangeMetadata = {
  repository: string;
  source: string;
  title: string;
  description: string | null;
  author?: string;
  baseRef?: string;
  headRef?: string;
};

export type ChangedFile = {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  additions: number;
  deletions: number;
};

export type FileContent = {
  path: string;
  content: string;
};

export type RepositorySearchResult = {
  path: string;
  line: number | null;
  snippet: string;
};

export type ToolInputByName = {
  getChangeMetadata: GetChangeMetadataInput;
  getChangedFiles: GetChangedFilesInput;
  getFileContent: GetFileContentInput;
  searchRepository: SearchRepositoryInput;
};

export type ToolOutputByName = {
  getChangeMetadata: ChangeMetadata;
  getChangedFiles: ChangedFile[];
  getFileContent: FileContent;
  searchRepository: RepositorySearchResult[];
};

export type ToolExecutionContext = {
  analysisRunId: string;
  agentRunId: string;
  agentType: AgentType;
  changeContext: import('../types/analysis-run.type.js').ChangeContext;
};

export type ToolExecutionResult<T = unknown> =
  | { ok: true; data: T }
  | {
      ok: false;
      error: {
        code: ToolErrorCode;
        message: string;
      };
    };
