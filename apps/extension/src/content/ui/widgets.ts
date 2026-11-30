/**
 * Content widgets (AppFlow §6, UI §8) rendered into the closed shadow root's container. No
 * widget ever holds a password: the chip and chooser show usernames only.
 */
import { createPill, type Pill } from './pill.js';

export const FILL_CHIP_LABEL = 'Fill with SecureVault';
export const FILL_CHIP_CLOSE_LABEL = 'Hide SecureVault on this page';

export interface ChipHandlers {
  onActivate: () => void;
  onDismiss: () => void;
}

export interface Widgets {
  showChip(field: HTMLInputElement, handlers: ChipHandlers): void;
  hideChip(): void;
  /** C2 account chooser (plan step 3.25). */
  showChooser?(
    field: HTMLInputElement,
    accounts: { id: string; username: string }[],
    onPick: (id: string) => void,
  ): void;
  hideChooser?(): void;
  /** C3 locked hint (plan step 3.25). */
  showLockedHint?(field: HTMLInputElement, handlers: ChipHandlers): void;
  hideLockedHint?(): void;
  destroy(): void;
}

export function createWidgets(container: HTMLElement): Widgets {
  let chip: Pill | null = null;
  const hideChip = (): void => {
    chip?.destroy();
    chip = null;
  };
  return {
    showChip(field, handlers) {
      hideChip();
      chip = createPill(container, field, {
        variant: 'fill',
        iconName: 'keyRound',
        label: FILL_CHIP_LABEL,
        closeLabel: FILL_CHIP_CLOSE_LABEL,
        ...handlers,
      });
    },
    hideChip,
    destroy: hideChip,
  };
}
