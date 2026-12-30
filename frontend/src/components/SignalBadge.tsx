import type { OiSignal } from "../types";

const SIGNAL_STYLES: Record<OiSignal, { label: string; bg: string; fg: string }> = {
  LONG_BUILDUP: { label: "Long Buildup", bg: "#0f5132", fg: "#d1e7dd" },
  SHORT_BUILDUP: { label: "Short Buildup", bg: "#842029", fg: "#f8d7da" },
  SHORT_COVERING: { label: "Short Covering", bg: "#0a58ca", fg: "#cfe2ff" },
  LONG_UNWINDING: { label: "Long Unwinding", bg: "#664d03", fg: "#fff3cd" },
  NEUTRAL: { label: "Neutral", bg: "#495057", fg: "#e9ecef" },
  PENDING: { label: "Warming up…", bg: "#343a40", fg: "#adb5bd" },
  NONE: { label: "—", bg: "#212529", fg: "#6c757d" },
};

export function SignalBadge({ signal }: { signal: OiSignal }) {
  const style = SIGNAL_STYLES[signal] ?? {
    label: String(signal ?? "—"),
    bg: "#212529",
    fg: "#adb5bd",
  };
  return (
    <span
      style={{
        display: "inline-block",
        padding: "2px 8px",
        borderRadius: 4,
        fontSize: 12,
        fontWeight: 600,
        backgroundColor: style.bg,
        color: style.fg,
        whiteSpace: "nowrap",
      }}
    >
      {style.label}
    </span>
  );
}
