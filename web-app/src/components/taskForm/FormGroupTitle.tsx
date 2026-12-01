import type { ReactNode } from "react";

/** A quiet divider-with-label that groups related task-form fields. */
export function FormGroupTitle({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 pt-1">
      <span className="text-[11px] font-semibold text-text-muted">{children}</span>
      <span className="flex-1 h-px" style={{ background: "var(--border-faint)" }} />
    </div>
  );
}
