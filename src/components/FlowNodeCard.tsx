import { memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { ExecutionStatus, NodeCategory, NodeDefinition } from '../../shared/types';
import { useAppStore } from '../stores/useAppStore';
import { DynamicIcon } from './Icon';
import { StatusText } from './StatusText';

const CATEGORY_ACCENT: Record<NodeCategory, string> = {
  triggers: 'text-[#8B7CFF] bg-[#8B7CFF]/12',
  actions: 'text-[#6C8CFF] bg-[#6C8CFF]/12',
  logic: 'text-[#F59E0B] bg-[#F59E0B]/12',
  utilities: 'text-[#22C55E] bg-[#22C55E]/12',
  plugins: 'text-[#C084FC] bg-[#C084FC]/12',
};

export interface CustomFlowNodeData {
  nodeType: string;
  label: string;
  description?: string;
  config: Record<string, unknown>;
  retryCount?: number;
  timeoutMs?: number;
  onError?: 'stop' | 'continue';
  executionStatus?: ExecutionStatus;
  lastError?: string | null;
  lastDurationMs?: number | null;
  buildHighlight?: 'new' | 'updating' | null;
  [key: string]: unknown;
}

function FlowNodeCardInner({ id, data, selected }: NodeProps) {
  const nodeData = data as CustomFlowNodeData;
  const nodeDefinitions = useAppStore((s) => s.nodeDefinitions);
  const liveExecution = useAppStore((s) => s.liveExecution);
  const integrations = useAppStore((s) => s.integrations);
  const apiKeys = useAppStore((s) => s.apiKeys);

  const def: NodeDefinition | undefined = nodeDefinitions.find((d) => d.type === nodeData.nodeType);
  const liveState = liveExecution?.nodeStatuses[id];
  const configuredKeyName =
    typeof nodeData.config?.credentialKeyName === 'string'
      ? nodeData.config.credentialKeyName.trim()
      : '';
  const hasSavedKey = Boolean(configuredKeyName && apiKeys.some((k) => k.name === configuredKeyName));
  const integrationId = def?.integration;
  const integrationReady = Boolean(
    integrationId &&
      (integrationId === 'byo_ai_agent'
        ? hasSavedKey
        : integrationId === 'filesystem' || integrationId === 'http' || integrationId === 'desktop_agent'
        ? true
        : integrations.some(
            (c) =>
              c.integrationId === integrationId &&
              c.enabled &&
              (Object.values(c.hasSecrets ?? {}).some(Boolean) || c.lastTestStatus === 'ok')
          ))
  );
  const showConnectorMeta = Boolean(
    configuredKeyName ||
      (integrationId &&
        !['filesystem', 'http', 'desktop_agent'].includes(integrationId))
  );
  const status = liveState?.status ?? nodeData.executionStatus;
  const durationMs = liveState?.durationMs ?? nodeData.lastDurationMs;
  const errorText = liveState?.error ?? nodeData.lastError;
  const category: NodeCategory = def?.category ?? 'actions';

  const inputs = def?.inputs ?? [{ id: 'in', label: 'In' }];
  const outputs = def?.outputs ?? [{ id: 'out', label: 'Out' }];

  const borderClass =
    nodeData.buildHighlight === 'new'
      ? 'border-[#8B7CFF] fl-node-new'
      : nodeData.buildHighlight === 'updating'
      ? 'border-[#6C8CFF] fl-node-building'
      : status === 'running'
      ? 'border-[#6C8CFF] fl-node-running'
      : selected
      ? 'border-[#8B7CFF] ring-2 ring-[#8B7CFF]/20'
      : status === 'failed'
      ? 'border-[#EF4444]/80'
      : status === 'success'
      ? 'border-[#22C55E]/70'
      : 'border-[#E5E7EB] dark:border-[#292C34] hover:border-[#9CA3AF] dark:hover:border-[#3F4452]';

  return (
    <div
      className={`relative w-[248px] rounded-[10px] border bg-white dark:bg-[#191B20] text-[#111827] dark:text-[#F3F4F6] transition-all duration-150 ${borderClass}`}
      data-testid={`flow-node-${id}`}
    >
      {/* Input Handles */}
      {inputs.map((inp, idx) => {
        const topPct = inputs.length === 1 ? 50 : ((idx + 1) / (inputs.length + 1)) * 100;
        return (
          <Handle
            key={inp.id}
            type="target"
            position={Position.Left}
            id={inp.id}
            style={{ top: `${topPct}%` }}
            title={inp.label}
          />
        );
      })}

      {/* Node Header */}
      <div className="flex items-start gap-2.5 p-3">
        <div
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] ${CATEGORY_ACCENT[category]}`}
        >
          <DynamicIcon name={def?.icon || 'Workflow'} className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold leading-snug truncate">{nodeData.label}</div>
          <div className="text-[11px] text-[#6B7280] truncate">
            {def?.name || nodeData.nodeType}
          </div>
        </div>
      </div>

      {/* Node Description / Connector Metadata / Live Execution State */}
      {(nodeData.description || showConnectorMeta || status || errorText) && (
        <div className="border-t border-[#F3F4F6] dark:border-[#292C34] px-3 py-2 space-y-1.5">
          {nodeData.description && (
            <p className="text-[11px] text-[#6B7280] dark:text-[#9CA3AF] line-clamp-2 leading-relaxed">
              {nodeData.description}
            </p>
          )}
          {showConnectorMeta && (
            <div className="flex items-center justify-between gap-2 text-[10px]">
              <span className="truncate font-mono text-[#6B7280] dark:text-[#9CA3AF]">
                {configuredKeyName || integrationId}
              </span>
              <span
                className={`shrink-0 inline-flex items-center gap-1 font-medium ${
                  integrationReady ? 'text-[#22C55E]' : 'text-[#F59E0B]'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    integrationReady ? 'bg-[#22C55E]' : 'bg-[#F59E0B]'
                  }`}
                />
                {integrationReady ? (configuredKeyName ? 'Key saved' : 'Connected') : 'Setup needed'}
              </span>
            </div>
          )}
          {status && (
            <div className="flex items-center justify-between gap-2">
              <StatusText status={status} />
              {typeof durationMs === 'number' && status !== 'running' && (
                <span className="text-[10px] font-mono tabular-nums text-[#6B7280]">{durationMs}ms</span>
              )}
            </div>
          )}
          {errorText && status === 'failed' && (
            <p className="text-[11px] text-[#EF4444] line-clamp-2 break-words font-mono">{errorText}</p>
          )}
        </div>
      )}

      {/* Single Output Handle */}
      {outputs.length === 1 && (
        <Handle
          type="source"
          position={Position.Right}
          id={outputs[0].id}
          style={{ top: '50%' }}
          title={outputs[0].label}
        />
      )}

      {/* Multi-output Rows with Inline Aligned Handles */}
      {outputs.length > 1 && (
        <div className="border-t border-[#F3F4F6] dark:border-[#292C34] py-1">
          {outputs.map((out) => (
            <div
              key={out.id}
              className="relative flex items-center justify-end h-6 px-3 text-[11px] font-medium text-[#6B7280] dark:text-[#9CA3AF]"
            >
              <span>{out.label}</span>
              <Handle
                type="source"
                position={Position.Right}
                id={out.id}
                style={{ top: '50%', transform: 'translate(50%, -50%)' }}
                title={out.label}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export const FlowNodeCard = memo(FlowNodeCardInner);
