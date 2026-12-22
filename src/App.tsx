import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { DashboardPage } from './pages/DashboardPage';
import { DesktopAgentPage } from './pages/DesktopAgentPage';
import { DocsPage } from './pages/DocsPage';
import { ExecutionsPage } from './pages/ExecutionsPage';
import { IntegrationsPage } from './pages/IntegrationsPage';
import { LiveBuildPage } from './pages/LiveBuildPage';
import { PluginsPage } from './pages/PluginsPage';
import { SchedulesPage } from './pages/SchedulesPage';
import { SelfHealingPage } from './pages/SelfHealingPage';
import { SettingsPage } from './pages/SettingsPage';
import { TemplatesPage } from './pages/TemplatesPage';
import { WorkflowBuilderPage } from './pages/WorkflowBuilderPage';
import { WorkflowsPage } from './pages/WorkflowsPage';
import { useAppStore } from './stores/useAppStore';

export default function App() {
  const bootstrap = useAppStore((s) => s.bootstrap);
  const connectWebSocket = useAppStore((s) => s.connectWebSocket);
  const error = useAppStore((s) => s.error);

  useEffect(() => {
    bootstrap();
    const disconnect = connectWebSocket();
    return () => disconnect();
  }, [bootstrap, connectWebSocket]);

  return (
    <BrowserRouter>
      <Layout>
        {error ? (
          <div className="max-w-lg mx-auto my-12 rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-center space-y-3">
            <h2 className="text-base font-semibold text-rose-700 dark:text-rose-300">
              Unable to reach FlowLite server
            </h2>
            <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
            <button
              type="button"
              onClick={() => bootstrap()}
              className="rounded-lg bg-[#7c5cff] hover:bg-[#6a47ff] px-4 py-2 text-xs font-medium text-white"
            >
              Retry connection
            </button>
          </div>
        ) : (
          <Routes>
            <Route path="/" element={<DashboardPage />} />
            <Route path="/live-build" element={<LiveBuildPage />} />
            <Route path="/workflows" element={<WorkflowsPage />} />
            <Route path="/workflows/:id" element={<WorkflowBuilderPage />} />
            <Route path="/templates" element={<TemplatesPage />} />
            <Route path="/executions" element={<ExecutionsPage />} />
            <Route path="/repairs" element={<SelfHealingPage />} />
            <Route path="/desktop-agent" element={<DesktopAgentPage />} />
            <Route path="/integrations" element={<IntegrationsPage />} />
            <Route path="/plugins" element={<PluginsPage />} />
            <Route path="/schedules" element={<SchedulesPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/docs" element={<DocsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        )}
      </Layout>
    </BrowserRouter>
  );
}
