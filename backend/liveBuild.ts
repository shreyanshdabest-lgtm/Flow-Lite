import { GoogleGenAI } from '@google/genai';
import { BUILTIN_NODES } from '../shared/nodeRegistry';
import {
  applyPatch,
  inspectWorkflowSafety,
  validateLiveBuildGraph,
  type LiveBuildGraphState,
} from '../shared/liveBuild';
import type {
  LiveBuildPatch,
  LiveBuildSafetyWarning,
  LiveBuildStatusResponse,
  LiveBuildStatusStage,
  NodeDefinition,
  ValidationIssue,
} from '../shared/types';
import { listConfiguredIntegrationIds, listUserApiKeys } from './db';
import { getEnabledPluginNodes } from './plugins';

export const LIVE_BUILD_MODEL = 'gemini-3.5-flash-lite';
export const LIVE_BUILD_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';

let sharedAi: GoogleGenAI | null = null;
let sharedAudioAi: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  if (!sharedAi) {
    sharedAi = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedAi;
}

function getAudioAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  if (!sharedAudioAi) {
    sharedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedAudioAi;
}

export function getLiveBuildStatus(): LiveBuildStatusResponse {
  const pluginNodes = getEnabledPluginNodes();
  return {
    aiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0),
    model: LIVE_BUILD_MODEL,
    transcribeModel: LIVE_BUILD_TRANSCRIBE_MODEL,
    availableNodeCount: BUILTIN_NODES.length + pluginNodes.length,
  };
}

function buildCompactNodeCatalog(extraNodes: NodeDefinition[]): string {
  const all = [...BUILTIN_NODES, ...extraNodes];
  return all
    .map((n) => {
      const outs = n.outputs.map((o) => o.id).join('|') || 'none';
      const fields = n.configFields
        .map((f) => `${f.key}:${f.type}${f.options ? `(${f.options.map((o) => o.value).join('/')})` : ''}`)
        .join(', ');
      return `- ${n.type} (${n.category}) "${n.name}": ${n.description} | outputs:[${outs}] | config:{${fields}}`;
    })
    .join('\n');
}

function buildSystemInstruction(extraNodes: NodeDefinition[]): string {
  const connectedApps = listConfiguredIntegrationIds();
  const vaultKeys = listUserApiKeys().map((k) => `${k.name} (${k.provider}${k.defaultModel ? `:${k.defaultModel}` : ''})`);
  return `You are FlowLite's real-time incremental Voice-to-Algorithm compiler.
Your job is to convert streaming spoken instructions (even incomplete sentences, pauses, or corrections) into minimal incremental JSON workflow patches as NDJSON (one strict JSON object per line, NO markdown code fences, NO prose outside JSON lines).

USER CONNECTED APPS: ${connectedApps.length > 0 ? connectedApps.join(', ') : '(none yet)'}
USER VAULT API KEYS (NAMES ONLY — ZERO SECRETS): ${vaultKeys.length > 0 ? vaultKeys.join(', ') : '(none yet)'}
(When using action.ai_agent or action.http_request with a user key, set config.credentialKeyName to the exact vault key name above. Never emit secret values.)

AVAILABLE FLOWLITE NODES (USE ONLY THESE EXACT nodeType VALUES — NEVER invent fake nodes):
${buildCompactNodeCatalog(extraNodes)}

OUTPUT FORMAT — Emit 1 or more newline-delimited JSON objects (NDJSON), in chronological order:
1) Status line (concise user-facing progress, never chain-of-thought):
{"type":"status","stage":"identifying_trigger","message":"Identifying folder monitoring trigger..."}
Allowed stages: "understanding" | "identifying_trigger" | "creating_node" | "connecting" | "configuring" | "updating" | "validating"

2) Incremental patch line (ONLY what changed! Do NOT regenerate untouched existing nodes):
Allowed patch.type values:
- {"type":"patch","op":{"type":"SET_TRIGGER","id":"trig-1","nodeType":"trigger.file_created","label":"Monitor Downloads","description":"Watch Downloads for new files","config":{"directory":"downloads","pattern":"*"}}}
- {"type":"patch","op":{"type":"ADD_NODE","id":"step-2","nodeType":"action.move_file","label":"Move to Documents","description":"Move renamed PDF","config":{"source":"downloads/{{input.filename}}","destination":"documents/{{input.filename}}"},"connectFrom":"trig-1","sourceHandle":"out"}}
- {"type":"patch","op":{"type":"UPDATE_NODE","id":"step-2","label":"Move to Desktop","description":"Move PDF to Desktop"}}
- {"type":"patch","op":{"type":"UPDATE_CONFIGURATION","id":"trig-1","config":{"pattern":".pdf"}}}
- {"type":"patch","op":{"type":"DELETE_NODE","id":"step-2"}}
- {"type":"patch","op":{"type":"CONNECT_NODES","source":"trig-1","target":"step-3","sourceHandle":"out"}}
- {"type":"patch","op":{"type":"DISCONNECT_NODES","source":"trig-1","target":"step-2"}}
- {"type":"patch","op":{"type":"SET_CONDITION","id":"cond-1","nodeType":"logic.if_else","label":"Is PDF?","leftExpression":"input.filename","operator":"ends_with","rightValue":".pdf","connectFrom":"trig-1"}}
- {"type":"patch","op":{"type":"SET_METADATA","name":"Auto-Organize PDFs","description":"Monitors Downloads, renames PDFs with today's date, and moves them to Documents."}}

3) Optional concise summary line at the end:
{"type":"summary","workflowName":"Auto-Organize PDFs","message":"Added PDF filter and updated destination to Desktop."}

CRITICAL RULES:
- Emit ONLY incremental patches for the new spoken segment. Preserve existing nodes and edges unless the user explicitly corrects or removes them.
- If the user corrects an existing node (e.g. "only process PDF files", "change destination to Desktop", "every morning at 9"), emit UPDATE_CONFIGURATION or UPDATE_NODE or SET_TRIGGER on the EXISTING node ID instead of adding duplicates!
- If the user says "remove X" or "skip X", emit DELETE_NODE on X and CONNECT_NODES to bridge the gap before and after X if both exist.
- For renaming with today's date before moving, add a utility.datetime (if helpful) or utility.text_formatter node producing the dated filename, then reference it in action.move_file.
- For "monitor my Downloads folder", use trigger.file_created with config {"directory":"downloads","pattern":"*"}.
- For "also send me a Telegram notification", add action.telegram_message connected from the latest action node (or trigger if none).
- For schedules ("every morning at 9", "every 10 minutes"), use SET_TRIGGER with trigger.schedule and a valid 5-field cron expression (e.g. "0 9 * * *", "*/10 * * * *").
- For filtering PDFs, either update trigger.file_created pattern to ".pdf" OR add a SET_CONDITION (logic.if_else with operator "ends_with" and rightValue ".pdf") when branching is implied.
- When an instruction segment is just filler ("um", "okay", "and then"), emit nothing or a single brief status line: {"type":"status","stage":"understanding","message":"Listening for the next step..."}.
- Always emit a clean short workflow name via SET_METADATA on the first meaningful workflow build.
- Never output markdown fences (\`\`\`), comments, trailing commas, or text outside JSON lines.`;
}

export interface LiveBuildSessionEmit {
  onStatus: (stage: LiveBuildStatusStage, message: string) => void;
  onPatch: (payload: {
    patch: LiveBuildPatch;
    state: LiveBuildGraphState;
    validationIssues: ValidationIssue[];
    safetyWarnings: LiveBuildSafetyWarning[];
    highlightNodeId?: string;
    highlightMode?: 'new' | 'updating';
    summary: string;
  }) => void;
  onSummary: (message: string, workflowName?: string) => void;
  onError: (code: string, message: string) => void;
  onDone: (info: { requestId: string; appliedCount: number; rejectedCount: number; valid: boolean }) => void;
}

export class LiveBuildSession {
  public state: LiveBuildGraphState = {
    name: 'Untitled Live Workflow',
    description: '',
    nodes: [],
    edges: [],
  };

  private transcriptHistory: string[] = [];
  private activeAbort: AbortController | null = null;
  private activeRequestId = '';

  public reset(): void {
    this.cancelActive();
    this.state = {
      name: 'Untitled Live Workflow',
      description: '',
      nodes: [],
      edges: [],
    };
    this.transcriptHistory = [];
  }

  public syncState(incoming: Partial<LiveBuildGraphState>): void {
    if (!incoming) return;
    if (typeof incoming.name === 'string' && incoming.name.trim()) {
      this.state.name = incoming.name.trim();
    }
    if (typeof incoming.description === 'string') {
      this.state.description = incoming.description;
    }
    if (Array.isArray(incoming.nodes)) {
      this.state.nodes = incoming.nodes;
    }
    if (Array.isArray(incoming.edges)) {
      this.state.edges = incoming.edges;
    }
  }

  public cancelActive(): void {
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
    }
  }

  public async processSegment(
    text: string,
    options: { requestId: string; isFinal: boolean },
    emit: LiveBuildSessionEmit
  ): Promise<void> {
    const cleaned = text.trim();
    if (!cleaned) {
      emit.onDone({ requestId: options.requestId, appliedCount: 0, rejectedCount: 0, valid: true });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      emit.onError(
        'MISSING_API_KEY',
        'Live Build AI is not configured. Set GEMINI_API_KEY in Settings > Secrets to enable real-time voice-to-workflow generation.'
      );
      emit.onDone({ requestId: options.requestId, appliedCount: 0, rejectedCount: 0, valid: false });
      return;
    }

    this.cancelActive();
    const controller = new AbortController();
    this.activeAbort = controller;
    this.activeRequestId = options.requestId;

    const extraNodes = getEnabledPluginNodes();
    emit.onStatus('understanding', `Understanding "${cleaned.slice(0, 56)}${cleaned.length > 56 ? '…' : ''}"`);

    const compactState = {
      name: this.state.name,
      description: this.state.description,
      nodes: this.state.nodes.map((n) => ({
        id: n.id,
        nodeType: n.data.nodeType,
        label: n.data.label,
        config: n.data.config,
      })),
      edges: this.state.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? 'out',
      })),
    };

    const userPrompt = [
      `CURRENT WORKFLOW STATE:\n${JSON.stringify(compactState)}`,
      this.transcriptHistory.length > 0
        ? `PRIOR SPOKEN CONTEXT:\n${this.transcriptHistory.slice(-6).map((t, i) => `${i + 1}. ${t}`).join('\n')}`
        : 'PRIOR SPOKEN CONTEXT: (none yet — this is the start of the workflow)',
      `NEW SPOKEN ${options.isFinal ? 'FINAL' : 'PARTIAL'} SEGMENT:\n"${cleaned}"`,
      'Emit ONLY minimal incremental NDJSON lines right now.',
    ].join('\n\n');

    let appliedCount = 0;
    let rejectedCount = 0;
    let buffer = '';

    const handleLine = (rawLine: string) => {
      if (controller.signal.aborted || this.activeRequestId !== options.requestId) return;
      const line = rawLine.trim().replace(/^```(?:json|ndjson)?/i, '').replace(/```$/, '').trim();
      if (!line || !line.startsWith('{')) return;

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }

      if (parsed.type === 'status') {
        const stage = (typeof parsed.stage === 'string' ? parsed.stage : 'understanding') as LiveBuildStatusStage;
        const message = typeof parsed.message === 'string' ? parsed.message : 'Processing...';
        emit.onStatus(stage, message);
      } else if (parsed.type === 'patch' && parsed.op) {
        const result = applyPatch(this.state, parsed.op, extraNodes);
        if (result.applied) {
          this.state = result.state;
          appliedCount++;
          const validationIssues = validateLiveBuildGraph(this.state, extraNodes);
          const safetyWarnings = inspectWorkflowSafety(this.state.nodes, extraNodes);
          emit.onPatch({
            patch: parsed.op as LiveBuildPatch,
            state: this.state,
            validationIssues,
            safetyWarnings,
            highlightNodeId: result.highlightNodeId,
            highlightMode: result.highlightMode,
            summary: result.summary,
          });
        } else {
          rejectedCount++;
          emit.onStatus('validating', `Skipped invalid step: ${result.error}`);
        }
      } else if (parsed.type === 'summary') {
        const msg = typeof parsed.message === 'string' ? parsed.message : '';
        const wfName = typeof parsed.workflowName === 'string' ? parsed.workflowName : undefined;
        if (wfName) {
          this.state = { ...this.state, name: wfName };
        }
        if (msg) emit.onSummary(msg, wfName);
      }
    };

    try {
      const ai = getAiClient();
      const stream = await ai.interactions.create({
        model: LIVE_BUILD_MODEL,
        input: userPrompt,
        system_instruction: buildSystemInstruction(extraNodes),
        generation_config: {
          thinking_level: 'minimal',
        },
        stream: true,
        store: false,
      });

      for await (const event of stream) {
        if (controller.signal.aborted || this.activeRequestId !== options.requestId) {
          return;
        }
        if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
          buffer += event.delta.text;
          let newlineIdx = buffer.indexOf('\n');
          while (newlineIdx !== -1) {
            const line = buffer.slice(0, newlineIdx);
            buffer = buffer.slice(newlineIdx + 1);
            handleLine(line);
            newlineIdx = buffer.indexOf('\n');
          }
        }
      }

      if (buffer.trim()) {
        handleLine(buffer);
      }

      if (options.isFinal) {
        this.transcriptHistory.push(cleaned);
        if (this.transcriptHistory.length > 20) {
          this.transcriptHistory = this.transcriptHistory.slice(-20);
        }
      }

      emit.onStatus('validating', 'Validating workflow graph...');
      const issues = validateLiveBuildGraph(this.state, extraNodes);
      const valid = issues.every((i) => i.severity !== 'error');
      emit.onStatus(valid ? 'ready' : 'understanding', valid ? 'Ready to review and save' : 'Needs additional details');
      emit.onDone({ requestId: options.requestId, appliedCount, rejectedCount, valid });
    } catch (err) {
      if (controller.signal.aborted || this.activeRequestId !== options.requestId) {
        return;
      }
      const message = err instanceof Error ? err.message : 'Live Build AI request failed';
      emit.onError('AI_STREAM_ERROR', message);
      emit.onDone({ requestId: options.requestId, appliedCount, rejectedCount, valid: false });
    } finally {
      if (this.activeAbort === controller) {
        this.activeAbort = null;
      }
    }
  }
}

export async function transcribeAudioClip(base64Data: string, mimeType: string): Promise<string> {
  if (!base64Data || typeof base64Data !== 'string') {
    throw new Error('Audio data is required.');
  }
  const safeMime =
    mimeType && /^audio\/[a-zA-Z0-9.+-]+$/.test(mimeType) ? mimeType : 'audio/webm';
  const audioAi = getAudioAiClient();
  const interaction = await audioAi.interactions.create({
    model: LIVE_BUILD_TRANSCRIBE_MODEL,
    input: [
      {
        type: 'audio',
        data: base64Data,
        mime_type: safeMime,
      },
      {
        type: 'text',
        text: 'Transcribe this spoken workflow automation instruction accurately. Return only the spoken words.',
      },
    ],
    store: false,
  });
  return (interaction.output_text || '').trim();
}
