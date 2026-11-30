import { useCallback, useState } from 'react';
import { fieldErrorsOf, messageFor } from '../errors.js';

/**
 * Pending/error state for one form action. `run` returns true on success; on failure the
 * top-level message and any server field errors are exposed and `failures` is bumped.
 */
export function useSubmit() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverFields, setServerFields] = useState<Record<string, string>>({});
  const [failures, setFailures] = useState(0);

  const fail = useCallback((message: string | null, fields: Record<string, string> = {}) => {
    setError(message);
    setServerFields(fields);
    setFailures((n) => n + 1);
  }, []);

  const run = useCallback(
    async (action: () => Promise<void>, onError?: (err: unknown) => boolean): Promise<boolean> => {
      setPending(true);
      setError(null);
      setServerFields({});
      try {
        await action();
        return true;
      } catch (err) {
        if (onError?.(err) !== true) {
          const fields = fieldErrorsOf(err);
          fail(Object.keys(fields).length > 0 ? null : messageFor(err), fields);
        }
        return false;
      } finally {
        setPending(false);
      }
    },
    [fail],
  );

  return { pending, error, serverFields, failures, run, fail, setError };
}
