import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { safeGetStorage, safeSetStorage } from '@/lib/storage';

const STORAGE_PREVIEW_NOTICE_ACK = 'jwch_helper_preview_notice_v1';
const COUNTDOWN_SECONDS = 5;

export function PreviewNoticeDialog() {
  const [open, setOpen] = useState<boolean>(() => safeGetStorage(STORAGE_PREVIEW_NOTICE_ACK) !== '1');
  const [secondsLeft, setSecondsLeft] = useState<number>(COUNTDOWN_SECONDS);

  useEffect(() => {
    if (!open || secondsLeft <= 0) return;
    const timer = window.setTimeout(() => {
      setSecondsLeft((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [open, secondsLeft]);

  const handleConfirm = () => {
    if (secondsLeft > 0) return;
    safeSetStorage(STORAGE_PREVIEW_NOTICE_ACK, '1');
    setOpen(false);
  };

  return (
    <Dialog open={open}>
      <DialogContent
        hideCloseButton
        aria-describedby={undefined}
        className="max-w-[360px] gap-5 p-6"
        onEscapeKeyDown={(e) => e.preventDefault()}
        onPointerDownOutside={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="text-base">使用提醒</DialogTitle>
        </DialogHeader>

        <p className="text-sm leading-relaxed text-foreground">
          本网站仅用于
          <strong className="font-semibold text-red-600 dark:text-red-400">
            预览选课，不能帮你同步到教务处
          </strong>
          ，选课请前往教务系统。
        </p>

        <Button className="w-full" disabled={secondsLeft > 0} onClick={handleConfirm}>
          {secondsLeft > 0 ? `我知道了（${secondsLeft}s）` : '我知道了'}
        </Button>
      </DialogContent>
    </Dialog>
  );
}
