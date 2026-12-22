import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Bell,
  BookOpen,
  CalendarClock,
  ChevronsLeft,
  ChevronsRight,
  ChevronDown,
  Keyboard,
  LayoutDashboard,
  LayoutTemplate,
  Menu,
  Mic,
  Monitor,
  Moon,
  Plug,
  Puzzle,
  Search,
  Settings,
  Sparkles,
  Sun,
  User,
  Workflow,
  Wrench,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { useAppStore } from '../stores/useAppStore';
import { OnboardingModal } from './OnboardingModal';
import { ShortcutsModal } from './ShortcutsModal';

const MAIN_NAV = [
  { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/live-build', label: 'FlowLite Copilot', icon: Mic },
  { to: '/workflows', label: 'Workflows', icon: Workflow },
  { to: '/templates', label: 'Templates', icon: LayoutTemplate },
  { to: '/executions', label: 'Executions', icon: Activity },
  { to: '/repairs', label: 'Self-Healing', icon: Wrench },
  { to: '/schedules', label: 'Schedules', icon: CalendarClock },
  { to: '/desktop-agent', label: 'Desktop Agent', icon: Monitor },
  { to: '/integrations', label: 'Integrations', icon: Plug },
  { to: '/plugins', label: 'Plugin Marketplace', icon: Puzzle },
];

const BOTTOM_NAV = [
  { to: '/docs', label: 'Documentation', icon: BookOpen },
  { to: '/settings', label: 'Settings', icon: Settings },
];

const PAGE_TITLES: Record<string, string> = {
  '/': 'Overview',
  '/live-build': 'FlowLite Copilot',
  '/workflows': 'Workflows',
  '/templates': 'Templates',
  '/executions': 'Executions',
  '/repairs': 'Self-Healing',
  '/schedules': 'Schedules',
  '/desktop-agent': 'Desktop Agent',
  '/integrations': 'Integrations',
  '/plugins': 'Plugin Marketplace',
  '/settings': 'Settings',
  '/docs': 'Documentation',
};

const SIDEBAR_STORAGE_KEY = 'flowlite.sidebarCollapsed';
const ONBOARDING_STORAGE_KEY = 'flowlite.onboardingDismissed';

export function Layout({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    theme,
    setTheme,
    searchQuery,
    setSearchQuery,
    notifications,
    markAllRead,
    settings,
    wsConnected,
    toasts,
    dismissToast,
    refreshWorkflows,
    refreshDashboard,
    pushToast,
  } = useAppStore();

  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(ONBOARDING_STORAGE_KEY) !== 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(SIDEBAR_STORAGE_KEY, String(collapsed));
    } catch {
      // ignore storage errors
    }
  }, [collapsed]);

  // Global keyboard shortcut: "?" opens shortcuts modal
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);
      if (isInput) return;
      if (e.key === '?' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setShortcutsOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const dismissOnboarding = () => {
    setOnboardingOpen(false);
    try {
      localStorage.setItem(ONBOARDING_STORAGE_KEY, 'true');
    } catch {
      // ignore
    }
  };

  const handleQuickCreate = async () => {
    try {
      const wf = await api.createWorkflow({
        name: 'Untitled Workflow',
        description: 'Created from FlowLite',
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
        title: 'Could not create workflow',
        message: err instanceof Error ? err.message : 'Unknown error',
        level: 'error',
      });
    }
  };

  const isEditorRoute =
    (location.pathname.startsWith('/workflows/') && location.pathname !== '/workflows') ||
    location.pathname === '/live-build';
  const pageTitle = isEditorRoute
    ? location.pathname === '/live-build'
      ? 'Live Build'
      : 'Workflow Editor'
    : PAGE_TITLES[location.pathname] ?? 'FlowLite';

  const unreadCount = notifications.filter((n) => !n.read).length;

  const handleGlobalSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    if (!['/workflows', '/templates', '/executions'].includes(location.pathname)) {
      navigate('/workflows');
    }
  };

  return (
    <div className="flex h-screen overflow-hidden bg-[#F7F8FA] text-[#111827] dark:bg-[#101114] dark:text-[#F3F4F6]">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Collapsible Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex flex-col border-r border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#141519] transition-[width,transform] duration-200 ease-out lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0 w-[240px]' : '-translate-x-full'
        } ${collapsed ? 'lg:w-[68px]' : 'lg:w-[240px]'}`}
      >
        {/* Top Logo & Workspace Selector */}
        <div className="flex h-14 items-center justify-between px-3 border-b border-[#E5E7EB] dark:border-[#292C34]">
          <NavLink
            to="/"
            onClick={() => setMobileMenuOpen(false)}
            className={`flex items-center gap-2.5 min-w-0 whitespace-nowrap shrink-0 ${
              collapsed ? 'lg:mx-auto' : 'px-1'
            }`}
            title="FlowLite"
          >
            <svg width="26" height="26" viewBox="0 0 28 28" fill="none" aria-hidden="true" className="shrink-0">
              <rect width="28" height="28" rx="7" fill="#8B7CFF" />
              <path
                d="M8.5 9.5h7.2a2.5 2.5 0 0 1 0 5h-3.4a2.5 2.5 0 0 0 0 5h7.2"
                stroke="#FFFFFF"
                strokeWidth="2.1"
                strokeLinecap="round"
              />
              <circle cx="8.5" cy="9.5" r="1.8" fill="#FFFFFF" />
              <circle cx="19.5" cy="19.5" r="1.8" fill="#C7D2FE" />
            </svg>
            <span
              className={`text-[15px] font-semibold tracking-tight text-[#111827] dark:text-[#F3F4F6] ${
                collapsed ? 'lg:hidden' : ''
              }`}
            >
              FlowLite
            </span>
          </NavLink>

          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation menu"
            className="lg:hidden p-1.5 rounded-[6px] text-gray-500 hover:bg-gray-100 dark:text-[#9CA3AF] dark:hover:bg-[#202229]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Workspace Switcher */}
        {!collapsed && (
          <div className="px-3 pt-3 pb-1 relative">
            <button
              type="button"
              onClick={() => setWorkspaceOpen((v) => !v)}
              className="w-full flex items-center justify-between gap-2 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] hover:bg-[#F1F3F6] dark:hover:bg-[#202229] px-2.5 py-1.5 text-left transition-colors"
              aria-expanded={workspaceOpen}
            >
              <div className="min-w-0">
                <div className="text-xs font-medium text-[#111827] dark:text-[#F3F4F6] truncate">
                  {settings?.workspaceName || 'Local Workspace'}
                </div>
                <div className="text-[11px] text-[#6B7280] flex items-center gap-1.5">
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      wsConnected ? 'bg-[#22C55E]' : 'bg-[#F59E0B]'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{wsConnected ? 'Local SQLite · Live' : 'Reconnecting'}</span>
                </div>
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-[#6B7280] shrink-0" aria-hidden="true" />
            </button>

            {workspaceOpen && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setWorkspaceOpen(false)} aria-hidden="true" />
                <div className="fl-enter absolute left-3 right-3 mt-1.5 z-30 rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-1.5 shadow-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setWorkspaceOpen(false);
                      navigate('/settings');
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-[6px] text-xs text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F1F3F6] dark:hover:bg-[#202229]"
                  >
                    Workspace settings
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setWorkspaceOpen(false);
                      setOnboardingOpen(true);
                    }}
                    className="w-full flex items-center gap-1.5 text-left px-2.5 py-1.5 rounded-[6px] text-xs text-[#374151] dark:text-[#D1D5DB] hover:bg-[#F1F3F6] dark:hover:bg-[#202229]"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#8B7CFF]" aria-hidden="true" />
                    Quick-start guide
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {/* Primary Navigation */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-0.5" aria-label="Primary">
          {MAIN_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                title={collapsed ? item.label : undefined}
                onClick={() => setMobileMenuOpen(false)}
                className={({ isActive }) =>
                  `group flex items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    collapsed ? 'lg:justify-center lg:px-0' : ''
                  } ${
                    isActive
                      ? 'bg-[#8B7CFF]/12 text-[#6D5DF6] dark:bg-[#8B7CFF]/16 dark:text-[#C4BCFF]'
                      : 'text-[#4B5563] hover:text-[#111827] hover:bg-[#F1F3F6] dark:text-[#9CA3AF] dark:hover:text-[#F3F4F6] dark:hover:bg-[#202229]'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className={collapsed ? 'lg:hidden' : ''}>{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        {/* Bottom Utility Links */}
        <div className="border-t border-[#E5E7EB] dark:border-[#292C34] px-2.5 py-2.5 space-y-0.5">
          {BOTTOM_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                title={collapsed ? item.label : undefined}
                onClick={() => setMobileMenuOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    collapsed ? 'lg:justify-center lg:px-0' : ''
                  } ${
                    isActive
                      ? 'bg-[#8B7CFF]/12 text-[#6D5DF6] dark:bg-[#8B7CFF]/16 dark:text-[#C4BCFF]'
                      : 'text-[#4B5563] hover:text-[#111827] hover:bg-[#F1F3F6] dark:text-[#9CA3AF] dark:hover:text-[#F3F4F6] dark:hover:bg-[#202229]'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span className={collapsed ? 'lg:hidden' : ''}>{item.label}</span>
              </NavLink>
            );
          })}

          <button
            type="button"
            title={collapsed ? 'Keyboard shortcuts' : undefined}
            onClick={() => setShortcutsOpen(true)}
            className={`w-full flex items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-[13px] font-medium text-[#4B5563] hover:text-[#111827] hover:bg-[#F1F3F6] dark:text-[#9CA3AF] dark:hover:text-[#F3F4F6] dark:hover:bg-[#202229] transition-colors whitespace-nowrap ${
              collapsed ? 'lg:justify-center lg:px-0' : ''
            }`}
          >
            <Keyboard className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            <span className={collapsed ? 'lg:hidden' : ''}>Shortcuts</span>
          </button>

          {/* Collapse Toggle (Desktop) */}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={`hidden lg:flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-[12px] font-medium text-[#6B7280] hover:text-[#111827] hover:bg-[#F1F3F6] dark:hover:text-[#F3F4F6] dark:hover:bg-[#202229] transition-colors whitespace-nowrap ${
              collapsed ? 'justify-center px-0' : ''
            }`}
          >
            {collapsed ? (
              <ChevronsRight className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
            ) : (
              <>
                <ChevronsLeft className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>Collapse</span>
              </>
            )}
          </button>

          {/* User Profile */}
          <button
            type="button"
            onClick={() => navigate('/settings')}
            title={collapsed ? 'Local user' : undefined}
            className={`mt-1 w-full flex items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-left border-t border-[#E5E7EB]/60 dark:border-[#292C34]/60 hover:bg-[#F1F3F6] dark:hover:bg-[#202229] transition-colors ${
              collapsed ? 'lg:justify-center lg:px-0' : ''
            }`}
          >
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#202229] text-[#F3F4F6] dark:bg-[#8B7CFF]/20 dark:text-[#C4BCFF]">
              <User className="w-3.5 h-3.5" aria-hidden="true" />
            </div>
            <div className={`min-w-0 ${collapsed ? 'lg:hidden' : ''}`}>
              <div className="text-xs font-medium text-[#111827] dark:text-[#F3F4F6] truncate">Local Operator</div>
              <div className="text-[11px] text-[#6B7280] truncate">Self-hosted mode</div>
            </div>
          </button>
        </div>
      </aside>

      {/* Main Content Frame */}
      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* Top Bar (hidden on full-bleed workflow editor? No, keep compact 52px header for consistent chrome) */}
        {!isEditorRoute && (
          <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#141519] px-4 lg:px-6">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="lg:hidden p-1.5 rounded-[6px] text-[#4B5563] hover:bg-[#F1F3F6] dark:text-[#9CA3AF] dark:hover:bg-[#202229]"
              >
                <Menu className="w-4 h-4" />
              </button>
              <h1 className="text-[15px] font-semibold tracking-tight text-[#111827] dark:text-[#F3F4F6] truncate whitespace-nowrap">
                {pageTitle}
              </h1>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <form onSubmit={handleGlobalSearchSubmit} className="hidden md:flex items-center relative">
                <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-2.5 pointer-events-none" aria-hidden="true" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search workflows, templates..."
                  aria-label="Search workflows"
                  className="w-56 lg:w-64 rounded-[6px] border border-[#E5E7EB] dark:border-[#292C34] bg-[#F7F8FA] dark:bg-[#191B20] pl-8 pr-3 py-1.5 text-xs text-[#111827] dark:text-[#F3F4F6] placeholder:text-[#6B7280] focus:outline-none focus:border-[#8B7CFF]"
                />
              </form>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((o) => !o)}
                  aria-label={`Notifications (${unreadCount} unread)`}
                  className="relative p-2 rounded-[6px] text-[#4B5563] hover:bg-[#F1F3F6] dark:text-[#9CA3AF] dark:hover:bg-[#202229] transition-colors"
                >
                  <Bell className="w-4 h-4" strokeWidth={1.75} />
                  {unreadCount > 0 && (
                    <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[#8B7CFF]" aria-hidden="true" />
                  )}
                </button>

                {notifOpen && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setNotifOpen(false)} aria-hidden="true" />
                    <div className="fl-enter absolute right-0 mt-2 z-40 w-80 rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#191B20] p-3 shadow-lg">
                      <div className="flex items-center justify-between pb-2 border-b border-[#E5E7EB] dark:border-[#292C34]">
                        <span className="text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]">Notifications</span>
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            onClick={markAllRead}
                            className="text-[11px] font-medium text-[#8B7CFF] hover:underline"
                          >
                            Mark all read
                          </button>
                        )}
                      </div>
                      <div className="mt-2 max-h-72 overflow-y-auto space-y-1.5">
                        {notifications.length === 0 ? (
                          <p className="py-6 text-center text-xs text-[#6B7280]">No notifications yet.</p>
                        ) : (
                          notifications.slice(0, 12).map((n) => (
                            <div
                              key={n.id}
                              className={`rounded-[6px] p-2.5 text-xs ${
                                n.read ? 'bg-[#F7F8FA] dark:bg-[#101114]' : 'bg-[#8B7CFF]/10'
                              }`}
                            >
                              <div className="font-medium text-[#111827] dark:text-[#F3F4F6]">{n.title}</div>
                              <div className="mt-0.5 text-[#4B5563] dark:text-[#9CA3AF]">{n.message}</div>
                              <div className="mt-1 text-[10px] font-mono text-[#6B7280] tabular-nums">
                                {new Date(n.timestamp).toLocaleString()}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
                className="p-2 rounded-[6px] text-[#4B5563] hover:bg-[#F1F3F6] dark:text-[#9CA3AF] dark:hover:bg-[#202229] transition-colors"
              >
                {theme === 'dark' ? (
                  <Sun className="w-4 h-4" strokeWidth={1.75} />
                ) : (
                  <Moon className="w-4 h-4" strokeWidth={1.75} />
                )}
              </button>
            </div>
          </header>
        )}

        {/* Main Viewport */}
        <main className={`flex-1 min-h-0 ${isEditorRoute ? 'overflow-hidden' : 'overflow-y-auto px-4 py-6 lg:px-8'}`}>
          {children}
        </main>
      </div>

      {/* Live Toast Notifications */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)]" aria-live="polite">
          {toasts.map((t) => (
            <div
              key={t.id}
              className="fl-enter flex items-start justify-between gap-3 rounded-[10px] border border-[#E5E7EB] dark:border-[#292C34] bg-white dark:bg-[#202229] p-3 text-xs shadow-lg"
            >
              <div className="min-w-0">
                <div className="font-semibold text-[#111827] dark:text-[#F3F4F6]">{t.title}</div>
                {t.message && <div className="mt-0.5 text-[#4B5563] dark:text-[#9CA3AF] break-words">{t.message}</div>}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                aria-label="Dismiss notification"
                className="text-[#6B7280] hover:text-[#111827] dark:hover:text-[#F3F4F6] shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <OnboardingModal
        open={onboardingOpen}
        onClose={dismissOnboarding}
        onCreateWorkflow={handleQuickCreate}
        onBrowseTemplates={() => navigate('/templates')}
      />
    </div>
  );
}
