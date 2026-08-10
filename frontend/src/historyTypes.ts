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
  writer_oi_change: number;
  oi_signal: string;
}

export interface HistoryResponse {
  strike: number;
  optionType: "CE" | "PE";
  expiry: string;
  token: string;
  interval: string;
  fromdate: string;
  todate: string;
  rows: HistoryRow[];
}
