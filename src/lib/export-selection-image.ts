import { DAYS } from '@/lib/constants';
import { isMergedCourseType } from '@/lib/course-schedule';
import type { SelectionOffering } from '@/types/course';

const FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

interface ThemeColors {
  bg: string;
  card: string;
  border: string;
  divider: string;
  text: string;
  textSoft: string;
  muted: string;
  primary: string;
  primaryBg: string;
  purple: string;
  purpleBg: string;
  lavender: string;
  lavenderBg: string;
  mutedBg: string;
  red: string;
  amber: string;
}

const LIGHT_THEME: ThemeColors = {
  bg: '#F7F7F7',
  card: '#FFFFFF',
  border: '#E4E4E7',
  divider: '#EFEFF1',
  text: '#18181B',
  textSoft: '#3F3F46',
  muted: '#71717A',
  primary: '#1088FF',
  primaryBg: '#EAF4FF',
  purple: '#6D28D9',
  purpleBg: '#ECE5FE',
  lavender: '#8B5CF6',
  lavenderBg: '#F6F3FF',
  mutedBg: '#F4F4F5',
  red: '#E11D48',
  amber: '#D97706',
};

const DARK_THEME: ThemeColors = {
  bg: '#121212',
  card: '#1F1F1F',
  border: '#303033',
  divider: '#2A2A2D',
  text: '#F4F4F5',
  textSoft: '#D4D4D8',
  muted: '#A1A1AA',
  primary: '#3B9EFF',
  primaryBg: '#17283A',
  purple: '#C4B5FD',
  purpleBg: '#31234E',
  lavender: '#B8A4F3',
  lavenderBg: '#231C33',
  mutedBg: '#2A2A2E',
  red: '#FB7185',
  amber: '#FBBF24',
};

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  if (!text) return [];
  const paragraphs = text.split(/\n+/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    let current = '';
    for (const ch of trimmed) {
      const next = current + ch;
      if (ctx.measureText(next).width > maxWidth && current) {
        lines.push(current);
        current = ch;
      } else {
        current = next;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function truncateToWidth(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (!text || ctx.measureText(text).width <= maxWidth) return text;
  let out = text;
  while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) {
    out = out.slice(0, -1);
  }
  return `${out}…`;
}

function formatScheduleLines(off: SelectionOffering): { text: string; warn?: boolean }[] {
  if (off.scheduleRules.length === 0) {
    if (off.hasUnparsedSchedule) {
      return [{ text: off.rawScheduleRules || '时间未识别', warn: true }];
    }
    return [{ text: '无固定时段' }];
  }
  const lines: { text: string; warn?: boolean }[] = off.scheduleRules.map((rule) => {
    const wk =
      rule.startWeek === rule.endWeek
        ? `${rule.startWeek}周`
        : `${rule.startWeek}-${rule.endWeek}周`;
    const parity = rule.single && rule.double ? '' : rule.single ? '(单)' : '(双)';
    const parts = [
      `周${DAYS[rule.weekday - 1]} ${rule.startClass}-${rule.endClass}节`,
      `${wk}${parity}`,
    ];
    if (rule.location) parts.push(rule.location);
    return { text: parts.join('  ') };
  });
  if (off.hasUnparsedSchedule) {
    lines.push({ text: '部分时间未识别，请以教务处为准', warn: true });
  }
  return lines;
}

function sortOfferings(offerings: SelectionOffering[]): SelectionOffering[] {
  const reqRank = (t: string) => {
    if (t.includes('学科必修')) return 0;
    if (t.includes('必修')) return 1;
    if (t.includes('专业选修')) return 2;
    if (t.includes('选修')) return 3;
    if (t.includes('跨学科')) return 4;
    return 5;
  };
  return [...offerings].sort((a, b) => {
    const aWon = a.status.includes('中选') ? 0 : 1;
    const bWon = b.status.includes('中选') ? 0 : 1;
    if (aWon !== bWon) return aWon - bWon;
    const rDiff = reqRank(a.courseType) - reqRank(b.courseType);
    if (rDiff !== 0) return rDiff;
    return a.name.localeCompare(b.name, 'zh-CN');
  });
}

interface LayoutItem {
  off: SelectionOffering;
  titleText: string;
  teacherText: string;
  typeText: string;
  statusOnly: string;
  pointsOnly: string;
  statusColor: string;
  creditText: string;
  hoursText: string;
  scheduleLines: { text: string; warn?: boolean }[];
  wrappedTitle: string[];
  wrappedSchedule: { text: string; warn?: boolean }[];
  wrappedRemark: string[];
  height: number;
}

export async function exportSelectionImage(params: {
  offerings: SelectionOffering[];
  isDark: boolean;
  semester?: string;
}): Promise<boolean> {
  const { offerings, isDark, semester } = params;
  if (offerings.length === 0) return false;

  const theme = isDark ? DARK_THEME : LIGHT_THEME;
  const sorted = sortOfferings(offerings);
  const totalCredits = sorted.reduce((sum, o) => sum + (o.credits || 0), 0);
  const creditStr = totalCredits.toFixed(2).replace(/\.?0+$/, '');

  const scale = 2;
  const width = 500;
  const padX = 20;
  const padTop = 22;
  const padBottom = 22;
  const cardX = padX;
  const cardW = width - padX * 2;
  const innerPadX = 16;
  const innerW = cardW - innerPadX * 2;
  const headerH = 44;

  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) return false;

  // Measure uniform pill badge width across all exported offerings
  mctx.font = `500 10.5px ${FONT_STACK}`;
  let maxPillW = 0;
  for (const off of sorted) {
    const typeText = isMergedCourseType(off.courseType) ? '通识必修' : off.courseType;
    if (!typeText) continue;
    const label = truncateToWidth(mctx, typeText, 92);
    maxPillW = Math.max(maxPillW, mctx.measureText(label).width + 14);
  }

  const items: LayoutItem[] = sorted.map((off) => {
    const isMerged = isMergedCourseType(off.courseType);
    const titleText = isMerged ? `英语专题 · ${off.name}` : off.name;
    const teacherText = off.teacher || '待定';
    const typeText = isMerged ? '通识必修' : off.courseType;
    const statusOnly = off.status || '';
    const pointsOnly = off.points || '';
    const statusColor = off.status.includes('中选')
      ? theme.red
      : off.status.includes('预选')
        ? theme.primary
        : theme.muted;
    const creditText = off.credits > 0 ? String(off.credits) : '';
    const hoursText = off.hours ? String(off.hours) : '';

    // Reserve space for right-side teacher label on first title line
    mctx.font = `500 12px ${FONT_STACK}`;
    const teacherW = Math.min(mctx.measureText(teacherText).width, innerW * 0.24);
    const titleMaxW = Math.max(120, innerW - teacherW - 14);

    mctx.font = `600 13.5px ${FONT_STACK}`;
    const wrappedTitle = wrapText(mctx, titleText, titleMaxW);

    mctx.font = `400 11.5px ${FONT_STACK}`;
    const rawSchedule = formatScheduleLines(off);
    const wrappedSchedule: { text: string; warn?: boolean }[] = [];
    for (const s of rawSchedule) {
      for (const line of wrapText(mctx, s.text, innerW)) {
        wrappedSchedule.push({ text: line, warn: s.warn });
      }
    }

    mctx.font = `400 11px ${FONT_STACK}`;
    const wrappedRemark = off.remark ? wrapText(mctx, off.remark, innerW) : [];

    let h = 14; // top padding
    h += wrappedTitle.length * 19;
    h += 8; // gap before meta
    h += 20; // uniform pill + credits/hours + status line
    if (wrappedSchedule.length > 0) {
      h += 7 + wrappedSchedule.length * 17;
    }
    if (wrappedRemark.length > 0) {
      h += 5 + wrappedRemark.length * 16;
    }
    h += 14; // bottom padding

    return {
      off,
      titleText,
      teacherText,
      typeText,
      statusOnly,
      pointsOnly,
      statusColor,
      creditText,
      hoursText,
      scheduleLines: rawSchedule,
      wrappedTitle,
      wrappedSchedule,
      wrappedRemark,
      height: h,
    };
  });

  const listGap = 10;
  const cardsTotalH =
    items.reduce((sum, item) => sum + item.height, 0) + Math.max(0, items.length - 1) * listGap;
  const totalH = padTop + headerH + cardsTotalH + padBottom;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = totalH * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;

  ctx.scale(scale, scale);

  // Background
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, width, totalH);

  // Header
  const headerY = padTop;
  ctx.fillStyle = theme.text;
  ctx.font = `700 16px ${FONT_STACK}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('我的选课', padX, headerY + 14);

  ctx.fillStyle = theme.muted;
  ctx.font = `500 12px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  const summary = `${sorted.length} 门  ·  ${creditStr} 学分`;
  ctx.fillText(summary, width - padX, headerY + 14);

  // Cards
  let y = padTop + headerH;
  for (const item of items) {
    drawRoundRect(ctx, cardX, y, cardW, item.height, 12);
    ctx.fillStyle = theme.card;
    ctx.fill();
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    const leftX = cardX + innerPadX;
    const rightX = cardX + cardW - innerPadX;
    let cy = y + 14;

    // Title (left) & teacher (right)
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillStyle = theme.text;
    ctx.font = `600 13.5px ${FONT_STACK}`;
    for (const line of item.wrappedTitle) {
      ctx.fillText(line, leftX, cy);
      cy += 19;
    }

    // Teacher on first line right
    ctx.textBaseline = 'top';
    ctx.textAlign = 'right';
    ctx.fillStyle = theme.primary;
    ctx.font = `500 12px ${FONT_STACK}`;
    ctx.fillText(truncateToWidth(ctx, item.teacherText, innerW * 0.24), rightX, y + 14);

    // Meta line: uniform pill badge + bold credits/hours (left), muted status + bold colored points (right)
    cy += 8;
    const metaCenterY = cy + 10;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    let mx = leftX;
    if (item.typeText) {
      const isMajorReq = item.typeText.includes('学科必修');
      const isMajorElec = item.typeText.includes('专业选修');
      const isReq = item.typeText.includes('必修');
      ctx.font = `500 10.5px ${FONT_STACK}`;
      const label = truncateToWidth(ctx, item.typeText, 92);
      const pillW = maxPillW;
      const pillH = 20;
      drawRoundRect(ctx, mx, cy, pillW, pillH, 6);
      ctx.fillStyle = isMajorReq
        ? theme.purpleBg
        : isMajorElec
          ? theme.lavenderBg
          : isReq
            ? theme.primaryBg
            : theme.mutedBg;
      ctx.fill();
      ctx.fillStyle = isMajorReq
        ? theme.purple
        : isMajorElec
          ? theme.lavender
          : isReq
            ? theme.primary
            : theme.muted;
      ctx.textAlign = 'center';
      ctx.fillText(label, mx + pillW / 2, metaCenterY + 0.5);
      ctx.textAlign = 'left';
      mx += pillW + 10;
    }
    if (item.creditText) {
      ctx.font = `600 11.5px ${FONT_STACK}`;
      ctx.fillStyle = theme.text;
      ctx.fillText(item.creditText, mx, metaCenterY + 0.5);
      mx += ctx.measureText(item.creditText).width + 2;
      ctx.font = `400 11.5px ${FONT_STACK}`;
      ctx.fillStyle = theme.muted;
      ctx.fillText('学分', mx, metaCenterY + 0.5);
      mx += ctx.measureText('学分').width;
    }
    if (item.hoursText) {
      if (item.creditText) mx += 10;
      ctx.font = `600 11.5px ${FONT_STACK}`;
      ctx.fillStyle = theme.text;
      ctx.fillText(item.hoursText, mx, metaCenterY + 0.5);
      mx += ctx.measureText(item.hoursText).width + 2;
      ctx.font = `400 11.5px ${FONT_STACK}`;
      ctx.fillStyle = theme.muted;
      ctx.fillText('学时', mx, metaCenterY + 0.5);
    }

    // Right: muted status + bold colored points + muted 分
    if (item.statusOnly || item.pointsOnly) {
      let rx = rightX;
      ctx.textAlign = 'right';
      if (item.pointsOnly) {
        ctx.font = `400 11px ${FONT_STACK}`;
        ctx.fillStyle = theme.muted;
        ctx.fillText('分', rx, metaCenterY + 0.5);
        rx -= ctx.measureText('分').width + 3;

        ctx.font = `700 13.5px ${FONT_STACK}`;
        ctx.fillStyle = item.statusColor;
        ctx.fillText(item.pointsOnly, rx, metaCenterY);
        rx -= ctx.measureText(item.pointsOnly).width + 4;
      }
      if (item.statusOnly) {
        ctx.font = `400 11px ${FONT_STACK}`;
        ctx.fillStyle = theme.muted;
        ctx.fillText(item.statusOnly, rx, metaCenterY + 0.5);
      }
    }

    ctx.textBaseline = 'top';
    cy += 20;

    // Schedule lines
    if (item.wrappedSchedule.length > 0) {
      cy += 7;
      ctx.textAlign = 'left';
      ctx.font = `400 11.5px ${FONT_STACK}`;
      for (const s of item.wrappedSchedule) {
        ctx.fillStyle = s.warn ? theme.amber : theme.muted;
        ctx.fillText(s.text, leftX, cy);
        cy += 17;
      }
    }

    // Remark
    if (item.wrappedRemark.length > 0) {
      cy += 5;
      ctx.textAlign = 'left';
      ctx.font = `400 11px ${FONT_STACK}`;
      ctx.fillStyle = theme.muted;
      for (const line of item.wrappedRemark) {
        ctx.fillText(line, leftX, cy);
        cy += 16;
      }
    }

    y += item.height + listGap;
  }

  return new Promise<boolean>((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          resolve(false);
          return;
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `福大选课_${semester || '预览'}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        resolve(true);
      },
      'image/png',
    );
  });
}
