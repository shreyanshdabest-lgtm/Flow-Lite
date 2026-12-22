import { useNavigate } from 'react-router-dom';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  LayoutTemplate,
  Mic,
  Play,
  Plus,
  Workflow,
  Zap,
} from 'lucide-react';
import { describeSchedule } from '../../shared/cron';
import { api } from '../services/api';
import { useAppStore } from '../stores/useAppStore';
import { StatusText } from '../components/StatusText';

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function DashboardPage() {
  const navigate = useNavigate();
  const { dashboard, refreshWorkflows, refreshDashboard, pushToast } = useAppStore();

  const handleQuickCreate = async () => {
    try {
      const wf = await api.createWorkflow({
        name: 'Untitled Workflow',
        description: 'Created from Overview',
        nodes: [
          {
            id: 'trig-1',
            type: 'flowNode',
            position: { x: 80, y: 160 },
            data: {
              nodeType: 'trigger.manual',
              label: 'Manual Trigger',
              description: 'Start workflow manually',
              config: { payload: '{"message":"Hello FlowLite"}' },
            },
          },
        ],
        edges: [],
      });
      await refreshWorkflows();
      await refreshDashboard();
      navigate(`/workflows/${wf.id}`);
    } catch (err) {
      pushToast({
        title: 'Failed to create workflow',
        message: err instanceof Error ? err.message : 'Unknown error',
        level: 'error',
      });
    }
  };

  if (!dashboard) {
    return (
      <div className="max-w-7xl mx-auto space-y-6 animate-pulse">
        <div className="h-14 w-72 rounded-[10px] bg-gray-200/70 dark:bg-[#191B20]" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 rounded-[10px] bg-gray-200/70 dark:bg-[#191B20]" />
          ))}
        </div>
        <div className="h-72 rounded-[10px] bg-gray-200/70 dark:bg-[#191B20]" />
      </div>
    );
  }

  const successRate =
    dashboard.totalExecutions > 0
      ? Math.round((dashboard.successfulExecutions / dashboard.totalExecutions) * 100)
      : null;

  const stats = [
    {
      label: 'Total workflows',
      value: dashboard.totalWorkflows,
      icon: Workflow,
      accent: 'text-[#8B7CFF] bg-[#8B7CFF]/10',
      meta: dashboard.totalWorkflows === 1 ? '1 saved in SQLite' : `${dashboard.totalWorkflows} saved in SQLite`,
    },
    {
      label: 'Active workflows',
      value: dashboard.activeWorkflows,
      icon: Activity,
      accent: 'text-[#6C8CFF] bg-[#6C8CFF]/10',
      meta:
        dashboard.totalWorkflows > 0
          ? `${Math.round((dashboard.activeWorkflows / dashboard.totalWorkflows) * 100)}% enabled`
          : undefined,
    },
    {
      label: 'Successful executions',
      value: dashboard.successfulExecutions,
      icon: CheckCircle2,
      accent: 'text-[#22C55E] bg-[#22C55E]/10',
      meta: successRate !== null ? `${successRate}% success rate` : undefined,
    },
    {
      label: 'Failed executions',
      value: dashboard.failedExecutions,
      icon: AlertTriangle,
      accent: 'text-[#EF4444] bg-[#EF4444]/10',
      meta:
        dashboard.totalExecutions > 0
          ? `${dashboard.failedExecutions} of ${dashboard.totalExecutions} runs`
          : undefined,
    },
  ];

  const showQuickStart = dashboard.totalExecutions === 0 || dashboard.totalWorkflows <= 1;

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Greeting Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-[#111827] dark:text-[#F3F4F6]">
            {getGreeting()}
          </h2>
          <p className="mt-1 text-sm text-[#6B7280] dark:text-[#9CA3AF]">
            Here's what's happening with your automations.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => navigate('/live-build')}
            className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#8B7CFF]/40 bg-[#8B7CFF]/10 hover:bg-[#8B7CFF]/18 px-3.5 py-2 text-xs font-medium text-[#6D5DF6] dark:text-[#C4BCFF] transition-colors whitespace-nowrap"
          >
            <Mic className="w-3.5 h-3.5" aria-hidden="true" />
            Live Build
          </button>
          <button
            type="button"
            onClick={() => navigate('/templates')}
            className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] hover:bg-[#F1F3F6] dark:hover:bg-[#202229] px-3.5 py-2 text-xs font-medium text-[#374151] dark:text-[#E5E7EB] transition-colors whitespace-nowrap"
          >
            <LayoutTemplate className="w-3.5 h-3.5" aria-hidden="true" />
            Browse templates
          </button>
          <button
            type="button"
            onClick={handleQuickCreate}
            className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#8B7CFF] hover:bg-[#7B6BFF] px-3.5 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Create workflow
          </button>
        </div>
      </div>

      {/* Compact Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((s) => {
          const Icon = s.icon;
          return (
            <div
              key={s.label}
              className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-4 transition-colors hover:border-[#D1D5DB] dark:hover:border-[#3A3F4B]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#6B7280] dark:text-[#9CA3AF]">{s.label}</span>
                <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] ${s.accent}`}>
                  <Icon className="w-3.5 h-3.5" strokeWidth={1.9} aria-hidden="true" />
                </div>
              </div>
              <div className="mt-3 flex items-baseline justify-between gap-2">
                <span className="text-2xl font-semibold tracking-tight text-[#111827] dark:text-[#F3F4F6] tabular-nums">
                  {s.value}
                </span>
                {s.meta && (
                  <span className="text-[11px] text-[#6B7280] truncate tabular-nums">{s.meta}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Quick Start for New Users */}
      {showQuickStart && (
        <section className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#8B7CFF]/12 text-[#8B7CFF]">
              <Zap className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                Quick start: Run your first automation
              </h3>
              <p className="mt-0.5 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                Open the Starter Workspace Flow, inspect its conditional branch, and press Execute to stream live results.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                navigate(
                  dashboard.recentWorkflows[0]
                    ? `/workflows/${dashboard.recentWorkflows[0].id}`
                    : '/workflows'
                )
              }
              className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#202229] hover:bg-[#F1F3F6] dark:hover:bg-[#292C34] px-3 py-1.5 text-xs font-medium text-[#111827] dark:text-[#F3F4F6] transition-colors whitespace-nowrap"
            >
              <Play className="w-3 h-3 text-[#8B7CFF]" aria-hidden="true" />
              Open starter flow
            </button>
          </div>
        </section>
      )}

      {/* Activity Chart & Upcoming Schedules */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <section className="lg:col-span-2 rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-5">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">Execution activity</h3>
              <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] tabular-nums">
                Last 7 days · {dashboard.totalExecutions} total execution{dashboard.totalExecutions === 1 ? '' : 's'}
              </p>
            </div>
          </div>
          {dashboard.totalExecutions === 0 ? (
            <div className="flex h-56 flex-col items-center justify-center text-center px-4">
              <p className="text-sm font-medium text-[#374151] dark:text-[#D1D5DB]">No execution data yet</p>
              <p className="mt-1 text-xs text-[#6B7280] max-w-sm">
                Once a workflow executes, daily success and failure counts will plot here automatically.
              </p>
            </div>
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={dashboard.activitySeries} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                  <defs>
                    <linearGradient id="flSuccessV2" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#8B7CFF" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#8B7CFF" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="flFailedV2" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#EF4444" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#EF4444" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#6B728024" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#6B7280' }} axisLine={false} tickLine={false} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#202229',
                      border: '1px solid #292C34',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#F3F4F6',
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="success"
                    name="Successful"
                    stroke="#8B7CFF"
                    strokeWidth={2}
                    fillOpacity={1}
                    fill="url(#flSuccessV2)"
                  />
                  {dashboard.failedExecutions > 0 && (
                    <Area
                      type="monotone"
                      dataKey="failed"
                      name="Failed"
                      stroke="#EF4444"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#flFailedV2)"
                    />
                  )}
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </section>

        <section className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">Upcoming schedules</h3>
            <button
              type="button"
              onClick={() => navigate('/schedules')}
              className="text-xs font-medium text-[#8B7CFF] hover:underline whitespace-nowrap"
            >
              View all
            </button>
          </div>
          {dashboard.upcomingSchedules.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-6">
              <CalendarClock className="w-5 h-5 text-[#6B7280] mb-2" aria-hidden="true" />
              <p className="text-xs text-[#6B7280]">No active schedules yet.</p>
              <button
                type="button"
                onClick={() => navigate('/schedules')}
                className="mt-3 text-xs font-medium text-[#8B7CFF] hover:underline"
              >
                Create a schedule
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-[#F3F4F6] dark:divide-[#292C34]">
              {dashboard.upcomingSchedules.map((sch) => (
                <li key={sch.id} className="py-2.5 flex flex-col gap-0.5">
                  <div className="text-xs font-medium text-[#111827] dark:text-[#F3F4F6] truncate">{sch.name}</div>
                  <div className="text-[11px] text-[#6B7280] truncate tabular-nums">
                    {describeSchedule(sch.frequency, sch.cronExpression, sch.runAt)} ·{' '}
                    {sch.nextRunAt ? `Next ${new Date(sch.nextRunAt).toLocaleString()}` : 'Pending'}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Recent Workflows & Recent Executions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">Recent workflows</h3>
            <button
              type="button"
              onClick={() => navigate('/workflows')}
              className="text-xs font-medium text-[#8B7CFF] hover:underline whitespace-nowrap"
            >
              View all
            </button>
          </div>
          {dashboard.recentWorkflows.length === 0 ? (
            <p className="py-8 text-center text-xs text-[#6B7280]">No workflows yet.</p>
          ) : (
            <ul className="divide-y divide-[#F3F4F6] dark:divide-[#292C34]">
              {dashboard.recentWorkflows.map((wf) => (
                <li key={wf.id}>
                  <button
                    type="button"
                    onClick={() => navigate(`/workflows/${wf.id}`)}
                    className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[#F7F8FA] dark:hover:bg-[#202229] px-2 -mx-2 rounded-[6px] transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[#111827] dark:text-[#F3F4F6] truncate">
                        {wf.name}
                      </div>
                      <div className="text-[11px] text-[#6B7280] tabular-nums">
                        {wf.nodes.length} steps · {wf.isActive ? 'Active' : 'Paused'} · Updated{' '}
                        {new Date(wf.updatedAt).toLocaleDateString()}
                      </div>
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-[#6B7280] shrink-0" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">Recent executions</h3>
            <button
              type="button"
              onClick={() => navigate('/executions')}
              className="text-xs font-medium text-[#8B7CFF] hover:underline whitespace-nowrap"
            >
              View all
            </button>
          </div>
          {dashboard.recentExecutions.length === 0 ? (
            <p className="py-8 text-center text-xs text-[#6B7280]">
              Executions appear here whenever a workflow runs.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#F3F4F6] dark:border-[#292C34] text-[#6B7280]">
                    <th className="py-2 font-medium">Workflow</th>
                    <th className="py-2 font-medium">Status</th>
                    <th className="py-2 font-medium text-right">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F3F4F6] dark:divide-[#292C34]">
                  {dashboard.recentExecutions.map((exec) => (
                    <tr
                      key={exec.id}
                      onClick={() => navigate('/executions')}
                      className="cursor-pointer hover:bg-[#F7F8FA] dark:hover:bg-[#202229] transition-colors"
                    >
                      <td className="py-2.5 pr-3">
                        <div className="font-medium text-[#111827] dark:text-[#F3F4F6] truncate max-w-[200px]">
                          {exec.workflowName}
                        </div>
                        <div className="text-[10px] font-mono text-[#6B7280] tabular-nums">
                          {exec.id} · {new Date(exec.startedAt).toLocaleTimeString()}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3">
                        <StatusText status={exec.status} />
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-[#6B7280]">
                        {exec.durationMs}ms
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
