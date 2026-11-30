import type { VaultItemSummary } from '@securevault/shared';
import { useCallback, useEffect, useState } from 'react';
import { send } from '../lib/messaging.js';
import { messageFor } from './errors.js';

/** `vault.list` with loading/error state. A VAULT_LOCKED race is handled by the guard. */
export function useVaultList() {
  const [items, setItems] = useState<VaultItemSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      setItems((await send('vault.list')).items);
    } catch (err) {
      setError(messageFor(err));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return { items, error, reload: load, setItems };
}
