// 機器種別と読み取り項目の定義

/** 機器種別（上から順に優先して判定） */
export const TYPES = [
  { id: "VCT", short: "VCT", name: "計器用変成器", re: /計器用変成器|電力需給用|\bVCT\b|\bMOF\b/i },
  { id: "ZPD", short: "ZPD", name: "零相電圧検出装置", re: /零相電圧|零相基準|\bZPD\b|\bZVT\b|\bZPC\b/i },
  { id: "ZCT", short: "ZCT", name: "零相変流器", re: /零相変流器|\bZCT\b/i },
  { id: "VT", short: "VT", name: "計器用変圧器", re: /計器用変圧器|\bVT\b|\bEVT\b|VOLTAGE\s*TRANSFORMER/i },
  { id: "CT", short: "CT", name: "変流器", re: /変流器|\bCT\b|CURRENT\s*TRANSFORMER/i },
  { id: "TR", short: "変圧器", name: "変圧器", re: /変圧器|トランス|TRANSFORMER/i },
  { id: "VCB", short: "VCB", name: "真空遮断器", re: /真空遮断器|遮断器|\bVCB\b|CIRCUIT\s*BREAKER/i },
  { id: "PAS", short: "PAS", name: "高圧交流気中負荷開閉器", re: /気中負荷開閉器|気中開閉器|\bPAS\b/i },
  { id: "UGS", short: "UGS", name: "地中線用負荷開閉器", re: /地中線用|\bUGS\b|\bUAS\b/i },
  { id: "LBS", short: "LBS", name: "高圧交流負荷開閉器", re: /負荷開閉器|\bLBS\b|LOAD\s*BREAK/i },
  { id: "DS", short: "DS", name: "断路器", re: /断路器|\bDS\b|DISCONNECT/i },
  { id: "PF", short: "PF", name: "限流ヒューズ", re: /限流ヒューズ|電力ヒューズ|ヒューズ|\bPF\b|\bFUSE\b/i },
  { id: "PC", short: "PC", name: "高圧カットアウト", re: /カットアウト|\bPC\b|CUT-?OUT/i },
  { id: "SR", short: "SR", name: "直列リアクトル", re: /直列リアクトル|\bSR\b|REACTOR/i },
  { id: "SC", short: "SC", name: "高圧進相コンデンサ", re: /進相コンデンサ|コンデンサ|\bSC\b|CAPACITOR/i },
  { id: "LA", short: "LA", name: "避雷器", re: /避雷器|\bLA\b|ARRESTER/i },
  { id: "RY", short: "継電器", name: "継電器", re: /継電器|リレー|RELAY|\bOCR\b|\bDGR\b|\bOVGR\b|\bUVR\b|\bOVR\b|\bRPR\b/i },
];
export const typeById = (id) => TYPES.find((t) => t.id === id) || null;

/**
 * 読み取り項目
 * kind: 値の形式（extract.js の PARSERS）
 * labels: ラベルの正規表現（先に並べた項目ほど優先してラベルを確保する＝具体的なものを先に）
 * types: 機器別項目の対象種別
 */
export const FIELDS = [
  { key: "equipmentName", label: "機器名称", group: "common", kind: "text", labels: [/名\s?称|品\s?名/] },
  { key: "manufacturer", label: "製造者", group: "common", kind: "text", labels: [/製造者|製造元|製造所|メーカー|MANUFACTURER|MAKER/i] },
  { key: "model", label: "型式", group: "common", kind: "code", labels: [/型\s?式|形\s?式|型\s?名|形\s?名|\bTYPE\b|\bMODEL\b/i] },
  { key: "serial", label: "製造番号", group: "common", kind: "code", labels: [/製造番号|製造No\.?|製\s?番|製品番号|SER(?:IAL)?\.?\s*No\.?|S\/N|MFG\.?\s*No\.?/i] },
  { key: "mfgDate", label: "製造年月", group: "common", kind: "date", labels: [/製造年月日?|製造年|年\s?月|MFG\.?\s*DATE|\bDATE\b/i] },
  { key: "standard", label: "規格", group: "common", kind: "standard", labels: [/規\s?格|STANDARD/i] },

  // 機器別（ラベルが具体的なので先に確保）
  { key: "breakingCurrent", label: "定格遮断電流", group: "type", types: ["VCB", "LBS", "PAS", "UGS", "PF"], kind: "current", labels: [/(?:定格)?遮断電流|BREAKING\s*CURRENT/i] },
  { key: "operatingVoltage", label: "操作電圧", group: "type", types: ["VCB", "LBS", "PAS", "UGS"], kind: "voltage", labels: [/操作電圧|制御電圧|投入電圧|引外し電圧|CONTROL\s*VOLTAGE|OPERATING\s*VOLTAGE/i] },
  { key: "impedance", label: "%インピーダンス", group: "type", types: ["TR"], kind: "percent", labels: [/(?:短絡)?%?\s?インピーダンス(?:電圧)?|%\s?Z\b|IMPEDANCE/i] },
  { key: "reactanceRatio", label: "リアクトル率", group: "type", types: ["SC", "SR"], kind: "percent", labels: [/リアクトル率|REACTANCE/i] },
  { key: "ratio", label: "変成比", group: "type", types: ["VT", "VCT", "CT", "ZCT"], kind: "ratio", labels: [/変成比|変流比|変圧比|\bRATIO\b/i] },
  { key: "primaryVoltage", label: "一次電圧", group: "type", types: ["TR", "VT", "VCT"], kind: "voltage", labels: [/(?:定格)?一次電圧|(?:定格)?1次電圧|高圧側|PRIMARY(?:\s*VOLTAGE)?|一\s?次/i] },
  { key: "secondaryVoltage", label: "二次電圧", group: "type", types: ["TR", "VT", "VCT"], kind: "voltage", labels: [/(?:定格)?二次電圧|(?:定格)?2次電圧|低圧側|SECONDARY(?:\s*VOLTAGE)?|二\s?次/i] },
  { key: "connection", label: "結線", group: "type", types: ["TR"], kind: "connection", labels: [/結線(?:記号)?|\bCONNECTION\b|VECTOR\s*GROUP/i] },
  { key: "oilVolume", label: "油量", group: "type", types: ["TR"], kind: "volume", labels: [/絶縁油量|油\s?量|\bOIL\b(?:\s*(?:VOLUME|QUANTITY))?/i] },
  { key: "totalMass", label: "総質量", group: "type", types: ["TR"], kind: "mass", labels: [/総質量|総重量|質\s?量|重\s?量|\bMASS\b|\bWEIGHT\b/i] },
  { key: "accuracyClass", label: "確度階級", group: "type", types: ["VT", "VCT", "CT", "ZCT"], kind: "class", labels: [/確度階級|確\s?度|階\s?級|ACCURACY|\bCLASS\b/i] },
  { key: "burden", label: "負担", group: "type", types: ["VT", "VCT", "CT", "ZCT"], kind: "va", labels: [/(?:定格)?負\s?担|BURDEN/i] },

  // 定格
  { key: "ratedVoltage", label: "定格電圧", group: "rating", kind: "voltage", labels: [/定格電圧|RATED\s*VOLTAGE|\bVOLTAGE\b|電\s?圧/i] },
  { key: "ratedCurrent", label: "定格電流", group: "rating", kind: "current", labels: [/定格電流|RATED\s*CURRENT|\bCURRENT\b|電\s?流/i] },
  { key: "ratedCapacity", label: "定格容量", group: "rating", kind: "capacity", labels: [/定格容量|定格出力|容\s?量|CAPACITY|\bOUTPUT\b|出\s?力/i] },
  { key: "frequency", label: "周波数", group: "rating", kind: "freq", labels: [/(?:定格)?周波数|FREQ(?:UENCY)?/i] },
  { key: "phases", label: "相数", group: "rating", kind: "phase", labels: [/相\s?数|\bPHASE\b/i] },
];

/** 値は読み取らずにラベルだけ確保する語（他の項目に誤って取り込まないため） */
export const SKIP_LABELS = [
  { key: "_primaryCurrent", kind: "current", labels: [/(?:定格)?一次電流|1次電流/] },
  { key: "_secondaryCurrent", kind: "current", labels: [/(?:定格)?二次電流|2次電流/] },
  { key: "_other", kind: "none", labels: [/短時間(?:耐)?電流|過電流強度|励磁電流|短絡電流|投入電流|耐電圧|試験電圧|衝撃|雷インパルス|インパルス|商用周波|無負荷損|負荷損|損失|効率|温度上昇|最高許容|定格短時間/] },
];

export const FIELD_GROUPS = [
  { id: "common", label: "共通" },
  { id: "rating", label: "定格" },
  { id: "type", label: "機器別" },
];

/** 種別ごとに「読めているべき」項目 */
const EXPECTED_COMMON = ["model", "serial", "mfgDate"];
const EXPECTED_BY_TYPE = {
  TR: ["ratedCapacity", "primaryVoltage", "secondaryVoltage", "frequency", "phases", "impedance"],
  VCB: ["ratedVoltage", "ratedCurrent", "breakingCurrent"],
  LBS: ["ratedVoltage", "ratedCurrent"],
  PAS: ["ratedVoltage", "ratedCurrent"],
  UGS: ["ratedVoltage", "ratedCurrent"],
  DS: ["ratedVoltage", "ratedCurrent"],
  PF: ["ratedVoltage", "ratedCurrent"],
  PC: ["ratedVoltage", "ratedCurrent"],
  SC: ["ratedVoltage", "ratedCapacity"],
  SR: ["ratedVoltage", "reactanceRatio"],
  LA: ["ratedVoltage"],
  VT: ["ratio", "accuracyClass"],
  VCT: ["ratio", "accuracyClass"],
  CT: ["ratio", "accuracyClass"],
  ZCT: [],
  ZPD: ["ratedVoltage"],
  RY: [],
};
export function expectedFields(typeId) {
  return [...EXPECTED_COMMON, ...(typeId ? EXPECTED_BY_TYPE[typeId] || [] : ["ratedVoltage"])];
}

/** 結果画面に表示する項目（共通・定格＋その種別の機器別項目＋値のある項目） */
export function visibleFields(typeId, values = {}) {
  return FIELDS.filter((f) => f.group !== "type" || (typeId && f.types.includes(typeId)) || (values[f.key] && values[f.key].value));
}

export const fieldByKey = (k) => FIELDS.find((f) => f.key === k);
