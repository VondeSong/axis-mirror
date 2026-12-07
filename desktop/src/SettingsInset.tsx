import type { ReactNode } from "react";
import "./SettingsInset.css";

export function SettingsGroup({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section>
    <div className="settings-inset-heading"><h4>{title}</h4>{action}</div>
    <div className="settings-inset-card">{children}</div>
  </section>;
}

export function SettingsRow({ title, detail, badge, icon, children }: {
  title: ReactNode;
  detail?: ReactNode;
  badge?: ReactNode;
  icon?: ReactNode;
  children?: ReactNode;
}) {
  return <div className="settings-inset-row">
    {icon}
    <div className="settings-inset-copy">
      <div className="settings-inset-title">{title}{badge}</div>
      {detail && <div className="settings-inset-detail">{detail}</div>}
    </div>
    {children}
  </div>;
}

export function SettingsBadge({ tone = "neutral", children }: {
  tone?: "ok" | "warn" | "err" | "info" | "neutral";
  children: ReactNode;
}) {
  return <span className={`settings-inset-badge ${tone}`}>{children}</span>;
}

export function SettingsSegments<T extends string>({ label, options, value, disabled, onChange }: {
  label: string;
  options: ReadonlyArray<readonly [T, string]>;
  value?: T;
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  return <div className="settings-inset-segments" role="group" aria-label={label}>
    {options.map(([key, name]) => <button key={key} type="button" aria-pressed={value === key}
      disabled={disabled} onClick={() => { if (value !== key) onChange(key); }}>{name}</button>)}
  </div>;
}

export function SettingsSwitch({ label, checked, disabled, onChange }: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return <button type="button" role="switch" className="settings-inset-switch" aria-label={label}
    aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)} />;
}
