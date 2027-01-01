// Ported & extended from fzuhelper-app/lib/course-schedule.ts
import { EXAM_COLOR } from './constants';
import { COURSE_COLOR_COUNT } from './palettes';
import {
  CourseType,
  type ConflictDetail,
  type EnrolledCourse,
  type ScheduleRule,
  type SelectionOffering,
  type TimetableEntry,
  type WeekSegment,
} from '@/types/course';

type WeekPattern = Pick<WeekSegment, 'single' | 'double'>;
type DisplayWeekSegment = Pick<WeekSegment, 'startWeek' | 'endWeek'> & WeekPattern;

interface WeekDisplayGroup extends WeekPattern {
  ranges: string[];
}

const haveSameWeekPattern = (left: WeekPattern, right: WeekPattern) =>
  left.single === right.single && left.double === right.double;

const appendDisplaySegment = (segments: DisplayWeekSegment[], segment: DisplayWeekSegment) => {
  const last = segments[segments.length - 1];
  if (last && haveSameWeekPattern(last, segment) && segment.startWeek <= last.endWeek + 1) {
    last.endWeek = Math.max(last.endWeek, segment.endWeek);
    return;
  }
  segments.push({ ...segment });
};

const normalizeWeekSegmentsForDisplay = (weekSegments: WeekSegment[]): DisplayWeekSegment[] => {
  const valid = weekSegments.filter((s) => s.startWeek <= s.endWeek && (s.single || s.double));
  const boundaries = Array.from(new Set(valid.flatMap((s) => [s.startWeek, s.endWeek + 1]))).sort((a, b) => a - b);
  const normalized: DisplayWeekSegment[] = [];

  for (let i = 0; i < boundaries.length - 1; i++) {
    const startWeek = boundaries[i];
    const endWeek = boundaries[i + 1] - 1;
    const covering = valid.filter((s) => s.startWeek <= startWeek && s.endWeek >= endWeek);
    if (covering.length === 0) continue;
    appendDisplaySegment(normalized, {
      startWeek,
      endWeek,
      single: covering.some((s) => s.single),
      double: covering.some((s) => s.double),
    });
  }
  return normalized;
};

const formatWeekRange = ({ startWeek, endWeek }: DisplayWeekSegment) =>
  startWeek === endWeek ? `${startWeek}` : `${startWeek}-${endWeek}`;

const formatWeekPattern = ({ single, double }: WeekPattern) => {
  if (single === double) return '';
  return `[${single ? '单' : '双'}]`;
};

export const formatWeekDisplay = (weekSegments: WeekSegment[]): string => {
  const groups: WeekDisplayGroup[] = [];
  for (const segment of normalizeWeekSegmentsForDisplay(weekSegments)) {
    const last = groups[groups.length - 1];
    if (last && haveSameWeekPattern(last, segment)) {
      last.ranges.push(formatWeekRange(segment));
    } else {
      groups.push({ ranges: [formatWeekRange(segment)], single: segment.single, double: segment.double });
    }
  }
  return groups.map((g) => `${g.ranges.join(', ')}周${formatWeekPattern(g)}`).join('；');
};

export const formatSingleRule = (rule: ScheduleRule): string => {
  const wk = rule.startWeek === rule.endWeek ? `${rule.startWeek}` : `${rule.startWeek}-${rule.endWeek}`;
  const parity = rule.single && rule.double ? '' : rule.single ? '(单)' : '(双)';
  return `${wk}周 周${['一', '二', '三', '四', '五', '六', '日'][rule.weekday - 1]} ${rule.startClass}-${rule.endClass}节${parity}`;
};

export const MERGED_ENGLISH_TOPIC_TYPE = '通识必修-英语专题';

export const isMergedCourseType = (courseType?: string): boolean => {
  const normalized = (courseType || '').replace(/\s+/g, '').replace(/[－–—]/g, '-');
  return normalized === MERGED_ENGLISH_TOPIC_TYPE;
};

export const getCourseGroupKey = (
  offering: Pick<SelectionOffering, 'courseCode' | 'name' | 'courseType'>,
): string => {
  if (isMergedCourseType(offering.courseType)) {
    return `type:${MERGED_ENGLISH_TOPIC_TYPE}`;
  }
  return offering.courseCode?.trim() || offering.name;
};

// Single-section required courses (excluding topic-choice groups like 通识必修-英语专题) are locked as mandatory
export const getLockedRequiredOfferingIds = (offerings: SelectionOffering[]): Set<string> => {
  const byGroup = new Map<string, SelectionOffering[]>();
  for (const off of offerings) {
    const key = getCourseGroupKey(off);
    const list = byGroup.get(key);
    if (list) list.push(off);
    else byGroup.set(key, [off]);
  }
  const locked = new Set<string>();
  for (const list of byGroup.values()) {
    if (list.length === 1) {
      const only = list[0];
      if (only.courseType.includes('必修') && !only.courseType.includes('专题')) {
        locked.add(only.id);
      }
    }
  }
  return locked;
};

export const isWeekInSegment = (segment: DisplayWeekSegment, week: number): boolean => {
  if (week < segment.startWeek || week > segment.endWeek) return false;
  return week % 2 === 1 ? segment.single : segment.double;
};

export const isCourseScheduledInWeek = (course: TimetableEntry, week: number): boolean =>
  course.weekSegments.some((segment) => isWeekInSegment(segment, week));

// Stable deterministic color index per course name so colors don't shuffle when toggling courses
export function stableCourseColorIndex(name: string): number {
  let hash = 2166136261;
  for (let i = 0; i < name.length; i++) {
    hash ^= name.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % COURSE_COLOR_COUNT;
}

// Re-map active course names cleanly across the 25-color palette with minimal collisions
export function buildColorMapForNames(names: string[]): Map<string, number> {
  const unique = Array.from(new Set(names)).sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const map = new Map<string, number>();
  const used = new Set<number>();

  for (const name of unique) {
    let idx = stableCourseColorIndex(name);
    let attempts = 0;
    while (used.has(idx) && attempts < COURSE_COLOR_COUNT) {
      idx = (idx + 7) % COURSE_COLOR_COUNT;
      attempts++;
    }
    used.add(idx);
    map.set(name, idx);
    if (used.size === COURSE_COLOR_COUNT) used.clear();
  }
  return map;
}

export function mergeEntries(entries: TimetableEntry[]): TimetableEntry[] {
  const map = new Map<string, { base: TimetableEntry; weekSegments: WeekSegment[] }>();

  for (const entry of entries) {
    const key = JSON.stringify([
      entry.type,
      entry.sourceId,
      entry.weekday,
      entry.name,
      entry.startClass,
      entry.endClass,
      entry.location,
    ]);
    const seg: WeekSegment = {
      startWeek: entry.startWeek,
      endWeek: entry.endWeek,
      isAdjusted: entry.adjust,
      single: entry.single,
      double: entry.double,
    };
    const existing = map.get(key);
    if (existing) {
      existing.weekSegments.push(seg);
    } else {
      map.set(key, { base: entry, weekSegments: [seg] });
    }
  }

  return Array.from(map.values()).map(({ base, weekSegments }) => {
    const sorted = [...weekSegments].sort((a, b) => a.startWeek - b.startWeek || a.endWeek - b.endWeek);
    return {
      ...base,
      weekSegments: sorted,
      weekDisplay: formatWeekDisplay(sorted),
    };
  });
}

export function offeringsToEntries(
  offerings: SelectionOffering[],
  colorMap: Map<string, number>,
  priorityMap: Record<string, number> = {},
  asPreview = false,
): Record<number, TimetableEntry[]> {
  const raw: TimetableEntry[] = [];
  for (const off of offerings) {
    const colorIndex = colorMap.get(off.name) ?? stableCourseColorIndex(off.name);
    off.scheduleRules.forEach((rule, idx) => {
      raw.push({
        id: `${asPreview ? 'preview' : 'plan'}-${off.id}-${idx}`,
        sourceId: off.id,
        name: off.name,
        teacher: off.teacher,
        location: rule.location,
        credits: off.credits,
        courseType: off.courseType,
        remark: off.remark,
        syllabus: off.syllabus,
        lessonplan: off.lessonplan,
        offeringCode: off.offeringCode,
        status: off.status,
        points: off.points,
        limit: off.limit,
        startClass: rule.startClass,
        endClass: Math.min(11, rule.endClass),
        startWeek: rule.startWeek,
        endWeek: rule.endWeek,
        weekday: rule.weekday,
        single: rule.single,
        double: rule.double,
        adjust: rule.adjust,
        type: asPreview ? CourseType.PREVIEW : CourseType.COURSE,
        colorIndex,
        priority: priorityMap[off.id] ?? 1,
        weekSegments: [
          {
            startWeek: rule.startWeek,
            endWeek: rule.endWeek,
            isAdjusted: rule.adjust,
            single: rule.single,
            double: rule.double,
          },
        ],
        weekDisplay: '',
        isFromPlan: true,
      });
    });
  }

  const merged = mergeEntries(raw);
  const byDay: Record<number, TimetableEntry[]> = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
  for (const entry of merged) {
    const dayIdx = entry.weekday - 1;
    if (dayIdx >= 0 && dayIdx <= 6) byDay[dayIdx].push(entry);
  }
  return byDay;
}

export function enrolledToEntries(
  courses: EnrolledCourse[],
  colorMap: Map<string, number>,
  priorityMap: Record<string, number> = {},
  includeExams = false,
  semesterStartDate?: string,
): Record<number, TimetableEntry[]> {
  const raw: TimetableEntry[] = [];
  for (const c of courses) {
    const colorIndex = colorMap.get(c.name) ?? stableCourseColorIndex(c.name);
    c.scheduleRules.forEach((rule, idx) => {
      raw.push({
        id: `enrolled-${c.id}-${idx}`,
        sourceId: c.id,
        name: c.name,
        teacher: c.teacher,
        location: rule.location,
        credits: c.credits,
        courseType: c.electiveType,
        examType: c.examType,
        remark: c.remark,
        syllabus: c.syllabus,
        lessonplan: c.lessonplan,
        startClass: rule.startClass,
        endClass: Math.min(11, rule.endClass),
        startWeek: rule.startWeek,
        endWeek: rule.endWeek,
        weekday: rule.weekday,
        single: rule.single,
        double: rule.double,
        adjust: rule.adjust,
        type: CourseType.COURSE,
        colorIndex,
        priority: priorityMap[c.id] ?? 1,
        weekSegments: [
          {
            startWeek: rule.startWeek,
            endWeek: rule.endWeek,
            isAdjusted: rule.adjust,
            single: rule.single,
            double: rule.double,
          },
        ],
        weekDisplay: '',
        isFromPlan: false,
      });
    });

    if (includeExams && c.examTime?.date && c.examTime?.time && semesterStartDate) {
      const m = c.examTime.date.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
      const tm = c.examTime.time.match(/(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})/);
      if (m && tm) {
        const examD = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        const startParts = semesterStartDate.split('-').map(Number);
        const startD = new Date(startParts[0], startParts[1] - 1, startParts[2]);
        const diffDays = Math.floor((examD.getTime() - startD.getTime()) / (1000 * 60 * 60 * 24));
        const week = Math.floor(diffDays / 7) + 1;
        const jsDay = examD.getDay();
        const weekday = jsDay === 0 ? 7 : jsDay;
        if (week >= 1 && week <= 25) {
          const startMin = Number(tm[1]) * 60 + Number(tm[2]);
          const endMin = Number(tm[3]) * 60 + Number(tm[4]);
          const startClass = startMin < 720 ? 1 : startMin < 1050 ? 5 : 9;
          const endClass = endMin <= 720 ? 4 : endMin <= 1050 ? 8 : 11;
          raw.push({
            id: `exam-${c.id}`,
            sourceId: c.id,
            name: `[考试] ${c.name}`,
            teacher: c.teacher,
            location: c.examTime.location,
            credits: c.credits,
            courseType: '考试安排',
            remark: `${c.examTime.date} ${c.examTime.time}`,
            startClass,
            endClass,
            startWeek: week,
            endWeek: week,
            weekday,
            single: true,
            double: true,
            adjust: false,
            type: CourseType.EXAM,
            colorIndex: 0,
            customColor: EXAM_COLOR,
            priority: 20002,
            weekSegments: [{ startWeek: week, endWeek: week, isAdjusted: false, single: true, double: true }],
            weekDisplay: `${week}周`,
            isFromPlan: false,
          });
        }
      }
    }
  }

  const merged = mergeEntries(raw);
  const byDay: Record<number, TimetableEntry[]> = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
  for (const entry of merged) {
    const dayIdx = entry.weekday - 1;
    if (dayIdx >= 0 && dayIdx <= 6) byDay[dayIdx].push(entry);
  }
  return byDay;
}

// Accurate week-segment + single/double parity conflict detection
export function getRuleOverlapWeeks(a: ScheduleRule, b: ScheduleRule): number[] {
  if (a.weekday !== b.weekday) return [];
  if (a.endClass < b.startClass || b.endClass < a.startClass) return [];

  const minW = Math.max(a.startWeek, b.startWeek);
  const maxW = Math.min(a.endWeek, b.endWeek);
  const weeks: number[] = [];
  for (let w = minW; w <= maxW; w++) {
    const inA = w % 2 === 1 ? a.single : a.double;
    const inB = w % 2 === 1 ? b.single : b.double;
    if (inA && inB) weeks.push(w);
  }
  return weeks;
}

export function formatWeekNumbersCompact(weeks: number[]): string {
  if (weeks.length === 0) return '';
  const sorted = Array.from(new Set(weeks)).sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let prev = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === prev + 1) {
      prev = sorted[i];
    } else {
      ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
      start = sorted[i];
      prev = sorted[i];
    }
  }
  ranges.push(start === prev ? `${start}` : `${start}-${prev}`);
  return `${ranges.join(',')}周`;
}

export function findConflictsForOffering(
  candidate: SelectionOffering,
  selectedOfferings: SelectionOffering[],
): ConflictDetail[] {
  const conflicts: ConflictDetail[] = [];

  for (const existing of selectedOfferings) {
    if (existing.id === candidate.id) continue;
    for (const rA of candidate.scheduleRules) {
      for (const rB of existing.scheduleRules) {
        const overlapWeeks = getRuleOverlapWeeks(rA, rB);
        if (overlapWeeks.length > 0) {
          conflicts.push({
            withOfferingId: existing.id,
            withCourseName: existing.name,
            withTeacher: existing.teacher,
            weekday: rA.weekday,
            overlapStartClass: Math.max(rA.startClass, rB.startClass),
            overlapEndClass: Math.min(rA.endClass, rB.endClass),
            overlapWeeks,
          });
        }
      }
    }
  }

  return conflicts;
}

export function findPlanConflictPairs(offerings: SelectionOffering[]): { a: SelectionOffering; b: SelectionOffering; detail: ConflictDetail }[] {
  const pairs: { a: SelectionOffering; b: SelectionOffering; detail: ConflictDetail }[] = [];
  for (let i = 0; i < offerings.length; i++) {
    for (let j = i + 1; j < offerings.length; j++) {
      const a = offerings[i];
      const b = offerings[j];
      let found = false;
      for (const rA of a.scheduleRules) {
        if (found) break;
        for (const rB of b.scheduleRules) {
          const overlapWeeks = getRuleOverlapWeeks(rA, rB);
          if (overlapWeeks.length > 0) {
            pairs.push({
              a,
              b,
              detail: {
                withOfferingId: b.id,
                withCourseName: b.name,
                withTeacher: b.teacher,
                weekday: rA.weekday,
                overlapStartClass: Math.max(rA.startClass, rB.startClass),
                overlapEndClass: Math.min(rA.endClass, rB.endClass),
                overlapWeeks,
              },
            });
            found = true;
            break;
          }
        }
      }
    }
  }
  return pairs;
}

export function getFirstDateOfWeek(semesterStartDate: string, week: number): Date {
  const [y, m, d] = semesterStartDate.split('-').map(Number);
  const base = new Date(y, m - 1, d);
  // Align to Monday
  const jsDay = base.getDay();
  const offsetToMon = jsDay === 0 ? -6 : 1 - jsDay;
  base.setDate(base.getDate() + offsetToMon + (week - 1) * 7);
  return base;
}
