/**
 * Content widgets (AppFlow §6, UI §8) rendered into the closed shadow root's container. No
 * widget ever holds a password: the chip and chooser show usernames only.
 */
import { createChooser, type Chooser } from './chooser.js';
import { createPill, type Pill } from './pill.js';

export const FILL_CHIP_LABEL = 'Fill with SecureVault';
export const FILL_CHIP_CLOSE_LABEL = 'Hide SecureVault on this page';
export const LOCKED_HINT_LABEL = 'Unlock SecureVault';
export const LOCKED_HINT_CLOSE_LABEL = 'Dismiss';

export interface ChipHandlers {
  onActivate: () => void;
  onDismiss: () => void;
}

export interface Widgets {
  /** C1 fill chip. */
  showChip(field: HTMLInputElement, handlers: ChipHandlers): void;
  hideChip(): void;
  /** C2 account chooser; picking an account hides it before `onPick` runs. */
  showChooser(
    field: HTMLInputElement,
    accounts: { id: string; username: string }[],
    onPick: (id: string) => void,
  ): void;
  hideChooser(): void;
  /** C3 locked hint. */
  showLockedHint(field: HTMLInputElement, handlers: ChipHandlers): void;
  hideLockedHint(): void;
  destroy(): void;
}

export function createWidgets(container: HTMLElement): Widgets {
  let chip: Pill | null = null;
  let hint: Pill | null = null;
  let chooser: { field: HTMLInputElement; ui: Chooser } | null = null;

  const hideChip = (): void => {
    chip?.destroy();
    chip = null;
  };
  const hideLockedHint = (): void => {
    hint?.destroy();
    hint = null;
  };
  const hideChooser = (): void => {
    chooser?.ui.destroy();
    chooser = null;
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
    showChooser(field, accounts, onPick) {
      if (chooser?.field === field) return; // already open for this field
      hideChooser();
      chooser = {
        field,
        ui: createChooser(container, field, accounts, {
          onPick: (id) => {
            hideChooser();
            onPick(id);
          },
          onClose: hideChooser,
        }),
      };
    },
    hideChooser,
    showLockedHint(field, handlers) {
      hideLockedHint();
      hint = createPill(container, field, {
        variant: 'locked',
        iconName: 'lock',
        label: LOCKED_HINT_LABEL,
        closeLabel: LOCKED_HINT_CLOSE_LABEL,
        ...handlers,
      });
    },
    hideLockedHint,
    destroy() {
      hideChip();
      hideChooser();
      hideLockedHint();
    },
  };
}
