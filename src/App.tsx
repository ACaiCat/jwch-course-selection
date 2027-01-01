import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Loader2,
  LogOut,
  Moon,
  Palette,
  RefreshCw,
  Sun,
  Trash2,
  Undo2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { CourseTimetable } from '@/components/course/course-timetable';
import { SelectionPanel } from '@/components/course/selection-panel';
import { JwchLoginDialog, JwchLoginForm } from '@/components/course/jwch-login-dialog';
import { PreviewNoticeDialog } from '@/components/course/preview-notice-dialog';
import { SEMESTER_START_DATES, TOTAL_WEEKS } from '@/lib/constants';
import {
  coursePalettes,
  DEFAULT_COURSE_COLOR_SCHEME,
  type CourseColorScheme,
} from '@/lib/palettes';
import {
  buildColorMapForNames,
  findPlanConflictPairs,
  getCourseGroupKey,
  getLockedRequiredOfferingIds,
  offeringsToEntries,
} from '@/lib/course-schedule';
import { safeGetJson, safeGetStorage, safeSetJson, safeSetStorage } from '@/lib/storage';
import { apiUrl } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { SelectionOffering, SelectionPageResult, StudentProfile } from '@/types/course';

const STORAGE_THEME = 'jwch_helper_theme';
const STORAGE_PALETTE = 'jwch_helper_palette';
const STORAGE_SHOW_NON_CURR = 'jwch_helper_show_non_curr';
const DEFAULT_SEMESTER = '202602';

function getSelectionStorageKey(studentId: string, semester: string) {
  return `jwch_helper_selection_${studentId}_${semester}`;
}

function getPreselectedIds(offerings: SelectionOffering[]): string[] {
  return offerings
    .filter((o) => o.status.includes('预选') || o.status.includes('中选'))
    .map((o) => o.id);
}

function loadSavedSelection(
  studentId: string,
  semester: string,
  validIds?: Set<string>,
  defaultIds: string[] = [],
): string[] {
  const key = getSelectionStorageKey(studentId, semester);
  const saved = safeGetJson<unknown>(key, null);
  const ids = Array.isArray(saved)
    ? saved.filter((x): x is string => typeof x === 'string')
    : defaultIds;
  return validIds ? ids.filter((id) => validIds.has(id)) : ids;
}

export function App() {
  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = safeGetStorage(STORAGE_THEME);
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  });
  const [colorScheme, setColorScheme] = useState<CourseColorScheme>(() => {
    const saved = safeGetStorage(STORAGE_PALETTE) as CourseColorScheme | null;
    return saved && saved in coursePalettes ? saved : DEFAULT_COURSE_COLOR_SCHEME;
  });
  const [showNonCurrentWeek, setShowNonCurrentWeek] = useState<boolean>(() => {
    const saved = safeGetStorage(STORAGE_SHOW_NON_CURR);
    return saved === null ? true : saved === '1';
  });

  const [week, setWeek] = useState<number>(1);

  // Auth & live JWCH state (require login, no demo fallback)
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [loginOpen, setLoginOpen] = useState(false);
  const [studentId, setStudentId] = useState<string | null>(null);
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState('');
  const [selectionData, setSelectionData] = useState<SelectionPageResult | null>(null);

  const [activeSemester, setActiveSemester] = useState<string>(DEFAULT_SEMESTER);
  const [selectionReady, setSelectionReady] = useState<boolean>(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [undoSnapshot, setUndoSnapshot] = useState<string[] | null>(null);

  const [hoveredOffering, setHoveredOffering] = useState<SelectionOffering | null>(null);
  const [priorityMap, setPriorityMap] = useState<Record<string, number>>({});
  const [priorityCounter, setPriorityCounter] = useState<number>(2);
  const [toggleTip, setToggleTip] = useState<string>('');

  const syncSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const tipTimerRef = useRef<number | null>(null);
  const loadedLiveRef = useRef<{ studentId: string; semester: string } | null>(null);
  const selectedIdsRef = useRef<string[]>([]);

  useEffect(() => {
    selectedIdsRef.current = selectedIds;
  }, [selectedIds]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    safeSetStorage(STORAGE_THEME, isDark ? 'dark' : 'light');
  }, [isDark]);

  useEffect(() => {
    safeSetStorage(STORAGE_PALETTE, colorScheme);
  }, [colorScheme]);

  useEffect(() => {
    safeSetStorage(STORAGE_SHOW_NON_CURR, showNonCurrentWeek ? '1' : '0');
  }, [showNonCurrentWeek]);

  // Persist only when logged in and initial selection for this account+semester finished restoring
  useEffect(() => {
    if (!selectionReady || !studentId) return;
    safeSetJson(getSelectionStorageKey(studentId, activeSemester), selectedIds);
  }, [selectedIds, studentId, activeSemester, selectionReady]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
      if (tipTimerRef.current !== null) window.clearTimeout(tipTimerRef.current);
    };
  }, []);

  const showTip = useCallback((message: string, durationMs = 1800) => {
    setToggleTip(message);
    if (tipTimerRef.current !== null) window.clearTimeout(tipTimerRef.current);
    tipTimerRef.current = window.setTimeout(() => {
      setToggleTip('');
      tipTimerRef.current = null;
    }, durationMs);
  }, []);

  const handleToggleNonCurrentWeek = useCallback(
    (checked: boolean) => {
      setShowNonCurrentWeek(checked);
      showTip(checked ? '已显示非本周课程' : '已隐藏非本周课程');
    },
    [showTip],
  );

  const clearUndo = useCallback(() => {
    setUndoSnapshot(null);
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
  }, []);

  const resetToLoggedOut = useCallback(
    (message = '') => {
      syncSeqRef.current++;
      abortRef.current?.abort();
      loadedLiveRef.current = null;
      setAuthChecking(false);
      setStudentId(null);
      setProfile(null);
      setSelectionData(null);
      setHoveredOffering(null);
      setSelectionReady(false);
      setSelectedIds([]);
      setActiveSemester(DEFAULT_SEMESTER);
      setSyncError(message);
      clearUndo();
    },
    [clearUndo],
  );

  const syncLiveData = useCallback(
    async (sid: string, options: { applyPreselected?: boolean } = {}) => {
      const { applyPreselected = false } = options;
      const canKeepReady = applyPreselected && loadedLiveRef.current?.studentId === sid;
      const seq = ++syncSeqRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setSyncing(true);
      setSyncError('');
      if (!canKeepReady) setSelectionReady(false);

      try {
        const res = await fetch(apiUrl('/api/jwch/selection'), { signal: controller.signal });
        if (seq !== syncSeqRef.current) return;

        if (res.status === 401) {
          resetToLoggedOut('会话已过期，请重新登录');
          return;
        }

        const selRes = (await res.json()) as {
          ok: boolean;
          data?: SelectionPageResult;
          error?: string;
        };
        if (seq !== syncSeqRef.current) return;
        if (!selRes.ok || !selRes.data) throw new Error(selRes.error || '拉取选课列表失败');

        const sem = selRes.data.semester || DEFAULT_SEMESTER;
        const validIds = new Set(selRes.data.offerings.map((o) => o.id));
        const preselectedIds = getPreselectedIds(selRes.data.offerings);

        loadedLiveRef.current = { studentId: sid, semester: sem };
        setSelectionData(selRes.data);
        setActiveSemester(sem);
        setHoveredOffering(null);

        if (applyPreselected) {
          setUndoSnapshot(selectedIdsRef.current);
          if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
          undoTimerRef.current = window.setTimeout(() => {
            setUndoSnapshot(null);
            undoTimerRef.current = null;
          }, 6000);
          setSelectedIds(preselectedIds);
          setToggleTip(
            preselectedIds.length > 0 ? `已同步 ${preselectedIds.length} 门预选课程` : '当前暂无预选课程',
          );
          if (tipTimerRef.current !== null) window.clearTimeout(tipTimerRef.current);
          tipTimerRef.current = window.setTimeout(() => {
            setToggleTip('');
            tipTimerRef.current = null;
          }, 2000);
        } else {
          // First time entering (no saved localStorage entry) defaults to current JWCH preselected courses
          setSelectedIds(loadSavedSelection(sid, sem, validIds, preselectedIds));
          clearUndo();
        }
        setSelectionReady(true);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== syncSeqRef.current) return;
        setSyncError(err instanceof Error ? err.message : '同步教务处数据失败');
        if (canKeepReady) setSelectionReady(true);
      } finally {
        if (seq === syncSeqRef.current) setSyncing(false);
      }
    },
    [resetToLoggedOut, clearUndo],
  );

  // Restore existing session on mount (StrictMode-safe)
  useEffect(() => {
    let cancelled = false;
    fetch(apiUrl('/api/jwch/session'))
      .then((r) => r.json())
      .then((json: { ok: boolean; data?: { loggedIn: boolean; studentId?: string; profile?: StudentProfile | null } }) => {
        if (cancelled) return;
        if (json.ok && json.data?.loggedIn && json.data.studentId) {
          setStudentId(json.data.studentId);
          setProfile(json.data.profile ?? null);
          setAuthChecking(false);
          void syncLiveData(json.data.studentId);
          return;
        }
        setAuthChecking(false);
      })
      .catch(() => {
        if (!cancelled) setAuthChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [syncLiveData]);

  const handleLoginSuccess = (data: { studentId: string; profile: StudentProfile | null }) => {
    setSelectionReady(false);
    setHoveredOffering(null);
    setStudentId(data.studentId);
    setProfile(data.profile);
    void syncLiveData(data.studentId);
  };

  const handleLogout = async () => {
    await fetch(apiUrl('/api/jwch/logout'), { method: 'POST' }).catch(() => {});
    resetToLoggedOut('');
  };

  const allOfferings = useMemo(() => selectionData?.offerings ?? [], [selectionData]);
  const lockedIds = useMemo(() => getLockedRequiredOfferingIds(allOfferings), [allOfferings]);

  const selectedIdSet = useMemo(() => {
    const set = new Set(selectedIds);
    for (const id of lockedIds) set.add(id);
    return set;
  }, [selectedIds, lockedIds]);

  const selectedOfferings = useMemo(
    () => allOfferings.filter((o) => selectedIdSet.has(o.id)),
    [allOfferings, selectedIdSet],
  );
  const localSelectedOfferings = useMemo(() => {
    const localSet = new Set(selectedIds);
    return allOfferings.filter((o) => localSet.has(o.id));
  }, [allOfferings, selectedIds]);

  const totalCredits = useMemo(
    () => selectedOfferings.reduce((s, o) => s + (o.credits || 0), 0),
    [selectedOfferings],
  );
  const conflicts = useMemo(() => findPlanConflictPairs(selectedOfferings), [selectedOfferings]);

  const colorMap = useMemo(() => {
    const names = selectedOfferings.map((o) => o.name);
    if (hoveredOffering) names.push(hoveredOffering.name);
    return buildColorMapForNames(names);
  }, [selectedOfferings, hoveredOffering]);

  const entriesByDay = useMemo(
    () => offeringsToEntries(selectedOfferings, colorMap, priorityMap, false),
    [selectedOfferings, colorMap, priorityMap],
  );

  const previewEntriesByDay = useMemo(() => {
    if (!hoveredOffering || selectedIdSet.has(hoveredOffering.id)) return undefined;
    return offeringsToEntries([hoveredOffering], colorMap, {}, true);
  }, [hoveredOffering, selectedIdSet, colorMap]);

  const hoveredReplaceIds = useMemo(() => {
    if (!hoveredOffering || selectedIdSet.has(hoveredOffering.id)) return undefined;
    const hoverKey = getCourseGroupKey(hoveredOffering);
    const ids = selectedOfferings.filter((o) => getCourseGroupKey(o) === hoverKey).map((o) => o.id);
    return ids.length > 0 ? new Set(ids) : undefined;
  }, [hoveredOffering, selectedIdSet, selectedOfferings]);

  const previewBaseEntriesByDay = useMemo(() => {
    if (!hoveredOffering) return undefined;
    const hoverKey = getCourseGroupKey(hoveredOffering);
    const others = selectedOfferings.filter((o) => getCourseGroupKey(o) !== hoverKey);
    return offeringsToEntries(others, colorMap, priorityMap, false);
  }, [hoveredOffering, selectedOfferings, colorMap, priorityMap]);

  const semesterStart =
    selectionData?.semesterStartDate || SEMESTER_START_DATES[activeSemester] || '2027-02-22';
  const maxWeek = selectionData?.totalWeeks || TOTAL_WEEKS;

  useEffect(() => {
    setWeek((w) => Math.min(w, maxWeek));
  }, [maxWeek]);

  const handleToggleOffering = useCallback(
    (offering: SelectionOffering, replaceIds?: string[]) => {
      if (lockedIds.has(offering.id)) return;
      setHoveredOffering(null);
      clearUndo();
      setSelectedIds((prev) => {
        if (prev.includes(offering.id)) {
          return prev.filter((id) => id !== offering.id);
        }
        const filtered = replaceIds
          ? prev.filter((id) => !replaceIds.includes(id) || lockedIds.has(id))
          : prev;
        return [...filtered, offering.id];
      });
    },
    [clearUndo, lockedIds],
  );

  const handleRemoveOffering = useCallback(
    (id: string) => {
      if (lockedIds.has(id)) return;
      setHoveredOffering(null);
      clearUndo();
      setSelectedIds((prev) => prev.filter((x) => x !== id));
    },
    [clearUndo, lockedIds],
  );

  const handleSetPriority = useCallback(
    (sourceId: string) => {
      setPriorityMap((prev) => ({ ...prev, [sourceId]: priorityCounter }));
      setPriorityCounter((c) => c + 1);
    },
    [priorityCounter],
  );

  const hasClearableSelection = useMemo(
    () => selectedIds.some((id) => !lockedIds.has(id)),
    [selectedIds, lockedIds],
  );

  const handleClearSelection = () => {
    const removable = selectedIds.filter((id) => !lockedIds.has(id));
    if (removable.length === 0) return;
    setHoveredOffering(null);
    setUndoSnapshot(selectedIds);
    setSelectedIds((prev) => prev.filter((id) => lockedIds.has(id)));
    if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current);
    undoTimerRef.current = window.setTimeout(() => {
      setUndoSnapshot(null);
      undoTimerRef.current = null;
    }, 6000);
  };

  const handleUndoClear = () => {
    if (!undoSnapshot) return;
    setSelectedIds(undoSnapshot);
    clearUndo();
  };

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground lg:h-screen lg:overflow-hidden">
      {/* Minimal Top Header */}
      <header className="sticky top-0 z-40 border-b bg-card/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 items-center">
            <span className="truncate text-sm font-bold tracking-tight">福大选课助手</span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Combined Appearance Popover */}
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="ghost" size="icon-sm" title="外观">
                  <Palette className="h-4 w-4" />
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-56 space-y-3 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium">深色模式</span>
                  <button
                    type="button"
                    onClick={() => setIsDark((d) => !d)}
                    className="inline-flex h-7 items-center gap-1.5 rounded-md border bg-background px-2 text-xs text-muted-foreground hover:text-foreground"
                  >
                    {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                    <span>{isDark ? '浅色' : '深色'}</span>
                  </button>
                </div>
                <div className="h-px bg-border" />
                <div className="space-y-1.5">
                  {(Object.keys(coursePalettes) as CourseColorScheme[]).map((key) => {
                    const p = coursePalettes[key];
                    const active = key === colorScheme;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setColorScheme(key)}
                        className={cn(
                          'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors',
                          active ? 'bg-primary/10 font-medium text-primary' : 'hover:bg-accent',
                        )}
                      >
                        <span>{p.name}</span>
                        <div className="flex -space-x-1">
                          {p.colors.slice(0, 5).map((c) => (
                            <span
                              key={c}
                              className="h-3 w-3 rounded-full border border-white/80 dark:border-black/40"
                              style={{ backgroundColor: c }}
                            />
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </PopoverContent>
            </Popover>

            {studentId && (
              <>
                {selectionData && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void syncLiveData(studentId, { applyPreselected: true })}
                    disabled={syncing}
                    title="拉取并用教务处当前预选课程覆盖"
                    className="h-8 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                  >
                    {syncing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    <span>同步预选</span>
                  </Button>
                )}
                <span className="hidden text-xs text-muted-foreground sm:inline">
                  {profile?.name || studentId}
                </span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => void handleLogout()}
                  title="退出账号"
                >
                  <LogOut className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1600px] flex-1 px-3 pb-10 pt-3 sm:px-4 sm:pb-12 sm:pt-4 lg:flex lg:min-h-0 lg:flex-col lg:overflow-hidden lg:pb-4 lg:pt-3">
        {authChecking ? (
          <div className="flex min-h-[60vh] items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : !studentId ? (
          <div className="flex min-h-[calc(100vh-140px)] items-center justify-center px-2">
            <div className="w-full max-w-[340px] space-y-5 rounded-2xl border bg-card p-6 shadow-sm">
              <div className="space-y-1">
                <h1 className="text-base font-semibold tracking-tight">登录教务处</h1>
                {syncError && (
                  <p className="text-xs text-destructive">{syncError}</p>
                )}
              </div>
              <JwchLoginForm active onLoginSuccess={handleLoginSuccess} />
            </div>
          </div>
        ) : !selectionData ? (
          <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3 text-xs text-muted-foreground">
            {syncing ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>正在加载选课数据...</span>
              </>
            ) : (
              <>
                {syncError && <span className="text-destructive">{syncError}</span>}
                <Button variant="outline" size="sm" onClick={() => void syncLiveData(studentId)}>
                  <RefreshCw className="h-3.5 w-3.5" /> 重试
                </Button>
              </>
            )}
          </div>
        ) : (
          <>
            {syncError && (
              <div className="mb-3 flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2 text-xs text-destructive">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{syncError}</span>
              </div>
            )}

            <div className="grid gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[380px_1fr] xl:grid-cols-[430px_1fr]">
              <div className="lg:h-full lg:min-h-0">
                <SelectionPanel
                  offerings={allOfferings}
                  selectedOfferings={selectedOfferings}
                  exportOfferings={localSelectedOfferings}
                  selectedIds={selectedIdSet}
                  lockedIds={lockedIds}
                  previewOfferingId={hoveredOffering?.id ?? null}
                  isDark={isDark}
                  semester={activeSemester}
                  onToggleOffering={handleToggleOffering}
                  onHoverOffering={setHoveredOffering}
                  onNotify={showTip}
                />
              </div>

              <div className="min-w-0 space-y-2.5 lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:gap-2 lg:space-y-0">
                {/* FZUHelper-style borderless week header */}
                <div className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 px-2 py-1.5 sm:px-3 lg:py-0.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs tabular-nums text-muted-foreground">
                    <span>
                      <span className="font-semibold text-foreground">{selectedOfferings.length}</span> 门
                    </span>
                    <span>
                      <span className="font-semibold text-foreground">
                        {totalCredits.toFixed(2).replace(/\.?0+$/, '')}
                      </span>{' '}
                      学分
                    </span>
                    {conflicts.length > 0 && (
                      <span className="inline-flex items-center gap-1 font-medium text-destructive">
                        <AlertTriangle className="h-3 w-3" />
                        {conflicts.length}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-center gap-0.5">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={week <= 1}
                      onClick={() => setWeek((w) => Math.max(1, w - 1))}
                      aria-label="上一周"
                      title="上一周"
                      className="hidden h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground disabled:opacity-30 lg:inline-flex"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <Select value={String(week)} onValueChange={(v) => setWeek(Number(v))}>
                      <SelectTrigger
                        aria-label="选择周数"
                        className="h-8 w-auto gap-1.5 rounded-lg border-0 bg-transparent px-2.5 text-[15px] font-medium tabular-nums text-foreground shadow-none transition-colors hover:bg-accent/70 focus:ring-0 focus:ring-offset-0 [&>svg]:hidden"
                      >
                        <SelectValue />
                        <span className="inline-block translate-y-[1px] border-x-[4px] border-t-[5px] border-x-transparent border-t-foreground/80" />
                      </SelectTrigger>
                      <SelectContent align="center">
                        {Array.from({ length: maxWeek }, (_, i) => i + 1).map((w) => (
                          <SelectItem key={w} value={String(w)}>
                            第 {w} 周
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={week >= maxWeek}
                      onClick={() => setWeek((w) => Math.min(maxWeek, w + 1))}
                      aria-label="下一周"
                      title="下一周"
                      className="hidden h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground disabled:opacity-30 lg:inline-flex"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>

                  <div className="flex items-center justify-end gap-1.5 sm:gap-3">
                    <div className="flex items-center gap-1 sm:gap-1.5">
                      <Switch
                        id="planner-non-curr"
                        checked={showNonCurrentWeek}
                        onCheckedChange={handleToggleNonCurrentWeek}
                        className="scale-90 sm:scale-100"
                      />
                      <Label
                        htmlFor="planner-non-curr"
                        className="cursor-pointer whitespace-nowrap text-[10.5px] text-muted-foreground sm:text-[11px]"
                      >
                        非本周
                      </Label>
                    </div>
                    {undoSnapshot ? (
                      <Button variant="ghost" size="xs" onClick={handleUndoClear} className="h-7 px-2 text-primary">
                        <Undo2 className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">撤销</span>
                      </Button>
                    ) : (
                      hasClearableSelection && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          onClick={handleClearSelection}
                          title="清空已选课程"
                          aria-label="清空已选课程"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )
                    )}
                  </div>
                </div>

                <CourseTimetable
                  week={week}
                  semesterStartDate={semesterStart}
                  entriesByDay={hoveredReplaceIds && previewBaseEntriesByDay ? previewBaseEntriesByDay : entriesByDay}
                  previewEntriesByDay={previewEntriesByDay}
                  previewBaseEntriesByDay={previewBaseEntriesByDay}
                  colorScheme={colorScheme}
                  isDark={isDark}
                  showNonCurrentWeek={showNonCurrentWeek}
                  compact
                  onSetPriority={handleSetPriority}
                  onRemoveFromPlan={handleRemoveOffering}
                  onWeekChange={setWeek}
                  maxWeek={maxWeek}
                  lockedIds={lockedIds}
                  fillHeight
                />
              </div>
            </div>
          </>
        )}
      </main>

      <JwchLoginDialog open={loginOpen} onOpenChange={setLoginOpen} onLoginSuccess={handleLoginSuccess} />
      <PreviewNoticeDialog />

      {toggleTip && (
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-foreground/90 px-3.5 py-1.5 text-xs font-medium text-background shadow-lg animate-in fade-in duration-150">
          {toggleTip}
        </div>
      )}
    </div>
  );
}

export default App;
