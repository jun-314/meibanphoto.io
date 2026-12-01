// 抽出・多数決のテスト: node tools/selftest.mjs
import { extractFields, parseDate, toWareki } from "../js/extract.js";
import { voteResults } from "../js/vote.js";
import { normalizeChars, textToChars, charsToText } from "../js/text.js";

let fail = 0, pass = 0;
const eq = (name, got, want) => {
  if (got === want) pass++;
  else { fail++; console.log(`NG ${name}: got=${JSON.stringify(got)} want=${JSON.stringify(want)}`); }
};
const toLines = (s) => s.trim().split("\n").map((t) => ({ chars: normalizeChars(textToChars(t.trim())) }));
const run = (text) => extractFields(toLines(text));
const v = (r, k) => (r.fields[k] ? r.fields[k].value : "");

// --- 和暦 ---
eq("wareki 2015.3", toWareki(2015, 3), "平成27年3月");
eq("wareki 2019.5", toWareki(2019, 5), "令和元年5月");
eq("wareki 2019.4", toWareki(2019, 4), "平成31年4月");
eq("wareki 1988", toWareki(1988, 6), "昭和63年6月");
eq("date H27.3", parseDate("H27.3").value, "2015年3月（平成27年3月）");
eq("date 令和5年10月", parseDate("令和5年10月").value, "2023年10月（令和5年10月）");
eq("date 2015-03", parseDate("2015-03").value, "2015年3月（平成27年3月）");
eq("date 03/2015", parseDate("03/2015").value, "2015年3月（平成27年3月）");
eq("date 2020", parseDate("2020").value, "2020年（令和2年）");

// --- 変圧器 ---
let r = run(`
三相油入変圧器
規格 JIS C 4304
型式 ＴＲ－３００Ａ  製造番号 Ｎｏ．１２３４５６
定格容量 ３００ｋＶＡ 相数 ３相 周波数 ５０Ｈｚ
一次電圧 Ｆ６９００-Ｒ６６００Ｖ
二次電圧 ２１０Ｖ
インピーダンス電圧 ４．２％ 結線 Δ-Y
油量 ２５０Ｌ 総質量 １，２５０ｋｇ
製造年月 ２０１５年３月
三菱電機株式会社
`);
eq("TR type", r.typeId, "TR");
eq("TR name", v(r, "equipmentName"), "三相油入変圧器");
eq("TR std", v(r, "standard"), "JIS C 4304");
eq("TR model", v(r, "model"), "TR-300A");
eq("TR serial", v(r, "serial"), "123456");
eq("TR cap", v(r, "ratedCapacity"), "300kVA");
eq("TR phase", v(r, "phases"), "3相");
eq("TR freq", v(r, "frequency"), "50Hz");
eq("TR pv", v(r, "primaryVoltage"), "F6900-R6600V");
eq("TR sv", v(r, "secondaryVoltage"), "210V");
eq("TR imp", v(r, "impedance"), "4.2%");
eq("TR conn", v(r, "connection"), "Δ-Y");
eq("TR oil", v(r, "oilVolume"), "250L");
eq("TR mass", v(r, "totalMass"), "1250kg");
eq("TR date", v(r, "mfgDate"), "2015年3月（平成27年3月）");
eq("TR maker", v(r, "manufacturer"), "三菱電機株式会社");
eq("TR missing", r.missing.join(","), "");

// --- VCB ---
r = run(`
高圧真空遮断器
形式 VF-8D
定格電圧 7.2kV 定格電流 600A
定格遮断電流 12.5kA
操作電圧 DC100V
製造番号 A1B2-345 製造年月 H27.3
JEC-2300
`);
eq("VCB type", r.typeId, "VCB");
eq("VCB name", v(r, "equipmentName"), "高圧真空遮断器");
eq("VCB model", v(r, "model"), "VF-8D");
eq("VCB rv", v(r, "ratedVoltage"), "7.2kV");
eq("VCB rc", v(r, "ratedCurrent"), "600A");
eq("VCB bc", v(r, "breakingCurrent"), "12.5kA");
eq("VCB op", v(r, "operatingVoltage"), "DC100V");
eq("VCB serial", v(r, "serial"), "A1B2-345");
eq("VCB date", v(r, "mfgDate"), "2015年3月（平成27年3月）");
eq("VCB std", v(r, "standard"), "JEC-2300");

// --- CT ---
r = run(`
変流器 CT
形式 CD-40
定格一次電流 100A 定格二次電流 5A
確度階級 1.0級 定格負担 15VA
周波数 50/60Hz
製造年 2008年
`);
eq("CT type", r.typeId, "CT");
eq("CT ratio", v(r, "ratio"), "100/5A");
eq("CT class", v(r, "accuracyClass"), "1.0級");
eq("CT burden", v(r, "burden"), "15VA");
eq("CT freq", v(r, "frequency"), "50/60Hz");
eq("CT rc not set", v(r, "ratedCurrent"), "");
eq("CT date", v(r, "mfgDate"), "2008年（平成20年）");
eq("CT missing serial", r.missing.join(","), "serial");

// --- SC （ラベル無しの kvar）---
r = run(`
高圧進相コンデンサ
6600V 50Hz 3相 100kvar
リアクトル率 6%
型式 KH-6650 製造番号 98765
2019年6月
`);
eq("SC type", r.typeId, "SC");
eq("SC cap", v(r, "ratedCapacity"), "100kvar");
eq("SC rr", v(r, "reactanceRatio"), "6%");
eq("SC date", v(r, "mfgDate"), "2019年6月（令和元年6月）");

// --- 誤認識への耐性 ---
r = run(`
三相油入変圧器
インピーダンス電圧 4.2% 結線 A-Y
油量 250L 総質量 1250kg JSC 4304
製造年月 2015年3月東芝株式会社
`);
eq("OCR conn A-Y", v(r, "connection"), "Δ-Y");
eq("OCR JSC", v(r, "standard"), "JIS C 4304");
eq("OCR maker after date", v(r, "manufacturer"), "東芝株式会社");
eq("OCR date before maker", v(r, "mfgDate"), "2015年3月（平成27年3月）");

// --- 正規化 ---
eq("norm cjk space", charsToText(normalizeChars(textToChars("定 格 電 圧 6 6 0 0 V"))), "定格電圧 6 6 0 0 V");
eq("norm O→0", charsToText(normalizeChars(textToChars("66O0V"))), "6600V");

// --- 多数決 ---
const mk = (arr) => ({ lines: arr.map((t) => ({ chars: textToChars(t, 80) })) });
let vr = voteResults([mk(["定格電圧 66O0V", "型式 AB-12"]), mk(["定格電圧 6600V", "型式 AB-12"]), mk(["定格電庄 6600V", "型式 AB-I2"])]);
eq("vote line1", charsToText(vr.lines[0].chars), "定格電圧 6600V");
eq("vote line2", charsToText(vr.lines[1].chars), "型式 AB-12");
vr = voteResults([mk(["型式 AB12"]), mk(["型式 AB-12"]), mk(["型式 AB-12"])]);
eq("vote insert", charsToText(vr.lines[0].chars), "型式 AB-12");
vr = voteResults([mk(["型式 AB-12"]), mk(["製造番号 123", "型式 AB-12"]), mk(["製造番号 123", "型式 AB-12"])]);
eq("vote missing line", vr.lines.map((l) => charsToText(l.chars)).join("|"), "製造番号 123|型式 AB-12");

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
