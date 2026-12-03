'use client';

import { type ReactNode, useEffect, useId, useRef, useState } from 'react';

interface HighRiskConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  requireReason?: boolean;
  danger?: boolean;
  loading?: boolean;
  children?: ReactNode;
  onClose: () => void;
  onConfirm: (reason: string) => void | Promise<void>;
}

export function HighRiskConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确认执行并记入审计',
  requireReason = true,
  danger = false,
  loading = false,
  children,
  onClose,
  onConfirm,
}: HighRiskConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();
  const reasonId = useId();
  const [reason, setReason] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      setReason('');
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);

    // Light-dismiss fallback where native <dialog closedby="any"> is unsupported (e.g. Safari)
    const supportsClosedBy =
      typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
    };

    if (!supportsClosedBy) {
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      if (!supportsClosedBy) {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      }
    };
  }, [onClose]);

  const canSubmit = !requireReason || reason.trim().length >= 4;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="m-auto w-full max-w-lg rounded-2xl border border-[#e1ded4] bg-[#fdfcf9] p-6 text-[#18201b] shadow-xl"
    >
      <h1 id={titleId} className="text-lg font-semibold text-[#18201b]">
        {title}
      </h1>
      <p className="mt-2 text-sm text-[#5b645e]">{description}</p>

      {children ? <div className="mt-4">{children}</div> : null}

      {requireReason ? (
        <div className="mt-4">
          <label htmlFor={reasonId} className="block text-xs font-medium text-[#5b645e]">
            必填操作原因 / 关联工单号（不少于 4 个字，将永久写入不可篡改审计日志）
          </label>
          <textarea
            id={reasonId}
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="例如：工单 #OPS-20261130 核对修复预算桶月度汇总偏差"
            className="mt-1.5 w-full rounded-xl border border-[#e1ded4] bg-[#f5f4ef] px-3 py-2 text-sm focus:border-[#1d6b52] focus:outline-none"
          />
        </div>
      ) : null}

      <div className="mt-6 flex items-center justify-end gap-3">
        <form method="dialog">
          <button
            type="submit"
            value="cancel"
            autoFocus
            className="rounded-xl border border-[#d4d0c4] px-4 py-2 text-sm font-medium text-[#18201b] hover:bg-[#efede6]"
          >
            取消
          </button>
        </form>
        <button
          type="button"
          disabled={!canSubmit || loading}
          onClick={() => void onConfirm(reason.trim())}
          className={`min-h-10 rounded-xl px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 ${
            danger ? 'bg-[var(--danger-terra)] hover:bg-[var(--danger-hover)]' : 'bg-[var(--brand-color)] hover:bg-[var(--brand-hover)]'
          }`}
        >
          <span className={`btn-label-morph ${loading ? 'is-busy' : ''}`}>
            {loading ? '正在执行并记审计…' : confirmLabel}
          </span>
        </button>
      </div>
    </dialog>
  );
}
