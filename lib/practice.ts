import type { Question, Lang } from "./assessment.ts";

/**
 * Unscored practice round shown before the real assessment. It runs entirely in the browser,
 * so it carries its own answers and explanations. Figures are fictional.
 */
export type PracticeQuestion = Question & {
  why: Record<Lang, string>;
};

export const PRACTICE_ROUND: PracticeQuestion[] = [
  {
    id: "PRACTICE-1",
    cap: 0,
    format: "single",
    level: undefined,
    enabled: true,
    explanation: "",
    prompt: {
      en: "This is the chiller plan for a store on your route. Each facing holds 6 cans, front to back.\n\nHow many cans of Red Bull Gold (RBG) must you add to fill all of its facings?",
      ms: "Ini pelan peti sejuk sebuah kedai di laluan anda. Setiap facing memuatkan 6 tin, dari depan ke belakang.\n\nBerapa tin Red Bull Gold (RBG) yang perlu anda tambah untuk memenuhkan semua facing-nya?",
      zh: "这是你路线上一家店的冷柜陈列图。每个 facing 由前到后可放 6 罐。\n\n要把 Red Bull Gold (RBG) 的所有 facing 补满，需要补多少罐？",
    },
    options: {
      en: ["4 cans", "6 cans", "12 cans", "18 cans"],
      ms: ["4 tin", "6 tin", "12 tin", "18 tin"],
      zh: ["4 罐", "6 罐", "12 罐", "18 罐"],
    },
    points: [0, 100, 0, 0],
    visual: {
      kind: "planogram",
      title: { en: "Chiller plan · Store 0142", ms: "Pelan peti sejuk · Kedai 0142", zh: "冷柜陈列图 · 0142 号店" },
      depth: 6,
      shelves: [
        {
          label: { en: "Top shelf", ms: "Rak atas", zh: "上层" },
          facings: [
            { sku: "RBG", tone: "gold", stock: 6 },
            { sku: "RBG", tone: "gold", stock: 2 },
            { sku: "RBG", tone: "gold", stock: 4 },
          ],
        },
        {
          label: { en: "Middle shelf", ms: "Rak tengah", zh: "中层" },
          facings: [
            { sku: "RBGL", tone: "silver", stock: 3 },
            { sku: "RBGL", tone: "silver", stock: 6 },
          ],
        },
      ],
      note: {
        en: "Shaded cans are on the shelf now.",
        ms: "Tin berwarna ada di rak sekarang.",
        zh: "有颜色的罐子是目前在货架上的。",
      },
    },
    why: {
      en: "RBG has 3 facings × 6 cans = 18 spaces. There are 6 + 2 + 4 = 12 cans on the shelf, so you add 18 − 12 = 6.",
      ms: "RBG ada 3 facing × 6 tin = 18 ruang. Ada 6 + 2 + 4 = 12 tin di rak, jadi anda tambah 18 − 12 = 6.",
      zh: "RBG 有 3 个 facing × 6 罐 = 18 个位置。货架上已有 6 + 2 + 4 = 12 罐，所以要补 18 − 12 = 6 罐。",
    },
  },
  {
    id: "PRACTICE-2",
    cap: 5,
    format: "single",
    enabled: true,
    explanation: "",
    prompt: {
      en: "Your supervisor shares this week's visitation report.\n\nWho has the lowest call productivity (completed calls ÷ planned calls)?",
      ms: "Penyelia anda berkongsi laporan lawatan minggu ini.\n\nSiapakah yang mempunyai produktiviti panggilan paling rendah (panggilan selesai ÷ panggilan dirancang)?",
      zh: "主管分享了本周的拜访报告。\n\n谁的拜访达成率（已完成拜访 ÷ 计划拜访）最低？",
    },
    options: {
      en: ["ME-01", "ME-02", "ME-03", "ME-04"],
      ms: ["ME-01", "ME-02", "ME-03", "ME-04"],
      zh: ["ME-01", "ME-02", "ME-03", "ME-04"],
    },
    points: [0, 0, 100, 0],
    visual: {
      kind: "table",
      title: { en: "Visitation report · Week 49", ms: "Laporan lawatan · Minggu 49", zh: "拜访报告 · 第 49 周" },
      columns: {
        en: ["Merchandiser", "Planned calls", "Completed calls"],
        ms: ["Merchandiser", "Panggilan dirancang", "Panggilan selesai"],
        zh: ["理货员", "计划拜访", "已完成拜访"],
      },
      rows: {
        en: [["ME-01", "40", "34"], ["ME-02", "36", "33"], ["ME-03", "45", "36"], ["ME-04", "30", "27"]],
        ms: [["ME-01", "40", "34"], ["ME-02", "36", "33"], ["ME-03", "45", "36"], ["ME-04", "30", "27"]],
        zh: [["ME-01", "40", "34"], ["ME-02", "36", "33"], ["ME-03", "45", "36"], ["ME-04", "30", "27"]],
      },
    },
    why: {
      en: "ME-03 completed 36 of 45 calls, which is 80%. The others are 85%, 92% and 90%. ME-04 has the fewest calls, but not the lowest rate.",
      ms: "ME-03 menyelesaikan 36 daripada 45 panggilan, iaitu 80%. Yang lain 85%, 92% dan 90%. ME-04 paling sedikit panggilan, tetapi bukan kadar paling rendah.",
      zh: "ME-03 完成了 45 次中的 36 次，即 80%。其他人分别是 85%、92% 和 90%。ME-04 的拜访次数最少，但达成率不是最低。",
    },
  },
  {
    id: "PRACTICE-3",
    cap: 2,
    format: "weighted",
    enabled: true,
    explanation: "",
    prompt: {
      en: "A shop owner says a competitor is offering him more free goods and asks you to match the deal today. You are not allowed to approve extra free goods.\n\nWhat do you do?",
      ms: "Seorang pemilik kedai berkata pesaing menawarkan lebih banyak barang percuma dan meminta anda menyamai tawaran itu hari ini. Anda tidak dibenarkan meluluskan barang percuma tambahan.\n\nApa yang anda lakukan?",
      zh: "一位店主说竞争对手给他更多免费货品，要你今天就跟进同样的优惠。你无权批准额外的免费货品。\n\n你会怎么做？",
    },
    options: {
      en: [
        "Promise to match the deal so you don't lose the order",
        "Find out what he needs, explain the current deal honestly, and say you will check with your supervisor and reply by a set time",
        "Tell him the competitor's product is poor quality",
        "Say the deal is fixed and move on to your next outlet",
      ],
      ms: [
        "Berjanji untuk menyamai tawaran supaya tidak kehilangan pesanan",
        "Ketahui keperluannya, terangkan tawaran semasa dengan jujur, dan katakan anda akan semak dengan penyelia serta memberi jawapan pada masa yang ditetapkan",
        "Beritahu dia produk pesaing berkualiti rendah",
        "Katakan tawaran sudah tetap dan terus ke kedai seterusnya",
      ],
      zh: [
        "承诺跟进同样的优惠，以免失去订单",
        "了解他的需求，如实说明目前的优惠，并告诉他你会向主管确认，在约定时间内回复",
        "告诉他竞争对手的产品质量差",
        "说优惠已固定，然后去下一家店",
      ],
    },
    points: [-100, 100, -50, 0],
    why: {
      en: "Judgement questions have a best answer and weaker ones; some choices lose points. The best answer is honest about what you can approve, finds out the real need, and agrees a clear next step.",
      ms: "Soalan pertimbangan ada jawapan terbaik dan jawapan yang lebih lemah; sesetengah pilihan ditolak markah. Jawapan terbaik jujur tentang apa yang boleh anda luluskan, mengetahui keperluan sebenar dan menetapkan langkah seterusnya yang jelas.",
      zh: "情境判断题有最佳答案，也有较弱的答案；有些选项会被扣分。最佳答案如实说明你能批准的范围，了解真正的需求，并约定清楚的下一步。",
    },
  },
];
