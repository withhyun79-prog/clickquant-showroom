"use strict";
const el = id => document.getElementById(id);
const money = n => n.toLocaleString("ko-KR", {maximumFractionDigits: 0});
const signed = n => (n > 0 ? "+" : "") + money(n);
const tone = n => n > 0 ? "positive" : n < 0 ? "negative" : "";
const clock = () => new Date().toTimeString().slice(0, 8);
const quotes = {삼성전자: 73400, 현대차: 241000, NAVER: 185000};
const configKey = "clickquant.paper.strategies.v1";
const accountKey = "clickquant.paper.account.v1";
const samples = [
  {id:"trend", name:"이동평균 교차", info:"삼성전자 · 15분 · 추세", params:"단기 20 / 장기 60"},
  {id:"range", name:"밴드 돌파", info:"현대차 · 30분 · 돌파", params:"기간 20 / 표준편차 2"},
  {id:"rsi", name:"RSI 반전", info:"NAVER · 5분 · 역추세", params:"기간 14 / 기준 30"}
];
let book = {
  cash: 10000000, realized: 0, holdings: {}, orders: [], stopped: false,
  running: ["trend","range"], log: []
};
let strategies = samples;
let persistent = true;
let filter = "전체";
let side = "매수";
let kind = "지정가";
let pending = null;

function loadStrategies() {
  const saved = JSON.parse(localStorage.getItem(configKey) || "[]");
  strategies = saved.map(c => {
    if (c.schema !== "coin-strategy/v1" || c.confirmation.userConfirmed !== true ||
        typeof c.generatedAt !== "string" || !c.symbols.length) throw Error();
    return {
      id:c.generatedAt, name:c.strategy.indicatorLabel,
      info:[c.exchange.name, c.symbols.join(", "), c.timeframeLabel, c.strategy.typeLabel].join(" · "),
      config:c
    };
  }).concat(samples);
}

function save() {
  if (!persistent) return;
  try { localStorage.setItem(accountKey, JSON.stringify(book)); }
  catch { persistent = false; }
}

function log(message) {
  book.log.unshift(clock() + " · " + message);
  book.log.length = Math.min(book.log.length, 100);
}

function reserved(direction, symbol) {
  return book.orders.reduce((sum, o) => {
    if (o.state !== "미체결" || o.side !== direction) return sum;
    if (direction === "매수") return sum + o.price * o.qty;
    return sum + (o.symbol === symbol ? o.qty : 0);
  }, 0);
}
const available = () => book.cash - reserved("매수");
const sellable = symbol => (book.holdings[symbol]?.qty || 0) - reserved("매도", symbol);

// 원 단위 장부. 부분 매도 시 반올림 잔액은 마지막 청산에서 모두 반영한다.
function order(symbol, direction, type, qty, price, close = false) {
  const quote = quotes[symbol];
  const buy = direction === "매수";
  if (book.stopped && !close) throw Error("긴급 정지 중입니다.");
  if (!Number.isSafeInteger(qty) || qty < 1) throw Error("수량은 1주 이상 정수로 입력하세요.");
  if (!Number.isSafeInteger(price) || price < 1 || Math.abs(price - quote) * 100 > quote * 5)
    throw Error("지정가는 현재가의 ±5% 안에서 입력하세요.");
  if (buy && qty * price > available()) throw Error("주문가능금액을 초과했습니다.");
  if (!buy && qty > sellable(symbol)) throw Error("매도 가능 수량을 초과했습니다. 미체결 매도를 확인하세요.");
  const fill = type === "시장가" || (buy ? price >= quote : price <= quote);
  const state = fill ? "체결" : "미체결";
  if (fill) {
    const pos = book.holdings[symbol] ||= {qty:0, cost:0};
    const amount = quote * qty;
    if (buy) {
      book.cash -= amount;
      pos.cost += amount;
      pos.qty += qty;
    } else {
      const basis = Math.round(pos.cost * qty / pos.qty);
      book.cash += amount;
      book.realized += amount - basis;
      pos.cost -= basis;
      pos.qty -= qty;
      if (!pos.qty) delete book.holdings[symbol];
    }
  }
  book.orders.unshift({time:clock(),symbol,side:direction,type,qty,price,fill:fill ? quote : null,state});
  return symbol + " " + direction + " " + qty + "주 · " + state;
}

function initialize() {
  try {
    const raw = localStorage.getItem(accountKey);
    if (!raw && book.orders.length) return;
    if (raw) {
      const saved = JSON.parse(raw);
      if (!Array.isArray(saved.orders) || !Array.isArray(saved.running) ||
          !Array.isArray(saved.log) || !saved.holdings || !Number.isSafeInteger(saved.cash)) throw Error();
      book = saved;
      return;
    }
  } catch {
    persistent = false;
    if (book.orders.length) return;
  }
  book.cash -= 20 * 71000 + 6 * 245000;
  book.holdings = {삼성전자:{qty:20,cost:1420000}, 현대차:{qty:6,cost:1470000}};
  order("삼성전자","매도","지정가",4,73400);
  order("NAVER","매수","지정가",3,181000);
  order("현대차","매도","지정가",1,246000);
  log("Paper 시연 시작");
  save();
}

function node(tag, text, cls) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
function button(text, fn, disabled = false) {
  const b = node("button",text);
  b.onclick = fn;
  b.disabled = disabled;
  return b;
}
function table(id, labels, rows) {
  const t = node("table");
  const head = t.createTHead().insertRow();
  labels.forEach(label => head.append(node("th",label)));
  const body = t.createTBody();
  for (const row of rows) {
    const tr = body.insertRow();
    row.forEach((v,i) => {
      const cell = tr.insertCell();
      cell.dataset.label = labels[i];
      cell.append(v);
    });
  }
  el(id).replaceChildren(rows.length ? t : node("p","표시할 내역이 없습니다."));
}
function renderOrders() {
  const rows = [];
  for (const o of book.orders) {
    if (filter !== "전체" && o.state !== filter) continue;
    const cancel = button("취소(Paper)", () => {
      if (o.state !== "미체결") return;
      o.state = "취소";
      commit(o.symbol + " " + o.qty + "주 주문 취소");
    });
    rows.push([o.time, o.symbol, o.side, o.type, money(o.qty),
      o.type === "시장가" ? "시장가" : money(o.price), o.fill ? money(o.fill) : "—",
      node("span",o.state,o.fill ? "positive" : ""), o.state === "미체결" ? cancel : ""]);
  }
  table("orders",["접수 시각","종목","구분","유형","수량","주문가","체결가","상태","관리"],rows);
}

function render() {
  el("notice").textContent = [
    book.stopped ? "긴급 정지 중 · 보유분 청산만 가능합니다. 잠금을 해제해도 전략은 정지 상태로 유지됩니다." : "",
    persistent ? "" : "저장소 사용 불가 · 이 화면에서만 변경됩니다."
  ].join(" ").trim();
  el("kill").lastChild.textContent = book.stopped ? "정지 잠금 해제" : "긴급 전체 정지";
  el("submit").disabled = book.stopped;
  const items = Object.entries(book.holdings);
  let total = 0;
  const positions = items.map(([symbol,p]) => {
    const price = quotes[symbol];
    const pnl = price * p.qty - p.cost;
    total += pnl;
    return [symbol,"매수",money(p.qty),money(p.cost/p.qty),money(price),
      node("b",signed(pnl),tone(pnl)),node("span",(pnl>0?"+":"")+(100*pnl/p.cost).toFixed(2)+"%",tone(pnl)),
      button("부분/전량 청산(Paper)",()=>closePosition(symbol),!sellable(symbol))];
  });
  table("positions",["종목","구분","수량","평균단가","현재가","평가손익","수익률","관리"],positions);
  const metrics = [
    ["예탁금",money(book.cash)+"원"],["주문가능금액",money(available())+"원"],
    ["총 평가손익",signed(total)+"원",tone(total)],["당일 실현손익",signed(book.realized)+"원",tone(book.realized)],
    ["가동 중 전략",book.running.length+" / "+strategies.length,"positive"]
  ];
  el("metrics").replaceChildren(...metrics.map(([label,value,color])=>{
    const block = node("div");
    block.append(node("small",label),node("strong",value,color));
    return block;
  }));
  el("strategyCount").textContent = strategies.length;
  el("strategies").replaceChildren(...strategies.map(s => {
    const active = book.running.includes(s.id);
    const row = node("div",null,"strategy");
    const info = node("div");
    info.append(node("b",s.name),node("small",s.info));
    const controls = node("div");
    controls.append(button(active ? "일시정지" : "가동",()=>{
      if (book.stopped) return;
      book.running = active ? book.running.filter(id=>id!==s.id) : [...book.running,s.id];
      commit(s.name + (active ? " 일시정지" : " 가동"));
    },book.stopped),button("상세 설정",()=>{
      modal(s.name,s.info,null);
      el("config").hidden = false;
      el("config").textContent = s.config ? JSON.stringify(s.config,null,2) : s.params;
    }));
    row.append(info,node("span",active?"● 가동 중":"일시정지","cs-badge"+(active?"":" cs-badge--quiet")),controls);
    return row;
  }));
  renderOrders();
  el("audit").replaceChildren(...book.log.map(entry=>node("li",entry)));
  estimate();
}

function commitOrder(message) {
  // 다른 상태의 탭에서 접수해도 방금 처리한 행이 첫 줄에 보이게 한다.
  if (filter !== "전체" && filter !== book.orders[0].state) {
    el("tabs").firstElementChild.click();
  }
  el("orders").scrollTop = 0;
  commit(message);
}
function commit(message) {
  log(message);
  save();
  render();
  el("status").textContent = message;
}
function modal(title,description,callback) {
  pending = callback;
  el("question").textContent = title;
  el("explain").textContent = description;
  el("config").hidden = true;
  el("closeLabel").hidden = el("closeQty").disabled = true;
  el("approve").hidden = !callback;
  el("approve").classList.toggle("stop",title==="긴급 전체 정지");
  el("modal").showModal();
}
function closePosition(symbol) {
  const max = sellable(symbol);
  modal(symbol+" 청산", "최대 "+max+"주 · 미체결 매도 수량 제외. 수량을 줄이면 부분 청산합니다. 현재가로 즉시 체결됩니다.",
    ()=>commitOrder(order(symbol,"매도","시장가",el("closeQty").valueAsNumber,quotes[symbol],true)));
  el("closeLabel").hidden = el("closeQty").disabled = false;
  el("closeQty").max = el("closeQty").value = max;
  el("closeQty").required = true;
}
el("dismiss").onclick = ()=>el("modal").close();
el("action").onsubmit = e=>{
  e.preventDefault();
  el("modal").close();
  try { pending?.(); } catch (error) { el("status").textContent = error.message; }
};
el("kill").onclick = ()=>{
  if (book.stopped) {
    modal("정지 잠금 해제","수동 주문을 허용합니다. 전략은 개별적으로 다시 가동하세요.",()=>{
      book.stopped = false;
      commit("정지 잠금 해제");
    });
    return;
  }
  modal("긴급 전체 정지","가동 중 전략을 모두 멈추고 미체결 주문을 일괄 취소합니다. 보유 포지션은 유지합니다.",()=>{
    book.stopped = true;
    const count = book.running.length;
    book.running = [];
    const open = book.orders.filter(o=>o.state==="미체결");
    open.forEach(o=>o.state="취소");
    commit("긴급 전체 정지 · 전략 "+count+"건 정지 / 주문 "+open.length+"건 취소");
  });
};

function estimate() {
  const symbol = el("symbol").value;
  const price = el("price");
  price.disabled = kind==="시장가";
  if (price.disabled) price.value = quotes[symbol];
  el("quote").textContent = money(quotes[symbol])+"원";
  const amount = price.valueAsNumber * el("qty").valueAsNumber;
  el("amount").textContent = Number.isSafeInteger(amount) && amount>0 ? money(amount)+"원" : "—";
  el("guide").textContent = (side==="매도" ? "매도 가능 "+sellable(symbol)+"주 · " : "") +
    (price.disabled ? "시장가는 모의 현재가로 즉시 체결됩니다. 기관 정책에 따라 시장가 주문이 제한될 수 있습니다."
      : "지정가 ±5% 이내 · 매수는 현재가 이상, 매도는 현재가 이하에서 현재가로 체결됩니다. 그 외는 취소 전까지 미체결입니다.");
}
for (const symbol of Object.keys(quotes)) el("symbol").add(new Option(symbol,symbol));
el("symbol").onchange = ()=>{
  el("price").value = quotes[el("symbol").value];
  estimate();
};
el("symbol").onchange();
el("pad").oninput = estimate;
el("pad").onsubmit = e=>{
  e.preventDefault();
  try {
    commitOrder(order(el("symbol").value,side,kind,el("qty").valueAsNumber,el("price").valueAsNumber));
  } catch (error) { el("status").textContent = error.message; }
};
for (const id of ["kind","side","tabs"]) {
  const buttons = el(id).querySelectorAll("button");
  buttons.forEach(b=>b.onclick=()=>{
    buttons.forEach(other=>other.setAttribute("aria-pressed",String(other===b)));
    if (id==="tabs") {
      filter = b.textContent;
      renderOrders();
      return;
    }
    if (id==="kind") kind = b.textContent;
    else side = b.textContent;
    el("status").textContent = "";
    estimate();
  });
}

function refresh() {
  initialize();
  try { loadStrategies(); }
  catch { el("strategyNote").textContent = "등록 데이터를 읽을 수 없습니다. 빌더 저장 상태를 확인하세요."; }
  render();
}
window.addEventListener("storage",e=>{
  if (e.key===accountKey || e.key===configKey) {
    el("modal").close();
    refresh();
  }
});
window.addEventListener("pageshow",e=>{ if (e.persisted) refresh(); });
refresh();
