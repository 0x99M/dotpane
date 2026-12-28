'use client';
// A page title the user can rename by clicking it (canvas UI-BASIC §3.2, pane §3.4). Enter or
// blur saves, Escape cancels.
import { useState } from 'react';

export interface EditableTitleProps {
  name: string;
  /** The input's label, e.g. "Canvas name". */
  label: string;
  maxLength: number;
  onRename: (name: string) => void;
}

export function EditableTitle({ name, label, maxLength, onRename }: EditableTitleProps) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(name);

  if (!editing)
    return (
      <button
        type="button"
        className="-mx-1.5 rounded-row px-1.5 text-left hover:bg-surface"
        title={`Rename (${label.toLowerCase()})`}
        onClick={() => {
          setText(name);
          setEditing(true);
        }}
      >
        {name}
        <span className="sr-only"> (rename)</span>
      </button>
    );

  const finish = (save: boolean) => {
    setEditing(false);
    const next = text.trim();
    if (save && next !== '' && next !== name) onRename(next);
  };
  return (
    <input
      aria-label={label}
      autoFocus
      maxLength={maxLength}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
      }}
      onBlur={() => {
        finish(true);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') finish(true);
        if (e.key === 'Escape') finish(false);
      }}
      className="h-11 w-72 max-w-full rounded-control bg-surface px-3 text-[22px] font-bold shadow-card"
    />
  );
}
