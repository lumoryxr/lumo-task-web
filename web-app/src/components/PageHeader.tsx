import type { ReactNode } from "react";

/**
 * The header every list page shares (Habits, Countdown, …): title and one-line
 * subtitle on the left, the page's primary action on the right. Same gutter as
 * the Topbar from `sm` up; a tighter one on phones.
 */
export function PageHeader({ title, sub, action }: { title: string; sub?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-7 pt-6 sm:pt-7 pb-4 flex-shrink-0">
      <div className="min-w-0">
        <h1 className="text-[20px] font-semibold text-text-primary">{title}</h1>
        {sub && <p className="text-[13px] text-text-muted mt-0.5">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

/** A section title with a count chip, e.g. "Today 1/4" or "Past 2". */
export function SectionHeading({ title, count }: { title: string; count?: string }) {
  return (
    <h2 className="flex items-center gap-2 mb-3 text-[14px] font-semibold text-text-primary">
      {title}
      {count !== undefined && (
        <span
          className="rounded-full px-2 text-[11px] font-semibold tabular-nums leading-[20px] text-text-muted"
          style={{ background: "var(--bg-elevated)" }}
        >
          {count}
        </span>
      )}
    </h2>
  );
}
