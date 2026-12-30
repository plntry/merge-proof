import { randomUUID } from 'node:crypto';
import { Inject, Injectable, BadRequestException } from '@nestjs/common';
import type { Pool } from 'pg';
import { z } from 'zod';
import { DATABASE_POOL } from '../database/database.constants.js';
import { ANALYSIS_RUN_REPOSITORY, type AnalysisRunRepository } from './repositories/analysis-run-repository.interface.js';
import { OUTBOX_REPOSITORY, type OutboxRepository } from '../outbox/repositories/outbox.repository.interface.js';
import type { NewOutboxEvent } from '../outbox/types/outbox-event.type.js';

const changedFileSchema = z.object({
  path: z.string().min(1).max(500).refine((value) => !value.startsWith('/') && !value.includes('\\') && !value.split('/').includes('..')),
  status: z.enum(['added', 'modified', 'deleted']),
  additions: z.number().int().nonnegative().max(100000),
  deletions: z.number().int().nonnegative().max(100000),
  content: z.string().max(100000).optional(),
}).strict();

const gateSchema = z.object({
  id: z.string().min(1).max(100), category: z.string().max(40), required: z.boolean(),
  status: z.enum(['passed', 'failed', 'skipped', 'error']), durationMs: z.number().int().nonnegative(), summary: z.string().max(500),
}).strict();

const localAnalysisSchema = z.object({
  projectProfile: z.object({ projectName: z.string().max(200), languages: z.array(z.string().max(60)).max(20), frameworks: z.array(z.string().max(60)).max(30) }).passthrough(),
  changeContext: z.object({
    source: z.enum(['working_tree', 'staged', 'branch', 'commit_range']),
    repository: z.string().min(1).max(200), baseRef: z.string().max(200).optional(), headRef: z.string().max(200).optional(),
    title: z.string().max(500).optional(), description: z.string().max(10000).nullable().optional(), requirements: z.string().max(20000).nullable().optional(),
    changedFiles: z.array(changedFileSchema).min(1).max(100), diff: z.string().max(500000),
  }).strict(),
  qualityGates: z.array(gateSchema).max(100),
}).strict();

export type LocalAnalysisInput = z.infer<typeof localAnalysisSchema>;

@Injectable()
export class LocalAnalysisService {
  constructor(
    @Inject(DATABASE_POOL) private readonly pool: Pool,
    @Inject(ANALYSIS_RUN_REPOSITORY) private readonly runs: AnalysisRunRepository,
    @Inject(OUTBOX_REPOSITORY) private readonly outbox: OutboxRepository,
  ) {}

  async create(raw: unknown): Promise<{ analysisRunId: string }> {
    const validation = localAnalysisSchema.safeParse(raw);
    if (!validation.success) throw new BadRequestException(validation.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
    const { changeContext, qualityGates } = validation.data;
    const bytes = JSON.stringify(changeContext).length;
    if (bytes > 1_000_000) throw new BadRequestException('Local change snapshot exceeds the 1 MB limit');
    const client = await this.pool.connect();
    const analysisRunId = randomUUID();
    try {
      await client.query('BEGIN');
      await this.runs.save({
        id: analysisRunId,
        reviewId: null,
        status: 'pending',
        sourceType: changeContext.source,
        changeContext,
        qualityGates,
      }, client);
      const event: NewOutboxEvent = {
        id: randomUUID(), eventType: 'analysis.requested', aggregateId: analysisRunId,
        payload: { analysisRunId }, status: 'pending',
      };
      await this.outbox.save(event, client);
      await client.query('COMMIT');
      return { analysisRunId };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
