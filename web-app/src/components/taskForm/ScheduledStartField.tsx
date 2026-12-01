import { useT } from "@/i18n/useT";
import { FieldAction, FieldLabel } from "./FieldLabel";

/** A specific start time block (`YYYY-MM-DDTHH:MM`, or "" for none). */
export function ScheduledStartField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useT();
  return (
    <div>
      <FieldLabel action={value ? <FieldAction onClick={() => onChange("")}>{t("edit.clearSchedule")}</FieldAction> : undefined}>
        {t("edit.scheduledStart")}
      </FieldLabel>
      <input
        type="datetime-local"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={t("edit.scheduledStart")}
        className="input"
        style={{ colorScheme: "dark", cursor: "pointer", fontSize: 13, height: 34 }}
      />
    </div>
  );
}
