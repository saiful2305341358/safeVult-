// Plan step 3.8: component states + ARIA (UI §6, §9).
import type { CookieMeta } from '@securevault/shared';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Alert,
  Button,
  CategoryBadge,
  Checkbox,
  CipherBlock,
  CodeInput,
  ConfirmDialog,
  CookieRow,
  PasswordInput,
  SearchInput,
  SegmentedControl,
  StrengthMeter,
  Tabs,
  TextInput,
  ToastProvider,
  Toggle,
  VaultChip,
  avatarTint,
  expirySummary,
  formatRecoveryKeyInput,
  useToast,
} from '../../src/ui/components/index.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('Button', () => {
  it('fires onClick normally', async () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Save</Button>);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('loading: aria-busy, aria-disabled, label kept for width, clicks ignored', async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    const btn = screen.getByRole('button', { name: 'Save' });
    expect(btn).toHaveAttribute('aria-busy', 'true');
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    expect(within(btn).getByText('Save')).toBeInTheDocument();
    await userEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('disabled: disabled + aria-disabled, no click', async () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Save
      </Button>,
    );
    const btn = screen.getByRole('button', { name: 'Save' });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('defaults to type="button" (never submits a form by accident)', () => {
    render(<Button>Go</Button>);
    expect(screen.getByRole('button')).toHaveAttribute('type', 'button');
  });
});

describe('TextInput / PasswordInput', () => {
  it('label is associated; error sets aria-invalid and aria-describedby', () => {
    render(
      <TextInput label="Email" error="Enter a valid email address." helper="We'll send a code." />,
    );
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription(/Enter a valid email address\..*We'll send a code\./);
  });

  it('no error → no aria-invalid', () => {
    render(<TextInput label="Email" />);
    expect(screen.getByLabelText('Email')).not.toHaveAttribute('aria-invalid');
  });

  it('password reveal toggle switches type and its aria-label', async () => {
    render(
      <PasswordInput
        label="Master Password"
        autoComplete="current-password"
        defaultValue="s3cret"
      />,
    );
    const input = screen.getByLabelText('Master Password');
    expect(input).toHaveAttribute('type', 'password');
    expect(input).toHaveAttribute('autocomplete', 'current-password');
    expect(input).toHaveAttribute('spellcheck', 'false');
    await userEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(input).toHaveAttribute('type', 'text');
    await userEvent.click(screen.getByRole('button', { name: 'Hide password' }));
    expect(input).toHaveAttribute('type', 'password');
  });

  it('disabled input', () => {
    render(<TextInput label="Email" disabled />);
    expect(screen.getByLabelText('Email')).toBeDisabled();
  });
});

describe('CodeInput', () => {
  function Harness({ onValue }: { onValue: (v: string) => void }) {
    const [v, setV] = useState('');
    return (
      <CodeInput
        label="Code"
        value={v}
        onChange={(x) => {
          setV(x);
          onValue(x);
        }}
      />
    );
  }

  it('auto-advances, ignores non-digits, backspace goes back', async () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const boxes = screen.getAllByRole('textbox');
    expect(boxes).toHaveLength(6);
    expect(boxes[0]).toHaveAttribute('inputmode', 'numeric');
    await userEvent.click(boxes[0] as HTMLElement);
    await userEvent.keyboard('1a2');
    expect(onValue).toHaveBeenLastCalledWith('12');
    expect(boxes[2]).toHaveFocus();
    await userEvent.keyboard('{Backspace}');
    expect(boxes[1]).toHaveFocus();
    expect(onValue).toHaveBeenLastCalledWith('1');
  });

  it('pasting 6 digits fills all boxes', () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const first = screen.getAllByRole('textbox')[0] as HTMLElement;
    fireEvent.paste(first, { clipboardData: { getData: () => ' 012-345 ' } });
    expect(onValue).toHaveBeenLastCalledWith('012345');
    expect(screen.getAllByRole('textbox').map((b) => (b as HTMLInputElement).value)).toEqual([
      '0',
      '1',
      '2',
      '3',
      '4',
      '5',
    ]);
  });

  it('error marks every box invalid', () => {
    render(<CodeInput label="Code" value="" onChange={vi.fn()} error="That code isn't right." />);
    for (const b of screen.getAllByRole('textbox'))
      expect(b).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('Recovery Key formatting', () => {
  it.each([
    ['abcd', 'ABCD'],
    ['abcde', 'ABCD-E'],
    ['ab cd-ef gh', 'ABCD-EFGH'],
    ['x'.repeat(40), `${'XXXX-'.repeat(7)}XXXX`],
    ['ab!@#cd', 'ABCD'],
  ])('%s → %s', (input, out) => {
    expect(formatRecoveryKeyInput(input)).toBe(out);
  });

  it('max 39 characters including dashes', () => {
    expect(formatRecoveryKeyInput('Z'.repeat(100))).toHaveLength(39);
  });
});

describe('SearchInput', () => {
  it('clear button appears only when non-empty and clears', async () => {
    const onChange = vi.fn();
    const { rerender } = render(<SearchInput label="Search sites" value="" onChange={onChange} />);
    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
    rerender(<SearchInput label="Search sites" value="exa" onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onChange).toHaveBeenCalledWith('');
    expect(screen.getByRole('searchbox', { name: 'Search sites' })).toBeInTheDocument();
  });
});

describe('StrengthMeter', () => {
  it.each([
    ['short', 'Weak'],
    ['abcdefghijk1', 'Fair'],
    ['abcdefghijklm1', 'Good'],
    ['correct horse battery staple', 'Strong'],
  ])('%s → %s', (pw, label) => {
    render(<StrengthMeter password={pw} />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});

describe('Toggle / Checkbox / SegmentedControl', () => {
  it('label text and control share one hit target (UI §9.7): clicking the text toggles', async () => {
    const onToggle = vi.fn();
    const onCheck = vi.fn();
    render(
      <>
        <Toggle checked={false} onChange={onToggle} label="Pause tracking" />
        <Checkbox checked={false} onChange={onCheck} label="I saved it" />
      </>,
    );
    await userEvent.click(screen.getByText('Pause tracking'));
    expect(onToggle).toHaveBeenCalledWith(true);
    await userEvent.click(screen.getByText('I saved it'));
    expect(onCheck).toHaveBeenCalledWith(true);
    expect(screen.getByRole('switch', { name: 'Pause tracking' }).closest('label')).toHaveClass(
      'min-h-[24px]',
    );
    expect(screen.getByRole('checkbox', { name: 'I saved it' }).closest('label')).toHaveClass(
      'min-h-[24px]',
    );
  });

  it('toggle is a switch with aria-checked and a label', async () => {
    const onChange = vi.fn();
    render(<Toggle checked={false} onChange={onChange} label="Tracking" />);
    const sw = screen.getByRole('switch', { name: 'Tracking' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('disabled toggle does nothing', async () => {
    const onChange = vi.fn();
    render(<Toggle checked onChange={onChange} label="Tracking" disabled />);
    await userEvent.click(screen.getByRole('switch'));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('checkbox via its label', async () => {
    const onChange = vi.fn();
    render(
      <Checkbox
        checked={false}
        onChange={onChange}
        label="I saved my Recovery Key somewhere safe."
      />,
    );
    await userEvent.click(screen.getByText('I saved my Recovery Key somewhere safe.'));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('segmented control: radiogroup, arrow keys move selection, roving tabindex', async () => {
    function H() {
      const [v, setV] = useState<'a' | 'b' | 'c'>('a');
      return (
        <SegmentedControl
          label="Theme"
          value={v}
          onChange={setV}
          options={[
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
            { value: 'c', label: 'C' },
          ]}
        />
      );
    }
    render(<H />);
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => r.getAttribute('tabindex'))).toEqual(['0', '-1', '-1']);
    radios[0]?.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'B' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'B' })).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(screen.getByRole('radio', { name: 'C' })).toHaveAttribute('aria-checked', 'true');
  });
});

describe('Tabs', () => {
  it('tablist with arrow/Home/End keyboard support', async () => {
    function H() {
      const [v, setV] = useState<'site' | 'history' | 'x'>('site');
      return (
        <Tabs
          label="Popup"
          value={v}
          onChange={setV}
          tabs={[
            { id: 'site', label: 'This site' },
            { id: 'history', label: 'History' },
            { id: 'x', label: 'X' },
          ]}
        >
          <p>panel {v}</p>
        </Tabs>
      );
    }
    render(<H />);
    expect(screen.getByRole('tablist', { name: 'Popup' })).toBeInTheDocument();
    screen.getByRole('tab', { name: 'This site' }).focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('tab', { name: 'History' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel')).toHaveTextContent('panel history');
    await userEvent.keyboard('{End}');
    expect(screen.getByRole('tab', { name: 'X' })).toHaveFocus();
    await userEvent.keyboard('{Home}');
    expect(screen.getByRole('tab', { name: 'This site' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('Modal / ConfirmDialog', () => {
  it('dialog role, labelled, initial focus on Cancel, Esc cancels, focus restored', async () => {
    function H() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setOpen(true);
            }}
          >
            Open
          </button>
          <ConfirmDialog
            open={open}
            title="Delete login?"
            confirmLabel="Delete"
            danger
            onConfirm={vi.fn()}
            onCancel={() => {
              setOpen(false);
            }}
          >
            Body
          </ConfirmDialog>
        </>
      );
    }
    render(<H />);
    const opener = screen.getByRole('button', { name: 'Open' });
    await userEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Delete login?' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('Tab is trapped inside the dialog', async () => {
    render(
      <ConfirmDialog open title="T" confirmLabel="OK" onConfirm={vi.fn()} onCancel={vi.fn()}>
        x
      </ConfirmDialog>,
    );
    const ok = screen.getByRole('button', { name: 'OK' });
    ok.focus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(ok).toHaveFocus();
  });

  it('busy: Esc does not close, confirm shows loading', async () => {
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        busy
        title="T"
        confirmLabel="Delete"
        onConfirm={vi.fn()}
        onCancel={onCancel}
      >
        x
      </ConfirmDialog>,
    );
    await userEvent.keyboard('{Escape}');
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Delete' })).toHaveAttribute('aria-busy', 'true');
  });
});

describe('Toasts', () => {
  function Trigger({ kind, message }: { kind?: 'success' | 'error'; message: string }) {
    const t = useToast();
    return (
      <button
        type="button"
        onClick={() => {
          t.show({ kind, message });
        }}
      >
        {message}
      </button>
    );
  }

  it('status vs alert role; max 2 visible; 4 s / 6 s auto-dismiss', () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Trigger message="one" />
        <Trigger message="two" />
        <Trigger kind="error" message="three" />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'one' }));
    fireEvent.click(screen.getByRole('button', { name: 'two' }));
    fireEvent.click(screen.getByRole('button', { name: 'three' }));
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('three');
    expect(screen.queryByText('one', { selector: 'span' })).toBeNull();
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(screen.queryAllByRole('status')).toHaveLength(0);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Alert / badges / chips', () => {
  it('danger alert is role=alert, others role=status', () => {
    render(
      <>
        <Alert variant="danger">bad</Alert>
        <Alert variant="info">fyi</Alert>
      </>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('bad');
    expect(screen.getByRole('status')).toHaveTextContent('fyi');
  });

  it('category badges and vault chips always carry text', () => {
    render(
      <>
        <CategoryBadge category="advertising" />
        <VaultChip state="signed_out" />
        <VaultChip state="locked" />
        <VaultChip state="unlocked" />
      </>,
    );
    for (const t of ['Advertising', 'Signed out', 'Locked', 'Unlocked'])
      expect(screen.getByText(t)).toBeInTheDocument();
  });

  it('site avatar tint is deterministic', () => {
    expect(avatarTint('github.com')).toBe(avatarTint('github.com'));
  });
});

describe('CookieRow', () => {
  const cookie: CookieMeta = {
    name: 'IDE',
    domain: 'doubleclick.net',
    path: '/',
    secure: false,
    httpOnly: true,
    sameSite: 'no_restriction',
    session: false,
    expiresAt: Math.floor(Date.now() / 1000) + 30 * 86_400,
    partitioned: true,
    party: 'third',
    category: 'advertising',
    provider: 'Google',
    description: 'Ad targeting.',
    guessed: false,
  };

  it('collapsed → expanded with flags, exact expiry; SameSite=None without Secure warns', async () => {
    render(
      <ul>
        <CookieRow cookie={cookie} />
      </ul>,
    );
    const btn = screen.getByRole('button', { name: /IDE/ });
    expect(btn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Advertising')).toBeInTheDocument();
    await userEvent.click(btn);
    expect(btn).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Ad targeting.')).toBeInTheDocument();
    expect(screen.getByText('HttpOnly')).toBeInTheDocument();
    expect(screen.getByText('Partitioned')).toBeInTheDocument();
    expect(screen.getByText('SameSite=None').className).toContain('text-warning');
    expect(screen.getByText(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/)).toBeInTheDocument();
  });

  it('expiry summaries', () => {
    const now = Date.UTC(2026, 0, 1);
    expect(expirySummary({ session: true, expiresAt: null }, now)).toBe('Session');
    expect(expirySummary({ session: false, expiresAt: now / 1000 + 86_400 }, now)).toBe('1 day');
    expect(expirySummary({ session: false, expiresAt: now / 1000 + 400 * 86_400 }, now)).toBe(
      '13 months',
    );
    expect(expirySummary({ session: false, expiresAt: now / 1000 + 3 * 365 * 86_400 }, now)).toBe(
      '3 years',
    );
  });
});

describe('CipherBlock', () => {
  it('copies its exact value', async () => {
    const user = userEvent.setup();
    render(<CipherBlock label="IV (Base64)" value="q83vEjRWeJCrze8S" />);
    await user.click(screen.getByRole('button', { name: 'Copy IV (Base64)' }));
    expect(await navigator.clipboard.readText()).toBe('q83vEjRWeJCrze8S');
  });
});
