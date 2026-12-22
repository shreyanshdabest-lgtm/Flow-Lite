import { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';

const SHORTCUTS = [
  { group: 'Navigation', items: [
    { keys: ['?'], label: 'Open keyboard shortcuts' },
    { keys: ['Esc'], label: 'Close active dialog or drawer' },
  ]},
  { group: 'Workflow Editor', items: [
    { keys: ['Ctrl', 'S'], label: 'Save workflow' },
    { keys: ['Ctrl', 'Z'], label: 'Undo last canvas edit' },
    { keys: ['Ctrl', 'Shift', 'Z'], label: 'Redo canvas edit' },
    { keys: ['Delete'], label: 'Remove selected node or edge' },
  ]},
];

export function ShortcutsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-title"
      onClick={onClose}
    >
      <div
        className="fl-enter w-full max-w-md rounded-[14px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-4 border-b border-gray-200 dark:border-[#292C34]">
          <div className="flex items-center gap-2">
            <Keyboard className="w-4 h-4 text-[#8B7CFF]" aria-hidden="true" />
            <h2 id="shortcuts-title" className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">
              Keyboard shortcuts
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts dialog"
            className="p-1 rounded-[6px] text-gray-400 hover:text-gray-700 dark:hover:text-[#F3F4F6] hover:bg-gray-100 dark:hover:bg-[#202229] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="mt-4 space-y-5">
          {SHORTCUTS.map((section) => (
            <div key={section.group}>
              <h3 className="text-[11px] font-medium text-gray-500 dark:text-[#6B7280] mb-2">
                {section.group}
              </h3>
              <ul className="space-y-2">
                {section.items.map((item) => (
                  <li key={item.label} className="flex items-center justify-between gap-4 text-xs">
                    <span className="text-gray-700 dark:text-[#D1D5DB]">{item.label}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {item.keys.map((k) => (
                        <kbd
                          key={k}
                          className="min-w-[24px] px-1.5 py-0.5 text-center text-[11px] font-mono rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#202229] text-gray-600 dark:text-[#9CA3AF]"
                        >
                          {k}
                        </kbd>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
