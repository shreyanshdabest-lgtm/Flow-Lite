import { SAFE_EXPRESSION_FUNCTIONS } from '../../shared/safeExpression';

export function DocsPage() {
  return (
    <div className="max-w-4xl mx-auto space-y-8 pb-12">
      <div>
        <h2 className="text-xl font-semibold tracking-tight text-gray-900 dark:text-[#F3F4F6]">
          Documentation
        </h2>
        <p className="mt-1 text-sm text-gray-500 dark:text-[#9CA3AF]">
          Architecture notes, safe expression reference, plugin manifest guide, security model, and API endpoints.
        </p>
      </div>

      <section className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-2">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">1. Runtime architecture</h3>
        <p className="text-xs text-gray-600 dark:text-[#9CA3AF] leading-relaxed">
          In this environment, FlowLite runs as a self-contained full-stack Node.js + Express + Vite application backed
          by Node 22 native SQLite (<code className="font-mono text-gray-800 dark:text-[#F3F4F6]">node:sqlite</code>)
          and a live WebSocket event stream (<code className="font-mono text-gray-800 dark:text-[#F3F4F6]">/ws</code>).
          Workflows are validated, topologically sorted, executed asynchronously on the server, and persisted across
          restarts.
        </p>
      </section>

      <section className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-3">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">2. Safe expression language</h3>
        <p className="text-xs text-gray-600 dark:text-[#9CA3AF] leading-relaxed">
          FlowLite never uses <code className="font-mono text-gray-800 dark:text-[#F3F4F6]">eval()</code> or{' '}
          <code className="font-mono text-gray-800 dark:text-[#F3F4F6]">new Function()</code>. All templates (
          <code className="font-mono text-gray-800 dark:text-[#F3F4F6]">{'{{input.message}}'}</code>) and conditional
          expressions run through a custom recursive-descent parser that blocks prototype access and exposes only pure
          helper functions:
        </p>
        <div className="rounded-[8px] bg-gray-50 dark:bg-[#101114] border border-gray-100 dark:border-[#292C34] p-3 text-xs font-mono text-gray-800 dark:text-[#F3F4F6]">
          {SAFE_EXPRESSION_FUNCTIONS.join(', ')}
        </div>
      </section>

      <section className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-3">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">3. Security safeguards</h3>
        <ul className="list-disc list-inside space-y-1.5 text-xs text-gray-600 dark:text-[#9CA3AF] leading-relaxed">
          <li>
            All filesystem nodes are confined inside{' '}
            <code className="font-mono text-gray-800 dark:text-[#F3F4F6]">./data/workspace</code> with path traversal
            and symlink checks.
          </li>
          <li>Delete File nodes require explicit confirmation before running.</li>
          <li>
            Approved command execution uses{' '}
            <code className="font-mono text-gray-800 dark:text-[#F3F4F6]">execFile</code> without a shell against the
            configurable Settings allowlist.
          </li>
          <li>HTTP Request nodes validate schemes and block private/loopback IP ranges by default.</li>
          <li>
            Secrets are stored encrypted separately from workflow JSON and automatically redacted from execution logs.
          </li>
          <li>
            Incoming webhooks enforce per-IP rate limiting and optional{' '}
            <code className="font-mono text-gray-800 dark:text-[#F3F4F6]">x-flowlite-secret</code> timing-safe
            verification.
          </li>
        </ul>
      </section>

      <section className="space-y-3">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">4. REST & WebSocket API</h3>
        <div className="overflow-x-auto rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20]">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-gray-200 dark:border-[#292C34] text-[11px] uppercase tracking-wider text-gray-500 dark:text-[#6B7280] bg-gray-50/70 dark:bg-[#141519]">
                <th className="py-2.5 px-4 font-medium">Method</th>
                <th className="py-2.5 px-4 font-medium">Endpoint</th>
                <th className="py-2.5 px-4 font-medium">Description</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-[#292C34] font-mono">
              <tr>
                <td className="py-2.5 px-4 text-[#6C8CFF]">GET</td>
                <td className="py-2.5 px-4 text-gray-800 dark:text-[#F3F4F6]">/api/dashboard</td>
                <td className="py-2.5 px-4 font-sans text-gray-600 dark:text-[#9CA3AF]">
                  Aggregate metrics derived from SQLite
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 text-[#6C8CFF]">GET/POST</td>
                <td className="py-2.5 px-4 text-gray-800 dark:text-[#F3F4F6]">/api/workflows</td>
                <td className="py-2.5 px-4 font-sans text-gray-600 dark:text-[#9CA3AF]">
                  List or create workflows
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 text-[#22C55E]">POST</td>
                <td className="py-2.5 px-4 text-gray-800 dark:text-[#F3F4F6]">/api/workflows/:id/run</td>
                <td className="py-2.5 px-4 font-sans text-gray-600 dark:text-[#9CA3AF]">
                  Execute saved workflow immediately
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 text-[#22C55E]">POST</td>
                <td className="py-2.5 px-4 text-gray-800 dark:text-[#F3F4F6]">/api/webhooks/:workflowId</td>
                <td className="py-2.5 px-4 font-sans text-gray-600 dark:text-[#9CA3AF]">
                  Trigger active workflow via webhook
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 text-[#6C8CFF]">GET/POST</td>
                <td className="py-2.5 px-4 text-gray-800 dark:text-[#F3F4F6]">/api/schedules</td>
                <td className="py-2.5 px-4 font-sans text-gray-600 dark:text-[#9CA3AF]">
                  Manage persistent cron and interval schedules
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 text-[#6C8CFF]">GET</td>
                <td className="py-2.5 px-4 text-gray-800 dark:text-[#F3F4F6]">/api/executions</td>
                <td className="py-2.5 px-4 font-sans text-gray-600 dark:text-[#9CA3AF]">
                  Search and filter execution history
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 text-[#22C55E]">POST</td>
                <td className="py-2.5 px-4 text-gray-800 dark:text-[#F3F4F6]">/api/copilot/build-parallel</td>
                <td className="py-2.5 px-4 font-sans text-gray-600 dark:text-[#9CA3AF]">
                  Run Planner + concurrent Trigger, Logic, Action + Validator builders
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 text-[#22C55E]">POST</td>
                <td className="py-2.5 px-4 text-gray-800 dark:text-[#F3F4F6]">/api/workflows/:id/simulate</td>
                <td className="py-2.5 px-4 font-sans text-gray-600 dark:text-[#9CA3AF]">
                  Zero-side-effect predictive dry-run simulation
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 text-[#6C8CFF]">GET/POST</td>
                <td className="py-2.5 px-4 text-gray-800 dark:text-[#F3F4F6]">/api/healing/repairs</td>
                <td className="py-2.5 px-4 font-sans text-gray-600 dark:text-[#9CA3AF]">
                  Review, approve, reject, and roll back self-healing repair proposals
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 text-[#6C8CFF]">GET/PUT</td>
                <td className="py-2.5 px-4 text-gray-800 dark:text-[#F3F4F6]">/api/desktop-agent/status</td>
                <td className="py-2.5 px-4 font-sans text-gray-600 dark:text-[#9CA3AF]">
                  Status, permissions, pairing token, kill switch, and audit logs for the local Windows agent
                </td>
              </tr>
              <tr>
                <td className="py-2.5 px-4 text-[#8B7CFF]">WS</td>
                <td className="py-2.5 px-4 text-gray-800 dark:text-[#F3F4F6]">/ws &amp; /ws/desktop</td>
                <td className="py-2.5 px-4 font-sans text-gray-600 dark:text-[#9CA3AF]">
                  Real-time execution progress, builder agent events, and authenticated desktop agent bridge
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-[10px] border border-gray-200 dark:border-[#292C34] bg-white dark:bg-[#191B20] p-6 space-y-3">
        <h3 className="text-sm font-semibold text-gray-900 dark:text-[#F3F4F6]">
          5. Advanced intelligence systems
        </h3>
        <ul className="list-disc list-inside space-y-1.5 text-xs text-gray-600 dark:text-[#9CA3AF] leading-relaxed">
          <li>
            <strong className="text-gray-900 dark:text-[#F3F4F6]">Parallel AI Builders:</strong> Planner decomposes
            instructions, Trigger/Logic/Action execute concurrently, and Validator safely merges patches and resolves
            conflicts while preserving existing nodes.
          </li>
          <li>
            <strong className="text-gray-900 dark:text-[#F3F4F6]">Self-Healing:</strong> Failed runs are classified
            (never retrying permanent errors), diagnosed into candidate patches, dry-run tested on a cloned graph, and
            queued for explicit approval with versioned rollback.
          </li>
          <li>
            <strong className="text-gray-900 dark:text-[#F3F4F6]">Predictive Workflow Simulator:</strong> Runs full or
            single-node dry runs with sample JSON inputs and blocks all HTTP, file-write/delete, notification, shell,
            and desktop side effects.
          </li>
          <li>
            <strong className="text-gray-900 dark:text-[#F3F4F6]">Windows Desktop Agent:</strong> Optional local
            companion (<code className="font-mono text-gray-800 dark:text-[#F3F4F6]">agents/windows-desktop-agent</code>)
            paired via a SHA-256-hashed token with allowlists, confirmation gates, Pause/Stop kill switch, and audit
            logs.
          </li>
        </ul>
      </section>
    </div>
  );
}
