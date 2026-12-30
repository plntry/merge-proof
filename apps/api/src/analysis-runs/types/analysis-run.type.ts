export const ANALYSIS_RUN_STATUSES = [
  'pending',
  'running',
  'completed',
  'failed',
  'needs_review',
] as const;

export type AnalysisRunStatus = (typeof ANALYSIS_RUN_STATUSES)[number];

export type NewAnalysisRun = {
  id: string;
  reviewId: string | null;
  status: AnalysisRunStatus;
  sourceType?: ChangeSource;
  changeContext?: ChangeContext | null;
  qualityGates?: QualityGateResult[];
};

export type AnalysisRun = NewAnalysisRun & {
  attemptCount: number;
  createdAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
  errorMessage: string | null;
};

export type ChangeSource = 'working_tree' | 'staged' | 'branch' | 'commit_range' | 'pull_request';

export type ChangedFileContext = {
  path: string;
  status: 'added' | 'modified' | 'deleted';
  additions: number;
  deletions: number;
  content?: string;
};

export type ChangeContext = {
  source: ChangeSource;
  repository: string;
  baseRef?: string;
  headRef?: string;
  title?: string;
  description?: string | null;
  requirements?: string | null;
  pullRequestNumber?: number;
  changedFiles?: ChangedFileContext[];
  diff?: string;
};

export type QualityGateResult = {
  id: string;
  category: string;
  required: boolean;
  status: 'passed' | 'failed' | 'skipped' | 'error';
  durationMs: number;
  summary: string;
};
