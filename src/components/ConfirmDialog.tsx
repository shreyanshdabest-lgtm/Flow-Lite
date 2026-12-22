import { useEffect } from 'react';
import { X } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={onCancel}
    >
      <div
        className="fl-enter w-full max-w-md rounded-[14px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id="confirm-dialog-title" className="text-[15px] font-semibold text-[#111827] dark:text-[#F3F4F6]">
            {title}
          </h2>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="p-1 rounded-[6px] text-[#6B7280] hover:text-[#111827] dark:hover:text-[#F3F4F6] hover:bg-[#F1F3F6] dark:hover:bg-[#202229] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[#4B5563] dark:text-[#9CA3AF]">{description}</p>
        <div className="mt-6 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-3.5 py-2 text-xs font-medium rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F1F3F6] dark:hover:bg-[#202229] transition-colors whitespace-nowrap"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`px-3.5 py-2 text-xs font-medium rounded-[6px] text-white transition-colors whitespace-nowrap ${
              danger ? 'bg-[#EF4444] hover:bg-[#DC2626]' : 'bg-[#8B7CFF] hover:bg-[#7B6BFF]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
