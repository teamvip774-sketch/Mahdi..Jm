import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import {
  BookOpen,
  Calendar,
  Camera,
  CheckSquare,
  Clapperboard,
  Compass,
  FolderArchive,
  Globe,
  Images,
  LogOut,
  MapPin,
  Menu,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { BrandMark } from './components/BrandMark';
import { api, ApiError } from './lib/api';
import { DEFAULT_SECTION_LABELS, ROLE_LABELS, t } from './lib/i18n';
import { CalendarSection } from './sections/CalendarSection';
import { FilesSection } from './sections/FilesSection';
import { GallerySection } from './sections/GallerySection';
import { LocationsSection } from './sections/LocationsSection';
import { NotesSection } from './sections/NotesSection';
import { OverviewSection } from './sections/OverviewSection';
import { PlansSection } from './sections/PlansSection';
import { SettingsSection } from './sections/SettingsSection';
import { ShotsSection } from './sections/ShotsSection';
import { TasksSection } from './sections/TasksSection';
import type { Lang, PublicUser, SectionId, WorkspaceSnapshot } from './types';

const SECTION_ICONS: Record<SectionId, ComponentType<{ className?: string }>> = {
  overview: Compass,
  plans: Clapperboard,
  locations: MapPin,
  gallery: Images,
  shots: Camera,
  tasks: CheckSquare,
  calendar: Calendar,
  notes: BookOpen,
  files: FolderArchive,
  settings: SlidersHorizontal,
};

export default function App() {
  const [lang, setLang] = useState<Lang>(() => {
    try {
      const saved = window.localStorage.getItem('jamaatna_lang');
      return saved === 'en' ? 'en' : 'ar';
    } catch {
      return 'ar';
    }
  });

  const [booting, setBooting] = useState(true);
  const [hasOwner, setHasOwner] = useState(false);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [workspace, setWorkspace] = useState<WorkspaceSnapshot | null>(null);
  const [activeSection, setActiveSection] = useState<SectionId>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [galleryLocationFilter, setGalleryLocationFilter] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; kind: 'info' | 'error' } | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [pendingInviteParam, setPendingInviteParam] = useState(() => {
    try {
      return (new URLSearchParams(window.location.search).get('invite') || '').trim();
    } catch {
      return '';
    }
  });
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    try {
      window.localStorage.setItem('jamaatna_lang', lang);
    } catch {
      // ignore storage error
    }
  }, [lang]);

  const notify = useCallback((text: string, kind: 'info' | 'error' = 'info') => {
    setToast({ text, kind });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 4000);
  }, []);

  const refreshWorkspace = useCallback(async () => {
    try {
      const snap = await api.getWorkspace();
      setWorkspace(snap);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
        setWorkspace(null);
      } else {
        notify(err instanceof Error ? err.message : 'Failed to sync', 'error');
      }
    }
  }, [notify]);

  const handleApiError = useCallback(
    (err: unknown) => {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          setUser(null);
          setWorkspace(null);
          return;
        }
        if (err.code === 'VERSION_CONFLICT') {
          notify(
            t(
              lang,
              'تم تعديل هذا العنصر من جهاز آخر قبل قليل. تم تحديث البيانات لمنع فقدان أي تعديل.',
              'This item was modified on another device. Refreshed to prevent overwriting changes.'
            ),
            'error'
          );
          void refreshWorkspace();
          return;
        }
        if (err.status === 403) {
          notify(
            t(lang, 'ليس لديك صلاحية تنفيذ هذا الإجراء.', 'You do not have permission for this action.'),
            'error'
          );
          return;
        }
        notify(err.message, 'error');
      } else {
        notify(t(lang, 'حدث خطأ غير متوقع.', 'Unexpected error occurred.'), 'error');
      }
    },
    [lang, notify, refreshWorkspace]
  );

  // Initial auth bootstrap
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const status = await api.authStatus();
        if (!active) return;
        setHasOwner(status.hasOwner);
        setUser(status.user);
        if (status.authenticated && status.user) {
          const snap = await api.getWorkspace();
          if (active) setWorkspace(snap);
        }
      } catch {
        // leave unauthenticated cleanly
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Real-time WebSocket sync when authenticated
  useEffect(() => {
    if (!user) {
      setWsConnected(false);
      return;
    }

    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let closedByEffect = false;

    const connect = () => {
      if (closedByEffect) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);

      ws.onopen = () => {
        if (!closedByEffect) setWsConnected(true);
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data) as {
            type?: string;
            onlineUserIds?: string[];
            actorId?: string;
          };
          if (msg.type === 'presence:update' && Array.isArray(msg.onlineUserIds)) {
            setWorkspace((prev) => (prev ? { ...prev, onlineUserIds: msg.onlineUserIds! } : prev));
          } else if (msg.type === 'workspace:changed') {
            void refreshWorkspace();
          }
        } catch {
          // ignore malformed ws message
        }
      };

      ws.onclose = () => {
        if (closedByEffect) return;
        setWsConnected(false);
        reconnectTimer = window.setTimeout(connect, 2500);
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      closedByEffect = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [user, refreshWorkspace]);

  const orderedSections = useMemo(() => {
    if (!workspace) return [];
    return [...workspace.settings.sections].sort((a, b) => a.order - b.order);
  }, [workspace]);

  const getSectionLabel = useCallback(
    (id: SectionId) => {
      const custom = workspace?.settings.sections.find((s) => s.id === id);
      if (lang === 'ar' && custom?.customLabelAr?.trim()) return custom.customLabelAr;
      if (lang === 'en' && custom?.customLabelEn?.trim()) return custom.customLabelEn;
      return DEFAULT_SECTION_LABELS[id][lang];
    },
    [workspace, lang]
  );

  async function handleLogout() {
    try {
      await api.logout();
    } finally {
      setUser(null);
      setWorkspace(null);
      setActiveSection('overview');
    }
  }

  function handleAuthenticated(nextUser: PublicUser) {
    setHasOwner(true);
    setUser(nextUser);
    try {
      setPendingInviteParam((new URLSearchParams(window.location.search).get('invite') || '').trim());
    } catch {
      setPendingInviteParam('');
    }
    void refreshWorkspace();
  }

  if (booting) {
    return (
      <div className="atelier-grid flex min-h-screen items-center justify-center text-[#1D6472]">
        <div className="flex flex-col items-center gap-4">
          <BrandMark className="h-11 w-11" />
          <div className="font-display text-sm font-medium text-[#435450]">JAMAATNA SHOOT ROOM</div>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        lang={lang}
        hasOwner={hasOwner}
        onToggleLang={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  if (!workspace) {
    return (
      <div className="atelier-grid flex min-h-screen items-center justify-center text-[#435450]">
        <div className="text-sm">{t(lang, 'جارٍ فتح دفتر جمعتنا...', 'Opening workspace...')}</div>
      </div>
    );
  }

  const canEdit = user.role === 'owner' || user.role === 'editor';

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#EDF0EB]">
      <div className="flex items-center justify-between border-b border-[#DCE2D9] px-5 py-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <BrandMark className="h-8 w-8 shrink-0" />
          <span className="truncate font-display text-base font-semibold text-[#1B2825]">
            JAMAATNA
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="rounded-lg p-1.5 text-[#52625F] hover:bg-white/60 hover:text-[#1B2825] lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4" aria-label={t(lang, 'التنقل الرئيسي', 'Main navigation')}>
        <div className="space-y-1">
          {orderedSections.map((sec) => {
            const Icon = SECTION_ICONS[sec.id];
            const active = activeSection === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => {
                  setActiveSection(sec.id);
                  setMobileMenuOpen(false);
                }}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white font-bold text-[#1D6472] shadow-xs'
                    : 'font-medium text-[#435450] hover:bg-white/60 hover:text-[#1B2825]'
                }`}
              >
                <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#1D6472]' : 'text-[#62736F]'}`} />
                <span className="truncate">{getSectionLabel(sec.id)}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <div className="border-t border-[#DCE2D9] p-4">
        <div className="mb-3">
          <div className="truncate text-sm font-bold text-[#1B2825]">{user.name}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#62736F]">
            <span>{ROLE_LABELS[user.role][lang]}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              {workspace.onlineUserIds.length} {t(lang, 'متصل', 'online')}
              {!wsConnected && ` · ${t(lang, 'إعادة اتصال', 'reconnecting')}`}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#C4CEC0] bg-white py-2 text-xs font-medium text-[#435450] transition-colors hover:border-[#1D6472] hover:text-[#1B2825]"
          >
            <Globe className="h-3.5 w-3.5 text-[#1D6472]" />
            <span>{lang === 'ar' ? 'EN' : 'عربي'}</span>
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#C4CEC0] bg-white py-2 text-xs font-medium text-[#435450] transition-colors hover:border-[#9B2C3C]/50 hover:text-[#9B2C3C]"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>{t(lang, 'خروج', 'Sign out')}</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F6F7F4] text-[#1B2825]">
      {/* Desktop archival binder rail */}
      <aside className="fixed inset-y-0 start-0 z-30 hidden w-64 border-e border-[#DCE2D9] lg:block">
        {sidebarContent}
      </aside>

      {/* Compact mobile top bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-[#DCE2D9] bg-[#EDF0EB]/95 px-4 py-2.5 backdrop-blur lg:hidden">
        <button
          type="button"
          onClick={() => setMobileMenuOpen(true)}
          className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#C4CEC0] bg-white text-[#1B2825]"
          aria-label="Open navigation"
        >
          <Menu className="h-4 w-4" />
        </button>
        <div className="flex min-w-0 items-center gap-2">
          <BrandMark className="h-6 w-6 shrink-0" />
          <span className="truncate font-display text-sm font-semibold text-[#1B2825]">
            {getSectionLabel(activeSection)}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
          className="rounded-lg border border-[#C4CEC0] bg-white px-3 py-2 text-xs font-medium text-[#1D6472] whitespace-nowrap"
        >
          {lang === 'ar' ? 'EN' : 'عربي'}
        </button>
      </header>

      {/* Mobile slide drawer */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 flex bg-[#1B2825]/40 backdrop-blur-[2px] lg:hidden"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileMenuOpen(false);
          }}
        >
          <div className="h-full w-72 border-e border-[#DCE2D9] shadow-xl">{sidebarContent}</div>
        </div>
      )}

      {/* Main workspace viewport */}
      <main className="lg:ps-64">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-9">
          {pendingInviteParam && (
            <div className="mb-6 flex flex-col gap-3 rounded-xl border border-[#1D6472]/35 bg-[#E3EFF1] px-4 py-3 text-xs text-[#154E5A] sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="font-semibold text-[#1B2825]">
                  {t(lang, 'فتحت رابط دعوة شخصي وأنت مسجّل الدخول بالفعل', 'You opened a personal invite link while signed in')}
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-[#435450]">
                  {t(
                    lang,
                    `أنت مسجّل حالياً بحساب ${user.name} (${user.email}). لم يتغير دورك أو صلاحياتك تلقائياً.`,
                    `Currently signed in as ${user.name} (${user.email}). Your role and permissions were not changed.`
                  )}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setPendingInviteParam('');
                    if (window.location.search.includes('invite=')) {
                      window.history.replaceState({}, '', window.location.pathname);
                    }
                  }}
                  className="rounded-lg border border-[#C4CEC0] bg-white px-3 py-1.5 text-[11px] font-medium text-[#435450] hover:border-[#1D6472]"
                >
                  {t(lang, 'تجاهل الرابط', 'Dismiss')}
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="rounded-lg bg-[#1D6472] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-[#154E5A]"
                >
                  {t(lang, 'تسجيل الخروج لفتح الدعوة', 'Sign out to open invite')}
                </button>
              </div>
            </div>
          )}

          {user.role === 'viewer' && (
            <div className="mb-6 rounded-lg border border-[#DCE2D9] bg-white px-4 py-2.5 text-xs text-[#435450]">
              {t(
                lang,
                'حسابك بصلاحية مشاهدة فقط (قراءة وتصفح بدون تعديل أو حذف).',
                'Your account has view-only access (browse and read without editing or deleting).'
              )}
            </div>
          )}

          {activeSection === 'overview' && (
            <OverviewSection
              lang={lang}
              workspace={workspace}
              canEdit={canEdit}
              onNavigate={setActiveSection}
            />
          )}
          {activeSection === 'plans' && (
            <PlansSection
              lang={lang}
              workspace={workspace}
              currentUser={user}
              canEdit={canEdit}
              onRefresh={refreshWorkspace}
              onApiError={handleApiError}
            />
          )}
          {activeSection === 'locations' && (
            <LocationsSection
              lang={lang}
              workspace={workspace}
              currentUser={user}
              canEdit={canEdit}
              onRefresh={refreshWorkspace}
              onApiError={handleApiError}
              onJumpToGallery={(locId) => {
                setGalleryLocationFilter(locId);
                setActiveSection('gallery');
              }}
            />
          )}
          {activeSection === 'gallery' && (
            <GallerySection
              lang={lang}
              workspace={workspace}
              currentUser={user}
              canEdit={canEdit}
              initialLocationFilter={galleryLocationFilter}
              onClearInitialLocation={() => setGalleryLocationFilter(null)}
              onRefresh={refreshWorkspace}
              onApiError={handleApiError}
            />
          )}
          {activeSection === 'shots' && (
            <ShotsSection
              lang={lang}
              workspace={workspace}
              currentUser={user}
              canEdit={canEdit}
              onRefresh={refreshWorkspace}
              onApiError={handleApiError}
            />
          )}
          {activeSection === 'tasks' && (
            <TasksSection
              lang={lang}
              workspace={workspace}
              currentUser={user}
              canEdit={canEdit}
              onRefresh={refreshWorkspace}
              onApiError={handleApiError}
            />
          )}
          {activeSection === 'calendar' && (
            <CalendarSection
              lang={lang}
              workspace={workspace}
              canEdit={canEdit}
              onNavigate={setActiveSection}
            />
          )}
          {activeSection === 'notes' && (
            <NotesSection
              lang={lang}
              workspace={workspace}
              currentUser={user}
              canEdit={canEdit}
              onRefresh={refreshWorkspace}
              onApiError={handleApiError}
            />
          )}
          {activeSection === 'files' && (
            <FilesSection
              lang={lang}
              workspace={workspace}
              currentUser={user}
              canEdit={canEdit}
              onRefresh={refreshWorkspace}
              onApiError={handleApiError}
            />
          )}
          {activeSection === 'settings' && (
            <SettingsSection
              lang={lang}
              workspace={workspace}
              currentUser={user}
              onToggleLang={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
              onRefresh={refreshWorkspace}
              onApiError={handleApiError}
              onNotify={(msg) => notify(msg, 'info')}
            />
          )}
        </div>
      </main>

      {/* Subtle archival toast */}
      {toast && (
        <div
          className={`fixed bottom-5 end-5 z-50 max-w-sm rounded-lg border px-4 py-3 text-xs font-medium shadow-lg ${
            toast.kind === 'error'
              ? 'border-[#9B2C3C]/35 bg-[#F9E8EB] text-[#7D1E2C]'
              : 'border-[#1D6472]/30 bg-white text-[#1B2825]'
          }`}
          role="status"
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
