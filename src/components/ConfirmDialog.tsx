import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Trash2, X } from 'lucide-react';

export interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'normal';
  onConfirm: () => void | Promise<void>;
}

interface ConfirmDialogProps {
  request: ConfirmRequest;
  onClose: () => void;
}

export default function ConfirmDialog({ request, onClose }: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [busy, onClose]);

  const handleConfirm = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await request.onConfirm();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-layer" data-modal-open onClick={() => { if (!busy) onClose(); }}>
      <div
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-desc"
        onClick={(event) => event.stopPropagation()}
      >
        <button type="button" className="modal-x" aria-label="关闭" onClick={onClose} disabled={busy}>
          <X size={17} />
        </button>
        <div className={`confirm-icon${request.tone === 'danger' ? ' is-danger' : ''}`}>
          {request.tone === 'danger' ? <Trash2 size={21} /> : <span>纸</span>}
        </div>
        <h2 id="confirm-title">{request.title}</h2>
        <p id="confirm-desc">{request.message}</p>
        <div className="confirm-actions">
          <button ref={cancelRef} type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>
            {request.cancelLabel || '先留着'}
          </button>
          <button
            type="button"
            className={`btn ${request.tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
            onClick={() => void handleConfirm()}
            disabled={busy}
          >
            {busy && <LoaderCircle size={15} className="spin" />}
            {request.confirmLabel || '确定'}
          </button>
        </div>
      </div>
    </div>
  );
}
