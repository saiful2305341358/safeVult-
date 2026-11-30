import { CircleCheck, CircleAlert, Info, X } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { cn } from '../cn.js';

export type ToastKind = 'success' | 'info' | 'error';

export interface ToastInput {
  kind?: ToastKind;
  message: string;
  action?: { label: string; onClick: () => void };
}

interface ToastEntry extends Required<Pick<ToastInput, 'kind' | 'message'>> {
  id: number;
  action?: ToastInput['action'];
}

interface ToastApi {
  show: (toast: ToastInput) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export const TOAST_MS = { normal: 4_000, error: 6_000 } as const;
const MAX_VISIBLE = 2;

/** Toast stack (UI §6.10): max 2, 4 s (errors 6 s), role status/alert. */
export function ToastProvider({
  children,
  placement = 'bottom-right',
}: {
  children: ReactNode;
  placement?: 'bottom-right' | 'bottom-center';
}) {
  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const seq = useRef(0);
  const dismiss = useCallback((id: number) => {
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);
  const show = useCallback((t: ToastInput) => {
    const id = ++seq.current;
    setToasts((cur) =>
      [...cur, { id, kind: t.kind ?? 'success', message: t.message, action: t.action }].slice(
        -MAX_VISIBLE,
      ),
    );
  }, []);
  const api = useMemo(() => ({ show }), [show]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        className={cn(
          'pointer-events-none fixed z-50 flex flex-col gap-2',
          placement === 'bottom-right'
            ? 'right-6 bottom-6 items-end'
            : 'bottom-4 left-1/2 -translate-x-1/2 items-center',
        )}
      >
        {toasts.map((t) => (
          <ToastView key={t.id} toast={t} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

function ToastView({ toast, onDismiss }: { toast: ToastEntry; onDismiss: (id: number) => void }) {
  useEffect(() => {
    const timer = setTimeout(
      () => {
        onDismiss(toast.id);
      },
      toast.kind === 'error' ? TOAST_MS.error : TOAST_MS.normal,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [toast, onDismiss]);
  const Icon = toast.kind === 'error' ? CircleAlert : toast.kind === 'info' ? Info : CircleCheck;
  return (
    <div
      role={toast.kind === 'error' ? 'alert' : 'status'}
      className="pointer-events-auto flex max-w-sm min-w-64 items-center gap-3 rounded-md border border-border bg-surface-raised px-4 py-3 text-body text-text shadow-md"
    >
      <Icon
        aria-hidden="true"
        strokeWidth={1.75}
        className={cn(
          'size-5 shrink-0',
          toast.kind === 'error'
            ? 'text-danger'
            : toast.kind === 'info'
              ? 'text-info'
              : 'text-success',
        )}
      />
      <span className="flex-1">{toast.message}</span>
      {toast.action !== undefined && (
        <button
          type="button"
          onClick={() => {
            toast.action?.onClick();
            onDismiss(toast.id);
          }}
          className="rounded-sm px-2 py-1 text-body font-semibold text-link hover:bg-surface-2"
        >
          {toast.action.label}
        </button>
      )}
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={() => {
          onDismiss(toast.id);
        }}
        className="flex size-6 items-center justify-center rounded-sm text-text-muted hover:bg-surface-2"
      >
        <X aria-hidden="true" className="size-4" strokeWidth={1.75} />
      </button>
    </div>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (ctx === null) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}
