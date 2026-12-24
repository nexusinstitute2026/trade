"use client";

import React from "react";
import { LogIn, LogOut, ShieldCheck, Wallet } from "lucide-react";
import type { DerivOAuthAccount, DerivOAuthSession } from "@/lib/derivOAuth";

interface DerivAuthWidgetProps {
  session: DerivOAuthSession | null;
  demoOnly: boolean;
  isSi?: boolean;
  loading?: boolean;
  onLogin: () => void;
  onLogout: () => void;
  onSelectAccount: (accountId: string) => void;
}

export function DerivAuthWidget({
  session,
  demoOnly,
  isSi = false,
  loading = false,
  onLogin,
  onLogout,
  onSelectAccount,
}: DerivAuthWidgetProps) {
  if (!session) {
    return (
      <button
        type="button"
        disabled={loading}
        onClick={onLogin}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-rose-500 px-3 text-xs font-semibold text-white transition hover:bg-rose-400 disabled:opacity-50"
      >
        <LogIn className="h-3.5 w-3.5" />
        <span>
          {loading
            ? isSi
              ? "සම්බන්ධ වෙමින්..."
              : "Connecting..."
            : isSi
              ? "Deriv Login"
              : "Login with Deriv"}
        </span>
      </button>
    );
  }

  const activeAccount: DerivOAuthAccount | undefined =
    session.accounts.find((a) => a.accountId === session.selectedAccountId) ??
    session.accounts[0];

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-white/[0.08] bg-[#070a12] px-2.5 py-1.5 text-xs">
      <div className="inline-flex items-center gap-1.5">
        <Wallet className="h-3.5 w-3.5 text-emerald-400" />
        <select
          value={session.selectedAccountId}
          onChange={(e) => onSelectAccount(e.target.value)}
          className="cursor-pointer bg-transparent font-mono text-[11px] font-semibold text-white focus:outline-none"
        >
          {session.accounts.map((acc) => (
            <option
              key={acc.accountId}
              value={acc.accountId}
              className="bg-[#0b101b] text-white"
            >
              {acc.isVirtual ? "DEMO" : "REAL"} · {acc.accountId} ({acc.currency})
            </option>
          ))}
        </select>
      </div>

      {activeAccount && (
        <span
          className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
            activeAccount.isVirtual
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : "border-rose-500/40 bg-rose-500/15 text-rose-300"
          }`}
        >
          {activeAccount.isVirtual && <ShieldCheck className="h-3 w-3" />}
          {activeAccount.balance.toFixed(2)} {activeAccount.currency}
        </span>
      )}

      {demoOnly && activeAccount && !activeAccount.isVirtual && (
        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
          {isSi ? "Demo Lock ON" : "Blocked by Demo Lock"}
        </span>
      )}

      <button
        type="button"
        onClick={onLogout}
        title="Logout Deriv"
        className="rounded p-1 text-slate-400 transition hover:bg-white/[0.06] hover:text-rose-300"
      >
        <LogOut className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
