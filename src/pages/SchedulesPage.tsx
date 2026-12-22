import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, ChevronDown, ChevronRight, Pencil, Plus, Trash2, X } from 'lucide-react';
import { describeSchedule } from '../../shared/cron';
import type { ScheduleFrequency, ScheduleRecord } from '../../shared/types';
import { api } from '../services/api';
import { useAppStore } from '../stores/useAppStore';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Switch } from '../components/Switch';

type ScheduleTab = 'all' | 'upcoming' | 'active' | 'disabled';

const PRESET_FREQUENCIES: { value: ScheduleFrequency; label: string; hint: string }[] = [
  { value: 'once', label: 'Once', hint: 'Single date and time' },
  { value: 'every_minute', label: 'Every minute', hint: 'Runs every 60s' },
  { value: 'hourly', label: 'Hourly', hint: 'At the top of every hour' },
  { value: 'daily', label: 'Daily', hint: 'Every day at 9:00 AM' },
  { value: 'weekly', label: 'Weekly', hint: 'Every Monday at 9:00 AM' },
];

export function SchedulesPage() {
  const { schedules, workflows, settings, refreshSchedules, refreshDashboard, pushToast } = useAppStore();
  const [tab, setTab] = useState<ScheduleTab>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<ScheduleRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ScheduleRecord | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [workflowId, setWorkflowId] = useState('');
  const [name, setName] = useState('');
  const [frequency, setFrequency] = useState<ScheduleFrequency>('daily');
  const [cronExpression, setCronExpression] = useState('0 9 * * *');
  const [runAt, setRunAt] = useState('');
  const [timezone, setTimezone] = useState(settings?.timezone || 'UTC');
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalOpen]);

  const counts = useMemo(() => {
    const active = schedules.filter((s) => s.enabled).length;
    const upcoming = schedules.filter((s) => s.enabled && s.nextRunAt).length;
    const disabled = schedules.filter((s) => !s.enabled).length;
    return { all: schedules.length, upcoming, active, disabled };
  }, [schedules]);

  const filtered = useMemo(() => {
    if (tab === 'upcoming') {
      return [...schedules]
        .filter((s) => s.enabled && s.nextRunAt)
        .sort((a, b) => new Date(a.nextRunAt!).getTime() - new Date(b.nextRunAt!).getTime());
    }
    if (tab === 'active') return schedules.filter((s) => s.enabled);
    if (tab === 'disabled') return schedules.filter((s) => !s.enabled);
    return schedules;
  }, [schedules, tab]);

  const openCreate = () => {
    setEditing(null);
    setWorkflowId(workflows[0]?.id || '');
    setName('');
    setFrequency('daily');
    setCronExpression('0 9 * * *');
    setRunAt('');
    setTimezone(settings?.timezone || 'UTC');
    setEnabled(true);
    setAdvancedOpen(false);
    setModalOpen(true);
  };

  const openEdit = (sch: ScheduleRecord) => {
    setEditing(sch);
    setWorkflowId(sch.workflowId);
    setName(sch.name);
    setFrequency(sch.frequency);
    setCronExpression(sch.cronExpression || '0 9 * * *');
    setRunAt(sch.runAt ? sch.runAt.slice(0, 16) : '');
    setTimezone(sch.timezone || 'UTC');
    setEnabled(sch.enabled);
    setAdvancedOpen(sch.frequency === 'cron');
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        workflowId,
        name: name.trim(),
        frequency,
        cronExpression: frequency === 'cron' ? cronExpression.trim() : null,
        runAt: frequency === 'once' && runAt ? new Date(runAt).toISOString() : null,
        timezone,
        enabled,
      };
      if (editing) {
        await api.updateSchedule(editing.id, payload);
        pushToast({ title: 'Schedule updated', level: 'success' });
      } else {
        await api.createSchedule(payload);
        pushToast({ title: 'Schedule created', level: 'success' });
      }
      setModalOpen(false);
      await refreshSchedules();
      await refreshDashboard();
    } catch (err) {
      pushToast({
        title: 'Schedule error',
        message: err instanceof Error ? err.message : 'Invalid schedule',
        level: 'error',
      });
    }
  };

  const handleToggle = async (sch: ScheduleRecord) => {
    await api.updateSchedule(sch.id, { enabled: !sch.enabled });
    await refreshSchedules();
    await refreshDashboard();
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    await api.deleteSchedule(deleteTarget.id);
    setDeleteTarget(null);
    await refreshSchedules();
    await refreshDashboard();
    pushToast({ title: 'Schedule deleted', level: 'info' });
  };

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold tracking-tight text-gray-900 dark:text-[#F3F4F6]">
            Schedules
          </h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-[#9CA3AF]">
            Automate saved workflows on reliable, SQLite-backed schedules across restarts.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          disabled={workflows.length === 0}
          className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7B6BFF] px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          New schedule
        </button>
      </div>

      {/* Filter tabs */}
      <div
        role="tablist"
        aria-label="Filter schedules"
        className="flex items-center gap-1 border-b border-gray-200 dark:border-[#292C34] pb-px overflow-x-auto"
      >
        {(
          [
            { id: 'all', label: 'All' },
            { id: 'upcoming', label: 'Upcoming' },
            { id: 'active', label: 'Active' },
            { id: 'disabled', label: 'Disabled' },
          ] as { id: ScheduleTab; label: string }[]
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 whitespace-nowrap transition-colors ${
                active
                  ? 'border-[#8B7CFF] text-gray-900 dark:text-[#F3F4F6]'
                  : 'border-transparent text-gray-500 dark:text-[#9CA3AF] hover:text-gray-900 dark:hover:text-[#F3F4F6]'
              }`}
            >
              {item.label}
              <span className="font-mono text-[10px] text-gray-400 dark:text-[#6B7280]">
                {counts[item.id]}
              </span>
            </button>
          );
        })}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-12 text-center">
          <CalendarClock className="w-8 h-8 mx-auto text-gray-400 dark:text-[#6B7280]" aria-hidden="true" />
          <h3 className="mt-3 text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">
            {schedules.length === 0 ? 'No schedules yet' : `No ${tab} schedules`}
          </h3>
          <p className="mt-1 text-xs text-gray-500 dark:text-[#9CA3AF] max-w-md mx-auto">
            {schedules.length === 0
              ? 'Run any workflow automatically once, every minute, hourly, daily, weekly, or on a custom cron expression.'
              : 'Switch tabs or create a new schedule to see jobs here.'}
          </p>
          {schedules.length === 0 && (
            <button
              type="button"
              onClick={openCreate}
              disabled={workflows.length === 0}
              className="mt-5 rounded-[6px] bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7B6BFF] px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50"
            >
              Create first schedule
            </button>
          )}
        </div>
      ) : (
        <div className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-gray-200 dark:border-[#292C34] text-[11px] uppercase tracking-wider text-gray-500 dark:text-[#6B7280] bg-gray-50/70 dark:bg-[#141519]">
                <th className="py-2.5 px-4 font-medium">Schedule</th>
                <th className="py-2.5 px-4 font-medium">Workflow</th>
                <th className="py-2.5 px-4 font-medium">Cadence</th>
                <th className="py-2.5 px-4 font-medium">Next run</th>
                <th className="py-2.5 px-4 font-medium">Last run</th>
                <th className="py-2.5 px-4 font-medium">Active</th>
                <th className="py-2.5 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-[#292C34]">
              {filtered.map((sch) => (
                <tr key={sch.id} className="hover:bg-gray-50 dark:hover:bg-[#202229]/60 transition-colors">
                  <td className="py-3 px-4 font-medium text-gray-900 dark:text-[#F3F4F6] whitespace-nowrap">
                    {sch.name}
                  </td>
                  <td className="py-3 px-4 text-gray-600 dark:text-[#9CA3AF] whitespace-nowrap">
                    {sch.workflowName}
                  </td>
                  <td className="py-3 px-4 text-gray-700 dark:text-[#F3F4F6] whitespace-nowrap">
                    {describeSchedule(sch.frequency, sch.cronExpression, sch.runAt)}
                    <div className="text-[10px] font-mono text-gray-400 dark:text-[#6B7280]">
                      {sch.timezone}
                    </div>
                  </td>
                  <td className="py-3 px-4 tabular-nums text-gray-600 dark:text-[#9CA3AF] whitespace-nowrap">
                    {sch.enabled && sch.nextRunAt ? new Date(sch.nextRunAt).toLocaleString() : '—'}
                  </td>
                  <td className="py-3 px-4 tabular-nums text-gray-500 dark:text-[#6B7280] whitespace-nowrap">
                    {sch.lastRunAt ? new Date(sch.lastRunAt).toLocaleString() : 'Never'}
                  </td>
                  <td className="py-3 px-4">
                    <Switch
                      checked={sch.enabled}
                      onChange={() => handleToggle(sch)}
                      label={`Toggle schedule ${sch.name}`}
                    />
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => openEdit(sch)}
                        aria-label={`Edit ${sch.name}`}
                        className="p-1.5 rounded-[6px] text-gray-500 dark:text-[#9CA3AF] hover:text-gray-900 dark:hover:text-[#F3F4F6] hover:bg-gray-100 dark:hover:bg-[#292C34]"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(sch)}
                        aria-label={`Delete ${sch.name}`}
                        className="p-1.5 rounded-[6px] text-gray-500 dark:text-[#9CA3AF] hover:text-[#EF4444] hover:bg-[#EF4444]/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setModalOpen(false)}
        >
          <form
            onSubmit={handleSubmit}
            onClick={(e) => e.stopPropagation()}
            className="fl-enter w-full max-w-md rounded-[14px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">
                {editing ? 'Edit schedule' : 'Create schedule'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="rounded-[6px] p-1 text-gray-400 hover:text-gray-900 dark:hover:text-[#F3F4F6]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!editing && (
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Workflow</span>
                <select
                  required
                  value={workflowId}
                  onChange={(e) => setWorkflowId(e.target.value)}
                  className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs text-gray-900 dark:text-[#F3F4F6]"
                >
                  {workflows.map((wf) => (
                    <option key={wf.id} value={wf.id}>
                      {wf.name}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Schedule name</span>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Morning Sync"
                className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs text-gray-900 dark:text-[#F3F4F6]"
              />
            </label>

            <div className="space-y-1.5">
              <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Frequency</span>
              <div className="grid grid-cols-2 gap-1.5">
                {PRESET_FREQUENCIES.map((preset) => {
                  const selected = frequency === preset.value;
                  return (
                    <button
                      key={preset.value}
                      type="button"
                      onClick={() => setFrequency(preset.value)}
                      className={`text-left rounded-[6px] border px-2.5 py-2 transition-colors ${
                        selected
                          ? 'border-[#8B7CFF] bg-[#8B7CFF]/10 text-gray-900 dark:text-[#F3F4F6]'
                          : 'border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] text-gray-700 dark:text-[#9CA3AF] hover:border-gray-300 dark:hover:border-[#3A3E4A]'
                      }`}
                    >
                      <div className="text-xs font-medium">{preset.label}</div>
                      <div className="text-[10px] text-gray-500 dark:text-[#6B7280]">{preset.hint}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {frequency === 'once' && (
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Date & time</span>
                <input
                  type="datetime-local"
                  required
                  value={runAt}
                  onChange={(e) => setRunAt(e.target.value)}
                  className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-gray-50 dark:bg-[#101114] px-3 py-2 text-xs text-gray-900 dark:text-[#F3F4F6]"
                />
              </label>
            )}

            {/* Collapsible Advanced Cron Section */}
            <div className="rounded-[8px] border border-gray-200 dark:border-[#292C34] bg-gray-50/50 dark:bg-[#141519]">
              <button
                type="button"
                onClick={() => setAdvancedOpen((o) => !o)}
                className="flex w-full items-center justify-between px-3 py-2 text-xs font-medium text-gray-700 dark:text-[#9CA3AF]"
              >
                <span>Advanced (Custom cron & timezone)</span>
                {advancedOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              </button>
              {advancedOpen && (
                <div className="px-3 pb-3 pt-1 space-y-3 border-t border-gray-200 dark:border-[#292C34]">
                  <label className="block space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-medium text-gray-700 dark:text-[#F3F4F6]">
                        Cron expression
                      </span>
                      {frequency !== 'cron' && (
                        <button
                          type="button"
                          onClick={() => setFrequency('cron')}
                          className="text-[10px] font-medium text-[#6D5DF6] dark:text-[#8B7CFF] hover:underline"
                        >
                          Use custom cron
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      required={frequency === 'cron'}
                      value={cronExpression}
                      onChange={(e) => {
                        setCronExpression(e.target.value);
                        setFrequency('cron');
                      }}
                      placeholder="*/5 * * * *"
                      className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#101114] px-3 py-1.5 text-xs font-mono text-gray-900 dark:text-[#F3F4F6]"
                    />
                    <p className="text-[10px] text-gray-400 dark:text-[#6B7280]">
                      Format: minute hour day-of-month month weekday (e.g. 0 9 * * 1)
                    </p>
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-medium text-gray-700 dark:text-[#F3F4F6]">Timezone</span>
                    <input
                      type="text"
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      placeholder="UTC"
                      className="w-full rounded-[6px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#101114] px-3 py-1.5 text-xs font-mono text-gray-900 dark:text-[#F3F4F6]"
                    />
                  </label>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between pt-1">
              <div>
                <div className="text-xs font-medium text-gray-700 dark:text-[#F3F4F6]">Enable schedule</div>
                <div className="text-[11px] text-gray-500 dark:text-[#6B7280]">
                  Start running automatically after saving
                </div>
              </div>
              <Switch checked={enabled} onChange={setEnabled} label="Enable schedule" />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-gray-100 dark:border-[#292C34]">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium rounded-[6px] border border-gray-200 dark:border-[#292C34] text-gray-700 dark:text-[#F3F4F6] hover:bg-gray-50 dark:hover:bg-[#202229]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 text-xs font-medium rounded-[6px] text-white bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7B6BFF]"
              >
                {editing ? 'Save changes' : 'Create schedule'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete schedule?"
        description={`"${deleteTarget?.name}" will stop triggering automatically.`}
        confirmLabel="Delete"
        danger
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
