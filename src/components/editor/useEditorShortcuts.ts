import { useEffect, useRef } from 'react';

export interface EditorShortcuts {
  onTool?: (key: 'v' | 't' | 'r') => void;
  onUndo?: () => void; onRedo?: () => void;
  onDelete?: () => void;
  /** Arrow nudge in px; Shift moves 10. */
  onNudge?: (dx: number, dy: number) => void;
}

/** V / T / R pick tools, Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z undo and redo, Delete removes, arrows nudge. Ignored while typing in a field. */
export function useEditorShortcuts(h: EditorShortcuts, enabled = true) {
  const ref = useRef(h);
  ref.current = h;
  useEffect(() => {
    if (!enabled) return;
    const on = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input:not([type="checkbox"]), textarea, select, [contenteditable]:not([contenteditable="false"]), [role="listbox"], [role="menu"]')) return;
      const { onTool, onUndo, onRedo, onDelete, onNudge } = ref.current, k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey;
      if (mod && k === 'z') { e.preventDefault(); (e.shiftKey ? onRedo : onUndo)?.(); }
      else if (mod && k === 'y') { e.preventDefault(); onRedo?.(); }
      else if (!mod && !e.altKey && (k === 'v' || k === 't' || k === 'r') && onTool) { onTool(k); }
      else if ((k === 'delete' || k === 'backspace') && onDelete) { e.preventDefault(); onDelete(); }
      else if (k.startsWith('arrow') && onNudge) {
        const s = e.shiftKey ? 10 : 1;
        e.preventDefault();
        onNudge(k === 'arrowleft' ? -s : k === 'arrowright' ? s : 0, k === 'arrowup' ? -s : k === 'arrowdown' ? s : 0);
      }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [enabled]);
}
