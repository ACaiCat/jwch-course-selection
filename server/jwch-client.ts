import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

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
  id: string; // kkhm or deterministic hash
  courseCode: string; // kcdm
  offeringCode: string; // kkhm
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

export interface JwchSession {
  sid: string;
  studentId: string;
  identifier: string;
  cookies: Map<string, string>;
  profile?: StudentProfile;
  createdAt: number;
  lastActiveAt: number;
}

interface CaptchaTicket {
  cookies: Map<string, string>;
  createdAt: number;
}

const JWCH_PREFIX = 'https://jwcjwxt2.fzu.edu.cn:81';
const JWCH_REFERER = 'https://jwcjwxt2.fzu.edu.cn:82/';
const JWCH_ORIGIN = 'https://jwcjwxt2.fzu.edu.cn:82/';
const LOGIN_BASE_HEADERS = {
  Referer: 'https://jwch.fzu.edu.cn',
  Origin: 'https://jwch.fzu.edu.cn',
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

const AUTO_CAPTCHA_V1 = 'https://fzuhelper.west2.online/api/v1/user/validate-code';
const AUTO_CAPTCHA_LEGACY = 'https://statistics.fzuhelper.w2fzu.com/api/login/validateCode?validateCode';

const SESSION_TTL = 1000 * 60 * 60 * 24 * 7; // 7d
const CAPTCHA_TTL = 1000 * 60 * 5; // 5m
const SESSION_FILE = path.resolve(process.cwd(), '.jwch-sessions.json');

interface PersistedSession {
  sid: string;
  studentId: string;
  identifier: string;
  cookies: [string, string][];
  profile?: StudentProfile;
  createdAt: number;
  lastActiveAt: number;
}

function loadSessionsFromDisk(): Map<string, JwchSession> {
  const map = new Map<string, JwchSession>();
  try {
    if (!fs.existsSync(SESSION_FILE)) return map;
    const raw = JSON.parse(fs.readFileSync(SESSION_FILE, 'utf8')) as PersistedSession[];
    if (!Array.isArray(raw)) return map;
    const now = Date.now();
    for (const item of raw) {
      if (!item?.sid || !item?.identifier || now - item.lastActiveAt > SESSION_TTL) continue;
      map.set(item.sid, {
        sid: item.sid,
        studentId: item.studentId,
        identifier: item.identifier,
        cookies: new Map(item.cookies),
        profile: item.profile,
        createdAt: item.createdAt,
        lastActiveAt: item.lastActiveAt,
      });
    }
  } catch {
    // ignore corrupt cache file
  }
  return map;
}

function saveSessionsToDisk() {
  try {
    const data: PersistedSession[] = Array.from(sessions.values()).map((s) => ({
      sid: s.sid,
      studentId: s.studentId,
      identifier: s.identifier,
      cookies: Array.from(s.cookies.entries()),
      profile: s.profile,
      createdAt: s.createdAt,
      lastActiveAt: s.lastActiveAt,
    }));
    fs.writeFileSync(SESSION_FILE, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 });
  } catch {
    // ignore disk write error
  }
}

const sessions = loadSessionsFromDisk();
const pendingCaptchas = new Map<string, CaptchaTicket>();

function md5_16(str: string): string {
  return crypto.createHash('md5').update(str).digest('hex').slice(8, 24);
}

function updateCookies(jar: Map<string, string>, headers: Headers) {
  const getSetCookie = (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  const rawList = getSetCookie ? getSetCookie.call(headers) : [];
  if (rawList.length === 0) {
    const single = headers.get('set-cookie');
    if (single) {
      rawList.push(...single.split(/,\s*(?=[^\s;,=]+=)/));
    }
  }
  for (const entry of rawList) {
    const pair = entry.split(';', 1)[0];
    const idx = pair.indexOf('=');
    if (idx < 1) continue;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1);
    if (!v || /;\s*max-age=0(?:;|$)/i.test(entry)) jar.delete(k);
    else jar.set(k, v);
  }
}

function cookieHeader(jar: Map<string, string>): string {
  return Array.from(jar, ([k, v]) => `${k}=${v}`).join('; ');
}

function cleanupExpired() {
  const now = Date.now();
  let changed = false;
  for (const [k, s] of sessions) {
    if (now - s.lastActiveAt > SESSION_TTL) {
      sessions.delete(k);
      changed = true;
    }
  }
  if (changed) saveSessionsToDisk();
  for (const [k, c] of pendingCaptchas) {
    if (now - c.createdAt > CAPTCHA_TTL) pendingCaptchas.delete(k);
  }
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#160;/g, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'");
}

function cleanText(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
}

function splitBrLines(html: string): string[] {
  return html
    .split(/<br\s*\/?>/gi)
    .map(cleanText)
    .filter(Boolean);
}

function extractInputValue(html: string, id: string): string {
  const re1 = new RegExp(`id="${id}"[^>]*value="([^"]*)"`, 'i');
  const re2 = new RegExp(`value="([^"]*)"[^>]*id="${id}"`, 'i');
  return decodeHtmlEntities(html.match(re1)?.[1] ?? html.match(re2)?.[1] ?? '');
}

function extractPop1Url(cellHtml: string, index: number): string {
  const matches = [...cellHtml.matchAll(/javascript:pop1\('([^']*)'\)/gi)];
  const raw = matches[index]?.[1];
  if (!raw) return '';
  const cleaned = raw.replace(/&id=[^&'"]*/i, '');
  return `${JWCH_PREFIX}${cleaned}`;
}

function extractTableHtml(html: string, tableId: string): string | null {
  const idx = html.indexOf(`id="${tableId}"`);
  if (idx === -1) return null;
  const start = html.lastIndexOf('<table', idx);
  if (start === -1) return null;
  // Handle nested tables carefully
  let depth = 0;
  let pos = start;
  while (pos < html.length) {
    const nextOpen = html.indexOf('<table', pos + 1);
    const nextClose = html.indexOf('</table>', pos + 1);
    if (nextClose === -1) break;
    if (nextOpen !== -1 && nextOpen < nextClose) {
      depth++;
      pos = nextOpen;
    } else {
      if (depth === 0) return html.slice(start, nextClose + 8);
      depth--;
      pos = nextClose;
    }
  }
  const fallbackEnd = html.indexOf('</table>', idx);
  return fallbackEnd === -1 ? null : html.slice(start, fallbackEnd + 8);
}

function extractRows(tableHtml: string): string[][] {
  const rows: string[][] = [];
  for (const rowMatch of tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...rowMatch[1].matchAll(/<(?:td|th)[^>]*>([\s\S]*?)<\/(?:td|th)>/gi)].map((m) => m[1]);
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

const COURSE_LOCATION_REMARKS: Record<string, string> = {
  旗山公语1: '东1-508',
  旗山公语2: '东1-507',
  旗山公语3: '东1-506',
  旗山公语4: '东1-505',
  旗山公语5: '东1-504',
  旗山公语6: '东1-503',
  旗山公语7: '东1-502',
  旗山公语8: '东1-501',
  旗山公语9: '东1-408',
  旗山公语10: '东1-407',
  旗山公语11: '东1-406',
  旗山公语12: '东1-405',
  旗山公语13: '东1-404',
  旗山公语14: '东1-403',
  旗山公语15: '东1-402',
  旗山公语16: '东1-401',
};

// Ported directly from fzuhelper-server/internal/course/pack/course.go normalizeCourseLocation
function normalizeCourseLocation(raw: string): string {
  let loc = raw.trim();
  if (!loc) return loc;
  if (loc === '旗山物理实验教学中心' || loc === '铜盘教学楼' || loc.startsWith('晋江校区')) {
    return loc;
  }
  const remark = COURSE_LOCATION_REMARKS[loc];
  if (remark) loc = `${loc}（${remark}）`;

  if (loc.startsWith('晋江')) loc = loc.slice(2);
  else if (loc.startsWith('铜盘')) loc = loc.slice(2);
  else if (loc.startsWith('旗山')) loc = loc.slice(2);
  return loc;
}

function normalizeScheduleLine(line: string): string {
  return line
    .replace(/\u00a0/g, ' ')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/：/g, ':')
    .replace(/[–—－~～]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseScheduleRulesDetailed(lines: string[]): { rules: ScheduleRule[]; failedLines: string[] } {
  const rules: ScheduleRule[] = [];
  const failedLines: string[] = [];
  const normalRe =
    /^(\d{1,2})(?:\s*-\s*(\d{1,2}))?\s*周?\s*星期([1-7]):\s*(\d{1,2})(?:\s*-\s*(\d{1,2}))?\s*节?\s*(?:\((单|双)\))?\s*(.*)$/;

  for (const line of lines) {
    const trimmed = normalizeScheduleLine(line);
    if (!trimmed) continue;

    // Handle full-week courses (e.g., 03周 星期1 - 04周 星期7)
    if (trimmed.includes('周') && trimmed.includes('-')) {
      const fullMatch = trimmed.match(/^(\d{1,2})\s*周\s*星期([1-7])\s*-\s*(\d{1,2})\s*周\s*星期([1-7])$/);
      if (fullMatch) {
        const startWeek = Number(fullMatch[1]);
        const startWeekday = Number(fullMatch[2]);
        const endWeek = Number(fullMatch[3]);
        const endWeekday = Number(fullMatch[4]);
        for (let weekday = 1; weekday <= 7; weekday++) {
          let curStart = startWeek;
          let curEnd = endWeek;
          if (weekday < startWeekday) curStart++;
          if (weekday > endWeekday) curEnd--;
          if (curStart > curEnd) continue;
          rules.push({
            location: '',
            startClass: 1,
            endClass: 8,
            startWeek: curStart,
            endWeek: curEnd,
            weekday,
            single: true,
            double: true,
            adjust: false,
            fromFullWeek: true,
          });
        }
        continue;
      }
    }

    const m = trimmed.match(normalRe);
    if (m) {
      const startWeek = Number(m[1]);
      const endWeek = Number(m[2] || m[1]);
      const startClass = Number(m[4]);
      const endClass = Math.min(11, Number(m[5] || m[4]));
      if (startWeek >= 1 && endWeek >= startWeek && startClass >= 1 && endClass >= startClass) {
        rules.push({
          startWeek,
          endWeek,
          weekday: Number(m[3]),
          startClass,
          endClass,
          single: m[6] !== '双',
          double: m[6] !== '单',
          location: normalizeCourseLocation(m[7] || ''),
          adjust: false,
        });
        continue;
      }
    }
    failedLines.push(trimmed);
  }
  return { rules, failedLines };
}

function parseScheduleRules(lines: string[]): ScheduleRule[] {
  return parseScheduleRulesDetailed(lines).rules;
}

function parseAdjustRules(lines: string[]): AdjustRule[] {
  const rules: AdjustRule[] = [];
  const adjustRe =
    /(\d{1,2})[\s\u00a0]*周[\s\u00a0]*星期(\d):(\d{1,2})-(\d{1,2})节[\s\u00a0]*调至[\s\u00a0]*(\d{1,2})[\s\u00a0]*周[\s\u00a0]*星期(\d):(\d{1,2})-(\d{1,2})节[\s\u00a0]*(\S*)/;
  for (const line of lines) {
    const m = line.match(adjustRe);
    if (!m) continue;
    rules.push({
      oldWeek: Number(m[1]),
      oldWeekday: Number(m[2]),
      oldStartClass: Number(m[3]),
      oldEndClass: Number(m[4]),
      newWeek: Number(m[5]),
      newWeekday: Number(m[6]),
      newStartClass: Number(m[7]),
      newEndClass: Math.min(11, Number(m[8])),
      newLocation: normalizeCourseLocation(m[9] || ''),
    });
  }
  return rules;
}

// Ported directly from jwch/course.go ApplyAdjustRules
function applyAdjustRules(scheduleRules: ScheduleRule[], adjustRules: AdjustRule[]): ScheduleRule[] {
  if (adjustRules.length === 0) return scheduleRules;
  const result: ScheduleRule[] = [];

  for (const rule of scheduleRules) {
    const removedWeeks: number[] = [];

    for (const adj of adjustRules) {
      if (
        adj.oldWeek < rule.startWeek ||
        adj.oldWeek > rule.endWeek ||
        adj.oldStartClass !== rule.startClass ||
        adj.oldEndClass !== rule.endClass ||
        adj.oldWeekday !== rule.weekday
      ) {
        continue;
      }
      if (rule.single !== rule.double) {
        const isSingle = adj.oldWeek % 2 === 1;
        if ((rule.single && !isSingle) || (rule.double && isSingle)) continue;
      }
      removedWeeks.push(adj.oldWeek);
      if (adj.canceled) continue;
      result.push({
        location: adj.newLocation,
        startClass: adj.newStartClass,
        endClass: adj.newEndClass,
        startWeek: adj.newWeek,
        endWeek: adj.newWeek,
        weekday: adj.newWeekday,
        single: true,
        double: true,
        adjust: true,
        fromFullWeek: false,
      });
    }

    if (removedWeeks.length === 0) {
      result.push(rule);
      continue;
    }

    removedWeeks.sort((a, b) => a - b);
    let curStart = rule.startWeek;
    for (const removedWeek of removedWeeks) {
      if (removedWeek === curStart) {
        curStart++;
        continue;
      }
      if (curStart <= removedWeek - 1) {
        result.push({ ...rule, startWeek: curStart, endWeek: removedWeek - 1, adjust: false });
      }
      curStart = removedWeek + 1;
    }
    if (curStart <= rule.endWeek) {
      result.push({ ...rule, startWeek: curStart, endWeek: rule.endWeek, adjust: false });
    }
  }
  return result;
}

async function recognizeCaptcha(base64Image: string): Promise<string> {
  try {
    const res = await fetch(AUTO_CAPTCHA_V1, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: base64Image }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const json = (await res.json()) as { code?: string; data?: string | { code?: string; message?: string } };
      const code =
        typeof json.data === 'string'
          ? json.data
          : json.data?.code || json.data?.message || '';
      if (code) return String(code).trim();
    }
  } catch {
    // Fallback to legacy endpoint
  }

  try {
    const res = await fetch(AUTO_CAPTCHA_LEGACY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ validateCode: base64Image }).toString(),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const json = (await res.json()) as { message?: string };
      if (json.message) return String(json.message).trim();
    }
  } catch {
    // Manual captcha fallback
  }
  return '';
}

export async function fetchCaptcha(): Promise<{ captchaToken: string; imageDataUrl: string }> {
  cleanupExpired();
  const cookies = new Map<string, string>();
  const res = await fetch('https://jwcjwxt2.fzu.edu.cn:82/plus/verifycode.asp', {
    headers: LOGIN_BASE_HEADERS,
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error('获取教务处验证码失败');
  updateCookies(cookies, res.headers);
  const buf = Buffer.from(await res.arrayBuffer());
  const contentType = res.headers.get('content-type') || 'image/jpeg';
  const token = crypto.randomBytes(16).toString('hex');
  pendingCaptchas.set(token, { cookies, createdAt: Date.now() });
  return {
    captchaToken: token,
    imageDataUrl: `data:${contentType};base64,${buf.toString('base64')}`,
  };
}

export async function loginJwch(params: {
  studentId: string;
  password: string;
  captcha?: string;
  captchaToken?: string;
}): Promise<JwchSession> {
  cleanupExpired();
  const { studentId, password, captcha, captchaToken } = params;
  if (!studentId.trim() || !password) {
    throw new Error('请输入学号和密码');
  }

  const maxAttempts = captcha ? 1 : 3;
  let lastError = '登录失败';

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const cookies = new Map<string, string>();
    let verifyCode = captcha?.trim() || '';

    if (attempt === 0 && captchaToken && pendingCaptchas.has(captchaToken)) {
      const saved = pendingCaptchas.get(captchaToken)!;
      for (const [k, v] of saved.cookies) cookies.set(k, v);
      pendingCaptchas.delete(captchaToken);
    }

    if (!verifyCode) {
      const capRes = await fetch('https://jwcjwxt2.fzu.edu.cn:82/plus/verifycode.asp', {
        headers: LOGIN_BASE_HEADERS,
        signal: AbortSignal.timeout(10000),
      });
      if (!capRes.ok) throw new Error('获取验证码失败，请检查网络连接');
      updateCookies(cookies, capRes.headers);
      const capBuf = Buffer.from(await capRes.arrayBuffer());
      verifyCode = await recognizeCaptcha(capBuf.toString('base64'));
      if (!verifyCode) {
        throw new Error('自动识别验证码失败，请手动输入验证码登录');
      }
    }

    const loginRes = await fetch('https://jwcjwxt2.fzu.edu.cn:82/logincheck.asp', {
      method: 'POST',
      redirect: 'manual',
      headers: {
        ...LOGIN_BASE_HEADERS,
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: cookieHeader(cookies),
      },
      body: new URLSearchParams({
        Verifycode: verifyCode,
        muser: studentId.trim(),
        passwd: md5_16(password),
      }).toString(),
      signal: AbortSignal.timeout(12000),
    });
    updateCookies(cookies, loginRes.headers);

    const loc1 = loginRes.headers.get('location') || '';
    if (!loc1) {
      const body = await loginRes.text();
      const alertMsg = body.match(/alert\(['"]([^'"]+)['"]\)/)?.[1] || '学号、密码或验证码错误';
      lastError = alertMsg;
      // Retry only when auto captcha failed
      if (!captcha && alertMsg.includes('验证码')) continue;
      throw new Error(alertMsg);
    }

    const u1 = new URL(loc1, 'https://jwcjwxt2.fzu.edu.cn:82/');
    const token = u1.searchParams.get('token');
    const id = u1.searchParams.get('id');
    const num = u1.searchParams.get('num');
    if (!token || !id || !num) {
      throw new Error('教务处未返回有效的登录票据');
    }

    const ssoRes = await fetch('https://jwcjwxt2.fzu.edu.cn/Sfrz/SSOLogin', {
      method: 'POST',
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ token }).toString(),
      signal: AbortSignal.timeout(12000),
    });
    const ssoJson = (await ssoRes.json()) as { code?: number; info?: string };
    if (ssoJson.code !== 200) {
      throw new Error(ssoJson.info || '教务处单点登录失败');
    }

    const chkUrl = new URL('https://jwcjwxt2.fzu.edu.cn:81/loginchk_xs.aspx');
    chkUrl.searchParams.set('id', id);
    chkUrl.searchParams.set('num', num);
    chkUrl.searchParams.set('ssourl', 'https://jwcjwxt2.fzu.edu.cn');
    chkUrl.searchParams.set('hosturl', 'https://jwcjwxt2.fzu.edu.cn:81');
    chkUrl.searchParams.set('ssologin', '');

    const chkRes = await fetch(chkUrl, {
      redirect: 'manual',
      headers: {
        Referer: JWCH_REFERER,
        Origin: JWCH_ORIGIN,
        Cookie: cookieHeader(cookies),
      },
      signal: AbortSignal.timeout(12000),
    });
    updateCookies(cookies, chkRes.headers);
    const loc2 = chkRes.headers.get('location') || '';
    const identifierMatch = loc2.match(/[?&]id=([^&]+)/i);
    if (chkRes.status !== 302 || !identifierMatch || cookies.size === 0) {
      throw new Error('教务处会话建立失败，请重试');
    }
    const identifier = decodeURIComponent(identifierMatch[1]);

    const sid = crypto.randomBytes(24).toString('hex');
    const session: JwchSession = {
      sid,
      studentId: studentId.trim(),
      identifier,
      cookies,
      createdAt: Date.now(),
      lastActiveAt: Date.now(),
    };

    const profile = await fetchStudentProfile(session);
    if (!profile.studentId || profile.studentId !== session.studentId) {
      throw new Error('教务处登录状态校验失败，请重试');
    }
    session.profile = profile;

    sessions.set(sid, session);
    saveSessionsToDisk();
    return session;
  }

  throw new Error(lastError);
}

export function getSession(sid: string | undefined): JwchSession | null {
  cleanupExpired();
  if (!sid) return null;
  const session = sessions.get(sid) || null;
  if (session) {
    session.lastActiveAt = Date.now();
    saveSessionsToDisk();
  }
  return session;
}

export function deleteSession(sid: string | undefined): void {
  if (sid && sessions.delete(sid)) {
    saveSessionsToDisk();
  }
}

async function fetchJwchHtml(session: JwchSession, url: string, formData?: Record<string, string>): Promise<string> {
  const target = new URL(url);
  target.searchParams.set('id', session.identifier);

  const res = await fetch(target, {
    method: formData ? 'POST' : 'GET',
    redirect: 'manual',
    headers: {
      Referer: JWCH_REFERER,
      Cookie: cookieHeader(session.cookies),
      ...(formData ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    },
    body: formData ? new URLSearchParams(formData).toString() : undefined,
    signal: AbortSignal.timeout(15000),
  });

  if (res.status === 302) {
    const loc = res.headers.get('location') || '';
    if (loc.includes('error.asp')) {
      throw new Error('SESSION_EXPIRED');
    }
    if (loc.toLowerCase().includes('jscp/tealist.aspx')) {
      throw new Error('该账号尚未完成教务处教师评议，请先完成评议后再查看选课');
    }
    const nextUrl = new URL(loc, JWCH_PREFIX);
    nextUrl.searchParams.set('id', session.identifier);
    const redirected = await fetch(nextUrl, {
      headers: {
        Referer: JWCH_REFERER,
        Cookie: cookieHeader(session.cookies),
      },
      signal: AbortSignal.timeout(15000),
    });
    const text = await redirected.text();
    if (text.includes('重新登录')) throw new Error('SESSION_EXPIRED');
    if (text.includes('请先对任课教师进行测评') || text.includes('请先对任课教师和教材进行测评')) {
      throw new Error('该账号尚未完成教务处教师评议，请先完成评议后再查看选课');
    }
    return text;
  }

  const text = await res.text();
  if (text.includes('重新登录')) throw new Error('SESSION_EXPIRED');
  if (text.includes('请先对任课教师进行测评') || text.includes('请先对任课教师和教材进行测评')) {
    throw new Error('该账号尚未完成教务处教师评议，请先完成评议后再查看选课');
  }
  return text;
}

export async function fetchLocateDate(): Promise<LocateDateInfo> {
  const res = await fetch('https://jwcjwxt2.fzu.edu.cn:82/week.asp', {
    signal: AbortSignal.timeout(8000),
  });
  const buf = await res.arrayBuffer();
  const text = new TextDecoder('gbk').decode(buf);
  const m = text.match(/var\s+week\s*=\s*"(\d+)";[\s\S]*?var\s+xn\s*=\s*"(\d{4})";[\s\S]*?var\s+xq\s*=\s*"(\d{2})";/);
  if (!m) {
    return { week: 18, year: 2026, term: 1, semester: '202601' };
  }
  const week = Number(m[1]);
  const year = Number(m[2]);
  const term = Number(m[3]);
  return {
    week,
    year,
    term,
    semester: `${year}${String(term).padStart(2, '0')}`,
  };
}

export async function fetchStudentProfile(session: JwchSession): Promise<StudentProfile> {
  const html = await fetchJwchHtml(session, `${JWCH_PREFIX}/jcxx/xsxx/StudentInformation.aspx`);
  const read = (id: string) => {
    const m = html.match(new RegExp(`id="${id}"[^>]*>([\\s\\S]*?)<`, 'i'));
    return cleanText(m?.[1] || '');
  };
  return {
    studentId: read('ContentPlaceHolder1_LB_xh'),
    name: read('ContentPlaceHolder1_LB_xm'),
    college: read('ContentPlaceHolder1_LB_xymc'),
    major: read('ContentPlaceHolder1_LB_zymc'),
    grade: read('ContentPlaceHolder1_LB_nj'),
    sex: read('ContentPlaceHolder1_LB_xb'),
  };
}

function parseEnrolledTable(html: string): EnrolledCourse[] {
  const tableHtml = extractTableHtml(html, 'ContentPlaceHolder1_DataList_xxk');
  if (!tableHtml) return [];
  const rows = extractRows(tableHtml);
  const result: EnrolledCourse[] = [];

  for (let i = 1; i < rows.length; i++) {
    const tds = rows[i];
    if (tds.length < 12) continue;
    const name = cleanText(tds[1]);
    if (!name || name === '课程名称') continue;

    const rawScheduleLines = splitBrLines(tds[8]);
    const rawAdjustLines = splitBrLines(tds[11]);
    const adjustRules = parseAdjustRules(rawAdjustLines);
    const baseRules = parseScheduleRules(rawScheduleLines);
    const mergedRules = applyAdjustRules(baseRules, adjustRules);

    const rawExamTime = cleanText(tds[9]);
    let examTime: ExamTime | undefined;
    if (rawExamTime) {
      const em = rawExamTime.match(/^(\d{4}年\d{1,2}月\d{1,2}日)\s*(\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2})\s*(.*)$/);
      if (em) {
        examTime = {
          date: em[1],
          time: em[2].replace(/\s+/g, ''),
          location: em[3].trim(),
        };
      } else {
        examTime = { location: rawExamTime };
      }
    }

    result.push({
      id: `enrolled-${i}-${name}`,
      studyType: cleanText(tds[0]),
      name,
      syllabus: extractPop1Url(tds[2], 0),
      lessonplan: extractPop1Url(tds[2], 1),
      paymentStatus: cleanText(tds[3]),
      credits: Number.parseFloat(cleanText(tds[4])) || 0,
      electiveType: cleanText(tds[5]),
      examType: cleanText(tds[6]),
      teacher: cleanText(tds[7]),
      scheduleRules: mergedRules,
      adjustRules,
      rawScheduleRules: rawScheduleLines.join('\n'),
      rawAdjust: rawAdjustLines.join('\n'),
      rawExamTime,
      examTime,
      remark: cleanText(tds[10]),
    });
  }
  return result;
}

export async function fetchEnrolledCourses(
  session: JwchSession,
  requestedTerm?: string,
): Promise<{ terms: string[]; selectedTerm: string; courses: EnrolledCourse[] }> {
  const url = `${JWCH_PREFIX}/student/xkjg/wdxk/xkjg_list.aspx`;
  const initialHtml = await fetchJwchHtml(session, url);
  const terms = [...initialHtml.matchAll(/<option[^>]*value="(\d{6})"[^>]*>/gi)].map((m) => m[1]);
  const selectedAttr = initialHtml.match(/<option[^>]*selected="selected"[^>]*value="(\d{6})"[^>]*>/i)?.[1];
  const defaultTerm = selectedAttr || terms[0] || '';
  const targetTerm = requestedTerm && terms.includes(requestedTerm) ? requestedTerm : defaultTerm;

  let html = initialHtml;
  if (targetTerm && targetTerm !== defaultTerm) {
    const viewState = extractInputValue(initialHtml, '__VIEWSTATE');
    const eventValidation = extractInputValue(initialHtml, '__EVENTVALIDATION');
    html = await fetchJwchHtml(session, url, {
      'ctl00$ContentPlaceHolder1$DDL_xnxq': targetTerm,
      'ctl00$ContentPlaceHolder1$BT_submit': '确定',
      __VIEWSTATE: viewState,
      __EVENTVALIDATION: eventValidation,
    });
  }

  return {
    terms,
    selectedTerm: targetTerm,
    courses: parseEnrolledTable(html),
  };
}

function parseSelectionBanner(html: string, keyword: string): { windowText: string; isOpen: boolean } {
  const text = cleanText(html.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, ''));
  const notOpenMatch = text.match(new RegExp(`当前不是\\s*${keyword}\\s*时间[。！]?\\s*(${keyword}\\s*时间[：:][^\\n]*?24[：:]00|${keyword}\\s*时间[：:][\\d\\-\\s：:至]+)`));
  if (notOpenMatch) {
    return { windowText: notOpenMatch[1].trim(), isOpen: false };
  }
  const openMatch = text.match(new RegExp(`${keyword}\\s*时间[：:][\\d\\-\\s：:至]+`));
  if (openMatch) {
    return { windowText: openMatch[0].trim(), isOpen: !text.includes(`当前不是 ${keyword} 时间`) && !text.includes(`当前不是${keyword}时间`) };
  }
  return { windowText: '', isOpen: false };
}

function parseXqxkTable(html: string): SelectionOffering[] {
  const tableHtml = extractTableHtml(html, 'ContentPlaceHolder1_DataList_xxk');
  if (!tableHtml) {
    throw new Error('未能解析学期选课表格，请稍后重试');
  }
  const rows = extractRows(tableHtml);
  const offerings: SelectionOffering[] = [];

  // Locate header row and map column indices dynamically
  let headerRowIdx = -1;
  let colMap = {
    status: 1,
    name: 2,
    points: 3,
    type: 5,
    teacher: 6,
    links: 7,
    hours: 8,
    credits: 9,
    schedule: 10,
    limit: 11,
    remark: 12,
  };
  for (let i = 0; i < Math.min(rows.length, 4); i++) {
    const labels = rows[i].map((c) => cleanText(c));
    const nameIdx = labels.findIndex((l) => l.includes('课程名称'));
    if (nameIdx !== -1 && labels.length >= 10) {
      headerRowIdx = i;
      const find = (kw: string, fallback: number) => {
        const idx = labels.findIndex((l) => l.includes(kw));
        return idx !== -1 ? idx : fallback;
      };
      colMap = {
        status: find('选课状态', 1),
        name: nameIdx,
        points: find('积分', 3),
        type: find('课程类型', 5),
        teacher: find('任课教师', 6),
        links: find('教学大纲', 7),
        hours: find('学时', 8),
        credits: find('学分', 9),
        schedule: find('上课时间', 10),
        limit: find('限选', 11),
        remark: find('备注', 12),
      };
      break;
    }
  }

  const startIdx = headerRowIdx !== -1 ? headerRowIdx + 1 : 2;
  const seenIds = new Map<string, number>();
  for (let i = startIdx; i < rows.length; i++) {
    const tds = rows[i];
    if (tds.length <= Math.max(colMap.name, colMap.schedule)) continue;
    const name = cleanText(tds[colMap.name]);
    if (!name || name === '课程名称') continue;

    const linksCell = tds[colMap.links] ?? '';
    const syllabus = extractPop1Url(linksCell, 0);
    const lessonplan = extractPop1Url(linksCell, 1);
    const kcdm = syllabus.match(/kcdm=([^&]+)/i)?.[1] || '';
    const kkhm = syllabus.match(/kkhm=([^&]+)/i)?.[1] || lessonplan.match(/kkhm=([^&]+)/i)?.[1] || '';
    const teacher = cleanText(tds[colMap.teacher] ?? '');
    const scheduleLines = splitBrLines(tds[colMap.schedule] ?? '');
    const rawScheduleRules = scheduleLines.join('\n');
    const parsedSchedule = parseScheduleRulesDetailed(scheduleLines);
    const hoursRaw = cleanText(tds[colMap.hours] ?? '');
    const limitRaw = cleanText(tds[colMap.limit] ?? '');

    const normalizedKey = scheduleLines.map(normalizeScheduleLine).join('|');
    const baseId = kkhm || `xqxk-${kcdm || name}-${teacher}-${normalizedKey}`;
    const count = seenIds.get(baseId) ?? 0;
    seenIds.set(baseId, count + 1);
    const uniqueId = count === 0 ? baseId : `${baseId}#${count}`;

    offerings.push({
      id: uniqueId,
      courseCode: kcdm,
      offeringCode: kkhm,
      name,
      courseType: cleanText(tds[colMap.type] ?? ''),
      teacher,
      hours: hoursRaw ? Number.parseFloat(hoursRaw) || null : null,
      credits: Number.parseFloat(cleanText(tds[colMap.credits] ?? '')) || 0,
      limit: limitRaw !== '' ? Number.parseInt(limitRaw, 10) : null,
      remark: cleanText(tds[colMap.remark] ?? ''),
      status: cleanText(tds[colMap.status] ?? ''),
      points: cleanText(tds[colMap.points] ?? ''),
      syllabus,
      lessonplan,
      scheduleRules: parsedSchedule.rules,
      rawScheduleRules,
      hasUnparsedSchedule: parsedSchedule.failedLines.length > 0,
      category: 'xqxk',
    });
  }
  return offerings;
}

function parseXxkPage(html: string) {
  const banner = parseSelectionBanner(html, '通识选修课');
  const tableHtml = extractTableHtml(html, 'ContentPlaceHolder1_DataList_xxk');
  const selected: SelectionOffering[] = [];
  if (tableHtml) {
    const rows = extractRows(tableHtml);
    for (let i = 1; i < rows.length; i++) {
      const tds = rows[i];
      if (tds.length < 10) continue;
      const name = cleanText(tds[3]);
      if (!name || name === '课程名称') continue;
      const scheduleLines = splitBrLines(tds[8]);
      selected.push({
        id: `xxk-${i}-${name}`,
        courseCode: '',
        offeringCode: '',
        name,
        courseType: cleanText(tds[2]) || '通识选修',
        teacher: cleanText(tds[4]),
        hours: Number.parseFloat(cleanText(tds[6])) || null,
        credits: Number.parseFloat(cleanText(tds[7])) || 0,
        limit: Number.parseInt(cleanText(tds[9]), 10) || null,
        remark: cleanText(tds[10] || ''),
        status: '已选',
        points: cleanText(tds[1]),
        syllabus: '',
        lessonplan: extractPop1Url(tds[5], 0),
        scheduleRules: parseScheduleRules(scheduleLines),
        rawScheduleRules: scheduleLines.join('\n'),
        category: 'xxk',
      });
    }
  }
  const body = cleanText(html);
  const reqMatch = body.match(/要求学分\s*([\d.\s]+)/);
  const earnedMatch = body.match(/已获学分\s*([\d.\s]+)/);
  return {
    requiredCredits: reqMatch?.[1]?.trim().split(/\s+/).pop() || '',
    earnedCredits: earnedMatch?.[1]?.trim().split(/\s+/).pop() || '',
    selected,
    windowText: banner.windowText,
  };
}

function parseCxxkPage(html: string): SelectionOffering[] {
  const tableHtml = extractTableHtml(html, 'ContentPlaceHolder1_DataList_xxk');
  const selected: SelectionOffering[] = [];
  if (!tableHtml) return selected;
  const rows = extractRows(tableHtml);
  for (let i = 1; i < rows.length; i++) {
    const tds = rows[i];
    if (tds.length < 10) continue;
    const name = cleanText(tds[1]);
    if (!name || name === '课程名称') continue;
    const scheduleLines = splitBrLines(tds[6]);
    selected.push({
      id: `cxxk-${i}-${name}`,
      courseCode: '',
      offeringCode: '',
      name,
      courseType: cleanText(tds[7]) || '重修',
      teacher: cleanText(tds[2]),
      hours: Number.parseFloat(cleanText(tds[4])) || null,
      credits: Number.parseFloat(cleanText(tds[5])) || 0,
      limit: null,
      remark: cleanText(tds[9] || ''),
      status: cleanText(tds[10] || '已选'),
      points: '',
      syllabus: extractPop1Url(tds[3], 0),
      lessonplan: extractPop1Url(tds[3], 1),
      scheduleRules: parseScheduleRules(scheduleLines),
      rawScheduleRules: scheduleLines.join('\n'),
      category: 'cxxk',
    });
  }
  return selected;
}

export async function fetchSchoolCalendarTerms(): Promise<Record<string, { startDate: string; endDate: string }>> {
  const res = await fetch('https://jwcjwxt2.fzu.edu.cn:82/xl.asp', {
    signal: AbortSignal.timeout(8000),
  });
  const buf = await res.arrayBuffer();
  const html = new TextDecoder('gbk').decode(buf);
  const map: Record<string, { startDate: string; endDate: string }> = {};
  for (const m of html.matchAll(/value\s*=\s*"?(\d{6})(\d{4})(\d{2})(\d{2})(\d{4})(\d{2})(\d{2})"?/gi)) {
    const term = m[1];
    map[term] = {
      startDate: `${m[2]}-${m[3]}-${m[4]}`,
      endDate: `${m[5]}-${m[6]}-${m[7]}`,
    };
  }
  return map;
}

export async function fetchSelectionData(session: JwchSession): Promise<SelectionPageResult> {
  const [xqxkHtml, xxkHtml, cxxkHtml, calTerms] = await Promise.all([
    fetchJwchHtml(session, `${JWCH_PREFIX}/student/glxk/xqxk/xqxk_cszt.aspx`),
    fetchJwchHtml(session, `${JWCH_PREFIX}/student/glxk/xxk/xxk_cszt.aspx`).catch(() => ''),
    fetchJwchHtml(session, `${JWCH_PREFIX}/student/glxk/cxxk/cxxk_cszt.aspx`).catch(() => ''),
    fetchSchoolCalendarTerms().catch(() => ({} as Record<string, { startDate: string; endDate: string }>)),
  ]);

  const banner = parseSelectionBanner(xqxkHtml, '学期选课');
  const offerings = parseXqxkTable(xqxkHtml);
  const derivedSemester = offerings.find((o) => /^\d{6}/.test(o.offeringCode))?.offeringCode.slice(0, 6);
  const termCal = derivedSemester ? calTerms[derivedSemester] : undefined;
  let totalWeeks: number | undefined;
  if (termCal) {
    const startMs = Date.parse(`${termCal.startDate}T00:00:00Z`);
    const endMs = Date.parse(`${termCal.endDate}T00:00:00Z`);
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
      totalWeeks = Math.max(1, Math.ceil((endMs - startMs + 86400000) / (7 * 86400000)));
    }
  }

  return {
    offerings,
    semester: derivedSemester,
    semesterStartDate: termCal?.startDate,
    semesterEndDate: termCal?.endDate,
    totalWeeks,
    windowText: banner.windowText,
    isOpen: banner.isOpen,
    fetchedAt: new Date().toISOString(),
    xxkSummary: xxkHtml ? parseXxkPage(xxkHtml) : undefined,
    cxxkSelected: cxxkHtml ? parseCxxkPage(cxxkHtml) : undefined,
  };
}
