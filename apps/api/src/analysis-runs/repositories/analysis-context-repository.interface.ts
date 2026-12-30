export const ANALYSIS_CONTEXT_REPOSITORY = Symbol(
  'ANALYSIS_CONTEXT_REPOSITORY',
);

import type { ChangeContext, QualityGateResult } from '../types/analysis-run.type.js';

export type AnalysisReviewContext = {
  analysisRunId: string;
  reviewId: string | null;
  repository: string;
  pullRequestNumber?: number;
  changeContext: ChangeContext;
  qualityGates: QualityGateResult[];
};

export interface AnalysisContextRepository {
  findByAnalysisRunId(
    analysisRunId: string,
  ): Promise<AnalysisReviewContext | undefined>;
}
