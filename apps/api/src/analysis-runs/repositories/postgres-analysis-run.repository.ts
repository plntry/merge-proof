import { Inject, Injectable } from '@nestjs/common';
import type {
  AnalysisRun,
  AnalysisRunStatus,
  NewAnalysisRun,
} from '../types/analysis-run.type.js';
import type { AnalysisRunRepository } from './analysis-run-repository.interface.js';
import { DATABASE_POOL } from '../../database/database.constants.js';
import type { Pool, PoolClient } from 'pg';

type AnalysisRunRow = {
  id: string;
  review_id: string | null;
  status: AnalysisRunStatus;
  attempt_count: number;
  created_at: Date;
  started_at: Date | null;
  completed_at: Date | null;
  error_message: string | null;
  source_type: AnalysisRun['sourceType'];
  change_context: AnalysisRun['changeContext'];
  quality_gates: AnalysisRun['qualityGates'];
};

@Injectable()
export class PostgresAnalysisRunRepository implements AnalysisRunRepository {
  constructor(
    @Inject(DATABASE_POOL)
    private readonly pool: Pool,
  ) {}

  private mapRowToAnalysisRun(row: AnalysisRunRow): AnalysisRun {
    return {
      id: row.id,
      reviewId: row.review_id,
      sourceType: row.source_type ?? 'pull_request',
      changeContext: row.change_context ?? null,
      qualityGates: row.quality_gates ?? [],
      status: row.status,
      attemptCount: row.attempt_count,
      createdAt: row.created_at,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      errorMessage: row.error_message,
    };
  }

  async save(
    analysisRun: NewAnalysisRun,
    client?: PoolClient,
  ): Promise<AnalysisRun> {
    const db = client ?? this.pool;

    const result = await db.query<AnalysisRunRow>(
      `INSERT INTO analysis_runs (
        id,
        review_id,
        status,
        source_type,
        change_context,
        quality_gates
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *;`,
      [analysisRun.id, analysisRun.reviewId, analysisRun.status, analysisRun.sourceType ?? 'pull_request', analysisRun.changeContext ? JSON.stringify(analysisRun.changeContext) : null, JSON.stringify(analysisRun.qualityGates ?? [])],
    );

    const row = result.rows[0];

    return this.mapRowToAnalysisRun(row);
  }

  async findById(
    id: string,
    client?: PoolClient,
  ): Promise<AnalysisRun | undefined> {
    const db = client ?? this.pool;
    const result = await db.query<AnalysisRunRow>(
      `SELECT *
      FROM analysis_runs
      WHERE id = $1;`,
      [id],
    );

    const row = result.rows[0];

    if (!row) {
      return undefined;
    }

    return this.mapRowToAnalysisRun(row);
  }

  async lockById(
    id: string,
    client: PoolClient,
  ): Promise<AnalysisRun | undefined> {
    const result = await client.query<AnalysisRunRow>(
      `SELECT *
       FROM analysis_runs
       WHERE id = $1
       FOR UPDATE;`,
      [id],
    );
    const row = result.rows[0];
    return row ? this.mapRowToAnalysisRun(row) : undefined;
  }

  // updates
  async markRunning(
    id: string,
    expectedAttemptCount: number,
  ): Promise<AnalysisRun | undefined> {
    const result = await this.pool.query<AnalysisRunRow>(
      `UPDATE analysis_runs
        SET
          status = 'running',
          attempt_count = attempt_count + 1,
          started_at = COALESCE(started_at, NOW()),
          error_message = NULL
        WHERE id = $1
        AND attempt_count = $2
        AND status IN ('pending', 'running')
        RETURNING *;`,
      [id, expectedAttemptCount],
    );

    const row = result.rows[0];

    if (!row) {
      return undefined;
    }

    return this.mapRowToAnalysisRun(row);
  }

  async markCompleted(id: string): Promise<AnalysisRun | undefined> {
    const result = await this.pool.query<AnalysisRunRow>(
      `UPDATE analysis_runs
        SET
          status = 'completed',
          completed_at = NOW(),
          error_message = NULL
        WHERE id = $1
        RETURNING *;`,
      [id],
    );

    const row = result.rows[0];

    if (!row) {
      return undefined;
    }

    return this.mapRowToAnalysisRun(row);
  }

  async markNeedsReview(
    id: string,
    errorMessage: string,
  ): Promise<AnalysisRun | undefined> {
    const result = await this.pool.query<AnalysisRunRow>(
      `UPDATE analysis_runs
        SET
          status = 'needs_review',
          completed_at = NOW(),
          error_message = $2
        WHERE id = $1
        RETURNING *;`,
      [id, errorMessage],
    );

    const row = result.rows[0];

    if (!row) {
      return undefined;
    }

    return this.mapRowToAnalysisRun(row);
  }

  async markFailed(
    id: string,
    errorMessage: string,
  ): Promise<AnalysisRun | undefined> {
    const result = await this.pool.query<AnalysisRunRow>(
      `UPDATE analysis_runs
        SET
          status = 'failed',
          completed_at = NOW(),
          error_message = $1
        WHERE id = $2
        RETURNING *;`,
      [errorMessage, id],
    );

    const row = result.rows[0];

    if (!row) {
      return undefined;
    }

    return this.mapRowToAnalysisRun(row);
  }
}
