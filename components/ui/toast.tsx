'use client';

import * as React from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ToastVariant = 'default' | 'success' | 'error' | 'warning';

export type ToastInput = {
  title: string;
  description?: string;
  variant?: ToastVariant;
  durationMs?: number;
};

type ToastItem = ToastInput & {
  id: string;
};

const variantClass: Record<ToastVariant, string> = {
  default: 'border-border bg-card text-card-foreground',
  success:
    'border-emerald-500/30 bg-emerald-50 text-emerald-950 dark:bg-emerald-950/90 dark:text-emerald-50',
  error:
    'border-destructive/40 bg-destructive/10 text-destructive dark:bg-destructive/20 dark:text-red-100',
  warning:
    'border-amber-500/40 bg-amber-50 text-amber-950 dark:bg-amber-950/90 dark:text-amber-50',
};

function ToastStack({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed bottom-4 left-4 z-[100] flex w-[min(22rem,calc(100vw-2rem))] flex-col gap-2"
      aria-live="polite"
      aria-relevant="additions"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          className={cn(
            'pointer-events-auto flex items-start gap-3 rounded-lg border px-3.5 py-3 shadow-lg animate-in slide-in-from-bottom-2 fade-in duration-200',
            variantClass[t.variant ?? 'default'],
          )}
        >
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="text-sm font-medium leading-snug">{t.title}</p>
            {t.description?.trim() ? (
              <p className="text-xs opacity-80 leading-snug">{t.description}</p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => onDismiss(t.id)}
            className="rounded-md p-0.5 opacity-60 transition hover:opacity-100"
            aria-label="Dismiss"
          >
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function useToast() {
  const [toasts, setToasts] = React.useState<ToastItem[]>([]);
  const timers = React.useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = React.useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    const timer = timers.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timers.current.delete(id);
    }
  }, []);

  const toast = React.useCallback(
    (input: ToastInput) => {
      const id =
        typeof crypto !== 'undefined' && 'randomUUID' in crypto
          ? crypto.randomUUID()
          : `toast-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const item: ToastItem = {
        id,
        title: input.title,
        description: input.description,
        variant: input.variant ?? 'default',
        durationMs: input.durationMs,
      };
      setToasts((prev) => [...prev.slice(-4), item]);
      const ms = input.durationMs ?? (input.variant === 'error' ? 5000 : 3500);
      const timer = setTimeout(() => dismiss(id), ms);
      timers.current.set(id, timer);
    },
    [dismiss],
  );

  React.useEffect(() => {
    const map = timers.current;
    return () => {
      map.forEach((t) => clearTimeout(t));
      map.clear();
    };
  }, []);

  const ToastViewport = (
    <ToastStack toasts={toasts} onDismiss={dismiss} />
  );

  return { toast, dismiss, ToastViewport };
}
