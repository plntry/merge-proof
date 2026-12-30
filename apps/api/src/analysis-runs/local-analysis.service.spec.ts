import type { Pool, PoolClient } from 'pg';
import type { AnalysisRunRepository } from './repositories/analysis-run-repository.interface.js';
import type { OutboxRepository } from '../outbox/repositories/outbox.repository.interface.js';
import { LocalAnalysisService } from './local-analysis.service.js';

describe('LocalAnalysisService', () => {
  const input = {
    projectProfile: { projectName: 'sample', languages: ['Python'], frameworks: [] },
    changeContext: { source: 'working_tree', repository: 'sample', baseRef: 'HEAD', headRef: 'HEAD', title: 'Local change', requirements: 'Add safe behavior', changedFiles: [{ path: 'src/app.py', status: 'modified', additions: 1, deletions: 0, content: 'print("safe")' }], diff: '+print("safe")' },
    qualityGates: [{ id: 'tests', category: 'test', required: true, status: 'passed', durationMs: 20, summary: 'passed' }],
  };

  it('persists local context and outbox event transactionally without a PR row', async () => {
    const query = vi.fn().mockResolvedValue({});
    const client = { query, release: vi.fn() } as unknown as PoolClient;
    const saveRun = vi.fn().mockResolvedValue({});
    const saveEvent = vi.fn().mockResolvedValue({});
    const service = new LocalAnalysisService(
      { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool,
      { save: saveRun } as unknown as AnalysisRunRepository,
      { save: saveEvent } as unknown as OutboxRepository,
    );
    const result = await service.create(input);
    expect(result.analysisRunId).toBeTruthy();
    expect(saveRun).toHaveBeenCalledWith(expect.objectContaining({ reviewId: null, sourceType: 'working_tree', changeContext: input.changeContext, qualityGates: input.qualityGates }), client);
    expect(saveEvent).toHaveBeenCalledWith(expect.objectContaining({ aggregateId: result.analysisRunId }), client);
    expect(query).toHaveBeenNthCalledWith(1, 'BEGIN');
    expect(query).toHaveBeenLastCalledWith('COMMIT');
  });

  it('rejects traversal paths and malformed provider-neutral context before persistence', async () => {
    const service = new LocalAnalysisService({ connect: vi.fn() } as unknown as Pool, { save: vi.fn() } as never, { save: vi.fn() } as never);
    await expect(service.create({ ...input, changeContext: { ...input.changeContext, changedFiles: [{ ...input.changeContext.changedFiles[0], path: '../secret' }] } })).rejects.toThrow();
  });
});
