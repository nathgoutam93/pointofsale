import { useState } from "react";
import { recentFinancialYears, type Period } from "../lib/period";

const ALL = "all";
const CUSTOM = "custom";

/**
 * Which days a list covers: every date, a financial year (April to March), or from..to. The
 * choice applies on the server, so a year three years back loads as fast as this one.
 */
export function PeriodPicker({
  value,
  onChange,
  allowAll = true,
  className = "",
  label = "Period",
}: {
  value: Period;
  onChange: (period: Period) => void;
  /** Offer "All dates" (lists); registers need a period. */
  allowAll?: boolean;
  className?: string;
  label?: string;
}) {
  const years = recentFinancialYears();
  const matching = years.find((year) => year.from === value.from && year.to === value.to);
  const [custom, setCustom] = useState(!matching && Boolean(value.from || value.to));
  const choice = custom ? CUSTOM : matching ? matching.from! : ALL;

  const choose = (next: string) => {
    if (next === CUSTOM) {
      setCustom(true);
      return;
    }
    setCustom(false);
    const year = years.find((entry) => entry.from === next);
    onChange(year ? { from: year.from, to: year.to } : {});
  };

  return (
    <div className={`grid gap-2 ${className}`}>
      <select className="field" aria-label={label} value={choice} onChange={(event) => choose(event.target.value)}>
        {allowAll ? <option value={ALL}>All dates</option> : null}
        {years.map((year) => (
          <option key={year.from} value={year.from}>
            {year.label}
          </option>
        ))}
        <option value={CUSTOM}>Custom dates…</option>
      </select>
      {custom ? (
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-xs text-slate-500">
            From
            <input
              type="date"
              className="field mt-0.5"
              value={value.from ?? ""}
              max={value.to || undefined}
              onChange={(event) => onChange({ ...value, from: event.target.value || undefined })}
            />
          </label>
          <label className="block text-xs text-slate-500">
            To
            <input
              type="date"
              className="field mt-0.5"
              value={value.to ?? ""}
              min={value.from || undefined}
              onChange={(event) => onChange({ ...value, to: event.target.value || undefined })}
            />
          </label>
        </div>
      ) : null}
    </div>
  );
}
