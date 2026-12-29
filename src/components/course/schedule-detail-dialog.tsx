import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Trash2, ArrowUpToLine } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { DAYS } from '@/lib/constants';
import type { TimetableEntry } from '@/types/course';

interface ScheduleDetailDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  schedules: TimetableEntry[];
  onSetPriority?: (sourceId: string) => void;
  onRemoveFromPlan?: (offeringId: string) => void;
  lockedIds?: Set<string>;
}

export function ScheduleDetailDialog({
  open,
  onOpenChange,
  schedules,
  onSetPriority,
  onRemoveFromPlan,
  lockedIds,
}: ScheduleDetailDialogProps) {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    setIndex(0);
  }, [schedules, open]);

  if (schedules.length === 0) return null;
  const safeIndex = Math.min(index, schedules.length - 1);
  const schedule = schedules[safeIndex];

  const metaParts = [schedule.courseType, schedule.credits > 0 ? `${schedule.credits} 学分` : ''].filter(Boolean);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[400px] gap-4 p-6">
        <DialogHeader className="pr-6">
          <DialogTitle className="text-base text-foreground">{schedule.name}</DialogTitle>
          {metaParts.length > 0 && (
            <p className="text-xs text-muted-foreground tabular-nums">{metaParts.join('  ')}</p>
          )}
        </DialogHeader>

        <dl className="divide-y rounded-xl border bg-muted/25 text-xs">
          {schedule.location && (
            <div className="flex gap-3 px-3.5 py-2.5">
              <dt className="w-12 shrink-0 text-muted-foreground">教室</dt>
              <dd className="font-medium text-foreground">{schedule.location}</dd>
            </div>
          )}
          {schedule.teacher && (
            <div className="flex gap-3 px-3.5 py-2.5">
              <dt className="w-12 shrink-0 text-muted-foreground">教师</dt>
              <dd className="break-words text-foreground">{schedule.teacher}</dd>
            </div>
          )}
          <div className="flex gap-3 px-3.5 py-2.5">
            <dt className="w-12 shrink-0 text-muted-foreground">节数</dt>
            <dd className="tabular-nums text-foreground">
              周{DAYS[schedule.weekday - 1]} 第 {schedule.startClass}-{schedule.endClass} 节
            </dd>
          </div>
          <div className="flex gap-3 px-3.5 py-2.5">
            <dt className="w-12 shrink-0 text-muted-foreground">周数</dt>
            <dd className="tabular-nums text-foreground">{schedule.weekDisplay}</dd>
          </div>
          {(schedule.status || schedule.points) && (
            <div className="flex gap-3 px-3.5 py-2.5">
              <dt className="w-12 shrink-0 text-muted-foreground">状态</dt>
              <dd className="flex items-center gap-2 tabular-nums">
                {schedule.status && (
                  <span
                    className={
                      schedule.status.includes('中选')
                        ? 'font-medium text-emerald-600 dark:text-emerald-400'
                        : schedule.status.includes('预选')
                          ? 'font-medium text-primary'
                          : 'text-foreground'
                    }
                  >
                    {schedule.status}
                  </span>
                )}
                {schedule.points && <span className="text-foreground">{schedule.points} 分</span>}
              </dd>
            </div>
          )}
          {schedule.limit !== undefined && schedule.limit !== null && schedule.limit > 0 && (
            <div className="flex gap-3 px-3.5 py-2.5">
              <dt className="w-12 shrink-0 text-muted-foreground">限选</dt>
              <dd className="tabular-nums text-foreground">{schedule.limit} 人</dd>
            </div>
          )}
          {schedule.remark && (
            <div className="flex gap-3 px-3.5 py-2.5">
              <dt className="w-12 shrink-0 text-muted-foreground">备注</dt>
              <dd className="leading-relaxed text-foreground/85">{schedule.remark}</dd>
            </div>
          )}
        </dl>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {schedules.length > 1 && (
              <div className="inline-flex h-7 items-center divide-x overflow-hidden rounded-md border">
                <button
                  type="button"
                  onClick={() => setIndex((prev) => (prev === 0 ? schedules.length - 1 : prev - 1))}
                  className="flex h-full w-7 items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground"
                  aria-label="上一门"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-2 text-[11px] tabular-nums text-muted-foreground">
                  {safeIndex + 1} / {schedules.length}
                </span>
                <button
                  type="button"
                  onClick={() => setIndex((prev) => (prev === schedules.length - 1 ? 0 : prev + 1))}
                  className="flex h-full w-7 items-center justify-center text-muted-foreground hover:bg-accent hover:text-foreground"
                  aria-label="下一门"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {schedules.length > 1 && safeIndex > 0 && onSetPriority && (
              <Button
                variant="secondary"
                size="xs"
                onClick={() => {
                  onSetPriority(schedule.sourceId);
                  onOpenChange(false);
                }}
              >
                <ArrowUpToLine className="h-3.5 w-3.5" /> 优先显示
              </Button>
            )}
            {schedule.isFromPlan && onRemoveFromPlan && !lockedIds?.has(schedule.sourceId) && (
              <Button
                variant="ghost"
                size="xs"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={() => {
                  onRemoveFromPlan(schedule.sourceId);
                  onOpenChange(false);
                }}
              >
                <Trash2 className="h-3.5 w-3.5" /> 移出
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
