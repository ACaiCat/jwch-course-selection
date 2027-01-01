import { useEffect, useMemo, useState } from 'react';
import { Search, ChevronRight, Plus, Check, ArrowLeftRight, X, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { DAYS } from '@/lib/constants';
import {
  findConflictsForOffering,
  formatWeekNumbersCompact,
  getCourseGroupKey,
  isMergedCourseType,
} from '@/lib/course-schedule';
import { exportSelectionImage } from '@/lib/export-selection-image';
import { cn } from '@/lib/utils';
import type { SelectionOffering } from '@/types/course';

interface SelectionPanelProps {
  offerings: SelectionOffering[];
  selectedOfferings: SelectionOffering[];
  exportOfferings?: SelectionOffering[];
  selectedIds: Set<string>;
  lockedIds: Set<string>;
  previewOfferingId: string | null;
  isDark?: boolean;
  semester?: string;
  onToggleOffering: (offering: SelectionOffering, replaceIds?: string[]) => void;
  onHoverOffering: (offering: SelectionOffering | null) => void;
  onNotify?: (message: string) => void;
}

interface CourseGroup {
  key: string;
  name: string;
  courseType: string;
  isMerged: boolean;
  credits: number;
  hours: number | null;
  offerings: SelectionOffering[];
  selectedOffering: SelectionOffering | null;
  bidOffering: SelectionOffering | null;
}

function getBidStatusColor(status: string): string {
  if (status.includes('中选')) return 'text-red-600 dark:text-red-400';
  if (status.includes('预选')) return 'text-primary';
  return 'text-muted-foreground';
}

function getLabelVisualUnits(text: string): number {
  let units = 0;
  for (const ch of text) {
    units += ch.charCodeAt(0) <= 0x7f ? 0.58 : 1;
  }
  return units;
}

function renderBidStatus(status: string, points: string, size: 'sm' | 'xs' = 'sm') {
  const numColor = getBidStatusColor(status);
  return (
    <span className="inline-flex shrink-0 items-baseline gap-0.5 tabular-nums text-muted-foreground">
      {status && <span>{status}</span>}
      {points && (
        <>
          <span className={cn('font-bold leading-none', size === 'sm' ? 'text-[13px]' : 'text-[12px]', numColor)}>
            {points}
          </span>
          <span>分</span>
        </>
      )}
    </span>
  );
}

export function SelectionPanel({
  offerings,
  selectedOfferings,
  exportOfferings,
  selectedIds,
  lockedIds,
  previewOfferingId,
  isDark = false,
  semester,
  onToggleOffering,
  onHoverOffering,
  onNotify,
}: SelectionPanelProps) {
  const [query, setQuery] = useState('');
  const [selectedType, setSelectedType] = useState<string>('全部');
  const [onlyNoConflict, setOnlyNoConflict] = useState(false);
  const [onlyUnselected, setOnlyUnselected] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [exporting, setExporting] = useState(false);
  const shareList = exportOfferings ?? selectedOfferings;

  const handleExport = async () => {
    if (exporting || shareList.length === 0) return;
    setExporting(true);
    try {
      const ok = await exportSelectionImage({
        offerings: shareList,
        isDark,
        semester,
      });
      onNotify?.(ok ? '已导出选课截图' : '导出失败，请重试');
    } catch {
      onNotify?.('导出失败，请重试');
    } finally {
      setExporting(false);
    }
  };

  const courseTypes = useMemo(() => {
    const types = Array.from(new Set(offerings.map((o) => o.courseType).filter(Boolean)));
    return ['全部', ...types];
  }, [offerings]);

  const typeBadgeWidthPx = useMemo(() => {
    let maxUnits = 0;
    for (const off of offerings) {
      const label = isMergedCourseType(off.courseType) ? '通识必修' : off.courseType;
      if (!label) continue;
      maxUnits = Math.max(maxUnits, getLabelVisualUnits(label));
    }
    return maxUnits > 0 ? Math.ceil(Math.min(maxUnits, 8) * 10.5 + 16) : 0;
  }, [offerings]);

  useEffect(() => {
    if (selectedType !== '全部' && !courseTypes.includes(selectedType)) {
      setSelectedType('全部');
    }
  }, [courseTypes, selectedType]);

  // Compute group-level selected offering and JWCH preselected/bid offering from FULL unfiltered offerings
  const selectedByGroupKey = useMemo(() => {
    const map = new Map<string, SelectionOffering>();
    for (const off of offerings) {
      if (selectedIds.has(off.id)) {
        map.set(getCourseGroupKey(off), off);
      }
    }
    return map;
  }, [offerings, selectedIds]);

  const bidByGroupKey = useMemo(() => {
    const map = new Map<string, SelectionOffering>();
    for (const off of offerings) {
      if (!off.status && !off.points) continue;
      const key = getCourseGroupKey(off);
      const prev = map.get(key);
      if (!prev || (off.status.includes('中选') && !prev.status.includes('中选'))) {
        map.set(key, off);
      }
    }
    return map;
  }, [offerings]);

  const conflictMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof findConflictsForOffering>>();
    for (const off of offerings) {
      const groupKey = getCourseGroupKey(off);
      const others = selectedOfferings.filter((s) => s.id !== off.id && getCourseGroupKey(s) !== groupKey);
      map.set(off.id, findConflictsForOffering(off, others));
    }
    return map;
  }, [offerings, selectedOfferings]);

  const groups = useMemo<CourseGroup[]>(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<string, SelectionOffering[]>();

    for (const off of offerings) {
      if (selectedType !== '全部' && off.courseType !== selectedType) continue;
      if (q) {
        const hay = `${off.name} ${off.teacher} ${off.courseType} ${off.remark} ${off.rawScheduleRules} ${off.courseCode}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      if (onlyNoConflict && !selectedIds.has(off.id)) {
        const conflicts = conflictMap.get(off.id) ?? [];
        if (conflicts.length > 0 || off.hasUnparsedSchedule) continue;
      }
      const key = getCourseGroupKey(off);
      const existing = map.get(key);
      if (existing) existing.push(off);
      else map.set(key, [off]);
    }

    const result: CourseGroup[] = [];
    for (const [key, list] of map) {
      const selectedOff = selectedByGroupKey.get(key) ?? null;
      if (onlyUnselected && selectedOff) continue;
      const isMerged = key.startsWith('type:');
      const mergedLabel = isMerged ? key.slice('type:'.length).replace(/^通识必修-/, '') : '';
      result.push({
        key,
        name: isMerged ? mergedLabel : list[0].name,
        courseType: isMerged ? '通识必修' : list[0].courseType,
        isMerged,
        credits: list[0].credits,
        hours: list[0].hours,
        offerings: list,
        selectedOffering: selectedOff,
        bidOffering: bidByGroupKey.get(key) ?? null,
      });
    }

    return result.sort((a, b) => {
      const aWon = a.bidOffering?.status.includes('中选') ? 1 : 0;
      const bWon = b.bidOffering?.status.includes('中选') ? 1 : 0;
      if (aWon !== bWon) return aWon - bWon;
      const reqRank = (t: string) => {
        if (t.includes('学科必修')) return 0;
        if (t.includes('必修')) return 1;
        if (t.includes('专业选修')) return 2;
        if (t.includes('选修')) return 3;
        if (t.includes('跨学科')) return 4;
        return 5;
      };
      const rDiff = reqRank(a.courseType) - reqRank(b.courseType);
      if (rDiff !== 0) return rDiff;
      const tDiff = a.courseType.localeCompare(b.courseType, 'zh-CN');
      if (tDiff !== 0) return tDiff;
      const cDiff = (b.credits || 0) - (a.credits || 0);
      if (cDiff !== 0) return cDiff;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
  }, [offerings, query, selectedType, onlyNoConflict, onlyUnselected, selectedIds, conflictMap, selectedByGroupKey, bidByGroupKey]);

  const isExpanded = (key: string, hasSelected: boolean) => {
    if (query.trim()) return true;
    return expandedGroups[key] ?? !hasSelected;
  };

  const toggleGroup = (key: string, hasSelected: boolean) => {
    onHoverOffering(null);
    setExpandedGroups((prev) => ({
      ...prev,
      [key]: !(prev[key] ?? !hasSelected),
    }));
  };

  return (
    <div className="flex max-h-[68vh] min-h-[380px] flex-col overflow-hidden rounded-2xl border bg-card shadow-sm lg:h-full lg:max-h-none">
      {/* Search & filters */}
      <div className="space-y-3 border-b p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-tight">可选课程</h2>
          <Button
            variant="ghost"
            size="sm"
            disabled={exporting || shareList.length === 0}
            onClick={() => void handleExport()}
            title="分享选课截图"
            className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
          >
            <Share2 className="h-3.5 w-3.5" />
            <span>分享</span>
          </Button>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索课程、教师"
            className="h-9 pl-9 pr-8 text-xs"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2.5 top-2.5 text-muted-foreground hover:text-foreground"
              aria-label="清空搜索"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Single calm row: type dropdown + switches */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <Select value={selectedType} onValueChange={setSelectedType}>
            <SelectTrigger className="h-8 min-w-[120px] max-w-[160px] flex-1 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {courseTypes.map((type) => (
                <SelectItem key={type} value={type}>
                  {type === '全部' ? '全部类型' : type}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1.5">
              <Switch id="filter-conflict" checked={onlyNoConflict} onCheckedChange={setOnlyNoConflict} />
              <Label htmlFor="filter-conflict" className="cursor-pointer text-xs text-muted-foreground">
                无冲突
              </Label>
            </div>
            <div className="flex items-center gap-1.5">
              <Switch id="filter-unselected" checked={onlyUnselected} onCheckedChange={setOnlyUnselected} />
              <Label htmlFor="filter-unselected" className="cursor-pointer text-xs text-muted-foreground">
                未选
              </Label>
            </div>
          </div>
        </div>
      </div>

      {/* Course groups list */}
      <div className="flex-1 space-y-2 overflow-y-auto px-3 pb-5 pt-3" onMouseLeave={() => onHoverOffering(null)}>
        {groups.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-12 text-center text-muted-foreground">
            <Search className="mb-2 h-7 w-7 opacity-25" />
            <p className="text-xs font-medium">没有匹配的课程</p>
          </div>
        ) : (
          groups.map((group) => {
            const hasSelected = Boolean(group.selectedOffering);
            const expanded = isExpanded(group.key, hasSelected);
            const isRequired = group.courseType.includes('必修');

            return (
              <div key={group.key} className="overflow-hidden rounded-xl border border-border bg-card">
                <button
                  type="button"
                  onClick={() => toggleGroup(group.key, hasSelected)}
                  onMouseEnter={() => onHoverOffering(null)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-accent/50"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <ChevronRight
                      className={cn(
                        'mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-out',
                        expanded && 'rotate-90',
                      )}
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[13px] font-semibold text-foreground">{group.name}</span>
                        <span
                          title={hasSelected ? group.selectedOffering?.teacher || undefined : undefined}
                          className={cn(
                            'max-w-[28%] shrink-0 truncate text-xs',
                            hasSelected ? 'font-medium text-primary' : 'text-muted-foreground/70',
                          )}
                        >
                          {hasSelected
                            ? group.selectedOffering?.teacher || group.selectedOffering?.name || '已选'
                            : '未选'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                        <div className="flex min-w-0 items-center gap-2 whitespace-nowrap tabular-nums">
                          {group.courseType && (
                            <span
                              style={typeBadgeWidthPx ? { width: typeBadgeWidthPx } : undefined}
                              className={cn(
                                'inline-flex shrink-0 items-center justify-center rounded-md px-2 py-0.5 text-[10.5px] font-medium leading-none',
                                group.courseType.includes('学科必修')
                                  ? 'bg-violet-500/15 text-violet-700 dark:bg-violet-400/20 dark:text-violet-300'
                                  : group.courseType.includes('专业选修')
                                    ? 'bg-violet-500/[0.07] text-violet-500 dark:bg-violet-400/10 dark:text-violet-300/80'
                                    : isRequired
                                      ? 'bg-primary/[0.08] text-primary'
                                      : 'bg-muted text-muted-foreground',
                              )}
                            >
                              {group.courseType}
                            </span>
                          )}
                          <span>
                            <span className="font-semibold text-foreground">{group.credits}</span> 学分
                          </span>
                          {group.hours ? (
                            <span>
                              <span className="font-semibold text-foreground">{group.hours}</span> 学时
                            </span>
                          ) : null}
                        </div>
                        {group.bidOffering &&
                          renderBidStatus(group.bidOffering.status, group.bidOffering.points, 'sm')}
                      </div>
                    </div>
                  </div>
                </button>

                <div
                  className={cn(
                    'grid transition-[grid-template-rows,opacity] duration-200 ease-out',
                    expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
                  )}
                >
                  <div className="overflow-hidden">
                    {/* Single hairline dividers instead of nested double borders */}
                    <div className="divide-y border-t bg-background/40">
                      {group.offerings.map((off) => {
                        const isSelected = selectedIds.has(off.id);
                        const isPreviewing = previewOfferingId === off.id;
                        const isLocked = lockedIds.has(off.id);
                        const conflicts = conflictMap.get(off.id) ?? [];
                        const hasConflict = conflicts.length > 0;
                        const sameGroupSelectedIds = selectedOfferings
                          .filter((s) => getCourseGroupKey(s) === group.key && s.id !== off.id)
                          .map((s) => s.id);
                        const isReplace = !isSelected && sameGroupSelectedIds.length > 0;
                        const firstConflict = conflicts[0];

                        return (
                          <div
                            key={off.id}
                            onClick={() => {
                              // Touch/mobile tap toggles preview on the timetable without auto-selecting
                              if (isSelected) return;
                              onHoverOffering(isPreviewing ? null : off);
                            }}
                            onPointerEnter={(e) => {
                              if (e.pointerType === 'mouse') onHoverOffering(off);
                            }}
                            onPointerLeave={(e) => {
                              if (e.pointerType === 'mouse') onHoverOffering(null);
                            }}
                            className={cn(
                              'relative cursor-pointer px-4 py-3.5 transition-colors last:rounded-b-[11px] hover:z-10 hover:ring-1 hover:ring-inset hover:ring-primary/55',
                              isPreviewing
                                ? 'z-10 bg-primary/[0.06] ring-1 ring-inset ring-primary/60'
                                : isSelected
                                  ? 'bg-primary/[0.04] hover:bg-primary/[0.07]'
                                  : 'hover:bg-primary/[0.03]',
                            )}
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <div className="flex flex-wrap items-baseline gap-2 leading-none">
                                  {group.isMerged ? (
                                    <>
                                      <span className="text-[13px] font-semibold text-foreground">
                                        {off.teacher || '待定'}
                                      </span>
                                      <span className="text-[11.5px] text-muted-foreground">
                                        {off.name}
                                      </span>
                                    </>
                                  ) : (
                                    <span className="text-[13px] font-semibold text-foreground">
                                      {off.teacher || '待定'}
                                    </span>
                                  )}
                                  {(off.status || off.points) && (
                                    <span className="text-[11px]">
                                      {renderBidStatus(off.status, off.points, 'xs')}
                                    </span>
                                  )}
                                </div>

                                <div className="space-y-1 pt-0.5 text-[11.5px] tabular-nums text-muted-foreground">
                                  {off.scheduleRules.length === 0 ? (
                                    off.hasUnparsedSchedule ? (
                                      <div className="whitespace-pre-line text-amber-600 dark:text-amber-400">
                                        {off.rawScheduleRules || '时间未识别'}
                                      </div>
                                    ) : (
                                      <span>无固定时段</span>
                                    )
                                  ) : (
                                    off.scheduleRules.map((rule, i) => {
                                      const wk =
                                        rule.startWeek === rule.endWeek
                                          ? `${rule.startWeek}周`
                                          : `${rule.startWeek}-${rule.endWeek}周`;
                                      const parity = rule.single && rule.double ? '' : rule.single ? '单' : '双';
                                      return (
                                        <div key={i} className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                                          <span className="text-foreground/80">
                                            周{DAYS[rule.weekday - 1]} {rule.startClass}-{rule.endClass}节
                                          </span>
                                          <span>
                                            {wk}
                                            {parity ? `(${parity})` : ''}
                                          </span>
                                          {rule.location && <span>{rule.location}</span>}
                                        </div>
                                      );
                                    })
                                  )}
                                </div>

                                {hasConflict && (
                                  <div className="pt-0.5 text-[11px] leading-snug text-destructive">
                                    与{firstConflict.withCourseName}冲突，周{DAYS[firstConflict.weekday - 1]}{' '}
                                    {firstConflict.overlapStartClass}-{firstConflict.overlapEndClass}节（
                                    {formatWeekNumbersCompact(firstConflict.overlapWeeks)}）
                                    {conflicts.length > 1 ? ` 等${conflicts.length}处` : ''}
                                  </div>
                                )}

                                {off.hasUnparsedSchedule && off.scheduleRules.length > 0 && (
                                  <div className="pt-0.5 text-[11px] text-amber-600 dark:text-amber-400">
                                    部分时间未识别，请以教务处为准
                                  </div>
                                )}

                                {off.remark && (
                                  <div className="pt-0.5 text-[11px] leading-snug text-muted-foreground/80">
                                    {off.remark}
                                  </div>
                                )}
                              </div>

                              {isLocked ? (
                                <span className="inline-flex h-7 w-[64px] shrink-0 items-center justify-center text-[11px] text-muted-foreground">
                                  已固定
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleOffering(off, isReplace ? sameGroupSelectedIds : undefined);
                                  }}
                                  className={cn(
                                    'inline-flex h-7 w-[64px] shrink-0 items-center justify-center gap-1 rounded-md border text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                    isSelected
                                      ? 'border-primary/35 bg-primary/10 text-primary hover:border-destructive/35 hover:bg-destructive/10 hover:text-destructive'
                                      : 'border-input bg-background text-foreground hover:border-primary/40 hover:bg-primary/10 hover:text-primary',
                                  )}
                                >
                                  {isSelected ? (
                                    <>
                                      <Check className="h-3 w-3" />
                                      <span>已选</span>
                                    </>
                                  ) : isReplace ? (
                                    <>
                                      <ArrowLeftRight className="h-3 w-3" />
                                      <span>改选</span>
                                    </>
                                  ) : (
                                    <>
                                      <Plus className="h-3 w-3" />
                                      <span>加入</span>
                                    </>
                                  )}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
