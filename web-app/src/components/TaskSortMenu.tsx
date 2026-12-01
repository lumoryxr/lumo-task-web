import { useState } from "react";
import { IconCheck, IconSort } from "@/components/icons";
import { useT } from "@/i18n/useT";
import { SORT_KEYS, type SortDir, type TaskSort, type TaskSortKey } from "@/lib/taskSort";

const KEY_LABEL: Record<TaskSortKey, string> = {
  manual: "sort.manual",
  name: "sort.name",
  successRate: "sort.successRate",
  progress: "sort.progress",
  due: "sort.due",
  risk: "sort.risk",
  value: "sort.value",
};

/**
 * The sort button on a project group's header. Quiet (an icon) while the group
 * is in manual order; once sorted it shows what it is sorted by and which way,
 * so a re-ordered list never looks like it lost its order.
 */
export function TaskSortMenu({
  groupName,
  sort,
  onKey,
  onDir,
}: {
  groupName: string;
  sort: TaskSort;
  onKey: (key: TaskSortKey) => void;
  onDir: (dir: SortDir) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const active = sort.key !== "manual";
  const label = t("sort.menu").replace("{group}", groupName);

  const item = (text: string, checked: boolean, onSelect: () => void) => (
    <button
      key={text}
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      onClick={() => { onSelect(); setOpen(false); }}
      className="w-full flex items-center gap-2 px-3 py-1.5 text-left text-[12.5px] hover:bg-subtle transition-colors"
      style={{ color: checked ? "var(--text-primary)" : "var(--text-secondary)", fontWeight: checked ? 600 : 400 }}
    >
      <span className="w-3 flex-shrink-0" style={{ color: "var(--accent-primary)" }}>
        {checked && <IconCheck size={12} strokeWidth={2.5} />}
      </span>
      {text}
    </button>
  );

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
        data-active={active ? "true" : undefined}
        className={`flex items-center gap-1 h-6 rounded-md text-[11.5px] font-medium transition-colors ${
          active ? "px-1.5" : "w-6 justify-center text-text-muted hover:text-text-primary hover:bg-subtle"
        }`}
        style={
          active
            ? { color: "var(--accent-primary)", background: "var(--accent-fog)", boxShadow: "inset 0 0 0 1px var(--accent-edge)" }
            : undefined
        }
      >
        <IconSort size={12} />
        {active && (
          <>
            <span className="whitespace-nowrap">{t(KEY_LABEL[sort.key])}</span>
            <span aria-hidden="true">{sort.dir === "asc" ? "↑" : "↓"}</span>
          </>
        )}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-[60]" aria-hidden="true" onClick={() => setOpen(false)} />
          <div
            role="menu"
            aria-label={label}
            onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}
            className="absolute right-0 top-full mt-1 z-[61] min-w-[168px] rounded-lg border py-1"
            style={{ background: "var(--bg-elevated)", borderColor: "var(--border-default)", boxShadow: "var(--shadow-lifted)" }}
          >
            <div className="px-3 pt-1 pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-text-faint">
              {t("sort.label")}
            </div>
            {SORT_KEYS.map((key) => item(t(KEY_LABEL[key]), sort.key === key, () => onKey(key)))}
            {active && (
              <>
                <div className="my-1 h-px" style={{ background: "var(--border-faint)" }} />
                {item(t("sort.asc"), sort.dir === "asc", () => onDir("asc"))}
                {item(t("sort.desc"), sort.dir === "desc", () => onDir("desc"))}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
