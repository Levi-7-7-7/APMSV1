import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import useBackClose from '../hooks/useBackClose';
import '../css/ConfirmDialog.css';

/**
 * Reusable in-app confirmation dialog (replaces window.confirm so no
 * "localhost says…" browser popup appears).
 *
 * Props:
 *  open          boolean   – show / hide
 *  title         string
 *  message       string | node
 *  confirmLabel  string    – default "Confirm"
 *  cancelLabel   string    – default "Cancel"
 *  variant       'danger' | 'primary' – colour of the confirm button
 *  icon          node      – optional icon shown in the round badge
 *  loading       boolean   – disables buttons while the action runs
 *  onConfirm     () => void
 *  onCancel      () => void
 */
export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  icon = null,
  loading = false,
  onConfirm,
  onCancel,
}) {
  // Phone Back button = Cancel (ignored while the action is running)
  useBackClose(open, () => { if (!loading) onCancel?.(); });

  const cancelRef = useRef(null);
  const confirmRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    const previouslyFocused = document.activeElement;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Safe default: focus lands on Cancel, so a stray Enter never confirms.
    cancelRef.current?.focus();

    const onKey = (e) => {
      if (e.key === 'Escape' && !loading) {
        e.stopPropagation();
        onCancel?.();
        return;
      }
      if (e.key === 'Tab') {
        // Keep keyboard focus inside the dialog.
        const first = cancelRef.current;
        const last = confirmRef.current;
        if (!first || !last) return;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey, true);

    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = prevOverflow;
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus();
      }
    };
  }, [open, loading, onCancel]);

  if (!open) return null;

  return createPortal(
    <div
      className="confirm-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !loading) onCancel?.();
      }}
    >
      <div
        className="confirm-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-message"
      >
        {icon && <div className={`confirm-icon confirm-icon-${variant}`}>{icon}</div>}
        <h2 id="confirm-dialog-title" className="confirm-title">{title}</h2>
        <p id="confirm-dialog-message" className="confirm-message">{message}</p>
        <div className="confirm-actions">
          <button
            type="button"
            ref={cancelRef}
            className="confirm-btn confirm-btn-cancel"
            onClick={onCancel}
            disabled={loading}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            ref={confirmRef}
            className={`confirm-btn confirm-btn-${variant}`}
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? 'Please wait…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
