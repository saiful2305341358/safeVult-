/**
 * Request validation (TRD §12.11): parse `req.body` or `req.params` with a zod schema. On success
 * the parsed (normalized) value replaces the original; on failure → 400 VALIDATION_ERROR with
 * `details.fieldErrors` (TRD §8.3). Messages never echo submitted values.
 */
import { AppError } from '@securevault/shared';
import type { RequestHandler } from 'express';
import { z } from 'zod';

export type ValidationSource = 'body' | 'params';

export const VALIDATION_FAILED_MESSAGE = 'Some fields are invalid.';

export interface ValidationDetails {
  fieldErrors: Record<string, string[]>;
  /** Errors not tied to one field, e.g. unknown keys or a missing body. */
  formErrors?: string[];
}

export function validationDetails(error: z.ZodError): ValidationDetails {
  const flat = z.flattenError(error);
  const fieldErrors: Record<string, string[]> = {};
  // For a generic schema the flattened map is loosely typed: keep only non-empty string lists.
  for (const [field, messages] of Object.entries(flat.fieldErrors)) {
    if (!Array.isArray(messages)) continue;
    const strings = messages.filter((m): m is string => typeof m === 'string');
    if (strings.length > 0) fieldErrors[field] = strings;
  }
  return flat.formErrors.length > 0
    ? { fieldErrors, formErrors: flat.formErrors }
    : { fieldErrors };
}

export function validate(schema: z.ZodType, source: ValidationSource = 'body'): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      next(
        new AppError(
          'VALIDATION_ERROR',
          VALIDATION_FAILED_MESSAGE,
          validationDetails(result.error),
        ),
      );
      return;
    }
    if (source === 'body') {
      req.body = result.data;
    } else {
      req.params = result.data as typeof req.params;
    }
    next();
  };
}
