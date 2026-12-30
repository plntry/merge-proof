import type { RepositorySource } from './repository-source.interface.js';
import type { ToolCallRepository } from './audit/tool-call-repository.interface.js';
import { ToolRegistry } from './tool-registry.service.js';
import { TOOL_LIMITS } from './tool.constants.js';

describe('ToolRegistry', () => {
  const context = {
    analysisRunId: 'analysis-run-id', agentRunId: 'agent-run-id', agentType: 'requirements' as const,
    changeContext: { source: 'pull_request' as const, repository: 'merge-proof', pullRequestNumber: 42 },
  };
  let source: RepositorySource;
  let localSource: RepositorySource;
  let registry: ToolRegistry;
  let getChangeMetadata: ReturnType<typeof vi.fn>;
  let getFileContent: ReturnType<typeof vi.fn>;
  let markCompleted: ReturnType<typeof vi.fn>;
  let markFailed: ReturnType<typeof vi.fn>;
  let saveAudit: ReturnType<typeof vi.fn>;
  let record: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    getChangeMetadata = vi.fn().mockResolvedValue({ repository: 'merge-proof', source: 'pull_request', title: 'Title', description: null });
    getFileContent = vi.fn().mockResolvedValue({ path: 'src/file.ts', content: 'content' });
    source = { getChangeMetadata, getChangedFiles: vi.fn().mockResolvedValue([]), getFileContent, searchRepository: vi.fn().mockResolvedValue([]) };
    localSource = { getChangeMetadata: vi.fn(), getChangedFiles: vi.fn(), getFileContent: vi.fn(), searchRepository: vi.fn() };
    markCompleted = vi.fn().mockResolvedValue({});
    markFailed = vi.fn().mockResolvedValue({});
    saveAudit = vi.fn().mockResolvedValue({});
    const auditRepository = { save: saveAudit, markRunning: vi.fn().mockResolvedValue({}), markCompleted, markFailed } as unknown as ToolCallRepository;
    record = vi.fn().mockResolvedValue(undefined);
    registry = new ToolRegistry(source, localSource as never, auditRepository, { record } as never);
  });

  it('executes a scoped provider-neutral tool and audits completion', async () => {
    const result = await registry.execute(context, 'getChangeMetadata', '{}');
    expect(result).toMatchObject({ ok: true });
    expect(getChangeMetadata).toHaveBeenCalledWith(context.changeContext, {});
    expect(markCompleted).toHaveBeenCalledOnce();
    const savedId = saveAudit.mock.calls[0][0].id;
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ analysisRunId: context.analysisRunId, toolCallId: savedId, eventType: 'tool.completed' }));
  });

  it('selects the local snapshot source from the shared ChangeContext', async () => {
    const localContext = { ...context, changeContext: { source: 'working_tree' as const, repository: 'sample', changedFiles: [] } };
    await registry.execute(localContext, 'getChangedFiles', '{}');
    expect(localSource.getChangedFiles).toHaveBeenCalledWith(localContext.changeContext, {});
    expect(source.getChangedFiles).not.toHaveBeenCalled();
  });

  it('rejects unknown tools, invalid arguments, and tools outside agent permissions', async () => {
    expect(await registry.execute(context, 'readEnvironment', '{}')).toMatchObject({ ok: false, error: { code: 'unknown_tool' } });
    expect(await registry.execute(context, 'getChangeMetadata', '{invalid')).toMatchObject({ ok: false, error: { code: 'invalid_arguments' } });
    expect(await registry.execute(context, 'getChangeMetadata', '{"repository":"other"}')).toMatchObject({ ok: false, error: { code: 'invalid_arguments' } });
    expect(await registry.execute({ ...context, agentType: 'architecture' }, 'getChangeMetadata', '{}')).toMatchObject({ ok: false, error: { code: 'tool_not_allowed' } });
    expect(markFailed).toHaveBeenCalledTimes(4);
  });

  it('rejects an oversized provider result and audits failure', async () => {
    getFileContent.mockResolvedValue({ path: 'src/file.ts', content: 'x'.repeat(TOOL_LIMITS.maxSerializedResultLength) });
    expect(await registry.execute(context, 'getFileContent', '{"path":"src/file.ts"}')).toMatchObject({ ok: false, error: { code: 'result_too_large' } });
    expect(markFailed).toHaveBeenCalledOnce();
  });

  it('returns and audits a controlled timeout', async () => {
    vi.useFakeTimers();
    getChangeMetadata.mockReturnValue(new Promise(() => undefined));
    try {
      const execution = registry.execute(context, 'getChangeMetadata', '{}');
      await vi.advanceTimersByTimeAsync(TOOL_LIMITS.maxToolExecutionMs);
      await expect(execution).resolves.toMatchObject({ ok: false, error: { code: 'timeout' } });
      expect(markFailed).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });
});
