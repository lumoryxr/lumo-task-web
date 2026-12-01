import { useT } from "@/i18n/useT";
import type { ProjectSection, ProjectStage } from "@/types/task";
import { FieldLabel } from "./FieldLabel";

/**
 * Where the task sits inside its project: the group (section) and the stage in
 * the project's workflow. Each picker shows only when the project has some.
 */
export function ProjectPlacementFields({
  sections,
  stages,
  sectionId,
  stageId,
  onSectionChange,
  onStageChange,
}: {
  sections: ProjectSection[];
  stages: ProjectStage[];
  sectionId: string | null;
  stageId: string | null;
  onSectionChange: (id: string | null) => void;
  onStageChange: (id: string | null) => void;
}) {
  const t = useT();
  if (sections.length === 0 && stages.length === 0) return null;
  const selectStyle = { colorScheme: "dark" as const, cursor: "pointer", fontSize: 13, height: 34 };
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {sections.length > 0 && (
        <div>
          <FieldLabel>{t("edit.section")}</FieldLabel>
          <select
            value={sectionId ?? ""}
            onChange={(e) => onSectionChange(e.target.value || null)}
            aria-label={t("edit.section")}
            className="input"
            style={selectStyle}
          >
            <option value="">{t("edit.section.none")}</option>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>
      )}
      {stages.length > 0 && (
        <div>
          <FieldLabel>{t("edit.stage")}</FieldLabel>
          <select
            value={stageId ?? ""}
            onChange={(e) => onStageChange(e.target.value || null)}
            aria-label={t("edit.stage")}
            className="input"
            style={selectStyle}
          >
            <option value="">{t("edit.stage.none")}</option>
            {stages.map((s, i) => (
              <option key={s.id} value={s.id}>{`${i + 1}. ${s.name}`}</option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
