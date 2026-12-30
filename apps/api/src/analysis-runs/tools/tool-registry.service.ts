import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

import { Inject, Injectable } from '@nestjs/common';
import { z, type ZodType } from 'zod';

import {
  REPOSITORY_SOURCE,
  type RepositorySource,
} from './repository-source.interface.js';
import {
  TOOL_CALL_REPOSITORY,
  type ToolCallRepository,
} from './audit/tool-call-repository.interface.js';
import {
  getChangedFilesInputSchema,
  getFileContentInputSchema,
  getChangeMetadataInputSchema,
  searchRepositoryInputSchema,
} from './tool.schemas.js';
import { TOOL_LIMITS } from './tool.constants.js';
import { ToolExecutionError, toControlledToolError } from './tool.errors.js';
import {
  TOOL_NAMES,
  type ToolExecutionContext,
  type ToolExecutionResult,
  type ToolName,
} from './tool.types.js';
import { isToolAllowedForAgent } from '../agents/agent-tool-permissions.js';
import { TraceRecorder } from '../tracing/trace-recorder.service.js';
import { LocalGitRepositorySource } from './local-git-repository-source.service.js';

type ToolDefinition = {
  schema: ZodType;
  execute: (input: never) => Promise<unknown>;
};

@Injectable()
export class ToolRegistry {
  constructor(
    @Inject(REPOSITORY_SOURCE)
    private readonly repositorySource: RepositorySource,
    private readonly localGitRepositorySource: LocalGitRepositorySource,
    @Inject(TOOL_CALL_REPOSITORY)
    private readonly toolCallRepository: ToolCallRepository,
    private readonly traceRecorder: TraceRecorder,
  ) {}

  async execute(
    context: ToolExecutionContext,
    toolName: string,
    rawArguments: unknown,
  ): Promise<ToolExecutionResult> {
    const preparedArguments = this.prepareArguments(rawArguments);
    const toolCallId = randomUUID();

    await this.toolCallRepository.save({
      id: toolCallId,
      agentRunId: context.agentRunId,
      toolName,
      arguments: preparedArguments.auditValue,
      status: 'pending',
    });

    const running = await this.toolCallRepository.markRunning(toolCallId);

    if (!running) {
      throw new Error(`Tool call ${toolCallId} could not be started`);
    }
    await this.traceRecorder.record({
      analysisRunId: context.analysisRunId,
      agentRunId: context.agentRunId,
      toolCallId,
      eventType: 'tool.started',
      metadata: { agentType: context.agentType, toolName },
    });
    const startedAt = performance.now();

    try {
      if (preparedArguments.parseError) {
        throw preparedArguments.parseError;
      }

      if (!this.isToolName(toolName)) {
        throw new ToolExecutionError(
          'unknown_tool',
          `Tool ${toolName} is not registered.`,
        );
      }

      if (!isToolAllowedForAgent(context.agentType, toolName)) {
        throw new ToolExecutionError(
          'tool_not_allowed',
          `Tool ${toolName} is not allowed for the ${context.agentType} agent.`,
        );
      }

      const definition = this.getDefinitions(context)[toolName];
      const validation = definition.schema.safeParse(preparedArguments.value);

      if (!validation.success) {
        throw new ToolExecutionError(
          'invalid_arguments',
          this.formatValidationError(validation.error),
        );
      }

      const data = await this.executeWithTimeout(
        definition,
        validation.data as never,
      );
      const result: ToolExecutionResult = { ok: true, data };

      if (
        JSON.stringify(result).length > TOOL_LIMITS.maxSerializedResultLength
      ) {
        throw new ToolExecutionError(
          'result_too_large',
          'The tool result exceeded the maximum size.',
        );
      }

      const completed = await this.toolCallRepository.markCompleted(
        toolCallId,
        data,
      );

      if (!completed) {
        throw new Error(`Tool call ${toolCallId} could not be completed`);
      }

      await this.traceRecorder.record({
        analysisRunId: context.analysisRunId,
        agentRunId: context.agentRunId,
        toolCallId,
        eventType: 'tool.completed',
        metadata: {
          agentType: context.agentType,
          toolName,
          durationMs: Math.round(performance.now() - startedAt),
        },
      });

      return result;
    } catch (error) {
      const controlledError = toControlledToolError(error);
      const failed = await this.toolCallRepository.markFailed(
        toolCallId,
        controlledError.message,
      );

      if (!failed) {
        throw new Error(`Tool call ${toolCallId} could not be failed`);
      }

      await this.traceRecorder.record({
        analysisRunId: context.analysisRunId,
        agentRunId: context.agentRunId,
        toolCallId,
        eventType: 'tool.failed',
        metadata: {
          agentType: context.agentType,
          toolName,
          durationMs: Math.round(performance.now() - startedAt),
          errorType: controlledError.code,
        },
      });

      return { ok: false, error: controlledError };
    }
  }

  private getDefinitions(context: ToolExecutionContext): Record<ToolName, ToolDefinition> {
    const source = context.changeContext.source === 'pull_request'
      ? this.repositorySource
      : this.localGitRepositorySource;
    return {
      getChangeMetadata: {
        schema: getChangeMetadataInputSchema,
        execute: (input) => source.getChangeMetadata(context.changeContext, input),
      },
      getChangedFiles: {
        schema: getChangedFilesInputSchema,
        execute: (input) => source.getChangedFiles(context.changeContext, input),
      },
      getFileContent: {
        schema: getFileContentInputSchema,
        execute: (input) => source.getFileContent(context.changeContext, input),
      },
      searchRepository: {
        schema: searchRepositoryInputSchema,
        execute: (input) => source.searchRepository(context.changeContext, input),
      },
    };
  }

  private isToolName(value: string): value is ToolName {
    return (TOOL_NAMES as readonly string[]).includes(value);
  }

  private async executeWithTimeout(
    definition: ToolDefinition,
    input: never,
  ): Promise<unknown> {
    let timeout: NodeJS.Timeout | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => {
        reject(
          new ToolExecutionError(
            'timeout',
            `The tool exceeded the ${TOOL_LIMITS.maxToolExecutionMs}ms execution limit.`,
          ),
        );
      }, TOOL_LIMITS.maxToolExecutionMs);
    });

    try {
      return await Promise.race([definition.execute(input), timeoutPromise]);
    } finally {
      if (timeout) {
        clearTimeout(timeout);
      }
    }
  }

  private prepareArguments(rawArguments: unknown): {
    auditValue: unknown;
    value?: unknown;
    parseError?: ToolExecutionError;
  } {
    if (typeof rawArguments !== 'string') {
      return { auditValue: rawArguments ?? null, value: rawArguments };
    }

    try {
      const value: unknown = JSON.parse(rawArguments);
      return { auditValue: value, value };
    } catch {
      return {
        auditValue: { raw: rawArguments.slice(0, 5_000) },
        parseError: new ToolExecutionError(
          'invalid_arguments',
          'Tool arguments must be valid JSON.',
        ),
      };
    }
  }

  private formatValidationError(error: z.ZodError): string {
    return error.issues
      .map((issue) => {
        const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
        return `${path}${issue.message}`;
      })
      .join('; ');
  }

}
