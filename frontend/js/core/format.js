import { $ } from "./dom.js";
import { state } from "../state.js";

// ── 포맷 / DOM ──
export const fmtIn = (p, cur) => cur === "KRW" ? `${Math.round(p).toLocaleString("ko-KR")}원`
  : cur === "PT" ? p.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })   // 지수 포인트
  : cur === "PCT" ? `${p.toFixed(3)}%`                                                                  // 금리
  : `$${p.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const fmt = (p) => fmtIn(p, state.data?.currency);


export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  Object.entries(attrs).forEach(([k, v]) => (k === "class" ? (node.className = v) : node.setAttribute(k, v)));
  children.forEach((c) => node.append(c));
  return node;
}


export function banner(text, kind = "") {
  const b = $("#banner");
  b.hidden = !text;
  b.className = kind;
  b.textContent = text || "";
}


export const toPoints = (data) => state.data.candles.map((c, i) => (data[i] == null || Number.isNaN(data[i]) ? { time: c.time } : { time: c.time, value: data[i] }));

