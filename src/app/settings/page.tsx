"use client";

import React, { useState } from "react";
import { Shell } from "@/app/_components/Shell";
import { useStore } from "@/proto/mock/store";
import { NOTIFICATION_TYPES } from "@/proto/mock/seed";
import { Check } from "@/app/_components/icons";
import { brand } from "@/app/_components/brand";

type Perm = "default" | "granted" | "denied";

export default function SettingsPage() {
  const store = useStore();
  const [name, setName] = useState(store.profile.name);
  const [savingName, setSavingName] = useState(false);
  const [savedName, setSavedName] = useState(false);

  const [perm, setPerm] = useState<Perm>("default");
  const [prefs, setPrefs] = useState<Record<string, boolean>>({ shared: true });
  const [lastSaved, setLastSaved] = useState<Record<string, boolean>>({});
  const [savingNotif, setSavingNotif] = useState(false);

  const saveName = async () => {
    setSavingName(true);
    await store.setProfileName(name);
    setSavingName(false);
    setSavedName(true);
    setTimeout(() => setSavedName(false), 1600);
  };

  const anyOn = Object.values(prefs).some(Boolean);
  const notifDirty =
    JSON.stringify(prefs) !== JSON.stringify(lastSaved) || (anyOn && perm === "default");

  const saveNotif = async () => {
    setSavingNotif(true);
    // OS prompt fires only on Save (never on toggle), like the real app.
    if (anyOn && perm === "default") {
      await new Promise((r) => setTimeout(r, 700));
      setPerm("granted"); // simulate the user allowing
    }
    await new Promise((r) => setTimeout(r, 400));
    setLastSaved({ ...prefs });
    setSavingNotif(false);
  };

  const status =
    perm === "denied"
      ? { label: "Blocked", note: "Turn notifications back on in your device settings." }
      : anyOn && perm === "granted"
        ? { label: "On", note: "You’ll hear when something arrives." }
        : anyOn
          ? { label: "Off", note: "Save to ask your device for permission." }
          : { label: "Muted", note: "All notification types are off." };

  return (
    <Shell>
      <div className="rule-flourish">{brand.nav.settings}</div>

      <div className="label" style={{ margin: "6px 4px 8px", textAlign: "right" }}>Profile</div>
      <div className="setting-card">
        <div className="setting-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
          <span className="label">Display name</span>
          <div style={{ display: "flex", gap: 8 }}>
            <input className="field" value={name} onChange={(e) => setName(e.target.value)} />
            <button className="btn btn-brass" onClick={saveName} disabled={savingName || name === store.profile.name}>
              {savingName ? "…" : savedName ? <Check className="" /> : "Save"}
            </button>
          </div>
        </div>
        <div className="setting-row">
          <span className="label" style={{ flex: 1 }}>Email</span>
          <span style={{ color: "var(--ink-soft)", fontSize: 14 }}>{store.profile.email}</span>
        </div>
      </div>

      <div className="label" style={{ margin: "22px 4px 8px", textAlign: "right" }}>Notifications</div>
      <div className="setting-card">
        <div className="setting-row">
          <span className="label" style={{ flex: 1 }}>Status</span>
          <span className="status-pill" style={status.label === "Blocked" ? { color: "var(--danger)" } : undefined}>
            {status.label}
          </span>
        </div>
        {NOTIFICATION_TYPES.map((t) => (
          <div className="setting-row" key={t.key}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 15, fontFamily: "var(--font-display)" }}>{t.label}</div>
              <div style={{ fontSize: 12.5, color: "var(--muted)", marginTop: 2 }}>{t.description}</div>
            </div>
            <button
              className="toggle"
              data-on={prefs[t.key]}
              onClick={() => setPrefs((p) => ({ ...p, [t.key]: !p[t.key] }))}
              aria-label={t.label}
            >
              <span />
            </button>
          </div>
        ))}
        <div className="setting-row" style={{ justifyContent: "space-between" }}>
          <span style={{ fontSize: 12.5, color: "var(--muted)", flex: 1 }}>{status.note}</span>
          <button className="btn btn-brass" onClick={saveNotif} disabled={savingNotif || !notifDirty}>
            {savingNotif ? "Saving…" : "Save"}
          </button>
        </div>
      </div>

      <div className="label" style={{ margin: "22px 4px 8px", textAlign: "right" }}>About</div>
      <div className="setting-card">
        <div className="setting-row">
          <span style={{ flex: 1, fontSize: 14, color: "var(--ink-soft)" }}>{brand.name}</span>
          <span style={{ fontSize: 13, color: "var(--muted)" }}>prototype · v0</span>
        </div>
      </div>

      <p style={{ textAlign: "center", color: "var(--muted)", fontSize: 12, marginTop: 24 }}>
        {brand.tagline}
      </p>
    </Shell>
  );
}
