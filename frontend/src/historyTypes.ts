export interface HistoryRow {
  timestamp: string;

  open: number;
  high: number;
  low: number;
  close: number;

  volume: number;

  oi: number | null;

  price_change: number;
  oi_change: number;
  oi_change_pct: number;

  writer_oi_change: number;

  oi_signal: string;
}

export interface HistoryResponse {
  strike: number;
  optionType: "CE" | "PE";
  expiry: string;
  interval: string;

  rows: HistoryRow[];
}