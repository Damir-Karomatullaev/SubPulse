import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import type { ToastItem } from '../types';

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export const ToastStack: React.FC<ToastStackProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="fixed bottom-5 right-5 z-[100] flex w-[340px] max-w-[calc(100vw-2.5rem)] flex-col gap-2.5 pointer-events-none"
    >
      {toasts.map((toast) => {
        const icon =
          toast.type === 'success' ? (
            <CheckCircle2 className="h-[18px] w-[18px] shrink-0 text-[#30D158]" />
          ) : toast.type === 'error' ? (
            <AlertCircle className="h-[18px] w-[18px] shrink-0 text-[#FF453A]" />
          ) : (
            <Info className="h-[18px] w-[18px] shrink-0 text-[#0A84FF]" />
          );

        const borderAccent =
          toast.type === 'success'
            ? 'border-[#30D158]/25'
            : toast.type === 'error'
              ? 'border-[#FF453A]/30'
              : 'border-[#0A84FF]/25';

        return (
          <div
            key={toast.id}
            role="status"
            className={`pointer-events-auto animate-slide-up flex items-start gap-3 rounded-2xl border bg-[#161922]/90 px-4 py-3 shadow-[0_16px_42px_rgba(0,0,0,0.55),inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-2xl ${borderAccent}`}
          >
            <div className="mt-0.5">{icon}</div>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-white/95">{toast.title}</p>
              {toast.description && (
                <p className="mt-0.5 text-[12px] leading-snug text-white/60">
                  {toast.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Закрыть уведомление"
              className="rounded-lg p-1 text-white/40 transition-colors hover:bg-white/10 hover:text-white/80"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
