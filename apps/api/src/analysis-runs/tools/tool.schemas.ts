import { z } from 'zod';

import { TOOL_LIMITS } from './tool.constants.js';

export const repositoryPathSchema = z
  .string()
  .trim()
  .min(1, 'path cannot be empty')
  .max(TOOL_LIMITS.maxPathLength)
  .superRefine((value, context) => {
    const isUnsafe =
      value.startsWith('/') ||
      value.includes('\\') ||
      value.includes('\0') ||
      value.split('/').some((segment) => segment === '..');

    if (isUnsafe) {
      context.addIssue({
        code: 'custom',
        message: 'path must be a safe repository-relative POSIX path',
      });
    }
  });

export const getChangeMetadataInputSchema = z.object({}).strict();

export const getChangedFilesInputSchema = z.object({}).strict();

export const getFileContentInputSchema = z
  .object({
    path: repositoryPathSchema,
  })
  .strict();

export const searchRepositoryInputSchema = z
  .object({
    query: z
      .string()
      .trim()
      .min(1, 'query cannot be empty')
      .max(TOOL_LIMITS.maxSearchQueryLength),
  })
  .strict();

export type GetChangeMetadataInput = z.infer<typeof getChangeMetadataInputSchema>;
export type GetChangedFilesInput = z.infer<
  typeof getChangedFilesInputSchema
>;
export type GetFileContentInput = z.infer<typeof getFileContentInputSchema>;
export type SearchRepositoryInput = z.infer<
  typeof searchRepositoryInputSchema
>;
