import { Inject, Injectable } from '@nestjs/common';
import type { Pool } from 'pg';

import { DATABASE_POOL } from '../../database/database.constants.js';
import type {
  AnalysisContextRepository,
  AnalysisReviewContext,
} from './analysis-context-repository.interface.js';

type AnalysisReviewContextRow = {
  analysis_run_id: string;
  review_id: string | null;
  repository: string | null;
  pull_request_number: number | null;
  source_type: AnalysisReviewContext['changeContext']['source'];
  change_context: AnalysisReviewContext['changeContext'] | null;
  quality_gates: AnalysisReviewContext['qualityGates'];
};

@Injectable()
export class PostgresAnalysisContextRepository
  implements AnalysisContextRepository
{
  constructor(
    @Inject(DATABASE_POOL)
    private readonly pool: Pool,
  ) {}

  async findByAnalysisRunId(
    analysisRunId: string,
  ): Promise<AnalysisReviewContext | undefined> {
    const result = await this.pool.query<AnalysisReviewContextRow>(
      `SELECT
         analysis_runs.id AS analysis_run_id,
         reviews.id AS review_id,
         reviews.repository,
         reviews.pull_request_number,
         analysis_runs.source_type,
         analysis_runs.change_context,
         analysis_runs.quality_gates
       FROM analysis_runs
       LEFT JOIN reviews ON reviews.id = analysis_runs.review_id
       WHERE analysis_runs.id = $1;`,
      [analysisRunId],
    );

    const row = result.rows[0];

    if (!row) {
      return undefined;
    }

    const changeContext = row.change_context ?? {
      source: 'pull_request' as const,
      repository: row.repository ?? 'unknown',
      pullRequestNumber: row.pull_request_number ?? undefined,
    };
    return {
      analysisRunId: row.analysis_run_id,
      reviewId: row.review_id,
      repository: changeContext.repository,
      pullRequestNumber: changeContext.pullRequestNumber,
      changeContext: { ...changeContext, source: row.source_type },
      qualityGates: row.quality_gates ?? [],
    };
  }
}
