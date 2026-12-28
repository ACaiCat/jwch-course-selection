// Ported from fzuhelper-app/lib/constants.ts & app/toolbox/xuanke.tsx

export const CLASS_SCHEDULES: readonly [string, string][] = [
  ['08:20', '09:05'],
  ['09:15', '10:00'],
  ['10:20', '11:05'],
  ['11:15', '12:00'],
  ['14:00', '14:45'],
  ['14:55', '15:40'],
  ['15:50', '16:35'],
  ['16:45', '17:30'],
  ['19:00', '19:45'],
  ['19:55', '20:40'],
  ['20:50', '21:35'],
];

export const DAYS = ['一', '二', '三', '四', '五', '六', '日'] as const;

export const EXAM_COLOR = '#FF6347';

export const JWCH_QUICK_LINKS = [
  { name: '学期选课', desc: '本专业必修与选修', url: 'https://jwcjwxt2.fzu.edu.cn:81/student/glxk/xqxk/xqxk_cszt.aspx' },
  { name: '校选课', desc: '通识选修学分', url: 'https://jwcjwxt2.fzu.edu.cn:81/student/glxk/xxk/xxk_cszt.aspx' },
  { name: '重修选课', desc: '重新学习/免听', url: 'https://jwcjwxt2.fzu.edu.cn:81/student/glxk/cxxk/cxxk_cszt.aspx' },
  { name: '辅修选课', desc: '辅修/二专业', url: 'https://jwcjwxt2.fzu.edu.cn:81/student/glxk/erzyxk/erzyxk_cszt.aspx' },
  { name: '特殊补选', desc: '补选与异常申请', url: 'https://jwcjwxt2.fzu.edu.cn:81/student/glxk/bxk/bxk_cszt.aspx' },
] as const;

// Fallback start dates (overridden live by jwcjwxt2.fzu.edu.cn:82/xl.asp)
export const SEMESTER_START_DATES: Record<string, string> = {
  '202501': '2025-09-08',
  '202502': '2026-03-02',
  '202601': '2026-08-31',
  '202602': '2027-02-22',
};

export const PAGE_BACKGROUND_LIGHTNESS = { light: 97, dark: 7 } as const;

export const TOTAL_WEEKS = 20;

export function formatTermLabel(term: string): string {
  if (!/^\d{6}$/.test(term)) return term;
  const year = Number(term.slice(0, 4));
  const sem = term.slice(4, 6);
  return `${year}-${year + 1} 第${sem === '01' ? '一' : '二'}学期`;
}
