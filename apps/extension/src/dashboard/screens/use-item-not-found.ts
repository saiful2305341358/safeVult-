import { isAppError } from '@securevault/shared';
import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import { useToast } from '../../ui/components/index.js';
import { COPY } from '../errors.js';

/** ITEM_NOT_FOUND → "This login no longer exists." → D12 (AppFlow §8). Returns true if handled. */
export function useItemNotFound(): (err: unknown) => boolean {
  const navigate = useNavigate();
  const toast = useToast();
  return useCallback(
    (err: unknown) => {
      if (!isAppError(err) || err.code !== 'ITEM_NOT_FOUND') return false;
      toast.show({ kind: 'error', message: COPY.ITEM_NOT_FOUND });
      void navigate('/passwords', { replace: true });
      return true;
    },
    [navigate, toast],
  );
}
