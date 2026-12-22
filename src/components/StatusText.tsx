import { AlertCircle, CheckCircle2, Clock, Loader2, MinusCircle, XCircle } from 'lucide-react';
import type { ExecutionStatus } from '../../shared/types';

const STATUS_META: Record<ExecutionStatus, { label: string; color: string; Icon: typeof CheckCircle2 }> = {
  pending: { label: 'Pending', color: 'text-[#6B7280] dark:text-[#9CA3AF]', Icon: Clock },
  running: { label: 'Running', color: 'text-[#3B82F6] dark:text-[#6C8CFF]', Icon: Loader2 },
  success: { label: 'Success', color: 'text-[#16A34A] dark:text-[#22C55E]', Icon: CheckCircle2 },
  failed: { label: 'Failed', color: 'text-[#DC2626] dark:text-[#EF4444]', Icon: XCircle },
  skipped: { label: 'Skipped', color: 'text-[#6B7280]', Icon: MinusCircle },
  cancelled: { label: 'Cancelled', color: 'text-[#D97706] dark:text-[#F59E0B]', Icon: AlertCircle },
};

export function StatusText({ status, className = '' }: { status: ExecutionStatus; className?: string }) {
  const meta = STATUS_META[status] ?? STATUS_META.pending;
  const Icon = meta.Icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${meta.color} ${className}`}>
      <Icon className={`w-3.5 h-3.5 shrink-0 ${status === 'running' ? 'animate-spin' : ''}`} strokeWidth={1.9} aria-hidden="true" />
      {meta.label}
    </span>
  );
}
