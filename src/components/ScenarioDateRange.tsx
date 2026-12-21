import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "./Icon";
import "./ScenarioDateRange.css";

import { dateKey, localDate, mondayIndex, presetRange, presets, type DateRange } from "../services/scenarioDates";

type RangeProps = { value: DateRange; onChange: (range: DateRange) => void; vi: boolean };

export function ScenarioDateRange({ value, onChange, vi }: RangeProps) {
  const labels = vi
    ? { today: "Hôm nay", week: "Tuần trước", month: "Tháng trước", year: "Năm trước" }
    : { today: "Today", week: "Last week", month: "Last month", year: "Last year" };
  const calendarLabel = vi ? "Chọn khoảng ngày" : "Choose date range";
  const label = value.preset === "custom"
    ? new Intl.DateTimeFormat(vi ? "vi-VN" : "en-US", { dateStyle: "medium" })
      .formatRange(localDate(value.from), localDate(value.to))
    : labels[value.preset];
  const [open, setOpen] = useState<"presets" | "calendar" | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const calendar = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(null);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  function close() {
    setOpen(null);
    (open === "presets" ? trigger : calendar).current?.focus();
  }

  function choose(range: DateRange) {
    close();
    onChange(range);
  }

  function moveOption(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const count = presets.length;
    let next: number;
    switch (event.key) {
      case "ArrowDown": next = (index + 1) % count; break;
      case "ArrowUp": next = (index + count - 1) % count; break;
      case "Home": next = 0; break;
      case "End": next = count - 1; break;
      default: return;
    }
    event.preventDefault();
    event.currentTarget.parentElement?.querySelectorAll("button")[next].focus();
  }

  return <div className="scenario-date-range" ref={root} onKeyDown={event => {
    if (open && event.key === "Escape") {
      event.stopPropagation();
      close();
    }
  }}>
    <button type="button" className="sdr-trigger" ref={trigger} aria-haspopup="menu"
      aria-expanded={open === "presets"} aria-controls={open === "presets" ? id : undefined}
      onClick={() => setOpen(open === "presets" ? null : "presets")}
      onKeyDown={event => {
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          setOpen("presets");
        }
      }}>
      <span>{label}</span><Icon name="chevron" size={17} />
    </button>
    {open === "presets" && <div id={id} className="sdr-popup sdr-options" role="menu"
      aria-label={vi ? "Khoảng thời gian" : "Date range"} onKeyDown={event => {
        if (event.key === "Tab") close();
      }}>
      {presets.map((preset, index) => <button type="button" role="menuitemradio" tabIndex={-1}
        key={preset} aria-checked={value.preset === preset}
        autoFocus={value.preset === preset || (index === 0 && value.preset === "custom")}
        onKeyDown={event => moveOption(event, index)} onClick={() => choose(presetRange(preset))}>
        {labels[preset]}{value.preset === preset && <Icon name="check" size={15} />}
      </button>)}
    </div>}
    <button type="button" className="sdr-trigger sdr-icon" ref={calendar} aria-haspopup="dialog"
      aria-label={calendarLabel} title={calendarLabel} aria-expanded={open === "calendar"}
      aria-controls={open === "calendar" ? id : undefined}
      onClick={() => setOpen(open === "calendar" ? null : "calendar")}>
      <Icon name="calendar" size={18} />
    </button>
    {open === "calendar" && <div id={id} className="sdr-popup sdr-calendar" role="dialog" aria-label={calendarLabel}>
      <RangeCalendar value={value} vi={vi} onChange={choose} />
    </div>}
  </div>;
}

function RangeCalendar({ value, vi, onChange }: RangeProps) {
  const [today] = useState(() => dateKey(new Date()));
  const [cursor, setCursor] = useState(value.to > today ? today : value.to);
  const [anchor, setAnchor] = useState("");
  const [preview, setPreview] = useState("");
  const activeDay = useRef<HTMLButtonElement>(null);
  const focusDay = useRef(true);
  const date = localDate(cursor);
  const year = date.getFullYear();
  const month = date.getMonth();
  const first = new Date(year, month, 1);
  const dayCount = new Date(year, month + 1, 0).getDate();
  const latestMonth = cursor.slice(0, 7) === today.slice(0, 7);
  const locale = vi ? "vi-VN" : "en-US";
  const monthLabel = date.toLocaleDateString(locale, { month: "long", year: "numeric" });
  const full = new Intl.DateTimeFormat(locale, { dateStyle: "full" });
  const display = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" });
  const weekdays = vi ? ["T2", "T3", "T4", "T5", "T6", "T7", "CN"] : ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
  const [from, to] = anchor ? [anchor, preview || anchor].sort() : [value.from, value.to];

  useLayoutEffect(() => {
    if (focusDay.current) activeDay.current?.focus();
    focusDay.current = false;
  }, [cursor]);

  function changeMonth(delta: number, fromGrid = false) {
    const last = new Date(year, month + delta + 1, 0).getDate();
    const next = dateKey(new Date(year, month + delta, Math.min(date.getDate(), last)));
    const target = next > today ? today : next;
    // Keep the arrow focused for repeated presses until Next becomes disabled.
    focusDay.current = fromGrid || (delta > 0 && target.slice(0, 7) === today.slice(0, 7));
    setCursor(target);
    setPreview(fromGrid ? target : "");
  }

  function moveDay(event: KeyboardEvent<HTMLButtonElement>) {
    let offset: number;
    switch (event.key) {
      case "ArrowLeft": offset = -1; break;
      case "ArrowRight": offset = 1; break;
      case "ArrowUp": offset = -7; break;
      case "ArrowDown": offset = 7; break;
      case "Home": offset = -mondayIndex(date); break;
      case "End": offset = 6 - mondayIndex(date); break;
      case "PageUp": case "PageDown":
        event.preventDefault();
        changeMonth(event.key === "PageUp" ? -1 : 1, true);
        return;
      default: return;
    }
    event.preventDefault();
    const next = dateKey(new Date(year, month, date.getDate() + offset));
    if (next > today) return;
    focusDay.current = true;
    setCursor(next);
    setPreview(next);
  }

  function pick(day: string) {
    if (!anchor) {
      setAnchor(day);
      setPreview("");
      setCursor(day);
    } else {
      const [start, end] = [anchor, day].sort();
      onChange({ preset: "custom", from: start, to: end });
    }
  }

  return <>
    <div className="sdr-summary">
      <div><small>{vi ? "Từ" : "From"}</small>{display.format(localDate(from))}</div>
      <Icon name="arrow-right" size={16} />
      <div><small>{vi ? "Đến" : "To"}</small>{anchor && !preview ? "—" : display.format(localDate(to))}</div>
    </div>
    <div className="sdr-month">
      <button type="button" aria-label={vi ? "Tháng trước" : "Previous month"} onClick={() => changeMonth(-1)}>
        <Icon name="chevron" />
      </button>
      <strong aria-live="polite">{monthLabel}</strong>
      <button type="button" aria-label={vi ? "Tháng sau" : "Next month"} disabled={latestMonth}
        onClick={() => changeMonth(1)}><Icon name="chevron" /></button>
    </div>
    <div className="sdr-days" role="group" aria-label={monthLabel} onPointerLeave={() => setPreview("")}>
      {weekdays.map(day => <span key={day} aria-hidden="true">{day}</span>)}
      {Array.from({ length: dayCount }, (_, index) => {
        const day = new Date(year, month, index + 1);
        const key = dateKey(day);
        return <button key={key} type="button" disabled={key > today} aria-label={full.format(day)}
          style={!index ? { gridColumnStart: mondayIndex(first) + 1 } : undefined}
          aria-current={key === today ? "date" : undefined}
          aria-pressed={anchor ? key === anchor : key >= from && key <= to}
          data-endpoint={key === from || key === to || undefined}
          data-inside={(key > from && key < to) || undefined}
          tabIndex={key === cursor ? 0 : -1} ref={key === cursor ? activeDay : undefined}
          onKeyDown={moveDay} onClick={() => pick(key)}
          onPointerEnter={() => { if (anchor) setPreview(key <= today ? key : ""); }}>
          {index + 1}
        </button>;
      })}
    </div>
    <div className="sdr-hint" role="status">
      {anchor ? (vi ? "Chọn ngày kết thúc" : "Choose an end date") : (vi ? "Chọn ngày bắt đầu" : "Choose a start date")}
    </div>
  </>;
}
