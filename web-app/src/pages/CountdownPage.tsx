import { useMemo, useState } from "react";
import { PageHeader, SectionHeading } from "@/components/PageHeader";
import { useNavigate } from "react-router-dom";
import { CountdownCard } from "@/components/CountdownCard";
import { CountdownFormModal } from "@/components/CountdownFormModal";
import { IconCountdown, IconPlus } from "@/components/icons";
import { EmptyState } from "@/components/EmptyState";
import { CountdownListSkeleton } from "@/components/skeletons";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { useT } from "@/i18n/useT";
import { useAppStore } from "@/store/useAppStore";
import { selectIsSignedIn, useAuthStore } from "@/store/useAuthStore";
import { useCountdownStore } from "@/store/useCountdownStore";
import type { CountdownEvent } from "@/types/task";
import { splitCountdowns } from "@/utils/countdown";

export function CountdownPage() {
  const t = useT();
  const navigate = useNavigate();
  const locale = useAppStore((s) => s.locale);
  const isSignedIn = useAuthStore(selectIsSignedIn);
  const userId = useAuthStore((s) => s.user.id);
  const { events, loaded, create, update, remove } = useCountdownStore();
  const [modalOpen, setModalOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<CountdownEvent | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  // Upcoming: today first, then soonest. Past: most recent first.
  const { upcoming, past } = useMemo(() => splitCountdowns(events), [events]);
  const [next, ...laterUpcoming] = upcoming;

  // Auth gate — countdown data is per-user, not available in local mode
  if (!isSignedIn) {
    return (
      <div style={{
        height: "100%", display: "flex", flexDirection: "column",
        alignItems: "center", justifyContent: "center",
        gap: 16, textAlign: "center", padding: "32px",
      }}>
        <div style={{
          width: 64, height: 64, borderRadius: "50%",
          background: "var(--bg-elevated)",
          border: "1px solid var(--border-default)",
          display: "flex", alignItems: "center", justifyContent: "center",
          color: "var(--text-faint)",
        }}>
          <IconCountdown size={28} />
        </div>
        <div>
          <div style={{ fontSize: 16, fontWeight: 600, color: "var(--text-primary)", marginBottom: 6 }}>
            {t("auth.required.title")}
          </div>
          <div style={{ fontSize: 13, color: "var(--text-muted)", maxWidth: 280 }}>
            {t("auth.required.countdown")}
          </div>
        </div>
        <button
          onClick={() => navigate("/login")}
          style={{
            marginTop: 8, padding: "9px 24px",
            borderRadius: "var(--radius-md)",
            border: "1px solid var(--accent-edge)",
            background: "var(--accent-fog)",
            color: "var(--accent-primary)",
            fontSize: 13, fontWeight: 600, cursor: "pointer",
          }}
        >
          {t("auth.login.btn")}
        </button>
      </div>
    );
  }

  function openCreate() {
    setEditTarget(null);
    setModalOpen(true);
  }

  function openEdit(ev: CountdownEvent) {
    setEditTarget(ev);
    setModalOpen(true);
  }

  async function handleSave(values: Omit<CountdownEvent, "id" | "createdAt">) {
    // Await the round-trip so the modal can show a spinner and only close on
    // success (a throw keeps the modal open for retry).
    if (editTarget) {
      await update(userId, editTarget.id, values);
    } else {
      await create(userId, values);
    }
  }

  function handleDelete(id: string) {
    setDeleteId(id);
  }

  function confirmDelete() {
    if (deleteId) remove(userId, deleteId);
    setDeleteId(null);
  }

  return (
    <div className="flex flex-col h-full overflow-hidden">
      <PageHeader
        title={t("countdown.title")}
        sub={t("countdown.sub")}
        action={
          <button type="button" onClick={openCreate} className="btn btn-primary flex-shrink-0">
            <IconPlus size={14} />
            {t("countdown.add")}
          </button>
        }
      />

      <div className="flex-1 overflow-y-auto px-4 sm:px-7 pb-8">
        {/* First paint while events are still loading and nothing is cached: show
            the skeleton so we don't flash the "no countdowns yet" empty state
            before the list resolves (mirrors the projects fix #293). */}
        {!loaded && events.length === 0 ? (
          <CountdownListSkeleton />
        ) : events.length === 0 ? (
          <EmptyState
            icon={<IconCountdown size={28} />}
            title={t("countdown.empty.title")}
            subtitle={t("countdown.empty.sub")}
            cta={{ label: t("countdown.add"), onClick: openCreate }}
          />
        ) : (
          <div className="flex flex-col gap-7">
            {/* The soonest event, large: what the page is about at a glance. */}
            {next && (
              <CountdownCard event={next} locale={locale} onEdit={openEdit} onDelete={handleDelete} variant="featured" />
            )}

            {laterUpcoming.length > 0 && (
              <section aria-label={t("countdown.upcoming")}>
                <SectionHeading title={t("countdown.upcoming")} count={String(laterUpcoming.length)} />
                <ul
                  aria-label={t("countdown.upcoming")}
                  className="grid gap-3 m-0 p-0 list-none"
                  style={{ gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 260px), 1fr))" }}
                >
                  {laterUpcoming.map((ev) => (
                    <li key={ev.id} className="flex flex-col [&>*]:flex-1">
                      <CountdownCard event={ev} locale={locale} onEdit={openEdit} onDelete={handleDelete} />
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Past events matter less: a quiet list, not a wall of cards. */}
            {past.length > 0 && (
              <section aria-label={t("countdown.past")}>
                <SectionHeading title={t("countdown.past")} count={String(past.length)} />
                <ul aria-label={t("countdown.past")} className="surface-card m-0 p-0 list-none overflow-visible">
                  {past.map((ev) => (
                    <CountdownCard key={ev.id} event={ev} locale={locale} onEdit={openEdit} onDelete={handleDelete} variant="row" />
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
      </div>

      {/* Create / Edit modal */}
      {modalOpen && (
        <CountdownFormModal
          event={editTarget}
          onSave={handleSave}
          onClose={() => setModalOpen(false)}
        />
      )}

      {/* Delete confirm */}
      <ConfirmDialog
        open={deleteId !== null}
        danger
        title={t("countdown.delete.confirm.title")}
        message={t("countdown.delete.confirm")}
        detail={events.find((e) => e.id === deleteId)?.title}
        confirmLabel={t("countdown.menu.delete")}
        cancelLabel={t("countdown.btn.cancel")}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteId(null)}
      />
    </div>
  );
}
