/**
 * Copy secrets with a 60 s auto-clear (AppFlow D8, D12). The timer lives at page level, not in a
 * component, so navigating inside the dashboard doesn't cancel it. Limitation (documented): if the
 * dashboard tab is closed before 60 s, nothing can clear the clipboard — service workers have no
 * clipboard access and the extension has no `offscreen` permission (build-prompt rule).
 */
import { EXTENSION } from '@securevault/shared';

let timer: ReturnType<typeof setTimeout> | null = null;
let lastCopied: string | null = null;

export async function copySecret(
  text: string,
  clearAfterMs: number = EXTENSION.clipboardClearMs,
): Promise<void> {
  await navigator.clipboard.writeText(text);
  lastCopied = text;
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void clearIfUnchanged();
  }, clearAfterMs);
}

/** Clear only if the clipboard still holds what we put there (don't wipe the user's later copy). */
async function clearIfUnchanged(): Promise<void> {
  const ours = lastCopied;
  lastCopied = null;
  try {
    const current = await navigator.clipboard.readText();
    if (current !== ours) return;
  } catch {
    // Reading may be denied without focus; clearing unconditionally is the safer default.
  }
  await navigator.clipboard.writeText('').catch(() => undefined);
}

export const COPIED_TOAST = {
  recoveryKey: 'Copied — clipboard clears in 60 s',
  password: 'Password copied — clears in 60 s',
} as const;
