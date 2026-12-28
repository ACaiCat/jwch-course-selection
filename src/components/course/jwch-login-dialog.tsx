import { useEffect, useState } from 'react';
import { Loader2, AlertCircle } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiUrl } from '@/lib/api';
import type { StudentProfile } from '@/types/course';

interface JwchLoginFormProps {
  active?: boolean;
  onLoginSuccess: (data: { studentId: string; profile: StudentProfile | null }) => void;
}

export function JwchLoginForm({ active = true, onLoginSuccess }: JwchLoginFormProps) {
  const [studentId, setStudentId] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!active) {
      setPassword('');
      setError('');
    }
  }, [active]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!studentId.trim() || !password) {
      setError('请输入学号和密码');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(apiUrl('/api/jwch/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentId: studentId.trim(),
          password,
        }),
      });
      const json = (await res.json()) as {
        ok: boolean;
        data?: { studentId: string; profile: StudentProfile | null };
        error?: string;
      };
      if (!json.ok || !json.data) {
        setError(json.error || '登录失败');
        return;
      }
      setPassword('');
      onLoginSuccess(json.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '网络请求失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="jwch-student-id">学号</Label>
        <Input
          id="jwch-student-id"
          value={studentId}
          onChange={(e) => setStudentId(e.target.value)}
          autoComplete="username"
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="jwch-password">密码</Label>
        <Input
          id="jwch-password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
        />
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <Button type="submit" className="w-full" disabled={submitting}>
        {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
        {submitting ? '登录中...' : '登录'}
      </Button>
    </form>
  );
}

interface JwchLoginDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLoginSuccess: (data: { studentId: string; profile: StudentProfile | null }) => void;
}

export function JwchLoginDialog({ open, onOpenChange, onLoginSuccess }: JwchLoginDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[340px] gap-5 p-6">
        <DialogHeader>
          <DialogTitle className="text-base">登录教务处</DialogTitle>
        </DialogHeader>
        <JwchLoginForm
          active={open}
          onLoginSuccess={(data) => {
            onLoginSuccess(data);
            onOpenChange(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
