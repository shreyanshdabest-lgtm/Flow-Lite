import {
  Background,
  BackgroundVariant,
  Handle,
  Position,
  ReactFlow,
  ReactFlowProvider,
  type Edge,
  type Node,
} from '@xyflow/react';
import type { WorkflowTemplate } from '../../shared/types';

interface PreviewNodeData {
  label?: string;
  nodeType?: string;
  isBranching?: boolean;
  isTrigger?: boolean;
}

function PreviewNode({ data }: { data: PreviewNodeData }) {
  return (
    <div className="relative rounded-[8px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] px-3 py-2 min-w-[148px]">
      {!data.isTrigger && (
        <Handle
          type="target"
          position={Position.Left}
          className="!w-2 !h-2 !border-0 !bg-[#6B7280]"
          isConnectable={false}
        />
      )}
      <div className="text-[11px] font-semibold text-gray-900 dark:text-[#F3F4F6] truncate">
        {data.label}
      </div>
      <div className="text-[10px] font-mono text-gray-400 dark:text-[#6B7280] truncate">
        {data.nodeType}
      </div>
      {data.isBranching ? (
        <>
          <Handle
            id="true"
            type="source"
            position={Position.Right}
            style={{ top: '34%' }}
            className="!w-2 !h-2 !border-0 !bg-[#22C55E]"
            isConnectable={false}
          />
          <Handle
            id="false"
            type="source"
            position={Position.Right}
            style={{ top: '68%' }}
            className="!w-2 !h-2 !border-0 !bg-[#EF4444]"
            isConnectable={false}
          />
        </>
      ) : (
        <Handle
          type="source"
          position={Position.Right}
          className="!w-2 !h-2 !border-0 !bg-[#8B7CFF]"
          isConnectable={false}
        />
      )}
    </div>
  );
}

const PREVIEW_NODE_TYPES = { flowNode: PreviewNode };

function GraphInner({ template }: { template: WorkflowTemplate }) {
  const branchingIds = new Set(
    template.nodes
      .filter((n) => n.data.nodeType === 'logic.if_else' || n.data.nodeType === 'logic.switch')
      .map((n) => n.id)
  );

  const nodes: Node[] = template.nodes.map((n) => ({
    id: n.id,
    type: 'flowNode',
    position: n.position,
    data: {
      label: n.data.label,
      nodeType: n.data.nodeType,
      isBranching: branchingIds.has(n.id),
      isTrigger: n.data.nodeType.startsWith('trigger.'),
    },
    draggable: false,
    selectable: false,
    connectable: false,
  }));

  const edges: Edge[] = template.edges.map((e) => {
    const isBranchSource = branchingIds.has(e.source);
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: isBranchSource ? (e.sourceHandle === 'false' ? 'false' : 'true') : undefined,
      targetHandle: undefined,
      label: e.label,
      labelStyle: { fill: '#9CA3AF', fontSize: 10, fontWeight: 500 },
      labelBgStyle: { fill: '#191B20', fillOpacity: 0.9 },
      labelBgPadding: [4, 2] as [number, number],
      labelBgBorderRadius: 4,
      style: {
        stroke:
          e.sourceHandle === 'true'
            ? '#22C55E'
            : e.sourceHandle === 'false'
              ? '#EF4444'
              : '#6C8CFF',
        strokeWidth: 1.75,
      },
      type: 'smoothstep',
    };
  });

  return (
    <div className="h-56 w-full rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] overflow-hidden">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={PREVIEW_NODE_TYPES}
        fitView
        fitViewOptions={{ padding: 0.3, minZoom: 0.2 }}
        minZoom={0.2}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        zoomOnScroll={false}
        panOnDrag={false}
        preventScrolling={false}
      >
        <Background variant={BackgroundVariant.Dots} gap={16} size={1} color="#6B728033" />
      </ReactFlow>
    </div>
  );
}

export function TemplateMiniGraph({ template }: { template: WorkflowTemplate }) {
  return (
    <ReactFlowProvider>
      <GraphInner template={template} />
    </ReactFlowProvider>
  );
}
