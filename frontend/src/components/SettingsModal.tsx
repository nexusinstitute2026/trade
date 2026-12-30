"use client";

import React, { useEffect, useState } from "react";
import { Download, RotateCcw, Save, Send, Upload, X } from "lucide-react";
import {
  DEFAULT_AI_MODELS,
  GROQ_FALLBACK_MODELS,
  sendTelegramMessage,
  testAIProviderConnection,
  type AIProviderEntry,
  type BotCategory,
  type LanguageCode,
  type RiskMode,
  type UserConfig,
} from "@profithub/shared";
import type {
  AppSettings,
  AutoTradeSettings,
} from "@/hooks/useScannerEngine";
import type { Translations } from "@/lib/i18n";

interface SettingsModalProps {
  t: Translations;
  open: boolean;
  settings: AppSettings;
  config: UserConfig;
  autoTrade: AutoTradeSettings;
  onUpdateConfig: (patch: Partial<UserConfig>) => void;
  onSaveAutoTrade: (next: AutoTradeSettings) => void;
  onClose: () => void;
  onSave: (next: AppSettings) => void;
}

type SettingsTab = "ALL" | "TRADING" | "AI_TELEGRAM" | "DERIV" | "SYSTEM";

const BOT_CATEGORIES: Array<{ id: "ALL" | BotCategory; label: string }> = [
  { id: "ALL", label: "All Categories" },
  { id: "RISE_FALL", label: "Rise / Fall" },
  { id: "EVEN_ODD", label: "Even / Odd" },
  { id: "OVER_UNDER", label: "Over / Under" },
  { id: "MATCHES_DIFFERS", label: "Matches / Differs" },
  { id: "HIGHER_LOWER", label: "Higher / Lower" },
  { id: "ACCUMULATOR", label: "Accumulator" },
  { id: "MIXED_ADAPTIVE", label: "Mixed / Adaptive" },
];

export function SettingsModal({
  t,
  open,
  settings,
  config,
  autoTrade,
  onUpdateConfig,
  onSaveAutoTrade,
  onClose,
  onSave,
}: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>("ALL");
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [draftAutoTrade, setDraftAutoTrade] =
    useState<AutoTradeSettings>(autoTrade);
  const [draftBalance, setDraftBalance] = useState<number>(config.balanceUsd);
  const [draftRiskMode, setDraftRiskMode] = useState<RiskMode>(config.riskMode);
  const [draftCategory, setDraftCategory] = useState<"ALL" | BotCategory>(
    config.categoryFilter
  );
  const [draftLanguage, setDraftLanguage] = useState<LanguageCode>(
    config.language
  );
  const [draftSound, setDraftSound] = useState<boolean>(config.soundAlerts);
  const [profitTarget, setProfitTarget] = useState<number>(
    config.dailyProfitTargetUsd ?? 10
  );
  const [lossLimit, setLossLimit] = useState<number>(
    config.dailyLossLimitUsd ?? 10
  );
  const [backupJson, setBackupJson] = useState("");
  const [backupMsg, setBackupMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [tgTesting, setTgTesting] = useState(false);
  const [tgStatus, setTgStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [aiTestingProvider, setAiTestingProvider] = useState<string | null>(
    null
  );
  const [aiTestResults, setAiTestResults] = useState<
    Record<string, { ok: boolean; message: string }>
  >({});

  useEffect(() => {
    if (open) {
      setDraft(settings);
      setDraftAutoTrade(autoTrade);
      setDraftBalance(config.balanceUsd);
      setDraftRiskMode(config.riskMode);
      setDraftCategory(config.categoryFilter);
      setDraftLanguage(config.language);
      setDraftSound(config.soundAlerts);
      setProfitTarget(config.dailyProfitTargetUsd ?? 10);
      setLossLimit(config.dailyLossLimitUsd ?? 10);
      setTgStatus(null);
      setAiTestResults({});
      setBackupMsg(null);
    }
  }, [
    open,
    settings,
    autoTrade,
    config.balanceUsd,
    config.riskMode,
    config.categoryFilter,
    config.language,
    config.soundAlerts,
    config.dailyProfitTargetUsd,
    config.dailyLossLimitUsd,
  ]);

  if (!open) return null;

  const updateProvider = (
    idx: number,
    patch: Partial<AIProviderEntry>
  ) => {
    setDraft((prev) => ({
      ...prev,
      aiProviders: prev.aiProviders.map((p, i) =>
        i === idx ? { ...p, ...patch } : p
      ),
    }));
  };

  const updateFirebaseField = (
    field:
      | "apiKey"
      | "authDomain"
      | "databaseURL"
      | "projectId"
      | "storageBucket"
      | "messagingSenderId"
      | "appId",
    value: string
  ) => {
    setDraft((prev) => ({
      ...prev,
      firebaseConfig: {
        apiKey: prev.firebaseConfig?.apiKey ?? "",
        authDomain: prev.firebaseConfig?.authDomain ?? "",
        databaseURL: prev.firebaseConfig?.databaseURL ?? "",
        projectId: prev.firebaseConfig?.projectId ?? "",
        storageBucket: prev.firebaseConfig?.storageBucket ?? "",
        messagingSenderId: prev.firebaseConfig?.messagingSenderId ?? "",
        appId: prev.firebaseConfig?.appId ?? "",
        [field]: value,
      },
    }));
  };

  const handleTestTelegram = async () => {
    setTgTesting(true);
    setTgStatus(null);
    try {
      const useBackend =
        !draft.preferBrowserMode && Boolean(draft.backendUrl.trim());
      if (useBackend) {
        const res = await fetch(`${draft.backendUrl}/api/alerts/telegram/test`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(draft.telegram),
        });
        const data = (await res.json()) as { ok: boolean; error?: string };
        setTgStatus({
          ok: data.ok,
          message: data.ok
            ? "Test alert sent via backend!"
            : data.error || "Failed to send test alert",
        });
      } else {
        const res = await sendTelegramMessage(
          draft.telegram.botToken,
          draft.telegram.chatId,
          `✅ <b>ProfitHub AI Scanner — Test Alert</b>\n\nTelegram live alerts are connected! Min confidence: <b>${draft.telegram.minConfidence}%</b>`
        );
        setTgStatus({
          ok: res.ok,
          message: res.ok
            ? "Test alert sent!"
            : res.error || "Failed to send test alert",
        });
      }
    } catch (err) {
      setTgStatus({
        ok: false,
        message:
          err instanceof Error ? err.message : "Failed to send test alert",
      });
    } finally {
      setTgTesting(false);
    }
  };

  const handleTestAI = async (providerEntry: AIProviderEntry) => {
    setAiTestingProvider(providerEntry.provider);
    try {
      const useBackend =
        !draft.preferBrowserMode && Boolean(draft.backendUrl.trim());
      if (useBackend) {
        const res = await fetch(`${draft.backendUrl}/api/ai/test`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: providerEntry }),
        });
        const data = (await res.json()) as { ok: boolean; message: string };
        setAiTestResults((prev) => ({
          ...prev,
          [providerEntry.provider]: data,
        }));
      } else {
        const res = await testAIProviderConnection(providerEntry);
        setAiTestResults((prev) => ({
          ...prev,
          [providerEntry.provider]: res,
        }));
      }
    } catch (err) {
      setAiTestResults((prev) => ({
        ...prev,
        [providerEntry.provider]: {
          ok: false,
          message: err instanceof Error ? err.message : "Test failed",
        },
      }));
    } finally {
      setAiTestingProvider(null);
    }
  };

  const handleExportBackup = async () => {
    const exported = JSON.stringify(
      {
        settings: draft,
        config: {
          balanceUsd: draftBalance,
          riskMode: draftRiskMode,
          categoryFilter: draftCategory,
          language: draftLanguage,
          soundAlerts: draftSound,
          dailyProfitTargetUsd: profitTarget,
          dailyLossLimitUsd: lossLimit,
        },
        autoTradePrefs: {
          demoOnly: draftAutoTrade.demoOnly,
          maxStakeUsd: draftAutoTrade.maxStakeUsd,
        },
      },
      null,
      2
    );
    setBackupJson(exported);
    try {
      await navigator.clipboard.writeText(exported);
      setBackupMsg({
        ok: true,
        text:
          draftLanguage === "si"
            ? "Settings JSON copy විය (Deriv token ආරක්ෂාව සඳහා ඇතුළත් කර නැත)."
            : "Settings JSON copied to clipboard (Deriv token excluded for safety).",
      });
    } catch {
      setBackupMsg({
        ok: true,
        text:
          draftLanguage === "si"
            ? "පහත JSON එක copy කරගන්න."
            : "JSON generated below — copy it manually.",
      });
    }
  };

  const handleImportBackup = () => {
    try {
      const parsed = JSON.parse(backupJson) as {
        settings?: Partial<AppSettings>;
        config?: Partial<UserConfig>;
        autoTradePrefs?: Partial<AutoTradeSettings>;
      };
      if (parsed.settings) {
        setDraft((prev) => ({
          ...prev,
          ...parsed.settings,
          telegram: {
            ...prev.telegram,
            ...parsed.settings?.telegram,
            minConfidence: Math.max(
              90,
              parsed.settings?.telegram?.minConfidence ?? 90
            ),
          },
        }));
      }
      if (parsed.config) {
        if (typeof parsed.config.balanceUsd === "number")
          setDraftBalance(parsed.config.balanceUsd);
        if (parsed.config.riskMode) setDraftRiskMode(parsed.config.riskMode);
        if (parsed.config.categoryFilter)
          setDraftCategory(parsed.config.categoryFilter);
        if (parsed.config.language) setDraftLanguage(parsed.config.language);
        if (typeof parsed.config.soundAlerts === "boolean")
          setDraftSound(parsed.config.soundAlerts);
        if (typeof parsed.config.dailyProfitTargetUsd === "number")
          setProfitTarget(parsed.config.dailyProfitTargetUsd);
        if (typeof parsed.config.dailyLossLimitUsd === "number")
          setLossLimit(parsed.config.dailyLossLimitUsd);
      }
      if (parsed.autoTradePrefs) {
        setDraftAutoTrade((prev) => ({
          ...prev,
          demoOnly: parsed.autoTradePrefs?.demoOnly !== false,
          maxStakeUsd: parsed.autoTradePrefs?.maxStakeUsd ?? prev.maxStakeUsd,
        }));
      }
      setBackupMsg({
        ok: true,
        text:
          draftLanguage === "si"
            ? "Settings load විය! Save Settings click කර තහවුරු කරන්න."
            : "Settings imported! Click Save Settings to apply.",
      });
    } catch {
      setBackupMsg({
        ok: false,
        text:
          draftLanguage === "si"
            ? "වලංගු JSON එකක් ඇතුළත් කරන්න."
            : "Invalid JSON format.",
      });
    }
  };

  const handleResetDefaults = () => {
    setDraft((prev) => ({
      ...prev,
      preferBrowserMode: true,
      derivAppId: "1089",
      aiProviders: [
        {
          provider: "groq",
          enabled: Boolean(prev.aiProviders[0]?.apiKey),
          apiKey: prev.aiProviders[0]?.apiKey ?? "",
          model: DEFAULT_AI_MODELS.groq,
        },
      ],
      telegram: {
        ...prev.telegram,
        minConfidence: 90,
      },
    }));
    setDraftBalance(100);
    setDraftRiskMode("BALANCED");
    setDraftCategory("ALL");
    setDraftSound(true);
    setProfitTarget(10);
    setLossLimit(10);
    setDraftAutoTrade((prev) => ({ ...prev, demoOnly: true, maxStakeUsd: 5 }));
    setBackupMsg({
      ok: true,
      text:
        draftLanguage === "si"
          ? "මූලික සැකසුම් (Groq + 90% Telegram + Demo Lock) සකසන ලදී."
          : "Reset to clean defaults (Groq + 90% Telegram + Demo Lock).",
    });
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateConfig({
      balanceUsd: Math.max(1, Number(draftBalance) || 100),
      riskMode: draftRiskMode,
      categoryFilter: draftCategory,
      language: draftLanguage,
      soundAlerts: draftSound,
      dailyProfitTargetUsd: Math.max(0, Number(profitTarget) || 0),
      dailyLossLimitUsd: Math.max(0, Number(lossLimit) || 0),
    });
    onSaveAutoTrade({
      ...draftAutoTrade,
      maxStakeUsd: Math.max(0.35, Number(draftAutoTrade.maxStakeUsd) || 5),
    });
    onSave(draft);
    onClose();
  };

  const showTrading = activeTab === "ALL" || activeTab === "TRADING";
  const showAiTg = activeTab === "ALL" || activeTab === "AI_TELEGRAM";
  const showDeriv = activeTab === "ALL" || activeTab === "DERIV";
  const showSystem = activeTab === "ALL" || activeTab === "SYSTEM";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <form
        onSubmit={handleSave}
        className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-slate-700 bg-surface-900 p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <h2 className="text-lg font-bold text-white">{t.settingsTitle}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-surface-800 p-2 text-slate-300 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Category Filter Tabs */}
        <div className="mt-3 flex flex-wrap gap-1.5 border-b border-slate-800 pb-3 text-xs">
          {(
            [
              { id: "ALL", labelEn: "All Controls", labelSi: "සියල්ල" },
              { id: "TRADING", labelEn: "Trading & Risk", labelSi: "Trading සහ අවදානම" },
              { id: "AI_TELEGRAM", labelEn: "Groq AI & Telegram", labelSi: "Groq AI සහ Telegram" },
              { id: "DERIV", labelEn: "Deriv Auto-Trade", labelSi: "Deriv Auto-Trade" },
              { id: "SYSTEM", labelEn: "Hosting, Firebase & Backup", labelSi: "Hosting සහ Backup" },
            ] as Array<{ id: SettingsTab; labelEn: string; labelSi: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-lg px-3 py-1.5 font-semibold transition ${
                activeTab === tab.id
                  ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/50"
                  : "bg-surface-800 text-slate-400 hover:text-white"
              }`}
            >
              {draftLanguage === "si" ? tab.labelSi : tab.labelEn}
            </button>
          ))}
        </div>

        {/* Trading, Risk, Language & Sound */}
        {showTrading && (
          <div className="mt-4 rounded-xl border border-slate-800 bg-surface-950/60 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
              {draftLanguage === "si"
                ? "🎯 Scanner, අවදානම් සහ භාෂා පාලනය"
                : "🎯 Scanner, Risk, Language & Sound Controls"}
            </h3>
            <div className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
              <label className="block">
                <span className="text-slate-300">{t.balanceLabel}</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={draftBalance}
                  onChange={(e) => setDraftBalance(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white"
                />
              </label>

              <label className="block">
                <span className="text-slate-300">{t.riskModeLabel}</span>
                <select
                  value={draftRiskMode}
                  onChange={(e) => setDraftRiskMode(e.target.value as RiskMode)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white"
                >
                  <option value="SAFE">Safe (Low Risk)</option>
                  <option value="BALANCED">Balanced</option>
                  <option value="AGGRESSIVE">Aggressive</option>
                </select>
              </label>

              <label className="block">
                <span className="text-slate-300">{t.strategyFilterLabel}</span>
                <select
                  value={draftCategory}
                  onChange={(e) =>
                    setDraftCategory(e.target.value as "ALL" | BotCategory)
                  }
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white"
                >
                  {BOT_CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="text-slate-300">
                  {draftLanguage === "si" ? "භාෂාව (Language)" : "Language"}
                </span>
                <select
                  value={draftLanguage}
                  onChange={(e) =>
                    setDraftLanguage(e.target.value as LanguageCode)
                  }
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white"
                >
                  <option value="si">සිංහල (Sinhala)</option>
                  <option value="en">English</option>
                </select>
              </label>
            </div>

            <label className="mt-3 inline-flex items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={draftSound}
                onChange={(e) => setDraftSound(e.target.checked)}
                className="rounded border-slate-600 bg-surface-900 text-emerald-500"
              />
              {draftLanguage === "si"
                ? "ප්‍රබල සංඥා සඳහා ශබ්ද ඇඟවීම් (Sound Alerts) සක්‍රීය කරන්න"
                : "Enable Sound Alerts for Strong Signals"}
            </label>
          </div>
        )}

        {/* Connection Mode */}
        {showSystem && (
          <div className="mt-4 rounded-xl border border-slate-800 bg-surface-950/60 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-cyan-300">
            {t.connectionModeTitle}
          </h3>
          <div className="mt-3 space-y-3 text-xs">
            <label className="block">
              <span className="text-slate-300">{t.backendUrlLabel}</span>
              <input
                type="text"
                value={draft.backendUrl}
                onChange={(e) =>
                  setDraft({ ...draft, backendUrl: e.target.value })
                }
                placeholder="http://localhost:3001"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white focus:border-cyan-500 focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="text-slate-300">
                {config.language === "si"
                  ? "Deriv App ID / OAuth Client ID (developers.deriv.com වෙතින් Redirect URL: https://trading-with-lk.web.app/over-under/ ලෙස register කරන්න)"
                  : "Deriv App ID / OAuth Client ID (register Redirect URL: https://trading-with-lk.web.app/over-under/ at developers.deriv.com)"}
              </span>
              <input
                type="text"
                value={draft.derivAppId}
                onChange={(e) =>
                  setDraft({ ...draft, derivAppId: e.target.value })
                }
                placeholder="1089"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white focus:border-cyan-500 focus:outline-none sm:w-56"
              />
            </label>
            <label className="flex items-center gap-2 text-slate-200">
              <input
                type="checkbox"
                checked={draft.preferBrowserMode}
                onChange={(e) =>
                  setDraft({ ...draft, preferBrowserMode: e.target.checked })
                }
                className="rounded border-slate-600 bg-surface-900 text-emerald-500"
              />
              {t.preferBrowserModeLabel}
            </label>
          </div>
        </div>
        )}

        {/* Multi-AI Providers */}
        {showAiTg && (
        <div className="mt-4 rounded-xl border border-slate-800 bg-surface-950/60 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-cyan-300">
            {t.multiAiTitle}
          </h3>
          <p className="mt-1 text-xs text-slate-400">{t.multiAiDesc}</p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-400">
              {draftLanguage === "si" ? "වේගවත් Model තෝරන්න:" : "Quick Model:"}
            </span>
            {GROQ_FALLBACK_MODELS.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => updateProvider(0, { model: m })}
                className={`rounded border px-2 py-0.5 font-mono transition ${
                  draft.aiProviders[0]?.model === m
                    ? "border-cyan-400 bg-cyan-500/20 text-cyan-200"
                    : "border-slate-700 bg-surface-900 text-slate-400 hover:text-white"
                }`}
              >
                {m}
              </button>
            ))}
          </div>

          <div className="mt-3 space-y-2.5">
            {draft.aiProviders.map((p, idx) => {
              const testRes = aiTestResults[p.provider];
              return (
                <div
                  key={p.provider}
                  className="rounded-lg border border-slate-800 bg-surface-900 p-2.5 text-xs"
                >
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-center">
                    <label className="flex items-center gap-2 font-semibold uppercase text-white sm:col-span-2">
                      <input
                        type="checkbox"
                        checked={p.enabled}
                        onChange={(e) =>
                          updateProvider(idx, { enabled: e.target.checked })
                        }
                        className="rounded border-slate-600 bg-surface-950 text-emerald-500"
                      />
                      {p.provider}
                    </label>
                    <input
                      type="password"
                      value={p.apiKey}
                      onChange={(e) =>
                        updateProvider(idx, {
                          apiKey: e.target.value,
                          enabled:
                            e.target.value.trim().length > 0 ? true : p.enabled,
                        })
                      }
                      placeholder={t.apiKeyLabel}
                      className="rounded border border-slate-700 bg-surface-950 px-2.5 py-1.5 text-white sm:col-span-5"
                    />
                    <input
                      type="text"
                      value={p.model}
                      onChange={(e) =>
                        updateProvider(idx, { model: e.target.value })
                      }
                      placeholder={DEFAULT_AI_MODELS[p.provider]}
                      className="rounded border border-slate-700 bg-surface-950 px-2.5 py-1.5 text-slate-200 sm:col-span-3"
                    />
                    <button
                      type="button"
                      disabled={
                        aiTestingProvider === p.provider || !p.apiKey.trim()
                      }
                      onClick={() => void handleTestAI(p)}
                      className="rounded border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1.5 font-semibold text-cyan-200 transition hover:bg-cyan-500/20 disabled:opacity-40 sm:col-span-2"
                    >
                      {aiTestingProvider === p.provider
                        ? "..."
                        : config.language === "si"
                          ? "පරීක්ෂා"
                          : "Test AI"}
                    </button>
                  </div>
                  {testRes && (
                    <div
                      className={`mt-1.5 text-[11px] font-medium ${
                        testRes.ok ? "text-emerald-400" : "text-rose-400"
                      }`}
                    >
                      {testRes.ok ? "✅ " : "❌ "}
                      {testRes.message}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        )}

        {/* Firebase Firestore Config */}
        {showSystem && (
        <div className="mt-4 rounded-xl border border-slate-800 bg-surface-950/60 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-300">
            {t.firebaseTitle}
          </h3>
          <p className="mt-1 text-xs text-slate-400">{t.firebaseDesc}</p>
          <div className="mt-3 grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
            <input
              type="text"
              value={draft.firebaseConfig?.apiKey ?? ""}
              onChange={(e) => updateFirebaseField("apiKey", e.target.value)}
              placeholder="Firebase apiKey"
              className="rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white"
            />
            <input
              type="text"
              value={draft.firebaseConfig?.projectId ?? ""}
              onChange={(e) => updateFirebaseField("projectId", e.target.value)}
              placeholder="Firebase projectId"
              className="rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white"
            />
            <input
              type="text"
              value={draft.firebaseConfig?.authDomain ?? ""}
              onChange={(e) =>
                updateFirebaseField("authDomain", e.target.value)
              }
              placeholder="Firebase authDomain (project.firebaseapp.com)"
              className="rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white"
            />
            <input
              type="text"
              value={draft.firebaseConfig?.appId ?? ""}
              onChange={(e) => updateFirebaseField("appId", e.target.value)}
              placeholder="Firebase appId"
              className="rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white"
            />
            <input
              type="text"
              value={draft.firebaseConfig?.databaseURL ?? ""}
              onChange={(e) =>
                updateFirebaseField("databaseURL", e.target.value)
              }
              placeholder="Firebase databaseURL (https://project-default-rtdb.firebaseio.com)"
              className="rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white sm:col-span-2"
            />
          </div>
        </div>
        )}

        {/* Telegram Live Alert Bot */}
        {showAiTg && (
        <div className="mt-4 rounded-xl border border-slate-800 bg-surface-950/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-sky-300">
                📲 {t.telegramTitle}
              </h3>
              <p className="mt-1 text-xs text-slate-400">{t.telegramDesc}</p>
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <input
                type="checkbox"
                checked={draft.telegram?.enabled ?? false}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    telegram: {
                      ...prev.telegram,
                      enabled: e.target.checked,
                    },
                  }))
                }
                className="rounded border-slate-600 bg-surface-900 text-sky-500"
              />
              {t.telegramEnabledLabel}
            </label>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-3">
            <label className="block sm:col-span-1">
              <span className="text-slate-300">{t.telegramBotTokenLabel}</span>
              <input
                type="password"
                value={draft.telegram?.botToken ?? ""}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    telegram: {
                      ...prev.telegram,
                      botToken: e.target.value,
                    },
                  }))
                }
                placeholder="123456:ABC-DEF..."
                className="mt-1 w-full rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white"
              />
            </label>

            <label className="block sm:col-span-1">
              <span className="text-slate-300">{t.telegramChatIdLabel}</span>
              <input
                type="text"
                value={draft.telegram?.chatId ?? ""}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    telegram: {
                      ...prev.telegram,
                      chatId: e.target.value,
                    },
                  }))
                }
                placeholder="e.g. 987654321"
                className="mt-1 w-full rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white"
              />
            </label>

            <label className="block sm:col-span-1">
              <span className="text-slate-300">{t.telegramMinConfLabel}</span>
              <input
                type="number"
                min={90}
                max={99}
                value={Math.max(90, draft.telegram?.minConfidence ?? 90)}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    telegram: {
                      ...prev.telegram,
                      minConfidence: Math.min(
                        99,
                        Math.max(90, Number(e.target.value) || 90)
                      ),
                    },
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white"
              />
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={tgTesting}
              onClick={handleTestTelegram}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/20 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {tgTesting ? t.telegramTestingBtn : t.telegramTestBtn}
            </button>
            {tgStatus && (
              <span
                className={`text-xs font-medium ${
                  tgStatus.ok ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {tgStatus.message}
              </span>
            )}
          </div>
        </div>
        )}

        {/* Session Profit Target & Auto-Stop */}
        {showTrading && (
        <div className="mt-4 rounded-xl border border-slate-800 bg-surface-950/60 p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
            💰 {t.sessionTitle}
          </h3>
          <p className="mt-1 text-xs text-slate-400">{t.sessionDesc}</p>
          <div className="mt-3 grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-2">
            <label className="block">
              <span className="text-slate-300">{t.sessionTargetLabel}</span>
              <input
                type="number"
                min={0}
                step={1}
                value={profitTarget}
                onChange={(e) => setProfitTarget(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white"
              />
            </label>
            <label className="block">
              <span className="text-slate-300">{t.sessionLossLimitLabel}</span>
              <input
                type="number"
                min={0}
                step={1}
                value={lossLimit}
                onChange={(e) => setLossLimit(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white"
              />
            </label>
          </div>
        </div>
        )}

        {/* One-Click Auto Trader (Deriv API) */}
        {showDeriv && (
        <div className="mt-4 rounded-xl border border-amber-500/30 bg-surface-950/60 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                ⚡ One-Click Auto Trader (Deriv API)
              </h3>
              <p className="mt-1 text-xs text-slate-400">
                Token is stored in browser session memory only (never saved to Firebase). Leave empty to hide the Execute Trade button.
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
              <input
                type="checkbox"
                checked={draftAutoTrade.demoOnly}
                onChange={(e) =>
                  setDraftAutoTrade((prev) => ({
                    ...prev,
                    demoOnly: e.target.checked,
                  }))
                }
                className="rounded border-slate-600 bg-surface-900 text-emerald-500"
              />
              Demo-Only Safety Lock (Recommended)
            </label>
          </div>

          <div className="mt-3 rounded-lg border border-cyan-500/25 bg-[#070a12] p-3 text-xs space-y-2">
            <div className="font-semibold text-cyan-300">
              {draftLanguage === "si"
                ? "Deriv OAuth Login (profithub.trade වැනි)"
                : "Deriv OAuth 2.0 Login (App ID / Client ID)"}
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <label className="block">
                <span className="text-slate-300">
                  Deriv App ID / OAuth Client ID
                </span>
                <input
                  type="text"
                  value={draft.derivAppId}
                  onChange={(e) =>
                    setDraft({ ...draft, derivAppId: e.target.value })
                  }
                  placeholder="e.g. 12345"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 font-mono text-white focus:border-cyan-500 focus:outline-none"
                />
              </label>
              <label className="block">
                <span className="text-slate-300">
                  Redirect URL (developers.deriv.com)
                </span>
                <div className="mt-1 flex gap-1.5">
                  <input
                    type="text"
                    readOnly
                    value="https://trading-with-lk.web.app/over-under/"
                    className="w-full rounded-lg border border-slate-700 bg-surface-900 px-2.5 py-2 font-mono text-[11px] text-cyan-200 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(
                        "https://trading-with-lk.web.app/over-under/"
                      );
                    }}
                    className="shrink-0 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/20"
                  >
                    Copy
                  </button>
                </div>
              </label>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-3">
            <label className="block sm:col-span-2">
              <span className="text-slate-300">
                Deriv API Token (Optional Manual Fallback)
              </span>
              <input
                type="password"
                value={draftAutoTrade.derivToken}
                onChange={(e) =>
                  setDraftAutoTrade((prev) => ({
                    ...prev,
                    derivToken: e.target.value,
                  }))
                }
                placeholder="Paste Deriv Demo/Live API Token..."
                className="mt-1 w-full rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white"
              />
            </label>
            <label className="block sm:col-span-1">
              <span className="text-slate-300">Max Stake Limit ($)</span>
              <input
                type="number"
                min={0.35}
                step={0.5}
                value={draftAutoTrade.maxStakeUsd}
                onChange={(e) =>
                  setDraftAutoTrade((prev) => ({
                    ...prev,
                    maxStakeUsd: Math.max(0.35, Number(e.target.value) || 5),
                  }))
                }
                className="mt-1 w-full rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 text-white"
              />
            </label>
          </div>
        </div>
        )}

        {/* Backup, Sync & Reset */}
        {showSystem && (
          <div className="mt-4 rounded-xl border border-slate-800 bg-surface-950/60 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-purple-300">
              {draftLanguage === "si"
                ? "💾 Settings Backup, Sync සහ Reset"
                : "💾 Settings Backup, Cross-Device Sync & Reset"}
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              {draftLanguage === "si"
                ? "Vercel / Firebase / Localhost අතර ඔබේ Groq සහ Telegram settings පහසුවෙන් Export/Import කරන්න."
                : "Export your Groq, Telegram & Risk settings as JSON to paste across Vercel, Firebase, or another browser."}
            </p>
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              <button
                type="button"
                onClick={handleExportBackup}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 font-semibold text-cyan-200 hover:bg-cyan-500/20"
              >
                <Download className="h-3.5 w-3.5" />
                {draftLanguage === "si" ? "Settings Export" : "Export JSON"}
              </button>
              <button
                type="button"
                onClick={handleImportBackup}
                disabled={!backupJson.trim()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-40"
              >
                <Upload className="h-3.5 w-3.5" />
                {draftLanguage === "si" ? "Settings Import" : "Import JSON"}
              </button>
              <button
                type="button"
                onClick={handleResetDefaults}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 font-semibold text-rose-200 hover:bg-rose-500/20"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                {draftLanguage === "si" ? "Reset Defaults" : "Reset Defaults"}
              </button>
            </div>
            <textarea
              rows={3}
              value={backupJson}
              onChange={(e) => setBackupJson(e.target.value)}
              placeholder={
                draftLanguage === "si"
                  ? "Export කළ JSON එක මෙතන දිස්වේ — නැතිනම් Import කිරීමට JSON paste කරන්න..."
                  : "Exported JSON appears here — or paste JSON here and click Import JSON..."
              }
              className="mt-2.5 w-full rounded-lg border border-slate-700 bg-surface-900 px-3 py-2 font-mono text-[11px] text-slate-200"
            />
            {backupMsg && (
              <p
                className={`mt-1.5 text-xs font-medium ${
                  backupMsg.ok ? "text-emerald-400" : "text-rose-400"
                }`}
              >
                {backupMsg.text}
              </p>
            )}
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-semibold text-slate-300 hover:text-white"
          >
            {t.close}
          </button>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400"
          >
            <Save className="h-3.5 w-3.5" />
            {t.saveSettingsBtn}
          </button>
        </div>
      </form>
    </div>
  );
}
