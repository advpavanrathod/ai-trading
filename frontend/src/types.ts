export type OiSignal =
  | "LONG_BUILDUP"
  | "SHORT_BUILDUP"
  | "SHORT_COVERING"
  | "LONG_UNWINDING"
  | "NEUTRAL"
  | "PENDING"
  | "NONE";

export interface WindowChange {
  oiChange: number | null;
  priceChange: number | null;
  signal: OiSignal;
}

export interface OiRow {
  strike: number;
  optionType: "CE" | "PE";
  token: string;
  ltp: number;
  oi: number;
  instant: WindowChange;
  oneMin: WindowChange;
  fiveMin: WindowChange;
}

export interface SnapshotMessage {
  type: "snapshot";
  timestamp: number;
  atmStrike: number | null;
  data: OiRow[];
}
