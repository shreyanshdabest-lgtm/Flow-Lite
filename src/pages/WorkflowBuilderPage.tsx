import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
} from '@xyflow/react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FlaskConical,
  Maximize2,
  MoreHorizontal,
  PanelLeft,
  Play,
  Plus,
  Redo2,
  Save,
  Search,
  Square,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  NodeCategory,
  NodeDefinition,
  ValidationIssue,
  Workflow,
  WorkflowEdge,
  WorkflowNode,
} from '../../shared/types';
import { api } from '../services/api';
import { useAppStore } from '../stores/useAppStore';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FlowNodeCard, type CustomFlowNodeData } from '../components/FlowNodeCard';
import { DynamicIcon } from '../components/Icon';
import { SimulatorDrawer } from '../components/SimulatorDrawer';
import { StatusText } from '../components/StatusText';
import { Switch } from '../components/Switch';

const NODE_TYPES = { flowNode: FlowNodeCard };

const CATEGORY_ORDER: { key: NodeCategory; label: string }[] = [
  { key: 'triggers', label: 'Triggers' },
  { key: 'actions', label: 'Actions' },
  { key: 'logic', label: 'Logic' },
  { key: 'utilities', label: 'Utilities' },
  { key: 'plugins', label: 'Plugins' },
];

interface HistorySnapshot {
  nodes: Node<CustomFlowNodeData>[];
  edges: Edge[];
}

function BuilderInner() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { screenToFlowPosition, zoomIn, zoomOut, fitView, getZoom } = useReactFlow();

  const {
    theme,
    nodeDefinitions,
    integrations,
    apiKeys,
    liveExecution,
    clearLiveExecution,
    refreshWorkflows,
    refreshDashboard,
    pushToast,
  } = useAppStore();

  const [workflow, setWorkflow] = useState<Workflow | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [running, setRunning] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(true);
  const [paletteSearch, setPaletteSearch] = useState('');
  const [collapsedCats, setCollapsedCats] = useState<Record<string, boolean>>({});
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'config' | 'io'>('config');
  const [validationIssues, setValidationIssues] = useState<ValidationIssue[]>([]);
  const [showIssues, setShowIssues] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [scheduleFreq, setScheduleFreq] = useState<'once' | 'every_minute' | 'hourly' | 'daily' | 'weekly' | 'cron'>('daily');
  const [scheduleCron, setScheduleCron] = useState('0 9 * * *');
  const [scheduleName, setScheduleName] = useState('');
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node<CustomFlowNodeData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

  const historyRef = useRef<HistorySnapshot[]>([]);
  const historyIndexRef = useRef(-1);
  const skipHistoryRef = useRef(false);
  const loadedRef = useRef(false);

  const pushHistory = useCallback((nextNodes: Node<CustomFlowNodeData>[], nextEdges: Edge[]) => {
    if (skipHistoryRef.current) return;
    const snap: HistorySnapshot = {
      nodes: JSON.parse(JSON.stringify(nextNodes)),
      edges: JSON.parse(JSON.stringify(nextEdges)),
    };
    const nextStack = historyRef.current.slice(0, historyIndexRef.current + 1);
    nextStack.push(snap);
    if (nextStack.length > 35) nextStack.shift();
    historyRef.current = nextStack;
    historyIndexRef.current = nextStack.length - 1;
  }, []);

  useEffect(() => {
    if (!id) return;
    let active = true;
    loadedRef.current = false;
    setLoading(true);
    clearLiveExecution();

    api
      .getWorkflow(id)
      .then((wf) => {
        if (!active) return;
        setWorkflow(wf);
        setName(wf.name);
        setDescription(wf.description);
        setIsActive(wf.isActive);
        const initialNodes = wf.nodes.map((n) => ({
          id: n.id,
          type: 'flowNode',
          position: n.position,
          data: { ...n.data },
        })) as Node<CustomFlowNodeData>[];
        const initialEdges = wf.edges.map((e) => ({
          ...e,
          type: 'smoothstep',
        })) as Edge[];
        setNodes(initialNodes);
        setEdges(initialEdges);
        historyRef.current = [
          {
            nodes: JSON.parse(JSON.stringify(initialNodes)),
            edges: JSON.parse(JSON.stringify(initialEdges)),
          },
        ];
        historyIndexRef.current = 0;
        setDirty(false);
        loadedRef.current = true;
        setLoading(false);
        setTimeout(() => setZoomPct(Math.round(getZoom() * 100)), 120);
      })
      .catch((err) => {
        if (!active) return;
        pushToast({ title: 'Could not load workflow', message: err.message, level: 'error' });
        setLoading(false);
        navigate('/workflows');
      });

    return () => {
      active = false;
    };
  }, [id, navigate, setNodes, setEdges, clearLiveExecution, pushToast, getZoom]);

  const toWorkflowNodes = useCallback(
    (rfNodes: Node<CustomFlowNodeData>[]): WorkflowNode[] =>
      rfNodes.map((n) => ({
        id: n.id,
        type: n.type || 'flowNode',
        position: n.position,
        data: {
          nodeType: n.data.nodeType,
          label: n.data.label,
          description: n.data.description,
          config: n.data.config || {},
          retryCount: n.data.retryCount,
          timeoutMs: n.data.timeoutMs,
          onError: n.data.onError,
        },
      })),
    []
  );

  const toWorkflowEdges = useCallback(
    (rfEdges: Edge[]): WorkflowEdge[] =>
      rfEdges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? null,
        targetHandle: e.targetHandle ?? null,
        label: typeof e.label === 'string' ? e.label : undefined,
      })),
    []
  );

  const handleSave = useCallback(
    async (silent = false) => {
      if (!id || !loadedRef.current) return;
      setSaving(true);
      try {
        const updated = await api.updateWorkflow(id, {
          name: name.trim() || 'Untitled Workflow',
          description,
          isActive,
          nodes: toWorkflowNodes(nodes),
          edges: toWorkflowEdges(edges),
        });
        setWorkflow(updated);
        setDirty(false);
        refreshWorkflows();
        if (!silent) pushToast({ title: 'Configuration saved', level: 'success' });
      } catch (err) {
        if (!silent) {
          pushToast({
            title: 'Save failed',
            message: err instanceof Error ? err.message : 'Unknown error',
            level: 'error',
          });
        }
      } finally {
        setSaving(false);
      }
    },
    [id, name, description, isActive, nodes, edges, toWorkflowNodes, toWorkflowEdges, refreshWorkflows, pushToast]
  );

  useEffect(() => {
    if (!dirty || !loadedRef.current) return;
    const t = setTimeout(() => handleSave(true), 12000);
    return () => clearTimeout(t);
  }, [dirty, handleSave]);

  const handleConnect = useCallback(
    (connection: Connection) => {
      const label =
        connection.sourceHandle === 'true'
          ? 'True'
          : connection.sourceHandle === 'false'
          ? 'False'
          : connection.sourceHandle === 'case_a'
          ? 'Case A'
          : connection.sourceHandle === 'case_b'
          ? 'Case B'
          : connection.sourceHandle === 'default'
          ? 'Default'
          : undefined;
      setEdges((eds) => {
        const next = addEdge({ ...connection, type: 'smoothstep', label }, eds);
        pushHistory(nodes, next);
        return next;
      });
      setDirty(true);
    },
    [setEdges, nodes, pushHistory]
  );

  const addNodeFromDef = useCallback(
    (def: NodeDefinition, position?: { x: number; y: number }) => {
      const shortId = `${def.category.slice(0, 3)}-${Math.random().toString(36).slice(2, 6)}`;
      const pos = position ?? {
        x: 120 + (nodes.length % 5) * 260,
        y: 120 + Math.floor(nodes.length / 5) * 160,
      };
      const newNode: Node<CustomFlowNodeData> = {
        id: shortId,
        type: 'flowNode',
        position: pos,
        data: {
          nodeType: def.type,
          label: def.name,
          description: def.description,
          config: JSON.parse(JSON.stringify(def.defaultConfig || {})),
          retryCount: 0,
          timeoutMs: 15000,
          onError: 'stop',
        },
      };
      setNodes((nds) => {
        const next = [...nds, newNode];
        pushHistory(next, edges);
        return next;
      });
      setSelectedNodeId(shortId);
      setInspectorTab('config');
      setDirty(true);
    },
    [nodes.length, edges, setNodes, pushHistory]
  );

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const type = e.dataTransfer.getData('application/flowlite-node');
      if (!type) return;
      const def = nodeDefinitions.find((n) => n.type === type);
      if (!def) return;
      const position = screenToFlowPosition({ x: e.clientX, y: e.clientY });
      addNodeFromDef(def, position);
    },
    [nodeDefinitions, screenToFlowPosition, addNodeFromDef]
  );

  const onDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
  }, []);

  const handleUndo = useCallback(() => {
    if (historyIndexRef.current <= 0) return;
    historyIndexRef.current--;
    const snap = historyRef.current[historyIndexRef.current];
    skipHistoryRef.current = true;
    setNodes(JSON.parse(JSON.stringify(snap.nodes)));
    setEdges(JSON.parse(JSON.stringify(snap.edges)));
    skipHistoryRef.current = false;
    setDirty(true);
  }, [setNodes, setEdges]);

  const handleRedo = useCallback(() => {
    if (historyIndexRef.current >= historyRef.current.length - 1) return;
    historyIndexRef.current++;
    const snap = historyRef.current[historyIndexRef.current];
    skipHistoryRef.current = true;
    setNodes(JSON.parse(JSON.stringify(snap.nodes)));
    setEdges(JSON.parse(JSON.stringify(snap.edges)));
    skipHistoryRef.current = false;
    setDirty(true);
  }, [setNodes, setEdges]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSave();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') return;
        e.preventDefault();
        handleUndo();
      } else if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        if ((e.target as HTMLElement)?.tagName === 'INPUT' || (e.target as HTMLElement)?.tagName === 'TEXTAREA') return;
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleSave, handleUndo, handleRedo]);

  const handleValidate = useCallback(async () => {
    if (!id) return;
    const res = await api.validateWorkflow(id, toWorkflowNodes(nodes), toWorkflowEdges(edges));
    setValidationIssues(res.issues);
    setShowIssues(true);
    if (res.valid && res.issues.length === 0) {
      pushToast({ title: 'Test passed', message: 'Workflow graph is valid and ready to execute.', level: 'success' });
    }
    return res;
  }, [id, nodes, edges, toWorkflowNodes, toWorkflowEdges, pushToast]);

  const handleRun = useCallback(async () => {
    if (!id) return;
    setRunning(true);
    clearLiveExecution();
    try {
      await api.updateWorkflow(id, {
        name: name.trim() || 'Untitled Workflow',
        description,
        isActive,
        nodes: toWorkflowNodes(nodes),
        edges: toWorkflowEdges(edges),
      });
      setDirty(false);
      const exec = await api.runWorkflow(id);
      refreshDashboard();
      if (exec.status === 'success') {
        pushToast({
          title: 'Execution completed',
          message: `${exec.executedNodeCount}/${exec.totalNodeCount} nodes succeeded in ${exec.durationMs}ms.`,
          level: 'success',
        });
      } else {
        pushToast({
          title: `Execution ${exec.status}`,
          message: exec.error || 'Inspect node outputs for details.',
          level: 'error',
        });
      }
      if (selectedNodeId) setInspectorTab('io');
    } catch (err) {
      pushToast({
        title: 'Execution error',
        message: err instanceof Error ? err.message : 'Failed to run workflow',
        level: 'error',
      });
    } finally {
      setRunning(false);
    }
  }, [id, name, description, isActive, nodes, edges, toWorkflowNodes, toWorkflowEdges, clearLiveExecution, refreshDashboard, pushToast, selectedNodeId]);

  const handleCancel = useCallback(async () => {
    if (!liveExecution?.executionId) return;
    await api.cancelExecution(liveExecution.executionId);
  }, [liveExecution]);

  const handleExport = useCallback(() => {
    if (!workflow) return;
    const payload = {
      ...workflow,
      name,
      description,
      isActive,
      nodes: toWorkflowNodes(nodes),
      edges: toWorkflowEdges(edges),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'workflow'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, [workflow, name, description, isActive, nodes, edges, toWorkflowNodes, toWorkflowEdges]);

  const handleDeleteWorkflow = useCallback(async () => {
    if (!id) return;
    await api.deleteWorkflow(id);
    await refreshWorkflows();
    pushToast({ title: 'Workflow deleted', level: 'info' });
    navigate('/workflows');
  }, [id, refreshWorkflows, pushToast, navigate]);

  const handleCreateSchedule = useCallback(async () => {
    if (!id) return;
    try {
      await api.createSchedule({
        workflowId: id,
        name: scheduleName.trim() || `${name} (${scheduleFreq})`,
        frequency: scheduleFreq,
        cronExpression: scheduleFreq === 'cron' ? scheduleCron : undefined,
        enabled: true,
      });
      setScheduleModalOpen(false);
      pushToast({ title: 'Schedule created', message: 'Workflow added to persistent scheduler.', level: 'success' });
    } catch (err) {
      pushToast({
        title: 'Schedule failed',
        message: err instanceof Error ? err.message : 'Invalid schedule',
        level: 'error',
      });
    }
  }, [id, name, scheduleName, scheduleFreq, scheduleCron, pushToast]);

  const selectedNode = useMemo(() => nodes.find((n) => n.id === selectedNodeId) ?? null, [nodes, selectedNodeId]);
  const selectedNodeDef = useMemo(
    () => (selectedNode ? nodeDefinitions.find((d) => d.type === selectedNode.data.nodeType) : undefined),
    [selectedNode, nodeDefinitions]
  );

  const updateSelectedNodeData = useCallback(
    (patch: Partial<CustomFlowNodeData>) => {
      if (!selectedNodeId) return;
      setNodes((nds) => nds.map((n) => (n.id === selectedNodeId ? { ...n, data: { ...n.data, ...patch } } : n)));
      setDirty(true);
    },
    [selectedNodeId, setNodes]
  );

  const updateSelectedNodeConfig = useCallback(
    (key: string, value: unknown) => {
      if (!selectedNodeId) return;
      setNodes((nds) =>
        nds.map((n) =>
          n.id === selectedNodeId
            ? { ...n, data: { ...n.data, config: { ...(n.data.config || {}), [key]: value } } }
            : n
        )
      );
      setDirty(true);
    },
    [selectedNodeId, setNodes]
  );

  const duplicateSelectedNode = useCallback(() => {
    if (!selectedNode) return;
    const newId = `${selectedNode.id.slice(0, 4)}-${Math.random().toString(36).slice(2, 6)}`;
    const copy: Node<CustomFlowNodeData> = {
      ...JSON.parse(JSON.stringify(selectedNode)),
      id: newId,
      position: { x: selectedNode.position.x + 40, y: selectedNode.position.y + 60 },
    };
    setNodes((nds) => {
      const next = [...nds, copy];
      pushHistory(next, edges);
      return next;
    });
    setSelectedNodeId(newId);
    setDirty(true);
  }, [selectedNode, edges, setNodes, pushHistory]);

  const deleteSelectedNode = useCallback(() => {
    if (!selectedNodeId) return;
    const nextNodes = nodes.filter((n) => n.id !== selectedNodeId);
    const nextEdges = edges.filter((e) => e.source !== selectedNodeId && e.target !== selectedNodeId);
    setNodes(nextNodes);
    setEdges(nextEdges);
    pushHistory(nextNodes, nextEdges);
    setSelectedNodeId(null);
    setDirty(true);
  }, [selectedNodeId, nodes, edges, setNodes, setEdges, pushHistory]);

  const displayEdges = useMemo(
    () =>
      edges.map((e) => {
        const srcStatus = liveExecution?.nodeStatuses[e.source]?.status;
        const isDark = theme === 'dark';
        return {
          ...e,
          animated: srcStatus === 'running',
          labelStyle: {
            fill:
              e.sourceHandle === 'true'
                ? '#22C55E'
                : e.sourceHandle === 'false'
                  ? '#EF4444'
                  : isDark
                    ? '#9CA3AF'
                    : '#4B5563',
            fontSize: 10,
            fontWeight: 500,
          },
          labelBgStyle: {
            fill: isDark ? '#101114' : '#F7F8FA',
            fillOpacity: 0.92,
          },
          labelBgPadding: [4, 2] as [number, number],
          labelBgBorderRadius: 4,
          style:
            srcStatus === 'success'
              ? { stroke: '#22C55E', strokeWidth: 2 }
              : srcStatus === 'failed'
              ? { stroke: '#EF4444', strokeWidth: 2 }
              : srcStatus === 'running'
              ? { stroke: '#6C8CFF', strokeWidth: 2 }
              : { stroke: isDark ? '#4B5563' : '#9CA3AF', strokeWidth: 1.5 },
        };
      }),
    [edges, liveExecution, theme]
  );

  const filteredPalette = useMemo(() => {
    const q = paletteSearch.trim().toLowerCase();
    return CATEGORY_ORDER.map((cat) => ({
      ...cat,
      items: nodeDefinitions.filter(
        (d) =>
          d.category === cat.key &&
          (!q ||
            d.name.toLowerCase().includes(q) ||
            d.description.toLowerCase().includes(q) ||
            d.type.toLowerCase().includes(q))
      ),
    })).filter((g) => g.items.length > 0);
  }, [nodeDefinitions, paletteSearch]);

  const liveNodeLog = selectedNodeId ? liveExecution?.nodeLogs[selectedNodeId] : undefined;

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-xs text-[#6B7280]">
        Loading workflow editor...
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FA] dark:bg-[#101114]">
      {/* Professional Editor Top Toolbar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#141519] px-3">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => navigate('/workflows')}
            aria-label="Back to workflows"
            className="p-1.5 rounded-[6px] text-[#6B7280] hover:text-[#111827] hover:bg-[#F1F3F6] dark:hover:text-[#F3F4F6] dark:hover:bg-[#202229] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setPaletteOpen((v) => !v)}
            aria-label={paletteOpen ? 'Hide node panel' : 'Show node panel'}
            title={paletteOpen ? 'Hide node panel' : 'Show node panel'}
            className="p-1.5 rounded-[6px] text-[#6B7280] hover:text-[#111827] hover:bg-[#F1F3F6] dark:hover:text-[#F3F4F6] dark:hover:bg-[#202229] transition-colors"
          >
            <PanelLeft className="w-4 h-4" />
          </button>
          <input
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setDirty(true);
            }}
            aria-label="Workflow title"
            className="w-36 sm:w-56 md:w-64 rounded-[6px] border border-transparent hover:border-[#E5E7EB] dark:hover:border-[#292C34] focus:border-[#8B7CFF] bg-transparent px-2 py-1 text-sm font-semibold text-[#111827] dark:text-[#F3F4F6] focus:outline-none truncate"
          />
          <span className="hidden lg:inline-flex items-center gap-1.5 text-[11px] text-[#6B7280] whitespace-nowrap">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                saving ? 'bg-[#6C8CFF]' : dirty ? 'bg-[#F59E0B]' : 'bg-[#22C55E]'
              }`}
              aria-hidden="true"
            />
            {saving ? 'Saving' : dirty ? 'Unsaved changes' : 'Saved'}
          </span>
        </div>

        {/* Center Undo/Redo & Zoom Controls */}
        <div className="hidden xl:flex items-center gap-1 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] p-0.5">
          <button
            type="button"
            onClick={handleUndo}
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            className="p-1.5 rounded-[5px] text-[#4B5563] dark:text-[#9CA3AF] hover:bg-white dark:hover:bg-[#202229] transition-colors"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
            className="p-1.5 rounded-[5px] text-[#4B5563] dark:text-[#9CA3AF] hover:bg-white dark:hover:bg-[#202229] transition-colors"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <span className="h-4 w-px bg-[#E5E7EB] dark:bg-[#292C34] mx-0.5" aria-hidden="true" />
          <button
            type="button"
            onClick={() => zoomOut()}
            aria-label="Zoom out"
            className="p-1.5 rounded-[5px] text-[#4B5563] dark:text-[#9CA3AF] hover:bg-white dark:hover:bg-[#202229]"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="min-w-[40px] text-center text-[11px] font-mono tabular-nums text-[#4B5563] dark:text-[#9CA3AF]">
            {zoomPct}%
          </span>
          <button
            type="button"
            onClick={() => zoomIn()}
            aria-label="Zoom in"
            className="p-1.5 rounded-[5px] text-[#4B5563] dark:text-[#9CA3AF] hover:bg-white dark:hover:bg-[#202229]"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => fitView({ duration: 220 })}
            aria-label="Fit canvas"
            title="Fit canvas"
            className="p-1.5 rounded-[5px] text-[#4B5563] dark:text-[#9CA3AF] hover:bg-white dark:hover:bg-[#202229]"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Right Primary Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setSimulatorOpen(true)}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[#8B7CFF]/40 bg-[#8B7CFF]/10 text-xs font-medium text-[#6D5DF6] dark:text-[#c7bfff] hover:bg-[#8B7CFF]/20 transition-colors whitespace-nowrap"
          >
            <FlaskConical className="w-3.5 h-3.5" aria-hidden="true" />
            Simulate
          </button>

          <button
            type="button"
            onClick={handleValidate}
            className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] text-xs font-medium text-[#374151] dark:text-[#E5E7EB] hover:bg-[#F1F3F6] dark:hover:bg-[#202229] transition-colors whitespace-nowrap"
          >
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            Validate
          </button>

          <button
            type="button"
            onClick={() => handleSave(false)}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] text-xs font-medium text-[#374151] dark:text-[#E5E7EB] hover:bg-[#F1F3F6] dark:hover:bg-[#202229] disabled:opacity-50 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            Save
          </button>

          {running ? (
            <button
              type="button"
              onClick={handleCancel}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] text-xs font-medium text-white bg-[#EF4444] hover:bg-[#DC2626] whitespace-nowrap"
            >
              <Square className="w-3.5 h-3.5" aria-hidden="true" />
              Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRun}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] text-xs font-medium text-white bg-[#8B7CFF] hover:bg-[#7B6BFF] transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              Execute workflow
            </button>
          )}

          {/* More options dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setMoreMenuOpen((v) => !v)}
              aria-label="More options"
              className="p-1.5 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] text-[#4B5563] dark:text-[#9CA3AF] hover:bg-[#F1F3F6] dark:hover:bg-[#202229]"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
            {moreMenuOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setMoreMenuOpen(false)} aria-hidden="true" />
                <div className="fl-enter absolute right-0 mt-1.5 z-40 w-48 rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-1.5 shadow-lg text-xs">
                  <div className="flex items-center justify-between px-2.5 py-2 border-b border-[#F3F4F6] dark:border-[#292C34]">
                    <span className="text-[#374151] dark:text-[#D1D5DB]">{isActive ? 'Active' : 'Paused'}</span>
                    <Switch
                      checked={isActive}
                      label="Toggle workflow active state"
                      onChange={(val) => {
                        setIsActive(val);
                        setDirty(true);
                      }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setScheduleModalOpen(true);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-[6px] text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F1F3F6] dark:hover:bg-[#202229]"
                  >
                    <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
                    Schedule workflow
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      handleExport();
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-[6px] text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F1F3F6] dark:hover:bg-[#202229]"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Export JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setDeleteConfirmOpen(true);
                    }}
                    className="w-full flex items-center gap-2 px-2.5 py-2 rounded-[6px] text-[#EF4444] hover:bg-[#EF4444]/10"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Delete workflow
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Validation Banner */}
      {showIssues && validationIssues.length > 0 && (
        <div className="flex items-start justify-between gap-3 border-b border-[#F59E0B]/30 bg-[#F59E0B]/10 px-4 py-2 text-xs text-[#92400E] dark:text-[#FCD34D]">
          <div className="space-y-1">
            {validationIssues.map((issue, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {issue.severity === 'error' ? 'Error' : 'Warning'}: {issue.message}
                </span>
              </div>
            ))}
          </div>
          <button type="button" onClick={() => setShowIssues(false)} aria-label="Dismiss validation issues">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main 3-Pane Editor */}
      <div className="flex flex-1 min-h-0 overflow-hidden relative">
        {/* Left Node Palette with Collapsible Groups */}
        {paletteOpen && (
          <aside className="absolute inset-y-0 left-0 z-20 md:static flex w-64 shrink-0 flex-col border-r border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#141519]">
            <div className="p-3 border-b border-[#E5E7EB] dark:border-[#292C34]">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-2.5 top-2.5 pointer-events-none" />
                <input
                  type="search"
                  value={paletteSearch}
                  onChange={(e) => setPaletteSearch(e.target.value)}
                  placeholder="Search nodes..."
                  aria-label="Search nodes"
                  className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] pl-8 pr-3 py-1.5 text-xs text-[#111827] dark:text-[#F3F4F6] placeholder:text-[#6B7280] focus:outline-none focus:border-[#8B7CFF]"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
              {filteredPalette.map((group) => {
                const isGroupCollapsed = Boolean(collapsedCats[group.key]) && !paletteSearch;
                return (
                  <div key={group.key}>
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedCats((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                      }
                      aria-expanded={!isGroupCollapsed}
                      className="w-full flex items-center justify-between px-2 py-1.5 rounded-[6px] text-[11px] font-semibold text-[#6B7280] dark:text-[#9CA3AF] hover:bg-[#F1F3F6] dark:hover:bg-[#202229] transition-colors"
                    >
                      <span>{group.label}</span>
                      <span className="inline-flex items-center gap-1 tabular-nums text-[10px] text-[#6B7280]">
                        {group.items.length}
                        {isGroupCollapsed ? (
                          <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </span>
                    </button>
                    {!isGroupCollapsed && (
                      <div className="mt-1 space-y-0.5">
                        {group.items.map((def) => (
                          <button
                            key={def.type}
                            type="button"
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData('application/flowlite-node', def.type);
                              e.dataTransfer.effectAllowed = 'move';
                            }}
                            onClick={() => addNodeFromDef(def)}
                            className="w-full flex items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-left text-xs hover:bg-[#F1F3F6] dark:hover:bg-[#202229] transition-colors group"
                          >
                            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] bg-[#F7F8FA] dark:bg-[#191B20] border border-[#E5E7EB] dark:border-[#292C34] text-[#6B7280] group-hover:text-[#8B7CFF] group-hover:border-[#8B7CFF]/40">
                              <DynamicIcon name={def.icon} className="w-3.5 h-3.5" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="font-medium text-[#111827] dark:text-[#F3F4F6] truncate">{def.name}</div>
                              <div className="text-[10px] text-[#6B7280] truncate">{def.description}</div>
                            </div>
                            <Plus className="w-3.5 h-3.5 text-[#6B7280] opacity-0 group-hover:opacity-100 shrink-0" />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
              {filteredPalette.length === 0 && (
                <p className="text-xs text-[#6B7280] text-center py-6">No matching nodes.</p>
              )}
            </div>
          </aside>
        )}

        {/* Center React Flow Canvas */}
        <div className="flex-1 relative min-w-0 bg-[#F7F8FA] dark:bg-[#101114]" data-testid="workflow-canvas">
          <ReactFlow
            nodes={nodes}
            edges={displayEdges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onNodeDragStop={() => setDirty(true)}
            onNodesDelete={() => setDirty(true)}
            onEdgesDelete={() => setDirty(true)}
            onConnect={handleConnect}
            onDrop={onDrop}
            onDragOver={onDragOver}
            onMove={(_, viewport) => setZoomPct(Math.round(viewport.zoom * 100))}
            onNodeClick={(_, node) => setSelectedNodeId(node.id)}
            onPaneClick={() => setSelectedNodeId(null)}
            nodeTypes={NODE_TYPES}
            fitView
            deleteKeyCode={['Backspace', 'Delete']}
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="#6B728030" />
            <Controls />
            <MiniMap zoomable pannable />
          </ReactFlow>

          {nodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
              <div className="max-w-sm">
                <h2 className="text-base font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  Empty workflow canvas
                </h2>
                <p className="mt-1 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                  Drag or click a Trigger node from the left panel to begin building your automation.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Right Node Configuration Panel */}
        {selectedNode && (
          <aside className="absolute inset-y-0 right-0 z-20 lg:static w-80 max-w-[92vw] shrink-0 border-l border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#141519] flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#E5E7EB] dark:border-[#292C34]">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6] truncate">
                  {selectedNode.data.label}
                </div>
                <div className="text-[11px] font-mono text-[#6B7280] truncate">
                  {selectedNode.id} · {selectedNode.data.nodeType}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                aria-label="Close node inspector"
                className="p-1 rounded-[6px] text-[#6B7280] hover:text-[#111827] dark:hover:text-[#F3F4F6] hover:bg-[#F1F3F6] dark:hover:bg-[#202229]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex gap-1 p-2 border-b border-[#E5E7EB] dark:border-[#292C34]">
              <button
                type="button"
                onClick={() => setInspectorTab('config')}
                className={`flex-1 py-1.5 text-xs font-medium rounded-[6px] transition-colors ${
                  inspectorTab === 'config'
                    ? 'bg-[#F1F3F6] dark:bg-[#202229] text-[#111827] dark:text-[#F3F4F6]'
                    : 'text-[#6B7280] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
                }`}
              >
                Configuration
              </button>
              <button
                type="button"
                onClick={() => setInspectorTab('io')}
                className={`flex-1 py-1.5 text-xs font-medium rounded-[6px] transition-colors ${
                  inspectorTab === 'io'
                    ? 'bg-[#F1F3F6] dark:bg-[#202229] text-[#111827] dark:text-[#F3F4F6]'
                    : 'text-[#6B7280] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
                }`}
              >
                Output preview
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {inspectorTab === 'config' ? (
                <>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">Node name</span>
                    <input
                      type="text"
                      value={selectedNode.data.label}
                      onChange={(e) => updateSelectedNodeData({ label: e.target.value })}
                      className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] px-3 py-1.5 text-xs text-[#111827] dark:text-[#F3F4F6]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">Description</span>
                    <input
                      type="text"
                      value={selectedNode.data.description || ''}
                      onChange={(e) => updateSelectedNodeData({ description: e.target.value })}
                      className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] px-3 py-1.5 text-xs text-[#111827] dark:text-[#F3F4F6]"
                    />
                  </label>

                  {selectedNodeDef?.destructive && (
                    <div className="rounded-[8px] border border-[#EF4444]/40 bg-[#EF4444]/10 p-3 text-xs text-[#DC2626] dark:text-[#FCA5A5]">
                      Destructive action: Confirm explicitly below before executing.
                    </div>
                  )}

                  {selectedNodeDef?.integration &&
                    !['filesystem', 'http', 'desktop_agent'].includes(selectedNodeDef.integration) && (() => {
                      const intId = selectedNodeDef.integration;
                      const isByo = intId === 'byo_ai_agent';
                      const keyName = String(selectedNode.data.config?.credentialKeyName ?? '').trim();
                      const keyFound = Boolean(keyName && apiKeys.some((k) => k.name === keyName));
                      const intReady = isByo
                        ? keyFound
                        : integrations.some(
                            (c) =>
                              c.integrationId === intId &&
                              c.enabled &&
                              (Object.values(c.hasSecrets ?? {}).some(Boolean) || c.lastTestStatus === 'ok')
                          );
                      return (
                        <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] px-3 py-2 text-[11px]">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`h-2 w-2 rounded-full shrink-0 ${
                                intReady ? 'bg-[#22C55E]' : 'bg-[#F59E0B]'
                              }`}
                            />
                            <span className="truncate font-medium text-[#374151] dark:text-[#D1D5DB]">
                              {isByo
                                ? keyFound
                                  ? `Vault key ready (${keyName})`
                                  : 'Select or add Vault API key'
                                : intReady
                                ? `${intId.replace(/_/g, ' ')} connected`
                                : `${intId.replace(/_/g, ' ')} not configured`}
                            </span>
                          </div>
                          <Link
                            to="/integrations"
                            className="shrink-0 whitespace-nowrap font-medium text-[#6D5DF6] dark:text-[#8B7CFF] hover:underline"
                          >
                            {intReady ? 'Manage' : 'Configure'}
                          </Link>
                        </div>
                      );
                    })()}

                  {selectedNodeDef?.configFields.map((field) => {
                    const value = selectedNode.data.config?.[field.key] ?? field.defaultValue ?? '';
                    const isVaultKeyField = field.key === 'credentialKeyName';
                    const valueStr = String(value);
                    const matchesSavedKey = apiKeys.some((k) => k.name === valueStr);
                    return (
                      <div key={field.key} className="space-y-1">
                        {field.type === 'boolean' ? (
                          <div className="flex items-center justify-between gap-3 py-1">
                            <span className="text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">{field.label}</span>
                            <Switch
                              checked={Boolean(value)}
                              label={field.label}
                              onChange={(val) => updateSelectedNodeConfig(field.key, val)}
                            />
                          </div>
                        ) : isVaultKeyField ? (
                          <>
                            <div className="flex items-center justify-between gap-2">
                              <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                                {field.label}
                                {field.required && <span className="text-[#EF4444] ml-0.5">*</span>}
                              </label>
                              <Link
                                to="/integrations"
                                className="text-[11px] font-medium text-[#6D5DF6] dark:text-[#8B7CFF] hover:underline whitespace-nowrap"
                              >
                                Manage keys
                              </Link>
                            </div>
                            {apiKeys.length > 0 && (
                              <select
                                value={matchesSavedKey ? valueStr : '__custom__'}
                                onChange={(e) => {
                                  if (e.target.value !== '__custom__') {
                                    updateSelectedNodeConfig(field.key, e.target.value);
                                  }
                                }}
                                aria-label="Saved Vault API Key"
                                className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] px-3 py-1.5 text-xs text-[#111827] dark:text-[#F3F4F6]"
                              >
                                <option value="__custom__">Custom key name…</option>
                                {apiKeys.map((k) => (
                                  <option key={k.id} value={k.name}>
                                    {k.name} · {k.provider}{k.defaultModel ? ` · ${k.defaultModel}` : ''}
                                  </option>
                                ))}
                              </select>
                            )}
                            <input
                              type="text"
                              value={valueStr}
                              placeholder={field.placeholder || 'OPENAI_API_KEY'}
                              onChange={(e) => updateSelectedNodeConfig(field.key, e.target.value)}
                              className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] px-3 py-1.5 text-xs font-mono text-[#111827] dark:text-[#F3F4F6]"
                            />
                            {!matchesSavedKey && valueStr.trim() !== '' && (
                              <p className="text-[11px] text-[#F59E0B]">
                                Not found in Vault yet — add "{valueStr.trim()}" under Integrations → API Keys Vault.
                              </p>
                            )}
                          </>
                        ) : (
                          <>
                            <label className="block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                              {field.label}
                              {field.required && <span className="text-[#EF4444] ml-0.5">*</span>}
                            </label>
                            {field.type === 'textarea' || field.type === 'json' ? (
                              <textarea
                                rows={field.type === 'json' ? 4 : 3}
                                value={typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
                                placeholder={field.placeholder}
                                onChange={(e) => updateSelectedNodeConfig(field.key, e.target.value)}
                                className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] px-3 py-2 text-xs font-mono text-[#111827] dark:text-[#F3F4F6]"
                              />
                            ) : field.type === 'select' ? (
                              <select
                                value={String(value)}
                                onChange={(e) => updateSelectedNodeConfig(field.key, e.target.value)}
                                className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] px-3 py-1.5 text-xs text-[#111827] dark:text-[#F3F4F6]"
                              >
                                {field.options?.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <input
                                type={field.type === 'number' ? 'number' : field.type === 'password' ? 'password' : 'text'}
                                value={String(value)}
                                min={field.min}
                                max={field.max}
                                placeholder={field.placeholder}
                                onChange={(e) =>
                                  updateSelectedNodeConfig(
                                    field.key,
                                    field.type === 'number' ? Number(e.target.value) : e.target.value
                                  )
                                }
                                className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] px-3 py-1.5 text-xs font-mono text-[#111827] dark:text-[#F3F4F6]"
                              />
                            )}
                          </>
                        )}
                        {field.description && <p className="text-[11px] text-[#6B7280]">{field.description}</p>}
                      </div>
                    );
                  })}

                  <div className="pt-3 border-t border-[#E5E7EB] dark:border-[#292C34] space-y-3">
                    <div className="text-[11px] font-semibold text-[#6B7280] dark:text-[#9CA3AF]">
                      Input & execution settings
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="text-[11px] text-[#6B7280]">Retries</span>
                        <input
                          type="number"
                          min={0}
                          max={5}
                          value={selectedNode.data.retryCount ?? 0}
                          onChange={(e) => updateSelectedNodeData({ retryCount: Number(e.target.value) })}
                          className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] px-2.5 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] text-[#6B7280]">Timeout (ms)</span>
                        <input
                          type="number"
                          min={1000}
                          max={60000}
                          step={500}
                          value={selectedNode.data.timeoutMs ?? 15000}
                          onChange={(e) => updateSelectedNodeData({ timeoutMs: Number(e.target.value) })}
                          className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] px-2.5 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </label>
                    </div>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[#6B7280]">On error</span>
                      <select
                        value={selectedNode.data.onError || 'stop'}
                        onChange={(e) => updateSelectedNodeData({ onError: e.target.value as 'stop' | 'continue' })}
                        className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] px-2.5 py-1.5 text-xs"
                      >
                        <option value="stop">Stop workflow</option>
                        <option value="continue">Continue with error payload</option>
                      </select>
                    </label>
                  </div>
                </>
              ) : (
                <div className="space-y-3">
                  {liveNodeLog ? (
                    <>
                      <div className="flex items-center justify-between">
                        <StatusText status={liveNodeLog.status} />
                        <span className="text-xs font-mono tabular-nums text-[#6B7280]">
                          {liveNodeLog.durationMs}ms
                        </span>
                      </div>
                      {liveNodeLog.error && (
                        <div className="rounded-[8px] border border-[#EF4444]/30 bg-[#EF4444]/10 p-2.5 text-xs text-[#EF4444] font-mono break-words">
                          {liveNodeLog.error}
                        </div>
                      )}
                      <div>
                        <div className="text-[11px] font-medium text-[#6B7280] mb-1">Input JSON</div>
                        <pre className="rounded-[8px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] p-2.5 text-[11px] font-mono overflow-x-auto max-h-40">
                          {JSON.stringify(liveNodeLog.input, null, 2)}
                        </pre>
                      </div>
                      <div>
                        <div className="text-[11px] font-medium text-[#6B7280] mb-1">Output JSON</div>
                        <pre className="rounded-[8px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] p-2.5 text-[11px] font-mono overflow-x-auto max-h-56">
                          {JSON.stringify(liveNodeLog.output, null, 2)}
                        </pre>
                      </div>
                    </>
                  ) : (
                    <div className="py-10 text-center space-y-2">
                      <p className="text-xs text-[#6B7280]">
                        No output recorded for this node in the current session.
                      </p>
                      <button
                        type="button"
                        onClick={handleRun}
                        disabled={running}
                        className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#8B7CFF] hover:bg-[#7B6BFF] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                      >
                        <Play className="w-3 h-3" aria-hidden="true" />
                        Test node
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="border-t border-[#E5E7EB] dark:border-[#292C34] p-3 space-y-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleRun}
                  disabled={running}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] text-xs font-medium text-[#111827] dark:text-[#F3F4F6] hover:bg-[#F1F3F6] dark:hover:bg-[#202229] disabled:opacity-50"
                >
                  <Play className="w-3 h-3 text-[#8B7CFF]" aria-hidden="true" />
                  Test node
                </button>
                <button
                  type="button"
                  onClick={() => handleSave(false)}
                  disabled={saving}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-[6px] bg-[#8B7CFF] hover:bg-[#7B6BFF] text-xs font-medium text-white disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                  Save config
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={duplicateSelectedNode}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-[6px] text-xs font-medium text-[#4B5563] dark:text-[#9CA3AF] hover:bg-[#F1F3F6] dark:hover:bg-[#202229]"
                >
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  Duplicate
                </button>
                <button
                  type="button"
                  onClick={deleteSelectedNode}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-[6px] text-xs font-medium text-[#EF4444] hover:bg-[#EF4444]/10"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Delete
                </button>
              </div>
            </div>
          </aside>
        )}
      </div>

      <ConfirmDialog
        open={deleteConfirmOpen}
        title="Delete workflow?"
        description={`"${name}" and its attached schedules will be permanently removed from SQLite.`}
        confirmLabel="Delete workflow"
        danger
        onConfirm={handleDeleteWorkflow}
        onCancel={() => setDeleteConfirmOpen(false)}
      />

      {scheduleModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setScheduleModalOpen(false)}
        >
          <div
            className="fl-enter w-full max-w-md rounded-[14px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">Schedule workflow</h2>
              <button type="button" onClick={() => setScheduleModalOpen(false)} aria-label="Close modal">
                <X className="w-4 h-4 text-[#6B7280]" />
              </button>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">Schedule name</span>
              <input
                type="text"
                value={scheduleName}
                onChange={(e) => setScheduleName(e.target.value)}
                placeholder={`${name} Daily Run`}
                className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] px-3 py-2 text-xs"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">Frequency</span>
              <select
                value={scheduleFreq}
                onChange={(e) => setScheduleFreq(e.target.value as typeof scheduleFreq)}
                className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] px-3 py-2 text-xs"
              >
                <option value="every_minute">Every minute</option>
                <option value="hourly">Every hour at :00</option>
                <option value="daily">Every day at 9:00 AM</option>
                <option value="weekly">Every Monday at 9:00 AM</option>
                <option value="cron">Advanced (cron expression)</option>
              </select>
            </label>
            {scheduleFreq === 'cron' && (
              <label className="block space-y-1">
                <span className="text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">Cron expression</span>
                <input
                  type="text"
                  value={scheduleCron}
                  onChange={(e) => setScheduleCron(e.target.value)}
                  className="w-full rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] px-3 py-2 text-xs font-mono"
                />
              </label>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setScheduleModalOpen(false)}
                className="px-3.5 py-2 text-xs font-medium rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCreateSchedule}
                className="px-3.5 py-2 text-xs font-medium rounded-[6px] text-white bg-[#8B7CFF] hover:bg-[#7B6BFF]"
              >
                Create schedule
              </button>
            </div>
          </div>
        </div>
      )}
      <SimulatorDrawer
        open={simulatorOpen}
        onClose={() => setSimulatorOpen(false)}
        workflowId={workflow?.id}
        workflowName={name || workflow?.name || 'Workflow'}
        nodes={nodes.map((n) => ({
          id: n.id,
          type: 'flowNode',
          position: n.position,
          data: {
            nodeType: n.data.nodeType,
            label: n.data.label,
            description: n.data.description,
            config: n.data.config,
          },
        }))}
        edges={edges.map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          sourceHandle: e.sourceHandle ?? null,
          targetHandle: e.targetHandle ?? null,
          label: typeof e.label === 'string' ? e.label : undefined,
        }))}
        selectedNodeId={selectedNodeId}
      />
    </div>
  );
}

export function WorkflowBuilderPage() {
  return (
    <ReactFlowProvider>
      <BuilderInner />
    </ReactFlowProvider>
  );
}
