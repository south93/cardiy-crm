'use client';

import type { InspectionData } from '@cardiy/shared';
import { Alert, Button, Card } from '@cardiy/ui';
import { Camera, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { clearOcrHandoff, ocrImage, peekOcrHandoff } from '@/lib/ai-assistant';
import { ApiError } from '@/lib/api';

/** Chụp phiếu kiểm tra viết tay → AI đọc → điền sẵn vào phiếu (KTV xem lại rồi bấm Lưu) */
export function OcrInspectionFill({ orderId, plate, onApply }: { orderId: string; plate: string | null; onApply: (data: InspectionData) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<InspectionData | null>(null);

  useEffect(() => setHandoff(peekOcrHandoff(orderId)), [orderId]);

  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setErr(null);
    setWarn(null);
    try {
      const r = await ocrImage(file);
      if (!r.inspection || !r.result) {
        setErr('AI không đọc ra được phiếu kiểm tra trong ảnh. Chụp thẳng, đủ sáng, rõ cả trang rồi thử lại.');
        return;
      }
      const norm = (s: string | null | undefined) => (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (r.result.plate && plate && norm(r.result.plate) !== norm(plate)) setWarn(`Biển số trên ảnh (${r.result.plate}) khác biển số của đơn (${plate}). Kiểm tra lại có đúng phiếu không.`);
      onApply(r.inspection);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Không đọc được ảnh, thử lại sau');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  }

  return (
    <Card className="space-y-2 border-lav-100 bg-lav-100/40 p-4" data-testid="ocr-fill">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-700">
          <Sparkles className="h-4 w-4 text-lav-700" /> Có phiếu giấy viết tay?
        </div>
        <Button variant="outline" disabled={busy} onClick={() => input.current?.click()} data-testid="ocr-fill-btn">
          <Camera className="h-4 w-4" /> {busy ? 'AI đang đọc…' : 'Chụp / chọn ảnh phiếu'}
        </Button>
        <input ref={input} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => pick(e.target.files?.[0])} data-testid="ocr-fill-input" />
      </div>
      <p className="text-xs text-slate-500">AI đọc lốp (size, gai, áp suất, DOT), các hạng mục an toàn, ghi chú và điền sẵn vào phiếu bên dưới. Kiểm tra lại rồi mới bấm Lưu.</p>
      {handoff && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-sm">
          <span>Có kết quả đọc ảnh từ trang Hỏi AI cho đơn này.</span>
          <Button
            onClick={() => {
              onApply(handoff);
              clearOcrHandoff();
              setHandoff(null);
            }}
            data-testid="ocr-handoff-apply"
          >
            Điền vào phiếu
          </Button>
        </div>
      )}
      {warn && <Alert tone="peach">{warn}</Alert>}
      {err && <Alert>{err}</Alert>}
    </Card>
  );
}
