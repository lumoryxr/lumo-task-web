import { create } from "zustand";
import { persist } from "zustand/middleware";
import { api, RequestTimeoutError } from "@/api/client";
import { isConnectionError } from "@/lib/connection";
import { usePetStore } from "@/store/usePetStore";
import { useTasksStore } from "@/store/useTasksStore";
import type { AppSettings, ProviderConfig, PetChatMessage } from "@/types/task";
import type { AiQuota } from "@lumo/contracts";
import { toast } from "@/store/useToastStore";
import { t } from "@/i18n/useT";

/** A provider the user can save their own key for. */
export type AIProvider = "openai" | "deepseek" | "claude" | "custom";
/** Where AI requests go: the site's public model ("lumo") or one of the user's own keys. */
export type AISource = "lumo" | AIProvider;

interface ActivityContext {
  page?: string;
  todayTasks?: { id: string; title: string; quadrant: string }[];
  q1Count?: number;
  recentCompleted?: { title: string; completedAt: string }[];
  locale?: string;
  userName?: string;
}

interface AIStore {
  activeProvider: AISource;
  providerConfigs: Record<string, ProviderConfig>;
  configLoaded: boolean;
  messages: PetChatMessage[];
  loading: boolean;
  chatOpen: boolean;
  cloudEnabled: boolean;
  /** This month's public-AI quota and which source requests use (null until loaded). */
  quota: AiQuota | null;

  loadConfig: () => Promise<void>;
  /** Re-read the quota after AI use. Never throws. */
  refreshQuota: () => Promise<void>;
  /** Make the public Lumo AI the active source. */
  selectLumo: () => Promise<void>;
  /** Delete the saved key for one provider. */
  deleteKey: (provider: AIProvider) => Promise<void>;
  /** Save config for one provider. Pass newKey only when the user entered a new key. */
  saveConfig: (opts: {
    provider: AIProvider;
    newKey?: string | null;
    model?: string | null;
    baseUrl?: string | null;
    setActive?: boolean;
  }) => Promise<void>;
  sendMessage: (text: string, ctx: ActivityContext) => Promise<void>;
  testConnection: (opts: { provider: AIProvider; key?: string; model?: string | null; baseUrl?: string | null; locale: string; userName: string }) => Promise<boolean>;
  fetchWrappedInsight: (messages: { role: "user" | "assistant"; content: string }[], context: { page: string; locale: string }) => Promise<string | null>;
  clearHistory: () => void;
  openChat: () => void;
  closeChat: () => void;
  toggleChat: () => void;
}

const DEFAULT_PROVIDER_CONFIGS: Record<string, ProviderConfig> = {
  openai:   { hasKey: false, model: "gpt-4o-mini",               baseUrl: "https://api.openai.com/v1" },
  deepseek: { hasKey: false, model: "deepseek-chat",             baseUrl: "https://api.deepseek.com" },
  claude:   { hasKey: false, model: "claude-3-5-haiku-20241022", baseUrl: "" },
  custom:   { hasKey: false, model: "",                          baseUrl: "" },
};

export const useAIStore = create<AIStore>()(
  persist(
    (set, get) => ({
      activeProvider: "openai",
      providerConfigs: { ...DEFAULT_PROVIDER_CONFIGS },
      configLoaded: false,
      messages: [],
      loading: false,
      chatOpen: false,
      cloudEnabled: false,
      quota: null,

      async loadConfig() {
        try {
          const s: AppSettings = await api.getSettings();
          set({
            activeProvider: (s.ai_provider ?? "lumo") as AISource,
            providerConfigs: {
              ...DEFAULT_PROVIDER_CONFIGS,
              ...s.ai_provider_configs,
            },
            configLoaded: true,
            cloudEnabled: s.ai_cloud_enabled ?? false,
            quota: s.ai_quota ?? null,
          });
        } catch (e) {
          set({ configLoaded: true });
          if (!isConnectionError(e)) toast.error(t("error.ai.config.load"), e instanceof Error ? e.message : String(e));
        }
      },

      async saveConfig({ provider, newKey, model, baseUrl, setActive }) {
        // Optimistically update local state
        set((s) => ({
          activeProvider: setActive ? provider : s.activeProvider,
          providerConfigs: {
            ...s.providerConfigs,
            [provider]: {
              ...s.providerConfigs[provider],
              hasKey: newKey != null && newKey.trim() !== "" ? true : (s.providerConfigs[provider]?.hasKey ?? false),
              ...(model !== undefined && { model: model ?? "" }),
              ...(baseUrl !== undefined && { baseUrl: baseUrl ?? "" }),
            },
          },
        }));
        try {
          const result = await api.patchSettings({
            ...(setActive ? { ai_provider: provider } : {}),
            ai_configs_update: {
              provider,
              ...(newKey != null ? { key: newKey } : {}),
              ...(model !== undefined ? { model } : {}),
              ...(baseUrl !== undefined ? { baseUrl } : {}),
            },
          });
          // Sync authoritative state from backend
          set({
            activeProvider: (result.ai_provider ?? provider) as AISource,
            providerConfigs: { ...DEFAULT_PROVIDER_CONFIGS, ...result.ai_provider_configs },
            quota: result.ai_quota ?? get().quota,
          });
        } catch (e) {
          toast.error(t("error.ai.config.save"), e instanceof Error ? e.message : String(e));
          throw e;
        }
      },

      async refreshQuota() {
        try {
          set({ quota: await api.aiQuota() });
        } catch {
          // Quota display is best-effort; the next settings load catches up.
        }
      },

      async selectLumo() {
        const prev = get().activeProvider;
        set({ activeProvider: "lumo" });
        try {
          const result = await api.patchSettings({ ai_provider: "lumo" });
          set({
            activeProvider: (result.ai_provider ?? "lumo") as AISource,
            quota: result.ai_quota ?? get().quota,
          });
        } catch (e) {
          set({ activeProvider: prev });
          toast.error(t("error.ai.config.save"), e instanceof Error ? e.message : String(e));
          throw e;
        }
      },

      async deleteKey(provider) {
        try {
          const result = await api.patchSettings({ ai_configs_update: { provider, key: "" } });
          set({
            activeProvider: (result.ai_provider ?? get().activeProvider) as AISource,
            providerConfigs: { ...DEFAULT_PROVIDER_CONFIGS, ...result.ai_provider_configs },
            quota: result.ai_quota ?? get().quota,
          });
        } catch (e) {
          toast.error(t("error.ai.config.save"), e instanceof Error ? e.message : String(e));
          throw e;
        }
      },

      async sendMessage(text, ctx) {
        const userMsg: PetChatMessage = { role: "user", content: text, ts: Date.now() };
        set((s) => ({ messages: [...s.messages, userMsg], loading: true }));

        const history = get().messages.slice(-20).map(({ role, content }) => ({ role, content }));

        try {
          const res = await api.petChat({ messages: history, context: ctx });
          const assistantMsg: PetChatMessage = {
            role: "assistant",
            content: res.reply,
            ts: Date.now(),
            ...(res.toolsUsed?.length ? { toolsUsed: res.toolsUsed } : {}),
          };
          set((s) => ({ messages: [...s.messages, assistantMsg], loading: false }));
          usePetStore.getState().setMood(res.mood);
          setTimeout(() => usePetStore.getState().setMood("idle"), 8000);
          if (res.toolsUsed?.length) {
            useTasksStore.getState().load();
          }
          // Keep the usage bar in Settings current.
          void get().refreshQuota();
        } catch (err: unknown) {
          // A timeout is "the AI was too slow", not a broken app: say that in
          // plain words instead of showing the raw request URL.
          const detail = err instanceof RequestTimeoutError
            ? t("ai.chat.timeout")
            : err instanceof Error ? err.message : String(err);
          set((s) => ({
            messages: [
              ...s.messages,
              { role: "assistant", content: `⚠ ${detail}`, ts: Date.now() },
            ],
            loading: false,
          }));
          toast.error(t("error.ai.chat"), detail);
        }
      },

      async testConnection({ provider, key, model, baseUrl, locale, userName }) {
        await get().saveConfig({ provider, newKey: key ?? null, model: model ?? null, baseUrl: baseUrl ?? null, setActive: true });
        const res = await api.petChat({
          messages: [{ role: "user", content: "ping" }],
          context: { locale, userName },
        });
        return !res.fallback;
      },

      async fetchWrappedInsight(messages, context) {
        try {
          const res = await api.petChat({ messages, context });
          return res.reply ?? null;
        } catch {
          return null;
        }
      },

      clearHistory: () => set({ messages: [] }),
      openChat: () => set({ chatOpen: true }),
      closeChat: () => set({ chatOpen: false }),
      toggleChat: () => set((s) => ({ chatOpen: !s.chatOpen })),
    }),
    {
      name: "lumo-ai",
      partialize: (s) => ({ messages: s.messages.slice(-50) }),
    }
  )
);
