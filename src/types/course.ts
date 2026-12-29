export interface ScheduleRule {
  location: string;
  startClass: number;
  endClass: number;
  startWeek: number;
  endWeek: number;
  weekday: number; // 1 = Monday .. 7 = Sunday
  single: boolean;
  double: boolean;
  adjust: boolean;
  fromFullWeek?: boolean;
}

export interface AdjustRule {
  oldWeek: number;
  oldWeekday: number;
  oldStartClass: number;
  oldEndClass: number;
  newWeek: number;
  newWeekday: number;
  newStartClass: number;
  newEndClass: number;
  newLocation: string;
  canceled?: boolean;
}

export interface ExamTime {
  date?: string;
  time?: string;
  location: string;
}

export interface EnrolledCourse {
  id: string;
  studyType: string;
  name: string;
  credits: number;
  electiveType: string;
  examType: string;
  teacher: string;
  syllabus: string;
  lessonplan: string;
  paymentStatus: string;
  scheduleRules: ScheduleRule[];
  adjustRules: AdjustRule[];
  rawScheduleRules: string;
  rawAdjust: string;
  rawExamTime: string;
  examTime?: ExamTime;
  remark: string;
}

export interface SelectionOffering {
  id: string;
  courseCode: string;
  offeringCode: string;
  name: string;
  courseType: string;
  teacher: string;
  hours: number | null;
  credits: number;
  limit: number | null;
  remark: string;
  status: string;
  points: string;
  syllabus: string;
  lessonplan: string;
  scheduleRules: ScheduleRule[];
  rawScheduleRules: string;
  hasUnparsedSchedule?: boolean;
  category: 'xqxk' | 'xxk' | 'cxxk';
}

export interface StudentProfile {
  studentId: string;
  name: string;
  college: string;
  major: string;
  grade: string;
  sex: string;
}

export interface LocateDateInfo {
  week: number;
  year: number;
  term: number;
  semester: string;
}

export interface SelectionPageResult {
  offerings: SelectionOffering[];
  semester?: string;
  semesterStartDate?: string;
  semesterEndDate?: string;
  totalWeeks?: number;
  windowText: string;
  isOpen: boolean;
  fetchedAt: string;
  xxkSummary?: {
    requiredCredits: string;
    earnedCredits: string;
    selected: SelectionOffering[];
    windowText: string;
  };
  cxxkSelected?: SelectionOffering[];
}

export enum CourseType {
  COURSE = 0,
  EXAM = 1,
  CUSTOM = 2,
  PREVIEW = 3,
}

export interface WeekSegment {
  startWeek: number;
  endWeek: number;
  isAdjusted: boolean;
  single: boolean;
  double: boolean;
}

export interface TimetableEntry {
  id: string;
  sourceId: string; // SelectionOffering.id or EnrolledCourse.id
  name: string;
  teacher: string;
  location: string;
  credits: number;
  courseType: string;
  remark: string;
  syllabus?: string;
  lessonplan?: string;
  examType?: string;
  offeringCode?: string;
  status?: string;
  points?: string;
  limit?: number | null;
  startClass: number;
  endClass: number;
  startWeek: number;
  endWeek: number;
  weekday: number;
  single: boolean;
  double: boolean;
  adjust: boolean;
  type: CourseType;
  colorIndex: number;
  customColor?: string;
  priority: number;
  weekSegments: WeekSegment[];
  weekDisplay: string;
  isFromPlan?: boolean;
}

export interface SelectionPlan {
  id: string;
  name: string;
  offeringIds: string[];
  updatedAt: number;
}

export interface ConflictDetail {
  withOfferingId: string;
  withCourseName: string;
  withTeacher: string;
  weekday: number;
  overlapStartClass: number;
  overlapEndClass: number;
  overlapWeeks: number[];
}
