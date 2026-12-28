import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import { AlertTriangle } from 'lucide-react';
import { CLASS_SCHEDULES, DAYS } from '@/lib/constants';
import { coursePalettes, type CourseColorScheme } from '@/lib/palettes';
import { getCourseDisplayColor } from '@/lib/course-color-display';
import { getFirstDateOfWeek, isCourseScheduledInWeek, isWeekInSegment } from '@/lib/course-schedule';
import { cn } from '@/lib/utils';
import { CourseType, type TimetableEntry } from '@/types/course';
import { ScheduleDetailDialog } from './schedule-detail-dialog';

interface CourseTimetableProps {
  week: number;
  semesterStartDate: string;
  entriesByDay: Record<number, TimetableEntry[]>;
  previewEntriesByDay?: Record<number, TimetableEntry[]>;
  previewBaseEntriesByDay?: Record<number, TimetableEntry[]>;
  colorScheme: CourseColorScheme;
  isDark: boolean;
  showNonCurrentWeek: boolean;
  compact?: boolean;
  onSetPriority?: (sourceId: string) => void;
  onRemoveFromPlan?: (offeringId: string) => void;
  onWeekChange?: (nextWeek: number) => void;
  maxWeek?: number;
  lockedIds?: Set<string>;
  fillHeight?: boolean;
}

interface PositionedBlock {
  entry: TimetableEntry;
  startClass: number;
  endClass: number;
  span: number;
  nonCurrentWeek: boolean;
  hasConflict: boolean;
  conflictGroup: TimetableEntry[];
  lane: number;
  laneCount: number;
}

function layoutDayBlocks(
  currentWeekList: TimetableEntry[],
  nonCurrentWeekList: TimetableEntry[],
  showNonCurrentWeek: boolean,
  collapseHeavyOverlapsOnMobile = false,
): PositionedBlock[] {
  const blocks: PositionedBlock[] = [];
  const sorted = [...currentWeekList].sort(
    (a, b) =>
      a.startClass - b.startClass ||
      b.endClass - b.startClass - (a.endClass - a.startClass) ||
      b.priority - a.priority,
  );

  const visited = new Set<number>();
  for (let i = 0; i < sorted.length; i++) {
    if (visited.has(i)) continue;
    const component: number[] = [];
    const queue = [i];
    visited.add(i);
    while (queue.length > 0) {
      const idx = queue.shift()!;
      component.push(idx);
      const a = sorted[idx];
      for (let j = 0; j < sorted.length; j++) {
        if (visited.has(j)) continue;
        const b = sorted[j];
        if (a.startClass <= b.endClass && b.startClass <= a.endClass) {
          visited.add(j);
          queue.push(j);
        }
      }
    }

    const items = component
      .map((idx) => sorted[idx])
      .sort((a, b) => a.startClass - b.startClass || b.priority - a.priority);

    const laneEnds: number[] = [];
    const assigned = items.map((entry) => {
      let lane = laneEnds.findIndex((end) => end < entry.startClass);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(entry.endClass);
      } else {
        laneEnds[lane] = entry.endClass;
      }
      return { entry, lane };
    });

    const laneCount = Math.max(1, laneEnds.length);
    const hasConflict = items.length > 1;
    if (collapseHeavyOverlapsOnMobile && laneCount >= 3) {
      const sortedByPriority = [...items].sort((a, b) => b.priority - a.priority || a.startClass - b.startClass);
      const primary = sortedByPriority[0];
      const minStart = Math.min(...items.map((x) => x.startClass));
      const maxEnd = Math.max(...items.map((x) => x.endClass));
      blocks.push({
        entry: primary,
        startClass: minStart,
        endClass: maxEnd,
        span: maxEnd - minStart + 1,
        nonCurrentWeek: false,
        hasConflict: true,
        conflictGroup: sortedByPriority,
        lane: 0,
        laneCount: 1,
      });
      continue;
    }

    for (const { entry, lane } of assigned) {
      const overlapping = hasConflict
        ? [
            entry,
            ...items.filter(
              (other) => other.id !== entry.id && other.startClass <= entry.endClass && entry.startClass <= other.endClass,
            ),
          ]
        : [entry];
      blocks.push({
        entry,
        startClass: entry.startClass,
        endClass: entry.endClass,
        span: entry.endClass - entry.startClass + 1,
        nonCurrentWeek: false,
        hasConflict: overlapping.length > 1,
        conflictGroup: overlapping,
        lane,
        laneCount,
      });
    }
  }

  if (showNonCurrentWeek) {
    const occupied = new Array<boolean>(11).fill(false);
    for (const b of blocks) {
      for (let p = b.startClass; p <= b.endClass; p++) occupied[p - 1] = true;
    }
    const sortedNonCurr = [...nonCurrentWeekList].sort((a, b) => b.priority - a.priority);
    for (const s of sortedNonCurr) {
      let overlap = false;
      for (let p = s.startClass; p <= s.endClass; p++) {
        if (occupied[p - 1]) {
          overlap = true;
          break;
        }
      }
      if (overlap) continue;
      blocks.push({
        entry: s,
        startClass: s.startClass,
        endClass: s.endClass,
        span: s.endClass - s.startClass + 1,
        nonCurrentWeek: true,
        hasConflict: false,
        conflictGroup: [s],
        lane: 0,
        laneCount: 1,
      });
      for (let p = s.startClass; p <= s.endClass; p++) occupied[p - 1] = true;
    }
  }

  return blocks;
}

interface WeekPaneProps {
  weekNum: number;
  semesterStartDate: string;
  entriesByDay: Record<number, TimetableEntry[]>;
  previewEntriesByDay?: Record<number, TimetableEntry[]>;
  previewBaseEntriesByDay?: Record<number, TimetableEntry[]>;
  colorScheme: CourseColorScheme;
  isDark: boolean;
  showNonCurrentWeek: boolean;
  compact: boolean;
  isMobile: boolean;
  isDesktop: boolean;
  rowHeight: number;
  fillHeight?: boolean;
  todayStr: string;
  onOpenDetails: (schedules: TimetableEntry[]) => void;
}

const WeekPane = memo(function WeekPane({
  weekNum,
  semesterStartDate,
  entriesByDay,
  previewEntriesByDay,
  previewBaseEntriesByDay,
  colorScheme,
  isDark,
  showNonCurrentWeek,
  compact,
  isMobile,
  isDesktop,
  rowHeight,
  fillHeight = false,
  todayStr,
  onOpenDetails,
}: WeekPaneProps) {
  const totalGridHeight = rowHeight * 11;
  const paletteColors = coursePalettes[colorScheme].colors;
  const firstDate = useMemo(() => getFirstDateOfWeek(semesterStartDate, weekNum), [semesterStartDate, weekNum]);
  const monthLabel = firstDate.getMonth() + 1;

  const headerDays = useMemo(() => {
    return Array.from({ length: 7 }, (_, i) => {
      const d = dayjs(firstDate).add(i, 'day');
      return {
        key: d.format('YYYY-MM-DD'),
        day: DAYS[i],
        date: d.date(),
        isToday: d.format('YYYY-MM-DD') === todayStr,
        isWeekend: i >= 5,
      };
    });
  }, [firstDate, todayStr]);

  const blocksByDay = useMemo(() => {
    const result: Record<number, PositionedBlock[]> = {};
    for (let dayIdx = 0; dayIdx < 7; dayIdx++) {
      const list = entriesByDay[dayIdx] ?? [];
      const currentWeekList = list.filter((s) => isCourseScheduledInWeek(s, weekNum));
      const nonCurrentWeekList = list.filter(
        (s) =>
          s.type === CourseType.COURSE &&
          !isCourseScheduledInWeek(s, weekNum) &&
          s.weekSegments.some((seg) => !seg.isAdjusted),
      );
      result[dayIdx] = layoutDayBlocks(currentWeekList, nonCurrentWeekList, showNonCurrentWeek, isMobile);
    }
    return result;
  }, [entriesByDay, showNonCurrentWeek, weekNum, isMobile]);

  const previewBlocksByDay = useMemo(() => {
    const out: Record<number, { entry: TimetableEntry; conflicts: boolean; inCurrentWeek: boolean }[]> = {};
    if (!previewEntriesByDay) return out;
    const baseSource = previewBaseEntriesByDay ?? entriesByDay;

    for (let dayIdx = 0; dayIdx < 7; dayIdx++) {
      const pList = previewEntriesByDay[dayIdx] ?? [];
      const activeCurrentList = (baseSource[dayIdx] ?? []).filter(
        (s) => isCourseScheduledInWeek(s, weekNum) && s.sourceId !== pList[0]?.sourceId,
      );

      const inWeekPreviews = pList.filter((entry) => isCourseScheduledInWeek(entry, weekNum));
      const nonWeekPreviews = showNonCurrentWeek
        ? pList.filter((entry) => !isCourseScheduledInWeek(entry, weekNum))
        : [];

      const placed: { entry: TimetableEntry; conflicts: boolean; inCurrentWeek: boolean }[] = [];
      for (const entry of inWeekPreviews) {
        const conflicts = activeCurrentList.some(
          (a) => a.sourceId !== entry.sourceId && a.startClass <= entry.endClass && a.endClass >= entry.startClass,
        );
        placed.push({ entry, conflicts, inCurrentWeek: true });
      }
      for (const entry of nonWeekPreviews) {
        const hitsCurrent = activeCurrentList.some(
          (a) => a.startClass <= entry.endClass && a.endClass >= entry.startClass,
        );
        const hitsPreview = placed.some(
          (p) => p.entry.startClass <= entry.endClass && p.entry.endClass >= entry.startClass,
        );
        if (hitsCurrent || hitsPreview) continue;
        placed.push({ entry, conflicts: false, inCurrentWeek: false });
      }
      out[dayIdx] = placed;
    }
    return out;
  }, [previewEntriesByDay, previewBaseEntriesByDay, entriesByDay, weekNum, showNonCurrentWeek]);

  return (
    <div className={cn('w-1/3 shrink-0', fillHeight && 'lg:flex lg:h-full lg:flex-col')}>
      {/* Header row */}
      <div
        data-timetable-header
        className="grid shrink-0 grid-cols-[32px_repeat(7,minmax(0,1fr))] border-b bg-card/90 px-1.5 backdrop-blur-sm sm:grid-cols-[44px_repeat(7,minmax(0,1fr))] sm:px-2"
      >
        <div className="flex flex-col items-center justify-center py-2 text-center leading-tight sm:py-2.5">
          <span className="text-xs font-semibold tabular-nums text-foreground sm:text-sm">{monthLabel}</span>
          <span className="text-[9px] text-text-secondary sm:text-[10px]">月</span>
        </div>

        {headerDays.map((d) => (
          <div key={d.key} className="flex flex-col items-center justify-center gap-0.5 py-1.5 sm:py-2">
            <span
              className={cn(
                'text-[10px] font-medium sm:text-[11px]',
                d.isToday ? 'text-primary' : d.isWeekend ? 'text-muted-foreground' : 'text-foreground/80',
              )}
            >
              {d.day}
            </span>
            <span
              className={cn(
                'text-xs font-semibold tabular-nums leading-5 sm:text-sm sm:leading-6',
                d.isToday ? 'text-primary' : 'text-foreground',
              )}
            >
              {d.date}
            </span>
            <div
              className={cn(
                'h-[2.5px] w-5 rounded-full sm:h-[3px] sm:w-7',
                d.isToday ? 'bg-primary' : 'bg-transparent',
              )}
            />
          </div>
        ))}
      </div>

      {/* Main grid with subtle inner padding from the card border */}
      <div
        data-timetable-body
        className={cn('px-1.5 pb-2 pt-1.5 sm:px-2 sm:pb-2.5 sm:pt-2', fillHeight && 'lg:flex lg:min-h-0 lg:flex-1 lg:flex-col')}
      >
        <div
          className="relative grid grid-cols-[32px_repeat(7,minmax(0,1fr))] sm:grid-cols-[44px_repeat(7,minmax(0,1fr))] lg:min-h-0 lg:flex-1"
          style={fillHeight && isDesktop ? undefined : { height: totalGridHeight }}
        >
          {/* Left Time Column */}
          <div className="flex flex-col">
            {CLASS_SCHEDULES.map(([start, end], idx) => (
              <div
                key={idx}
                style={{ height: rowHeight }}
                className="flex flex-col items-center justify-center px-0 text-center tabular-nums sm:px-0.5"
              >
                <span className="text-[10px] font-bold leading-tight text-text-primary sm:text-[11px]">
                  {idx + 1}
                </span>
                <span className="text-[7.5px] leading-tight tracking-tighter text-text-secondary sm:text-[9px]">
                  {start}
                </span>
                <span className="text-[7.5px] leading-tight tracking-tighter text-text-secondary sm:text-[9px]">
                  {end}
                </span>
              </div>
            ))}
          </div>

        {/* 7 Day Columns */}
        {Array.from({ length: 7 }, (_, dayIdx) => {
          const blocks = blocksByDay[dayIdx] ?? [];
          const previews = previewBlocksByDay[dayIdx] ?? [];
          const isTodayCol = headerDays[dayIdx]?.isToday;

          return (
            <div key={dayIdx} className={cn('relative min-w-0', isTodayCol && 'bg-primary/[0.025]')}>
              {blocks.map((block) => {
                const primary = block.entry;
                const baseColor =
                  primary.type === CourseType.COURSE
                    ? paletteColors[primary.colorIndex]
                    : primary.customColor || paletteColors[0];
                const bgColor = getCourseDisplayColor(block.nonCurrentWeek ? '#DEDEDE' : baseColor, isDark, {
                  compensate: !block.nonCurrentWeek,
                });
                const textColor = block.nonCurrentWeek
                  ? isDark
                    ? 'rgba(255,255,255,0.35)'
                    : 'rgba(0,0,0,0.35)'
                  : isDark
                    ? 'rgba(255,255,255,0.92)'
                    : '#FFFFFF';
                const isAdjusted = primary.weekSegments.some(
                  (seg) => seg.isAdjusted && isWeekInSegment(seg, weekNum),
                );
                const widthPct = 100 / block.laneCount;
                const leftPct = block.lane * widthPct;

                return (
                  <button
                    key={primary.id}
                    type="button"
                    onClick={() => onOpenDetails(block.conflictGroup)}
                    style={{
                      top: (block.startClass - 1) * rowHeight + 1.5,
                      height: block.span * rowHeight - 3,
                      left: `calc(${leftPct}% + 1.5px)`,
                      width: `calc(${widthPct}% - 3px)`,
                      backgroundColor: bgColor,
                      color: textColor,
                    }}
                    className={cn(
                      'group absolute z-10 flex flex-col items-center justify-center overflow-hidden rounded-md px-[2px] py-0.5 text-center shadow-sm transition-[transform,box-shadow] hover:z-20 hover:scale-[1.02] focus:outline-none focus:ring-2 focus:ring-primary sm:rounded-lg sm:px-1 sm:py-1',
                      block.hasConflict
                        ? 'ring-1 ring-destructive sm:ring-2'
                        : 'hover:ring-2 hover:ring-primary',
                    )}
                  >
                    <span
                      className={cn(
                        'w-full break-all font-semibold leading-[1.15] sm:break-words sm:leading-tight',
                        block.laneCount > 1
                          ? 'text-[8.5px] sm:text-[10px]'
                          : compact
                            ? 'text-[9px] sm:text-[10.5px]'
                            : 'text-[9.5px] sm:text-[11.5px]',
                        block.span <= 1 ? 'line-clamp-2' : 'line-clamp-3',
                      )}
                    >
                      {isAdjusted ? '[调课] ' : ''}
                      {primary.name}
                    </span>
                    {primary.location && (
                      <span
                        className={cn(
                          'mt-0.5 w-full break-all leading-[1.1] opacity-90 sm:mt-1 sm:break-words sm:leading-tight',
                          block.laneCount > 1
                            ? 'text-[7.5px] line-clamp-2 sm:text-[9px]'
                            : 'text-[8px] line-clamp-2 sm:text-[9.5px]',
                        )}
                      >
                        {primary.location}
                      </span>
                    )}
                    {block.hasConflict && block.lane === block.laneCount - 1 && (
                      <span
                        title="时间冲突"
                        className="absolute right-0.5 top-0.5 flex h-3.5 items-center justify-center rounded bg-white/95 px-0.5 text-[8px] font-bold text-destructive shadow-sm sm:h-3.5 sm:px-1"
                      >
                        {block.conflictGroup.length > 2 && block.laneCount === 1 ? (
                          `+${block.conflictGroup.length - 1}`
                        ) : (
                          <AlertTriangle className="h-2 w-2 sm:h-2.5 sm:w-2.5" />
                        )}
                      </span>
                    )}
                  </button>
                );
              })}

              {previews.map(({ entry, conflicts, inCurrentWeek }) => (
                <div
                  key={entry.id}
                  style={{
                    top: (entry.startClass - 1) * rowHeight + 1.5,
                    height: (entry.endClass - entry.startClass + 1) * rowHeight - 3,
                  }}
                  className={cn(
                    'pointer-events-none absolute inset-x-[1.5px] z-30 flex flex-col items-center justify-center overflow-hidden rounded-md border-2 border-dashed px-[2px] py-0.5 text-center transition-colors sm:rounded-lg sm:px-1 sm:py-1',
                    conflicts
                      ? 'conflict-stripes border-destructive bg-card/95 text-destructive shadow-sm'
                      : inCurrentWeek
                        ? 'preview-stripes border-primary bg-card/95 text-primary shadow-sm'
                        : 'border-border bg-muted/80 text-muted-foreground',
                  )}
                >
                  <span className="line-clamp-2 break-all text-[9px] font-semibold leading-tight sm:break-words sm:text-[10.5px]">
                    {conflicts ? '[冲突] ' : ''}
                    {entry.name}
                  </span>
                  {entry.location && (
                    <span className="mt-0.5 line-clamp-1 break-all text-[8px] leading-tight opacity-85 sm:break-words sm:text-[9.5px]">
                      {entry.location}
                    </span>
                  )}
                </div>
              ))}
            </div>
          );
        })}
        </div>
      </div>
    </div>
  );
});

const CourseTimetableComponent: React.FC<CourseTimetableProps> = ({
  week,
  semesterStartDate,
  entriesByDay,
  previewEntriesByDay,
  previewBaseEntriesByDay,
  colorScheme,
  isDark,
  showNonCurrentWeek,
  compact = false,
  onSetPriority,
  onRemoveFromPlan,
  onWeekChange,
  maxWeek = 20,
  lockedIds,
  fillHeight = false,
}) => {
  const [dialogSchedules, setDialogSchedules] = useState<TimetableEntry[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 639px)').matches : false,
  );
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 1024px)').matches : false,
  );
  const [desktopRowHeight, setDesktopRowHeight] = useState<number>(compact ? 48 : 58);

  // Real 3-pane horizontal pager (prev | current | next), matching 福uu's native swipe feel
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragPx, setDragPx] = useState(0);
  const [animatingTo, setAnimatingTo] = useState<-1 | 0 | 1 | null>(null);
  const isDraggingRef = useRef(false);
  const touchRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    axis: 'none' | 'x' | 'y';
    moved: boolean;
  }>({ startX: 0, startY: 0, startTime: 0, axis: 'none', moved: false });
  const pendingTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Dynamically fit all 11 periods exactly into the available desktop card height (zero vertical scroll!)
  useEffect(() => {
    if (!fillHeight || !isDesktop || !containerRef.current) return;
    const el = containerRef.current;
    const measure = () => {
      const bodyEl = el.querySelector<HTMLElement>('[data-timetable-body]');
      if (!bodyEl) return;
      const styles = window.getComputedStyle(bodyEl);
      const padV = parseFloat(styles.paddingTop || '0') + parseFloat(styles.paddingBottom || '0');
      const available = bodyEl.clientHeight - padV;
      if (available > 220) {
        setDesktopRowHeight(available / 11);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fillHeight, isDesktop]);

  useEffect(() => {
    return () => {
      if (pendingTimerRef.current !== null) window.clearTimeout(pendingTimerRef.current);
    };
  }, []);

  const rowHeight = fillHeight && isDesktop ? desktopRowHeight : compact ? 48 : 58;
  const todayStr = dayjs().format('YYYY-MM-DD');

  const commitSlide = useCallback(
    (dir: -1 | 0 | 1) => {
      setAnimatingTo(dir);
      setDragPx(0);
      if (pendingTimerRef.current !== null) window.clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = window.setTimeout(() => {
        if (dir === 1 && onWeekChange && week < maxWeek) onWeekChange(week + 1);
        else if (dir === -1 && onWeekChange && week > 1) onWeekChange(week - 1);
        setAnimatingTo(null);
        pendingTimerRef.current = null;
      }, 220);
    },
    [onWeekChange, week, maxWeek],
  );

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!onWeekChange || animatingTo !== null || e.touches.length !== 1) return;
    const t = e.touches[0];
    touchRef.current = {
      startX: t.clientX,
      startY: t.clientY,
      startTime: Date.now(),
      axis: 'none',
      moved: false,
    };
    isDraggingRef.current = false;
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!onWeekChange || animatingTo !== null || e.touches.length !== 1) return;
    const state = touchRef.current;
    if (state.axis === 'y') return;

    const t = e.touches[0];
    const dx = t.clientX - state.startX;
    const dy = t.clientY - state.startY;

    if (state.axis === 'none') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      state.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (state.axis === 'y') return;
      isDraggingRef.current = true;
    }

    state.moved = true;
    const atStartEdge = week <= 1 && dx > 0;
    const atEndEdge = week >= maxWeek && dx < 0;
    const width = containerRef.current?.clientWidth || 360;
    const raw = atStartEdge || atEndEdge ? dx * 0.22 : dx;
    setDragPx(Math.max(-width, Math.min(width, raw)));
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const state = touchRef.current;
    if (!onWeekChange || state.axis !== 'x') {
      isDraggingRef.current = false;
      setDragPx(0);
      return;
    }

    const touch = e.changedTouches[0];
    const dx = touch ? touch.clientX - state.startX : 0;
    const dt = Math.max(1, Date.now() - state.startTime);
    const velocity = dx / dt;
    const width = containerRef.current?.clientWidth || 360;
    const threshold = Math.min(80, width * 0.2);

    isDraggingRef.current = false;
    state.axis = 'none';

    if ((dx < -threshold || (velocity < -0.35 && dx < -24)) && week < maxWeek) {
      commitSlide(1);
    } else if ((dx > threshold || (velocity > 0.35 && dx > 24)) && week > 1) {
      commitSlide(-1);
    } else {
      commitSlide(0);
    }
  };

  const handleTouchCancel = () => {
    isDraggingRef.current = false;
    touchRef.current.axis = 'none';
    touchRef.current.moved = false;
    setDragPx(0);
    setAnimatingTo(null);
  };

  const handleOpenDetails = useCallback((schedules: TimetableEntry[]) => {
    if (touchRef.current.moved) {
      touchRef.current.moved = false;
      return;
    }
    setDialogSchedules(schedules);
    setDialogOpen(true);
  }, []);

  // Track transform: center pane is -33.333333%
  let trackTransform = 'translate3d(-33.333333%, 0, 0)';
  if (animatingTo === 1) trackTransform = 'translate3d(-66.666667%, 0, 0)';
  else if (animatingTo === -1) trackTransform = 'translate3d(0%, 0, 0)';
  else if (dragPx !== 0) trackTransform = `translate3d(calc(-33.333333% + ${dragPx}px), 0, 0)`;

  const showSidePanes = isMobile || dragPx !== 0 || animatingTo !== null;
  const prevWeek = Math.max(1, week - 1);
  const nextWeek = Math.min(maxWeek, week + 1);

  return (
    <div
      ref={containerRef}
      className={cn(
        'w-full overflow-hidden rounded-2xl border bg-card shadow-sm touch-pan-y select-none sm:select-auto',
        fillHeight && 'lg:min-h-0 lg:flex-1',
      )}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
    >
      <div
        className={cn('flex w-[300%] will-change-transform', fillHeight && 'lg:h-full')}
        style={{
          transform: trackTransform,
          transition:
            animatingTo !== null ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)' : 'none',
        }}
      >
        {/* Left pane (previous week) */}
        {showSidePanes && week > 1 ? (
          <WeekPane
            weekNum={prevWeek}
            semesterStartDate={semesterStartDate}
            entriesByDay={entriesByDay}
            colorScheme={colorScheme}
            isDark={isDark}
            showNonCurrentWeek={showNonCurrentWeek}
            compact={compact}
            isMobile={isMobile}
            isDesktop={isDesktop}
            rowHeight={rowHeight}
            fillHeight={fillHeight}
            todayStr={todayStr}
            onOpenDetails={handleOpenDetails}
          />
        ) : (
          <div className="w-1/3 shrink-0" />
        )}

        {/* Center pane (current week) */}
        <WeekPane
          weekNum={week}
          semesterStartDate={semesterStartDate}
          entriesByDay={entriesByDay}
          previewEntriesByDay={previewEntriesByDay}
          previewBaseEntriesByDay={previewBaseEntriesByDay}
          colorScheme={colorScheme}
          isDark={isDark}
          showNonCurrentWeek={showNonCurrentWeek}
          compact={compact}
          isMobile={isMobile}
          isDesktop={isDesktop}
          rowHeight={rowHeight}
          fillHeight={fillHeight}
          todayStr={todayStr}
          onOpenDetails={handleOpenDetails}
        />

        {/* Right pane (next week) */}
        {showSidePanes && week < maxWeek ? (
          <WeekPane
            weekNum={nextWeek}
            semesterStartDate={semesterStartDate}
            entriesByDay={entriesByDay}
            colorScheme={colorScheme}
            isDark={isDark}
            showNonCurrentWeek={showNonCurrentWeek}
            compact={compact}
            isMobile={isMobile}
            isDesktop={isDesktop}
            rowHeight={rowHeight}
            fillHeight={fillHeight}
            todayStr={todayStr}
            onOpenDetails={handleOpenDetails}
          />
        ) : (
          <div className="w-1/3 shrink-0" />
        )}
      </div>

      <ScheduleDetailDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        schedules={dialogSchedules}
        onSetPriority={onSetPriority}
        onRemoveFromPlan={onRemoveFromPlan}
        lockedIds={lockedIds}
      />
    </div>
  );
};

export const CourseTimetable = memo(CourseTimetableComponent);
