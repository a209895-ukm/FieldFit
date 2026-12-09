import type { Lang } from "./assessment.ts";

/**
 * Document types a question can refer to, from the "Related sample file" column of the question pools
 * (e.g. "#05 Stock Count Report"). The candidate sees the scenario laid out as that document; nothing
 * from the client's own files is shown or published.
 */
export type DocKind =
  | "order"
  | "price"
  | "bulletin"
  | "planogram"
  | "stock"
  | "route"
  | "app"
  | "dashboard"
  | "market"
  | "visits"
  | "sop"
  | "incentive"
  | "training";

type Text = Record<Lang, string>;

export const DOCS: Record<DocKind, Text> = {
  order: { en: "Delivery order / invoice", ms: "Pesanan penghantaran / invois", zh: "送货单 / 发票" },
  price: { en: "Price list", ms: "Senarai harga", zh: "价格表" },
  bulletin: { en: "Trade bulletin", ms: "Buletin dagangan", zh: "贸易促销通告" },
  planogram: { en: "Planogram", ms: "Planogram", zh: "陈列图 (Planogram)" },
  stock: { en: "Stock count report", ms: "Laporan kiraan stok", zh: "库存盘点报告" },
  route: { en: "Route plan", ms: "Pelan laluan", zh: "路线计划" },
  app: { en: "Supervisor app", ms: "Aplikasi penyelia", zh: "主管应用" },
  dashboard: { en: "Sales dashboard", ms: "Papan pemuka jualan", zh: "销售仪表板" },
  market: { en: "Market report", ms: "Laporan pasaran", zh: "市场报告" },
  visits: { en: "Visitation report", ms: "Laporan lawatan", zh: "拜访报告" },
  sop: { en: "Company policy", ms: "Polisi syarikat", zh: "公司政策" },
  incentive: { en: "Incentive scheme", ms: "Skim insentif", zh: "奖励计划" },
  training: { en: "Field guide", ms: "Panduan lapangan", zh: "实地指南" },
};

const BY_NUMBER: Record<string, DocKind> = {
  "01": "order",
  "02": "price",
  "03": "bulletin",
  "04": "planogram",
  "05": "stock",
  "06": "route",
  "07": "app",
  "08": "dashboard",
  "09": "visits",
  "11": "sop",
  "12": "incentive",
  "14": "training",
};

/** The first document a question refers to, e.g. "#08 Nielsen Report; #02 Price List" -> "market". */
export function docKind(source?: string | null): DocKind | null {
  if (!source) return null;
  const first = source.split(";")[0];
  if (/nielsen/i.test(first)) return "market";
  if (/incentive tracking/i.test(first)) return "incentive";
  const m = first.match(/#\s*(\d{1,2})/);
  if (m) return BY_NUMBER[m[1].padStart(2, "0")] ?? null;
  return null;
}

/**
 * Splits a question into the situation and the question itself. Imported items store them as
 * "scenario\n\nquestion"; older items have only the question.
 */
export function splitPrompt(prompt: string): { scenario: string; ask: string } {
  const parts = prompt.split(/\n\s*\n/);
  if (parts.length < 2) return { scenario: "", ask: prompt.trim() };
  return { scenario: parts.slice(0, -1).join("\n\n").trim(), ask: parts.at(-1)!.trim() };
}

/**
 * Breaks scenario text into plain and highlighted parts so figures (RM1,350, 90%, 48 cans, 2.5x) stand
 * out, the way they would on a printed report.
 */
export function figureParts(text: string): { text: string; figure: boolean }[] {
  const re = /(RM\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:million|mil|k|K))?|\d[\d,]*(?:\.\d+)?(?!\s?(?:am|pm|a\.m|p\.m)\b)(?!\d)\s?(?:%|x\b|cartons?\b|cans?\b|days?\b|outlets?\b|stores?\b|calls?\b|visits?\b|facings?\b)?)/g;
  const out: { text: string; figure: boolean }[] = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) out.push({ text: text.slice(last, m.index), figure: false });
    out.push({ text: m[0], figure: true });
    last = m.index! + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last), figure: false });
  return out;
}
