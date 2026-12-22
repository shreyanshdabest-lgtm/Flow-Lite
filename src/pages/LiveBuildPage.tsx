import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
} from '@xyflow/react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  Loader2,
  Mic,
  MicOff,
  PanelLeft,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  Save,
  ShieldAlert,
  Square,
  Undo2,
  X,
} from 'lucide-react';
import type {
  BuilderAgentState,
  CopilotStage,
  LiveBuildActivityItem,
  LiveBuildPatch,
  LiveBuildSafetyWarning,
  LiveBuildStage,
  LiveBuildStatusResponse,
  LiveBuildStatusStage,
  ParallelBuildResult,
  SimulationResult,
  ValidationIssue,
  WorkflowEdge,
  WorkflowNode,
} from '../../shared/types';
import { useSpeechStream } from '../hooks/useSpeechStream';
import { api } from '../services/api';
import { useAppStore } from '../stores/useAppStore';
import { FlowNodeCard, type CustomFlowNodeData } from '../components/FlowNodeCard';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { CopilotIntelligencePanel } from '../components/CopilotIntelligencePanel';
import { SimulatorDrawer } from '../components/SimulatorDrawer';

const NODE_TYPES = { flowNode: FlowNodeCard };

interface GraphSnapshot {
  name: string;
  description: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
}

interface TranscriptEntry {
  id: string;
  text: string;
  timestamp: string;
  source: 'voice' | 'text';
}

const EXAMPLE_PROMPTS = [
  'List unread Gmail messages, summarize them with AI agent using my saved API key, and post the digest to Slack.',
  'Fetch Stripe charges, log a summary row to Google Sheets, and create a report page in Notion.',
  'When a webhook arrives, create a HubSpot contact, alert Slack, and send a welcome email via SendGrid.',
];

function getStageLabel(stage: LiveBuildStage): { label: string; dot: string; text: string } {
  switch (stage) {
    case 'validating':
      return { label: 'Validating', dot: 'bg-[#6C8CFF] animate-pulse', text: 'text-[#6C8CFF]' };
    case 'ready':
      return { label: 'Ready to activate', dot: 'bg-[#22C55E]', text: 'text-[#22C55E]' };
    case 'running':
      return { label: 'Running', dot: 'bg-[#22C55E] animate-pulse', text: 'text-[#22C55E]' };
    case 'drafting':
    default:
      return { label: 'Drafting', dot: 'bg-[#8B7CFF]', text: 'text-[#8B7CFF]' };
  }
}

function getActivityIconColor(stage: LiveBuildStatusStage): string {
  switch (stage) {
    case 'ready':
      return 'bg-[#22C55E]';
    case 'identifying_trigger':
      return 'bg-[#8B7CFF]';
    case 'creating_node':
    case 'connecting':
      return 'bg-[#6C8CFF]';
    case 'configuring':
    case 'updating':
      return 'bg-[#F59E0B]';
    case 'validating':
      return 'bg-[#22C55E]';
    default:
      return 'bg-gray-400 dark:bg-[#6B7280]';
  }
}

function LiveBuildInner() {
  const navigate = useNavigate();
  const { fitView } = useReactFlow();
  const {
    theme,
    refreshWorkflows,
    refreshDashboard,
    refreshRepairs,
    pushToast,
    nodeDefinitions,
    repairs,
    settings,
  } = useAppStore();

  const [copilotStage, setCopilotStage] = useState<CopilotStage>('speak');
  const [builderAgents, setBuilderAgents] = useState<BuilderAgentState[]>([]);
  const [lastParallelBuild, setLastParallelBuild] = useState<ParallelBuildResult | null>(null);
  const [parallelBuilding, setParallelBuilding] = useState(false);
  const [simulatorOpen, setSimulatorOpen] = useState(false);
  const [lastSimulation, setLastSimulation] = useState<SimulationResult | null>(null);
  const [savedWorkflowId, setSavedWorkflowId] = useState<string | null>(null);

  const [panelOpen, setPanelOpen] = useState(true);
  const [wsOpen, setWsOpen] = useState(false);
  const [aiStatus, setAiStatus] = useState<LiveBuildStatusResponse | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [stage, setStage] = useState<LiveBuildStage>('drafting');

  const [name, setName] = useState('Untitled Live Workflow');
  const [description, setDescription] = useState('');
  const [wfNodes, setWfNodes] = useState<WorkflowNode[]>([]);
  const [wfEdges, setWfEdges] = useState<WorkflowEdge[]>([]);
  const [validationIssues, setValidationIssues] = useState<ValidationIssue[]>([]);
  const [safetyWarnings, setSafetyWarnings] = useState<LiveBuildSafetyWarning[]>([]);

  const [highlightNodeId, setHighlightNodeId] = useState<string | null>(null);
  const [highlightMode, setHighlightMode] = useState<'new' | 'updating' | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<TranscriptEntry[]>([]);
  const [activities, setActivities] = useState<LiveBuildActivityItem[]>([
    {
      id: 'init',
      stage: 'listening',
      message: 'Ready — click the microphone and describe your automation.',
      timestamp: new Date().toISOString(),
    },
  ]);
  const [manualInput, setManualInput] = useState('');

  // Undo / Redo stacks
  const [history, setHistory] = useState<GraphSnapshot[]>([]);
  const [future, setFuture] = useState<GraphSnapshot[]>([]);
  const currentGraphRef = useRef<GraphSnapshot>({
    name: 'Untitled Live Workflow',
    description: '',
    nodes: [],
    edges: [],
  });
  currentGraphRef.current = { name, description, nodes: wfNodes, edges: wfEdges };

  // Save & Safety modal state
  const [saving, setSaving] = useState(false);
  const [safetyModalOpen, setSafetyModalOpen] = useState(false);
  const [safetyConfirmed, setSafetyConfirmed] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const pendingChunksRef = useRef<Array<{ requestId: string; text: string; isFinal: boolean }>>([]);
  const transcriptEndRef = useRef<HTMLDivElement>(null);
  const fitTimerRef = useRef<number | null>(null);

  const pushActivity = useCallback(
    (actStage: LiveBuildStatusStage, message: string, patchType?: LiveBuildPatch['type'], nodeId?: string) => {
      setActivities((prev) => [
        ...prev.slice(-29),
        {
          id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          stage: actStage,
          message,
          patchType,
          nodeId,
          timestamp: new Date().toISOString(),
        },
      ]);
    },
    []
  );

  const scheduleFitView = useCallback(() => {
    if (fitTimerRef.current !== null) window.clearTimeout(fitTimerRef.current);
    fitTimerRef.current = window.setTimeout(() => {
      window.requestAnimationFrame(() => {
        try {
          fitView({ padding: 0.18, maxZoom: 0.92, minZoom: 0.3, duration: 260 });
        } catch {
          // ignore before mount
        }
      });
    }, 320);
  }, [fitView]);

  const sendChunk = useCallback(
    (text: string, isFinal: boolean, source: 'voice' | 'text' = 'voice') => {
      const trimmed = text.trim();
      if (!trimmed) return;

      if (isFinal) {
        setTranscripts((prev) => [
          ...prev,
          {
            id: `tr-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            text: trimmed,
            timestamp: new Date().toISOString(),
            source,
          },
        ]);
      }

      const payload = {
        requestId: `lb-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        text: trimmed,
        isFinal,
      };

      setAiError(null);
      setProcessing(true);
      setStage('drafting');

      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        pendingChunksRef.current.push(payload);
        pushActivity('understanding', 'Connecting to Live Build stream…');
        return;
      }

      ws.send(JSON.stringify({ type: 'livebuild:chunk', ...payload }));
    },
    [pushActivity]
  );

  const speech = useSpeechStream({
    onSegment: (text, isFinal) => sendChunk(text, isFinal, 'voice'),
  });

  // Load initial AI status
  useEffect(() => {
    api
      .getLiveBuildStatus()
      .then((res) => setAiStatus(res))
      .catch(() => {});
  }, []);

  // Dedicated Live Build WebSocket session on /ws
  useEffect(() => {
    let closed = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsOpen(true);
        ws.send(JSON.stringify({ type: 'livebuild:start' }));
        // Sync local graph if reconnecting mid-session
        if (currentGraphRef.current.nodes.length > 0) {
          ws.send(JSON.stringify({ type: 'livebuild:sync', state: currentGraphRef.current }));
        }
        // Flush any instructions submitted while the socket was still opening
        if (pendingChunksRef.current.length > 0) {
          const queued = pendingChunksRef.current.splice(0);
          for (const item of queued) {
            ws.send(JSON.stringify({ type: 'livebuild:chunk', ...item }));
          }
        }
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data) as Record<string, unknown>;
        } catch {
          return;
        }
        const type = String(msg.type || '');

        if (type === 'livebuild:ready') {
          setAiStatus({
            aiConfigured: Boolean(msg.aiConfigured),
            model: String(msg.model || 'gemini-3.5-flash-lite'),
            transcribeModel: String(msg.transcribeModel || 'gemini-3.5-transcribe'),
            availableNodeCount: Number(msg.availableNodeCount || 0),
          });
        } else if (type === 'livebuild:status') {
          const s = String(msg.stage || 'understanding') as LiveBuildStatusStage;
          const m = String(msg.message || '');
          if (s === 'validating') setStage('validating');
          if (m) pushActivity(s, m);
        } else if (type === 'livebuild:patch') {
          const nextState = msg.state as GraphSnapshot;
          const patch = msg.patch as LiveBuildPatch;
          const issues = (msg.validationIssues as ValidationIssue[]) || [];
          const warnings = (msg.safetyWarnings as LiveBuildSafetyWarning[]) || [];
          const hId = typeof msg.highlightNodeId === 'string' ? msg.highlightNodeId : null;
          const hMode = msg.highlightMode === 'new' || msg.highlightMode === 'updating' ? msg.highlightMode : null;
          const summary = typeof msg.summary === 'string' ? msg.summary : patch?.type || 'Applied patch';

          // Push undo snapshot before applying new server patch
          setHistory((prev) => [...prev.slice(-24), currentGraphRef.current]);
          setFuture([]);

          setName(nextState.name);
          setDescription(nextState.description);
          setWfNodes(nextState.nodes);
          setWfEdges(nextState.edges);
          setValidationIssues(issues);
          setSafetyWarnings(warnings);

          if (hId && hMode) {
            setHighlightNodeId(hId);
            setHighlightMode(hMode);
            if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
            highlightTimerRef.current = window.setTimeout(() => {
              setHighlightNodeId(null);
              setHighlightMode(null);
            }, 2200);
          }

          pushActivity(
            patch.type === 'SET_TRIGGER'
              ? 'identifying_trigger'
              : patch.type === 'CONNECT_NODES'
                ? 'connecting'
                : patch.type === 'UPDATE_CONFIGURATION' || patch.type === 'SET_CONDITION'
                  ? 'configuring'
                  : patch.type === 'DELETE_NODE' || patch.type === 'UPDATE_NODE'
                    ? 'updating'
                    : 'creating_node',
            summary,
            patch.type,
            hId ?? undefined
          );

          scheduleFitView();
        } else if (type === 'livebuild:summary') {
          const m = typeof msg.message === 'string' ? msg.message : '';
          const wfName = typeof msg.workflowName === 'string' ? msg.workflowName : '';
          if (wfName) setName(wfName);
          if (m) pushActivity('ready', m);
        } else if (type === 'livebuild:error') {
          const m = typeof msg.message === 'string' ? msg.message : 'AI processing failed.';
          setAiError(m);
          setProcessing(false);
          pushActivity('validating', m);
        } else if (type === 'livebuild:done') {
          setProcessing(false);
          const valid = Boolean(msg.valid);
          setStage(valid && currentGraphRef.current.nodes.length > 0 ? 'ready' : 'drafting');
          if (valid && currentGraphRef.current.nodes.length > 0) setCopilotStage('simulate');
        } else if (type === 'builder:agent') {
          const agent = msg.agent as BuilderAgentState | undefined;
          if (agent) {
            setParallelBuilding(true);
            setCopilotStage(agent.role === 'planner' && agent.status === 'running' ? 'plan' : 'build');
            setBuilderAgents((prev) => {
              const idx = prev.findIndex((a) => a.role === agent.role);
              if (idx === -1) return [...prev, agent];
              const copy = [...prev];
              copy[idx] = agent;
              return copy;
            });
          }
        } else if (type === 'builder:completed') {
          const res = msg.result as ParallelBuildResult | undefined;
          setParallelBuilding(false);
          if (res) {
            setLastParallelBuild(res);
            setBuilderAgents(res.agents);
            setHistory((prev) => [...prev.slice(-24), currentGraphRef.current]);
            setFuture([]);
            setName(res.state.name);
            setDescription(res.state.description);
            setWfNodes(res.state.nodes);
            setWfEdges(res.state.edges);
            setValidationIssues(res.validationIssues);
            setSafetyWarnings(res.safetyWarnings);
            setStage(res.validationIssues.every((i) => i.severity !== 'error') ? 'ready' : 'drafting');
            setCopilotStage('simulate');
            pushActivity(
              'ready',
              `Parallel build merged ${res.appliedPatches.length} patch(es), ${res.conflicts.length} conflict(s) resolved (${res.parallelWindowMs}ms parallel window).`
            );
            scheduleFitView();
          }
        }
      };

      ws.onclose = () => {
        setWsOpen(false);
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 2000);
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      if (fitTimerRef.current !== null) window.clearTimeout(fitTimerRef.current);
      wsRef.current?.close();
    };
  }, [pushActivity, scheduleFitView]);

  // Auto-scroll live transcript panel
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcripts, speech.interimText]);

  // Reframe canvas cleanly whenever node count or voice panel visibility changes
  useEffect(() => {
    if (wfNodes.length > 0) {
      scheduleFitView();
    }
  }, [wfNodes.length, panelOpen, scheduleFitView]);

  const handleUndo = () => {
    if (history.length === 0) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setFuture((f) => [currentGraphRef.current, ...f.slice(0, 24)]);
    setName(prev.name);
    setDescription(prev.description);
    setWfNodes(prev.nodes);
    setWfEdges(prev.edges);
    wsRef.current?.send(JSON.stringify({ type: 'livebuild:sync', state: prev }));
    pushActivity('updating', 'Undid last change');
    scheduleFitView();
  };

  const handleRedo = () => {
    if (future.length === 0) return;
    const next = future[0];
    setFuture((f) => f.slice(1));
    setHistory((h) => [...h.slice(-24), currentGraphRef.current]);
    setName(next.name);
    setDescription(next.description);
    setWfNodes(next.nodes);
    setWfEdges(next.edges);
    wsRef.current?.send(JSON.stringify({ type: 'livebuild:sync', state: next }));
    pushActivity('updating', 'Redid change');
    scheduleFitView();
  };

  const handleReset = () => {
    speech.stop();
    setResetConfirmOpen(false);
    setName('Untitled Live Workflow');
    setDescription('');
    setWfNodes([]);
    setWfEdges([]);
    setHistory([]);
    setFuture([]);
    setValidationIssues([]);
    setSafetyWarnings([]);
    setTranscripts([]);
    setSelectedNodeId(null);
    setAiError(null);
    setStage('drafting');
    setProcessing(false);
    setActivities([
      {
        id: `reset-${Date.now()}`,
        stage: 'listening',
        message: 'Workspace cleared. Speak or type to build a new workflow.',
        timestamp: new Date().toISOString(),
      },
    ]);
    wsRef.current?.send(JSON.stringify({ type: 'livebuild:reset' }));
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualInput.trim()) return;
    sendChunk(manualInput, true, 'text');
    setManualInput('');
  };

  const persistWorkflow = async (activate: boolean) => {
    if (wfNodes.length === 0) {
      pushToast({ title: 'Canvas is empty', message: 'Speak or describe at least one step first.', level: 'warning' });
      return;
    }
    setSaving(true);
    try {
      const saved = await api.createWorkflow({
        name: name.trim() || 'Untitled Live Workflow',
        description: description || 'Built with FlowLite Live Build',
        isActive: activate,
        tags: ['live-build'],
        nodes: wfNodes,
        edges: wfEdges,
      });
      await Promise.all([refreshWorkflows(), refreshDashboard()]);
      setSafetyModalOpen(false);
      pushToast({
        title: activate ? 'Workflow saved & activated' : 'Workflow draft saved',
        message: saved.name,
        level: 'success',
      });
      navigate(`/workflows/${saved.id}`);
    } catch (err) {
      pushToast({
        title: 'Save failed',
        message: err instanceof Error ? err.message : 'Could not save workflow.',
        level: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleActivateClick = () => {
    if (wfNodes.length === 0) {
      pushToast({ title: 'Canvas is empty', message: 'Describe an automation first.', level: 'warning' });
      return;
    }
    if (safetyWarnings.length > 0) {
      setSafetyConfirmed(false);
      setSafetyModalOpen(true);
      return;
    }
    void persistWorkflow(true);
  };

  const rfNodes: Node<CustomFlowNodeData>[] = useMemo(
    () =>
      wfNodes.map((n) => ({
        id: n.id,
        type: 'flowNode',
        position: n.position,
        selected: n.id === selectedNodeId,
        data: {
          ...n.data,
          buildHighlight: n.id === highlightNodeId ? highlightMode : null,
        },
      })),
    [wfNodes, selectedNodeId, highlightNodeId, highlightMode]
  );

  const rfEdges: Edge[] = useMemo(() => {
    const isDark = theme === 'dark';
    return wfEdges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      sourceHandle: e.sourceHandle ?? undefined,
      targetHandle: e.targetHandle ?? undefined,
      label: e.label,
      type: 'smoothstep',
      animated: processing && e.target === highlightNodeId,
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
      style: {
        stroke:
          e.target === highlightNodeId
            ? '#8B7CFF'
            : e.sourceHandle === 'true'
              ? '#22C55E'
              : e.sourceHandle === 'false'
                ? '#EF4444'
                : isDark
                  ? '#4B5563'
                  : '#9CA3AF',
        strokeWidth: e.target === highlightNodeId ? 2 : 1.5,
      },
    }));
  }, [wfEdges, theme, processing, highlightNodeId]);

  const selectedNode = wfNodes.find((n) => n.id === selectedNodeId) ?? null;
  const selectedNodeDef = selectedNode
    ? nodeDefinitions.find((d) => d.type === selectedNode.data.nodeType)
    : undefined;
  const stageMeta = getStageLabel(stage);
  const errorCount = validationIssues.filter((i) => i.severity === 'error').length;

  const isListening = speech.mode === 'listening';
  const isPaused = speech.mode === 'paused';
  const isRecordingClip = speech.mode === 'recording_clip';

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#F7F8FA] dark:bg-[#101114]">
      {/* Studio Top Bar */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#141519] px-3">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => navigate('/')}
            aria-label="Back to overview"
            className="p-1.5 rounded-[6px] text-[#6B7280] hover:text-[#111827] hover:bg-[#F1F3F6] dark:hover:text-[#F3F4F6] dark:hover:bg-[#202229] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setPanelOpen((v) => !v)}
            aria-label={panelOpen ? 'Hide voice panel' : 'Show voice panel'}
            className="p-1.5 rounded-[6px] text-[#6B7280] hover:text-[#111827] hover:bg-[#F1F3F6] dark:hover:text-[#F3F4F6] dark:hover:bg-[#202229] transition-colors"
          >
            <PanelLeft className="w-4 h-4" />
          </button>
          <div className="hidden sm:flex items-center gap-1.5 pr-2 border-r border-[#E5E7EB] dark:border-[#292C34]">
            <span className="text-[11px] font-semibold tracking-wider uppercase text-[#6D5DF6] dark:text-[#8B7CFF]">
              FlowLite Copilot
            </span>
          </div>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="Live workflow title"
            className="w-36 sm:w-52 md:w-64 rounded-[6px] border border-transparent hover:border-[#E5E7EB] dark:hover:border-[#292C34] focus:border-[#8B7CFF] bg-transparent px-2 py-1 text-sm font-semibold text-[#111827] dark:text-[#F3F4F6] focus:outline-none truncate"
          />
          <span
            className={`hidden md:inline-flex items-center gap-1.5 text-[11px] font-medium whitespace-nowrap ${stageMeta.text}`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${stageMeta.dot}`} aria-hidden="true" />
            {stageMeta.label}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="hidden lg:flex items-center gap-0.5 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] p-0.5">
            <button
              type="button"
              onClick={handleUndo}
              disabled={history.length === 0}
              aria-label="Undo"
              title="Undo"
              className="p-1.5 rounded-[5px] text-[#4B5563] dark:text-[#D1D5DB] hover:text-[#111827] dark:hover:text-white hover:bg-white dark:hover:bg-[#202229] disabled:opacity-30 transition-colors"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleRedo}
              disabled={future.length === 0}
              aria-label="Redo"
              title="Redo"
              className="p-1.5 rounded-[5px] text-[#4B5563] dark:text-[#D1D5DB] hover:text-[#111827] dark:hover:text-white hover:bg-white dark:hover:bg-[#202229] disabled:opacity-30 transition-colors"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => setResetConfirmOpen(true)}
            disabled={wfNodes.length === 0 && transcripts.length === 0}
            aria-label="Reset canvas"
            title="Reset canvas"
            className="hidden sm:inline-flex items-center gap-1 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] px-2.5 py-1.5 text-xs font-medium text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-[#F3F4F6] disabled:opacity-40"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={saving || wfNodes.length === 0}
            onClick={() => persistWorkflow(false)}
            className="hidden sm:inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] px-3 py-1.5 text-xs font-medium text-[#111827] dark:text-[#F3F4F6] hover:bg-[#F1F3F6] dark:hover:bg-[#202229] disabled:opacity-40 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            Save draft
          </button>
          <button
            type="button"
            disabled={saving || wfNodes.length === 0}
            onClick={handleActivateClick}
            className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7B6BFF] px-3 py-1.5 text-xs font-medium text-white disabled:opacity-45 whitespace-nowrap transition-colors"
          >
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
            {saving ? 'Saving…' : 'Save & activate'}
          </button>
        </div>
      </header>

      {/* Main Studio Body */}
      <div className="flex flex-1 min-h-0 relative overflow-hidden">
        {/* Left Voice Studio Rail */}
        {panelOpen && (
          <aside className="w-[340px] sm:w-[372px] max-w-[92vw] shrink-0 flex flex-col border-r border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#141519] z-20 absolute inset-y-0 left-0 lg:static">
            {/* Hero Mic Control */}
            <div className="px-5 pt-5 pb-4 border-b border-[#E5E7EB] dark:border-[#292C34] text-center space-y-4">
              <div>
                <h2 className="text-[15px] font-semibold tracking-tight text-[#111827] dark:text-[#F3F4F6]">
                  Speak. Watch. Build.
                </h2>
                <p className="mt-0.5 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                  Describe it. Watch it become automation.
                </p>
              </div>

              {/* Large Animated Microphone Button */}
              <div className="relative flex items-center justify-center py-2">
                {(isListening || isRecordingClip) && (
                  <>
                    <span
                      className="fl-mic-ring absolute h-20 w-20 rounded-full border border-[#8B7CFF]/60 pointer-events-none"
                      aria-hidden="true"
                    />
                    <span
                      className="fl-mic-ring absolute h-20 w-20 rounded-full border border-[#6C8CFF]/45 pointer-events-none"
                      style={{ animationDelay: '0.6s' }}
                      aria-hidden="true"
                    />
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (isListening || isPaused) {
                      speech.stop();
                    } else if (isRecordingClip) {
                      void speech.finishClipAndTranscribe();
                    } else if (speech.mode === 'idle') {
                      void speech.start();
                    }
                  }}
                  disabled={speech.mode === 'requesting' || speech.mode === 'transcribing'}
                  aria-label={
                    isListening
                      ? 'Stop listening'
                      : isRecordingClip
                        ? 'Finish recording and transcribe'
                        : 'Start speaking workflow'
                  }
                  className={`relative z-10 flex h-20 w-20 items-center justify-center rounded-full border-2 transition-all duration-200 ${
                    isListening || isRecordingClip
                      ? 'bg-[#8B7CFF] border-[#C4BCFF] text-white shadow-[0_0_32px_rgba(139,124,255,0.45)]'
                      : isPaused
                        ? 'bg-[#F59E0B]/15 border-[#F59E0B] text-[#F59E0B]'
                        : 'bg-[#F7F8FA] dark:bg-[#191B20] border-[#E5E7EB] dark:border-[#292C34] text-[#6D5DF6] dark:text-[#8B7CFF] hover:border-[#8B7CFF] hover:bg-[#8B7CFF]/10'
                  }`}
                >
                  {speech.mode === 'requesting' || speech.mode === 'transcribing' ? (
                    <Loader2 className="w-7 h-7 animate-spin" />
                  ) : isListening || isRecordingClip ? (
                    <Square className="w-6 h-6 fill-current" />
                  ) : (
                    <Mic className="w-7 h-7" />
                  )}
                </button>
              </div>

              {/* Real-time Audio Level Waveform */}
              <div className="flex items-end justify-center gap-1 h-6" aria-hidden="true">
                {speech.levels.map((lvl, i) => (
                  <span
                    key={i}
                    className={`w-1 rounded-full transition-[height] duration-75 ${
                      isListening || isRecordingClip
                        ? 'bg-[#8B7CFF]'
                        : isPaused
                          ? 'bg-[#F59E0B]/60'
                          : 'bg-gray-200 dark:bg-[#292C34]'
                    }`}
                    style={{ height: `${Math.round(lvl * 22)}px` }}
                  />
                ))}
              </div>

              {/* Status Label + Pause/Resume/Stop Controls */}
              <div className="space-y-2.5">
                <div className="text-xs font-medium text-[#4B5563] dark:text-[#9CA3AF]">
                  {speech.mode === 'requesting'
                    ? 'Requesting microphone permission…'
                    : speech.mode === 'listening'
                      ? processing
                        ? 'Updating workflow as you speak…'
                        : 'Listening… speak naturally'
                      : speech.mode === 'paused'
                        ? 'Paused — resume when ready'
                        : speech.mode === 'recording_clip'
                          ? 'Recording audio clip — click square to transcribe'
                          : speech.mode === 'transcribing'
                            ? 'Transcribing audio…'
                            : 'Click mic to start listening'}
                </div>

                {(isListening || isPaused || isRecordingClip) && (
                  <div className="flex items-center justify-center gap-2">
                    {speech.speechSupported && (
                      <button
                        type="button"
                        onClick={() => (isPaused ? speech.resume() : speech.pause())}
                        className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] px-3 py-1 text-xs font-medium text-[#111827] dark:text-[#F3F4F6] hover:bg-[#F1F3F6] dark:hover:bg-[#202229]"
                      >
                        {isPaused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
                        {isPaused ? 'Resume' : 'Pause'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => (isRecordingClip ? void speech.finishClipAndTranscribe() : speech.stop())}
                      className="inline-flex items-center gap-1.5 rounded-[6px] border border-[#EF4444]/30 bg-[#EF4444]/10 px-3 py-1 text-xs font-medium text-[#EF4444] hover:bg-[#EF4444]/20"
                    >
                      <MicOff className="w-3 h-3" />
                      {isRecordingClip ? 'Stop & transcribe' : 'Stop'}
                    </button>
                  </div>
                )}
              </div>

              {/* Honest Warnings / Fallback Notice */}
              {aiStatus && !aiStatus.aiConfigured && (
                <div className="rounded-[8px] border border-[#F59E0B]/30 bg-[#F59E0B]/10 p-2.5 text-left text-[11px] text-[#F59E0B]">
                  <div className="font-semibold">AI key not configured</div>
                  <div className="mt-0.5 text-[#F59E0B]/90">
                    Set <span className="font-mono">GEMINI_API_KEY</span> in Settings &gt; Secrets to enable live workflow generation.
                  </div>
                </div>
              )}

              {(speech.error || aiError) && (
                <div className="rounded-[8px] border border-[#EF4444]/30 bg-[#EF4444]/10 p-2.5 text-left text-[11px] text-[#EF4444] flex items-start justify-between gap-2">
                  <span>{speech.error || aiError}</span>
                  <button
                    type="button"
                    onClick={() => {
                      speech.clearError();
                      setAiError(null);
                    }}
                    aria-label="Dismiss error"
                    className="shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {!speech.speechSupported && (
                <div className="rounded-[8px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] p-2.5 text-left text-[11px] text-[#6B7280] dark:text-[#9CA3AF]">
                  Live interim speech streaming isn&apos;t supported in this browser. The mic records clips using server-side transcription, or type live below.
                </div>
              )}
            </div>

            {/* Live Transcription Stream */}
            <div className="flex-1 min-h-0 flex flex-col border-b border-[#E5E7EB] dark:border-[#292C34]">
              <div className="flex items-center justify-between px-4 py-2 border-b border-[#E5E7EB]/70 dark:border-[#292C34]/70">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280]">
                  Live transcript
                </span>
                <span
                  className={`text-[10px] font-mono ${wsOpen ? 'text-[#22C55E]' : 'text-[#F59E0B]'}`}
                >
                  {wsOpen ? 'WS live' : 'reconnecting'}
                </span>
              </div>
              <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2.5">
                {transcripts.length === 0 && !speech.interimText ? (
                  <div className="space-y-2 pt-1">
                    <p className="text-[11px] text-[#6B7280]">Try saying (or clicking to send):</p>
                    {EXAMPLE_PROMPTS.map((sample) => (
                      <button
                        key={sample}
                        type="button"
                        onClick={() => sendChunk(sample, true, 'text')}
                        className="w-full text-left rounded-[8px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] hover:border-[#8B7CFF]/60 p-2.5 text-[11px] leading-relaxed text-[#4B5563] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-[#F3F4F6] transition-colors"
                      >
                        “{sample}”
                      </button>
                    ))}
                  </div>
                ) : (
                  <>
                    {transcripts.map((entry) => (
                      <div
                        key={entry.id}
                        className="rounded-[8px] bg-[#F7F8FA] dark:bg-[#191B20] border border-[#E5E7EB]/80 dark:border-[#292C34] px-3 py-2 text-xs leading-relaxed text-[#111827] dark:text-[#F3F4F6]"
                      >
                        <div className="flex items-center justify-between text-[10px] text-[#6B7280] mb-0.5">
                          <span className="capitalize">{entry.source}</span>
                          <span className="font-mono tabular-nums">
                            {new Date(entry.timestamp).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                              second: '2-digit',
                            })}
                          </span>
                        </div>
                        {entry.text}
                      </div>
                    ))}
                    {speech.interimText && (
                      <div className="rounded-[8px] border border-dashed border-[#8B7CFF]/60 bg-[#8B7CFF]/8 px-3 py-2 text-xs italic text-[#4B5563] dark:text-[#C4BCFF]">
                        {speech.interimText}
                      </div>
                    )}
                    <div ref={transcriptEndRef} />
                  </>
                )}
              </div>

              {/* Type / Correction Input */}
              <form onSubmit={handleManualSubmit} className="p-3 border-t border-[#E5E7EB]/70 dark:border-[#292C34]/70">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={manualInput}
                    onChange={(e) => setManualInput(e.target.value)}
                    placeholder="Type an instruction or correction…"
                    aria-label="Type a workflow instruction"
                    className="flex-1 min-w-0 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] px-2.5 py-1.5 text-xs text-[#111827] dark:text-[#F3F4F6] placeholder:text-[#6B7280] focus:outline-none focus:border-[#8B7CFF]"
                  />
                  <button
                    type="submit"
                    disabled={!manualInput.trim()}
                    aria-label="Send instruction"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7B6BFF] text-white disabled:opacity-40"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                </div>
              </form>
            </div>

            {/* Compact Activity Timeline */}
            <div className="h-56 shrink-0 flex flex-col">
              <div className="flex items-center justify-between px-4 py-2 border-b border-[#E5E7EB]/70 dark:border-[#292C34]/70">
                <span className="text-[11px] font-semibold text-[#6B7280] dark:text-[#9CA3AF]">
                  Activity
                </span>
                {processing && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#6C8CFF]">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Building
                  </span>
                )}
              </div>
              <div className="flex-1 overflow-y-auto px-4 py-2 space-y-1.5">
                {[...activities].reverse().map((item) => (
                  <div key={item.id} className="flex items-start gap-2 text-[11px] leading-snug">
                    <span
                      className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${getActivityIconColor(item.stage)}`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <span className="text-[#374151] dark:text-[#D1D5DB]">{item.message}</span>
                      {item.patchType && (
                        <span className="ml-1.5 font-mono text-[9px] text-[#6B7280]">{item.patchType}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </aside>
        )}

        {/* Main Real-Time Workflow Canvas + Copilot Intelligence Strip */}
        <div className="relative flex-1 min-w-0 h-full flex flex-col">
          <div className="relative flex-1 min-h-0">
          <ReactFlow
            nodes={rfNodes}
            edges={rfEdges}
            nodeTypes={NODE_TYPES}
            onNodeClick={(_e, node) => setSelectedNodeId(node.id)}
            onPaneClick={() => setSelectedNodeId(null)}
            fitView
            fitViewOptions={{ padding: 0.18, maxZoom: 0.92 }}
            minZoom={0.3}
            maxZoom={1.5}
            nodesDraggable={false}
            nodesConnectable={false}
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={20}
              size={1}
              color={theme === 'dark' ? '#292C34' : '#D1D5DB'}
            />
            <Controls showInteractive={false} />
            <MiniMap
              nodeColor={() => (theme === 'dark' ? '#4B5563' : '#94A3B8')}
            />
          </ReactFlow>

          {/* Calm Empty Canvas Overlay */}
          {wfNodes.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              <div className="text-center max-w-sm space-y-2">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-[12px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] text-[#8B7CFF]">
                  <Mic className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  Your algorithm will appear here
                </h3>
                <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                  Start speaking and watch triggers, conditions, and actions snap onto the canvas in real time.
                </p>
              </div>
            </div>
          )}

          {/* Floating Bottom Status Strip */}
          {wfNodes.length > 0 && (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 flex items-center gap-3 rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white/95 dark:bg-[#191B20]/95 backdrop-blur px-3.5 py-2 text-[11px] shadow-sm whitespace-nowrap">
              <span className="font-mono tabular-nums text-[#4B5563] dark:text-[#9CA3AF]">
                {wfNodes.length} node{wfNodes.length === 1 ? '' : 's'} · {wfEdges.length} connection
                {wfEdges.length === 1 ? '' : 's'}
              </span>
              <span className="text-[#E5E7EB] dark:text-[#292C34]">|</span>
              {errorCount > 0 ? (
                <span className="inline-flex items-center gap-1 text-[#F59E0B] font-medium">
                  <AlertTriangle className="w-3 h-3" />
                  {errorCount} config issue{errorCount === 1 ? '' : 's'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[#22C55E] font-medium">
                  <CheckCircle2 className="w-3 h-3" />
                  Valid graph
                </span>
              )}
              {safetyWarnings.length > 0 && (
                <>
                  <span className="text-[#E5E7EB] dark:text-[#292C34]">|</span>
                  <button
                    type="button"
                    onClick={handleActivateClick}
                    className="inline-flex items-center gap-1 text-[#F59E0B] font-medium hover:underline"
                  >
                    <ShieldAlert className="w-3 h-3" />
                    {safetyWarnings.length} safety check{safetyWarnings.length === 1 ? '' : 's'}
                  </button>
                </>
              )}
            </div>
          )}

          {/* Node Quick Inspector Drawer */}
          {selectedNode && (
            <aside className="fl-enter absolute top-3 right-3 bottom-3 w-80 max-w-[90vw] z-20 rounded-[12px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] shadow-xl flex flex-col overflow-hidden">
              <div className="flex items-start justify-between gap-2 px-4 py-3 border-b border-[#E5E7EB] dark:border-[#292C34]">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#111827] dark:text-[#F3F4F6] truncate">
                    {selectedNode.data.label}
                  </div>
                  <div className="text-[11px] font-mono text-[#6B7280] truncate">
                    {selectedNodeDef?.name || selectedNode.data.nodeType} · {selectedNode.id}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedNodeId(null)}
                  aria-label="Close inspector"
                  className="p-1 rounded-[6px] text-[#6B7280] hover:text-[#111827] dark:hover:text-[#F3F4F6]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
                {selectedNode.data.description && (
                  <p className="text-[#4B5563] dark:text-[#9CA3AF] leading-relaxed">
                    {selectedNode.data.description}
                  </p>
                )}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-[#6B7280]">Configuration</div>
                  <pre className="rounded-[8px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] p-3 text-[11px] font-mono text-[#111827] dark:text-[#F3F4F6] overflow-x-auto">
                    {JSON.stringify(selectedNode.data.config, null, 2)}
                  </pre>
                </div>
                {safetyWarnings
                  .filter((w) => w.nodeId === selectedNode.id)
                  .map((w) => (
                    <div
                      key={w.nodeId}
                      className="rounded-[8px] border border-[#F59E0B]/30 bg-[#F59E0B]/10 p-2.5 text-[11px] text-[#F59E0B]"
                    >
                      <div className="font-semibold">Safety notice</div>
                      <div className="mt-0.5">{w.reason}</div>
                    </div>
                  ))}
                <p className="text-[11px] text-[#6B7280] pt-2">
                  Tip: Speak a correction like “change this step to…” or save to edit every field in the full workflow editor.
                </p>
              </div>
            </aside>
          )}
          </div>
          <CopilotIntelligencePanel
            activeStage={copilotStage}
            agents={builderAgents}
            lastBuild={lastParallelBuild}
            lastSimulation={lastSimulation}
            latestRepair={
              savedWorkflowId
                ? repairs.find((r) => r.workflowId === savedWorkflowId && r.status === 'pending_approval') ?? null
                : null
            }
            building={parallelBuilding}
            canBuild={Boolean(manualInput.trim() || transcripts.length > 0)}
            canSimulate={wfNodes.length > 0}
            onRunParallelBuild={() => {
              const prompt =
                manualInput.trim() || transcripts[transcripts.length - 1]?.text || '';
              if (!prompt) return;
              if (manualInput.trim()) {
                setTranscripts((prev) => [
                  ...prev,
                  {
                    id: `tr-${Date.now()}`,
                    text: manualInput.trim(),
                    timestamp: new Date().toISOString(),
                    source: 'text',
                  },
                ]);
                setManualInput('');
              }
              setAiError(null);
              setParallelBuilding(true);
              setCopilotStage('plan');
              const ws = wsRef.current;
              if (ws && ws.readyState === WebSocket.OPEN) {
                ws.send(
                  JSON.stringify({
                    type: 'livebuild:parallel',
                    prompt,
                    baseState: currentGraphRef.current,
                    provider: settings?.aiProvider,
                    model: settings?.aiModel,
                  })
                );
              } else {
                void api
                  .runParallelBuild({
                    prompt,
                    baseState: currentGraphRef.current,
                    provider: settings?.aiProvider,
                    model: settings?.aiModel,
                  })
                  .then((res) => {
                    setLastParallelBuild(res);
                    setBuilderAgents(res.agents);
                    setName(res.state.name);
                    setDescription(res.state.description);
                    setWfNodes(res.state.nodes);
                    setWfEdges(res.state.edges);
                    setValidationIssues(res.validationIssues);
                    setSafetyWarnings(res.safetyWarnings);
                    setCopilotStage('simulate');
                    scheduleFitView();
                  })
                  .catch((err) => {
                    setAiError(err instanceof Error ? err.message : 'Parallel build failed');
                  })
                  .finally(() => setParallelBuilding(false));
              }
            }}
            onOpenSimulator={() => {
              setCopilotStage('simulate');
              setSimulatorOpen(true);
            }}
            onApproveAndRun={() => {
              void (async () => {
                try {
                  setCopilotStage('approve');
                  let wfId = savedWorkflowId;
                  if (!wfId) {
                    const created = await api.createWorkflow({
                      name: name.trim() || 'Copilot Workflow',
                      description,
                      isActive: true,
                      tags: ['copilot'],
                      nodes: wfNodes,
                      edges: wfEdges,
                    });
                    wfId = created.id;
                    setSavedWorkflowId(wfId);
                    await refreshWorkflows();
                    await refreshDashboard();
                  } else {
                    await api.updateWorkflow(wfId, { name, description, nodes: wfNodes, edges: wfEdges });
                  }
                  setCopilotStage('execute');
                  const exec = await api.runWorkflow(wfId);
                  setCopilotStage(exec.status === 'failed' ? 'repair' : 'monitor');
                  if (exec.status === 'failed') {
                    await refreshRepairs();
                    pushToast({
                      title: 'Execution failed — diagnosing repair',
                      message: exec.error || 'Open Self-Healing to review the proposed patch.',
                      level: 'error',
                    });
                  } else {
                    pushToast({
                      title: 'Workflow executed successfully',
                      message: `Completed ${exec.executedNodeCount}/${exec.totalNodeCount} node(s) in ${exec.durationMs}ms.`,
                      level: 'success',
                    });
                  }
                } catch (err) {
                  setCopilotStage('approve');
                  pushToast({
                    title: 'Execute failed',
                    message: err instanceof Error ? err.message : 'Error',
                    level: 'error',
                  });
                }
              })();
            }}
            onApplyRepair={(repairId) => {
              void api
                .applyRepair(repairId)
                .then(async (res) => {
                  setWfNodes(res.workflow.nodes);
                  setWfEdges(res.workflow.edges);
                  await refreshRepairs();
                  await refreshWorkflows();
                  setCopilotStage('simulate');
                  pushToast({
                    title: 'Repair applied & backed up',
                    message: 'Previous version saved for rollback.',
                    level: 'success',
                  });
                })
                .catch((err) => {
                  pushToast({
                    title: 'Repair failed',
                    message: err instanceof Error ? err.message : 'Error',
                    level: 'error',
                  });
                });
            }}
          />
        </div>
      </div>

      {/* Safety Review Modal before Activation */}
      {safetyModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setSafetyModalOpen(false)}
        >
          <div
            className="fl-enter w-full max-w-md rounded-[14px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 text-[#F59E0B] shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h2 className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  Review safety checks before activating
                </h2>
                <p className="mt-1 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
                  Building does not execute actions automatically. Please confirm you reviewed these consequential steps:
                </p>
              </div>
            </div>

            <div className="space-y-2 max-h-56 overflow-y-auto">
              {safetyWarnings.map((w) => (
                <div
                  key={w.nodeId}
                  className="rounded-[8px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#101114] p-3 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#111827] dark:text-[#F3F4F6]">{w.nodeLabel}</span>
                    <span
                      className={`text-[10px] font-mono uppercase ${
                        w.severity === 'high' ? 'text-[#EF4444]' : 'text-[#F59E0B]'
                      }`}
                    >
                      {w.severity}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-[#4B5563] dark:text-[#9CA3AF]">{w.reason}</div>
                </div>
              ))}
            </div>

            <label className="flex items-start gap-2 text-xs text-[#374151] dark:text-[#D1D5DB] cursor-pointer">
              <input
                type="checkbox"
                checked={safetyConfirmed}
                onChange={(e) => setSafetyConfirmed(e.target.checked)}
                className="mt-0.5 rounded accent-[#8B7CFF]"
              />
              <span>I have reviewed these steps and want to save and activate this workflow.</span>
            </label>

            <div className="flex justify-end gap-2 pt-2 border-t border-[#E5E7EB] dark:border-[#292C34]">
              <button
                type="button"
                onClick={() => setSafetyModalOpen(false)}
                className="px-3.5 py-1.5 text-xs font-medium rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] text-[#374151] dark:text-[#F3F4F6]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!safetyConfirmed || saving}
                onClick={() => void persistWorkflow(true)}
                className="px-3.5 py-1.5 text-xs font-medium rounded-[6px] bg-[#6D5DF6] dark:bg-[#8B7CFF] hover:bg-[#5B4CE6] dark:hover:bg-[#7B6BFF] text-white disabled:opacity-45"
              >
                {saving ? 'Activating…' : 'Confirm & activate'}
              </button>
            </div>
          </div>
        </div>
      )}

      <SimulatorDrawer
        open={simulatorOpen}
        onClose={() => setSimulatorOpen(false)}
        workflowId={savedWorkflowId ?? 'draft'}
        workflowName={name}
        nodes={wfNodes}
        edges={wfEdges}
        selectedNodeId={selectedNodeId}
        onResult={(sim) => {
          setLastSimulation(sim);
          if (sim.status !== 'failed') setCopilotStage('approve');
        }}
      />

      <ConfirmDialog
        open={resetConfirmOpen}
        title="Clear Live Build canvas?"
        description="This removes all drafted nodes, edges, and transcript history from the current Live Build session."
        confirmLabel="Clear canvas"
        danger
        onConfirm={handleReset}
        onCancel={() => setResetConfirmOpen(false)}
      />
    </div>
  );
}

export function LiveBuildPage() {
  return (
    <ReactFlowProvider>
      <LiveBuildInner />
    </ReactFlowProvider>
  );
}
