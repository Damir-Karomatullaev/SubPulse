import React from 'react';
import { Inbox } from 'lucide-react';

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondaryAction?: () => void;
  compact?: boolean;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  secondaryLabel,
  onSecondaryAction,
  compact = false,
}) => {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center animate-fade-in ${
        compact ? 'py-10 px-4' : 'py-16 px-6'
      }`}
    >
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-[#64D2FF] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
        {icon ?? <Inbox className="h-6 w-6" />}
      </div>
      <h3 className="text-[16px] font-semibold tracking-tight text-white/95">{title}</h3>
      <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-white/55">{description}</p>
      {(actionLabel || secondaryLabel) && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
          {actionLabel && onAction && (
            <button
              type="button"
              onClick={onAction}
              className="macos-btn-primary rounded-[10px] px-4 py-2 text-[13px] font-medium"
            >
              {actionLabel}
            </button>
          )}
          {secondaryLabel && onSecondaryAction && (
            <button
              type="button"
              onClick={onSecondaryAction}
              className="macos-btn-secondary rounded-[10px] px-4 py-2 text-[13px] font-medium"
            >
              {secondaryLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
