import { computeNextRunAt } from '../shared/cron';
import { getWorkflowById, listSchedules, updateSchedule } from './db';
import { executeWorkflow, type EventBroadcaster } from './engine';

let timer: ReturnType<typeof setInterval> | null = null;
let ticking = false;

export function startScheduler(broadcast: EventBroadcaster): void {
  if (timer) return;

  // Reconcile missing nextRunAt values on startup
  const schedules = listSchedules();
  for (const sch of schedules) {
    if (sch.enabled && !sch.nextRunAt) {
      const next = computeNextRunAt(sch.frequency, {
        cronExpression: sch.cronExpression,
        runAt: sch.runAt,
        timezone: sch.timezone,
      });
      if (next) {
        updateSchedule(sch.id, { nextRunAt: next });
      }
    }
  }

  timer = setInterval(async () => {
    if (ticking) return;
    ticking = true;
    try {
      const now = Date.now();
      const all = listSchedules();
      for (const sch of all) {
        if (!sch.enabled || !sch.nextRunAt) continue;
        const due = new Date(sch.nextRunAt).getTime();
        if (Number.isNaN(due) || due > now) continue;

        const workflow = getWorkflowById(sch.workflowId);
        const nowIso = new Date().toISOString();

        if (!workflow || !workflow.isActive) {
          const next =
            sch.frequency === 'once'
              ? null
              : computeNextRunAt(sch.frequency, {
                  cronExpression: sch.cronExpression,
                  timezone: sch.timezone,
                });
          updateSchedule(sch.id, {
            lastRunAt: nowIso,
            nextRunAt: next,
            enabled: sch.frequency === 'once' ? false : sch.enabled,
          });
          continue;
        }

        const next =
          sch.frequency === 'once'
            ? null
            : computeNextRunAt(sch.frequency, {
                cronExpression: sch.cronExpression,
                timezone: sch.timezone,
                fromDate: new Date(now + 1000),
              });
        updateSchedule(sch.id, {
          lastRunAt: nowIso,
          nextRunAt: next,
          enabled: sch.frequency === 'once' ? false : sch.enabled,
        });

        executeWorkflow(workflow, {
          triggerType: 'schedule',
          initialPayload: {
            scheduleId: sch.id,
            scheduleName: sch.name,
            triggeredAt: nowIso,
          },
          broadcast,
        }).catch(() => {});
      }
    } finally {
      ticking = false;
    }
  }, 15_000);
}

export function stopScheduler(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
