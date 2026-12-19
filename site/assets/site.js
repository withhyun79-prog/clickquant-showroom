"use strict";
const BRAND_NAME = "클릭퀀트 (ClickQuant)";
document.querySelectorAll("[data-brand]").forEach(el => { el.textContent = BRAND_NAME; });
const frame = document.getElementById("builder-frame");
window.addEventListener("message", event => {
  if (event.source !== frame.contentWindow || event.origin !== (location.protocol === "file:" ? "null" : location.origin)) return;
  if (event.data?.type === "clickquant:registered") {
    location.assign("../ui-demo/monitor.html");
    return;
  }
  if (event.data?.type !== "clickquant:height" || !Number.isFinite(event.data.height)) return;
  frame.style.height = Math.max(500, Math.min(18000, event.data.height)) + "px";
});
