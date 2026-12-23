"use strict";
/* ClickQuant 운용보드 투어: 4면 지시선 + 화면 크게 보기 라이트박스 (2026-12-23) */
(function () {
  const IMG_W = 1280;
  const IMG_H = 800;
  const NS = "http://www.w3.org/2000/svg";
  const DESKTOP = window.matchMedia("(min-width: 1280px)");
  const stages = Array.from(document.querySelectorAll("[data-desk-stage]"));
  const tour = document.querySelector(".desk-tour");
  const dialog = document.getElementById("desk-lightbox");
  const closeBtn = dialog ? dialog.querySelector(".desk-lightbox__close") : null;
  const pic = dialog ? dialog.querySelector(".desk-lightbox__pic") : null;
  const legend = dialog ? dialog.querySelector(".desk-lightbox__legend") : null;
  const scrollBox = dialog ? dialog.querySelector(".desk-lightbox__scroll") : null;
  let lastTrigger = null;

  /* ── 지시선(리더 라인) 그리기 ─────────────────────────────────────────── */
  function drawLeaders(stage) {
    const svg = stage.querySelector(".desk-leaders");
    const view = stage.querySelector(".desk-view img");
    if (!svg || !view) return;
    if (DESKTOP.matches === false) {
      svg.replaceChildren();
      return;
    }
    const sRect = stage.getBoundingClientRect();
    const iRect = view.getBoundingClientRect();
    if (!sRect.width || !iRect.width) return;
    const sx = iRect.width / IMG_W;
    const sy = iRect.height / IMG_H;
    svg.setAttribute("viewBox", "0 0 " + sRect.width.toFixed(1) + " " + sRect.height.toFixed(1));
    svg.setAttribute("width", sRect.width.toFixed(1));
    svg.setAttribute("height", sRect.height.toFixed(1));
    const frag = document.createDocumentFragment();
    stage.querySelectorAll(".desk-note").forEach(note => {
      const r = note.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const side = note.dataset.side;
      let ax, ay;
      if (side === "left") { ax = r.right; ay = r.top + r.height / 2; }
      else if (side === "right") { ax = r.left; ay = r.top + r.height / 2; }
      else if (side === "top") { ax = r.left + r.width / 2; ay = r.bottom; }
      else { ax = r.left + r.width / 2; ay = r.top; }
      ax -= sRect.left; ay -= sRect.top;
      const tx = iRect.left - sRect.left + Number(note.dataset.tx) * sx;
      const ty = iRect.top - sRect.top + Number(note.dataset.ty) * sy;
      const line = document.createElementNS(NS, "line");
      line.setAttribute("x1", ax.toFixed(1)); line.setAttribute("y1", ay.toFixed(1));
      line.setAttribute("x2", tx.toFixed(1)); line.setAttribute("y2", ty.toFixed(1));
      line.setAttribute("class", "desk-leader-line");
      frag.appendChild(line);
      const anchor = document.createElementNS(NS, "circle");
      anchor.setAttribute("cx", ax.toFixed(1)); anchor.setAttribute("cy", ay.toFixed(1));
      anchor.setAttribute("r", "3");
      anchor.setAttribute("class", "desk-leader-anchor");
      frag.appendChild(anchor);
      const dot = document.createElementNS(NS, "circle");
      dot.setAttribute("cx", tx.toFixed(1)); dot.setAttribute("cy", ty.toFixed(1));
      dot.setAttribute("r", "4.4");
      dot.setAttribute("class", "desk-leader-dot");
      frag.appendChild(dot);
    });
    svg.replaceChildren(frag);
  }

  function redrawAll() { stages.forEach(drawLeaders); }

  stages.forEach(stage => {
    drawLeaders(stage);
    const img = stage.querySelector(".desk-view img");
    if (img && !img.complete) img.addEventListener("load", () => drawLeaders(stage), { once: true });
    if ("ResizeObserver" in window) {
      const ro = new ResizeObserver(() => drawLeaders(stage));
      ro.observe(stage);
    }
  });
  window.addEventListener("resize", redrawAll);
  if (DESKTOP.addEventListener) DESKTOP.addEventListener("change", redrawAll);

  /* ── 라이트박스 범례·번호 핀 (본문 말풍선과 같은 내용으로 자동 생성) ──── */
  if (tour && pic && legend) {
    const legendFrag = document.createDocumentFragment();
    tour.querySelectorAll(".desk-note").forEach(note => {
      const no = (note.querySelector(".desk-note__no") || {}).textContent || "";
      const strong = note.querySelector(".desk-note__txt strong");
      const small = note.querySelector(".desk-note__txt small");
      const tx = Number(note.dataset.tx) || 0;
      const ty = Number(note.dataset.ty) || 0;

      const pin = document.createElement("span");
      pin.className = "desk-pin";
      pin.textContent = no.trim();
      pin.style.left = (tx / IMG_W * 100).toFixed(3) + "%";
      pin.style.top = (ty / IMG_H * 100).toFixed(3) + "%";
      pic.appendChild(pin);

      const li = document.createElement("li");
      const b = document.createElement("b");
      b.textContent = no.trim();
      const span = document.createElement("span");
      const st = document.createElement("strong");
      st.textContent = strong ? strong.textContent.trim() : "";
      span.appendChild(st);
      if (small && small.textContent.trim()) span.appendChild(document.createTextNode(" — " + small.textContent.trim()));
      li.appendChild(b);
      li.appendChild(span);
      legendFrag.appendChild(li);
    });
    legend.appendChild(legendFrag);
  }

  /* ── 라이트박스 열기·닫기 ────────────────────────────────────────────── */
  function openLightbox(trigger) {
    if (!dialog) return;
    lastTrigger = trigger || null;
    if (scrollBox) scrollBox.scrollTop = 0;
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
    document.documentElement.classList.add("desk-lightbox-open");
    if (closeBtn) closeBtn.focus({ preventScroll: true });
  }

  function closeLightbox() {
    if (!dialog) return;
    if (typeof dialog.close === "function" && dialog.open) dialog.close();
    else {
      dialog.removeAttribute("open");
      cleanupClosed();
    }
  }

  function cleanupClosed() {
    document.documentElement.classList.remove("desk-lightbox-open");
    if (lastTrigger && typeof lastTrigger.focus === "function") {
      lastTrigger.focus({ preventScroll: true });
    }
    lastTrigger = null;
  }

  if (dialog) {
    document.querySelectorAll("[data-desk-open]").forEach(a => {
      a.addEventListener("click", event => {
        event.preventDefault();
        openLightbox(a);
      });
    });
    if (closeBtn) closeBtn.addEventListener("click", closeLightbox);
    dialog.addEventListener("click", event => {
      if (event.target === dialog) { closeLightbox(); return; }
      if (event.target.closest && event.target.closest(".desk-lightbox__pic")) closeLightbox();
    });
    dialog.addEventListener("cancel", event => {
      /* ESC: 기본 닫힘을 그대로 쓰고 close 이벤트에서 정리 */
      if (event.cancelable) event.preventDefault();
      closeLightbox();
    });
    dialog.addEventListener("close", cleanupClosed);
  }
})();
