import fs from 'node:fs';
import path from 'node:path';
import { simulateWorkflowPure, type SimulateOptions } from '../shared/simulator';
import type { SimulationResult, Workflow, WsEvent } from '../shared/types';
import { getEnabledPluginNodes } from './plugins';
import { WORKSPACE_DIR } from './security';

export type Broadcaster = (event: WsEvent) => void;

function listWorkspaceFilesReadOnly(baseDir = WORKSPACE_DIR, prefix = '', out: string[] = []): string[] {
  if (!fs.existsSync(baseDir) || out.length >= 120) return out;
  try {
    const entries = fs.readdirSync(baseDir, { withFileTypes: true });
    for (const entry of entries) {
      if (out.length >= 120) break;
      const rel = prefix ? path.posix.join(prefix, entry.name) : entry.name;
      if (entry.isDirectory()) {
        listWorkspaceFilesReadOnly(path.join(baseDir, entry.name), rel, out);
      } else {
        out.push(rel);
      }
    }
  } catch {
    // Ignore unreadable directories in read-only scan
  }
  return out;
}

/**
 * System 3 — Predictive Workflow Simulator backend wrapper.
 * Strictly zero side effects; reads only workspace filenames for missing-file prediction.
 */
export function runWorkflowSimulation(
  workflow: Pick<Workflow, 'id' | 'name' | 'nodes' | 'edges'>,
  options: Omit<SimulateOptions, 'workspaceFiles' | 'extraNodes'> = {},
  broadcast?: Broadcaster
): SimulationResult {
  const extraNodes = getEnabledPluginNodes();
  const workspaceFiles = listWorkspaceFilesReadOnly();
  const mode = options.mode === 'node' ? 'node' : 'full';

  const result = simulateWorkflowPure(workflow, {
    ...options,
    mode,
    extraNodes,
    workspaceFiles,
  });

  if (broadcast) {
    broadcast({
      type: 'simulation:started',
      simulationId: result.simulationId,
      workflowId: workflow.id,
      mode,
      timestamp: result.startedAt,
    });
    for (const nodeResult of result.nodeResults) {
      broadcast({
        type: 'simulation:node',
        simulationId: result.simulationId,
        workflowId: workflow.id,
        nodeResult,
        timestamp: nodeResult.startedAt,
      });
    }
    broadcast({
      type: 'simulation:completed',
      simulation: result,
      timestamp: result.finishedAt,
    });
  }

  return result;
}
