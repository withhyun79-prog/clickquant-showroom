"use strict";
const el = id => document.getElementById(id);

const easyMessage=msg=>{
  const m=String(msg||"");
  if(/잔고|증거금|가용|부족/.test(m))return "돈이 부족합니다. 수량을 줄이거나 잔고를 확인해 주세요.";
  if(/연결|끊김|실패|중단/.test(m))return "연결이 잠시 끊겼습니다. 조금 뒤 다시 확인해 주세요.";
  if(/거부|차단|막혔/.test(m))return "주문이 받아들여지지 않았습니다. 수량과 가격을 다시 봐 주세요.";
  if(/한도/.test(m))return "오늘 정한 한도에 가까워졌습니다. 잠시 쉬는 것도 방법입니다.";
  if(/수량/.test(m))return "수량을 다시 확인해 주세요.";
  if(/가격|호가/.test(m))return "가격을 다시 확인해 주세요.";
  return m;
};
const offReasonKey="clickquant.offReasons.v1";
const loadOffReasons=()=>{try{return JSON.parse(localStorage.getItem(offReasonKey))||{}}catch{return{}}};
let pendingOff=null;
// 모의 전용 상품 규격. 가격은 정수 호가, 장부는 원 또는 센트로 보관한다.
const venueLabel=name=>({"교보증권":"교보","한국투자":"한투","NH투자증권":"NH나무","KB증권":"KB"})[name] || name;
// 기관 순서는 메인 페이지 '증권사 8곳' 표와 같게(유안타·교보·DB·한투·토스 → 연결 예정). 클릭퀀트 1차는 DB라 기본 기관은 DB.
const pendingVenues=["교보증권","키움","KB증권","NH투자증권"];
const planned=["교보증권","키움","NH투자증권","KB증권"];
const brokers=["유안타","교보증권","DB","한국투자","토스증권","키움","NH투자증권","KB증권"];
const exchanges=["업비트","빗썸","코인원"];
const markets={
  국내주식:{quotes:{삼성전자:73400,현대차:241000,NAVER:185000,기아:102000,카카오:42300,LG전자:95800,SK하이닉스:192000,삼성SDI:230000,셀트리온:162000},
    ticks:[100,500,100,100,50,100,100,500,100],
    codes:"005930 005380 035420 000270 035720 066570 000660 006400 068270".split(" "),unit:"주"},
  국내선물옵션:{quotes:{"K200":35250,"K150":145020,"미니200":35242,"C340":1530,"P365":1420,"C345":1120,C350:930,P355:820,P360:1080},
    ticks:[5,10,2,5,5,5,5,5,5],
    codes:"K200-03 K150-03 MK-03 03C340 03P365 03C345 03C350 03P355 03P360".split(" "),unit:"계약",scale:100,point:1000,margin:true,base:100000000},
  해외주식:{quotes:{AAPL:22835,MSFT:42360,NVDA:14525,TSLA:35240,AMZN:22215,META:60450,GOOGL:18520,AMD:12290,NFLX:88565},
    ticks:[1,1,1,1,1,1,1,1,1],
    labels:"애플 마이크로소프트 엔비디아 테슬라 아마존 메타 알파벳 AMD 넷플릭스".split(" "),
    codes:"AAPL MSFT NVDA TSLA AMZN META GOOGL AMD NFLX".split(" "),unit:"주",scale:100,usd:true},
  해외선물:{quotes:{MES:602525,MNQ:2165050,MCL:7152,MGC:266520,MYM:4310000,M2K:234510,ES:602525,NQ:2165050,CL:7152},
    ticks:[25,25,1,10,100,10,25,25,1],
    codes:"MESH7 MNQH7 MCLF7 MGCG7 MYMH7 M2KH7 ESH7 NQH7 CLF7".split(" "),unit:"계약",scale:100,usd:true,margin:true,point:5,base:30000000},
  "KRW 현물":{quotes:{SOL:212000,XRP:3250,AVAX:48500,LINK:28700,DOT:11200,ATOM:9520,UNI:17300,APT:12500,NEAR:7150},
    ticks:[100,1,10,10,10,5,10,10,5],
    codes:"KRW-SOL KRW-XRP KRW-AVAX KRW-LINK KRW-DOT KRW-ATOM KRW-UNI KRW-APT KRW-NEAR".split(" "),unit:"개"}
};
const venueKey="clickquant.paper.venue.v1";
const legacyKey="clickquant.paper.account.v2";
let venue="DB",market="국내주식",locked=false;
try{
  const saved=JSON.parse(localStorage.getItem(venueKey));
  if(saved && [...brokers,...exchanges].includes(saved.venue)){
    venue=saved.venue;
    market=saved.market;
    locked=saved.locked===true;
  }
}catch{}
let coinView=false;
let spec,quotes,unit,currency,suffix,base,accountKey,names;
const tick=name=>spec.ticks[names.indexOf(name)];
const number=n=>n.toLocaleString("ko-KR",{maximumFractionDigits:0});
const money=n=>spec.usd?(n/100).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}):number(n);
const display=n=>n/(spec.scale||1);
const priceText=n=>spec.scale?display(n).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}):number(n);
const quoteUnit=()=>spec.margin?"pt":suffix;
function inputPrice(input){
  const raw=input.valueAsNumber*(spec.scale||1);
  return Math.abs(raw-Math.round(raw))<1e-7?Math.round(raw):NaN;
}
// 파생은 모의 기준가의 20%를 담보로 두고 가격 차이는 승수 전액으로 반영한다.
const offset=name=>spec.margin?Math.round(spec.quotes[name]*.8):0;
const valueAt=(name,price)=>(price-offset(name))*(spec.point||1);
const average=(name,p)=>p.cost/p.qty/(spec.point||1)+offset(name);
function configurePrice(input,name,value){
  input.min=input.step=display(tick(name));
  input.value=display(value);
}
function storeVenue(){
  try{localStorage.setItem(venueKey,JSON.stringify({venue,market,locked}));}catch{}
  el("venue").hidden=locked;
  el("fixedVenue").hidden=!locked;
  el("fixedVenue").textContent=venueLabel(venue)+" · 납품 모드";
}
function switchMarket(){
  const coin=exchanges.includes(venue);
  const choices=Object.keys(markets).filter(m=>(m==="KRW 현물")===coin &&
    (venue==="토스증권"||venue==="교보증권" ? m==="국내주식"||(venue==="토스증권"&&m.endsWith("주식")) : venue==="유안타" ? m!=="해외주식" : !planned.includes(venue)||m.endsWith("주식")));
  if(!choices.includes(market))market=choices[0];
  const checks={
    국내주식:{DB:"모의 주문·취소",토스증권:"조회 6/6",한국투자:"모의 10호가"},
    해외주식:{DB:"시세·5호가 확인",토스증권:"시세·환율 확인",한국투자:"시세 확인"},
    국내선물옵션:{DB:"시세·5호가 확인",한국투자:"시세·호가 확인"},
    해외선물:{DB:"HKE 무료 시세 확인",한국투자:"HKE 무료 시세 확인"}
  };
  const status=coin ? "조회·호가" : venue==="교보증권" ? "연결 준비 중" : planned.includes(venue) ? "연결 예정" : venue==="유안타" ? "실서버 시세 확인" : checks[market]?.[venue] || "연결 확인";
  el("paper").textContent="시연 · "+status;
  el("venue").value=venue;
  el("market").replaceChildren(...choices.map(m=>new Option(m,m)));
  el("market").value=market;
  el("market").disabled=coin;
  storeVenue();
  spec=markets[market];
  quotes={...spec.quotes};
  names=Object.keys(quotes);
  unit=spec.unit;
  currency=spec.usd?"$":"₩";
  suffix=spec.usd?"달러":"원";
  base=spec.base||10000000;
  accountKey=legacyKey+".input."+venue+"."+market;
  book={cash:base,realized:0,holdings:{},orders:[],stopped:false,running:[],log:[]};
  persistent=true;
  broken=false;
  dragOrder=null;
  watch=loadWatch();
  symbol=watch[0];
  samples.forEach((s,i)=>s.info=names[i]+s.info.slice(s.info.indexOf(" ·")));
  instrumentChosen=false;
  el("qty").value="";
  el("price").value="";
  el("chartUnit").textContent="모의 장중 · "+currency;
  el("auditTitle").textContent=venueLabel(venue)+" · "+market+" · SHA-256 앞 8자리";
  el("ticker").scrollLeft=0;
  resetFeed();
  refresh();
  selectSymbol(symbol);
}
const signed = n => (n > 0 ? "+" : "") + money(n);
const tone = n => n > 0 ? "positive" : n < 0 ? "negative" : "";
const clock = () => new Date().toTimeString().slice(0, 8);
const configKey = "clickquant.paper.strategies.v2";

const samples = [];
let book;
let strategies = samples;
let persistent = true;
let balances=false, fills=false, symbol = "삼성전자";
let side = "";
let instrumentChosen=false;
let kind = "";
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



let chain = Promise.resolve();
async function digest(previous, entry) {
  const bytes = new TextEncoder().encode(JSON.stringify([previous,entry.time,entry.category,entry.message]));
  const hash = await crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("");
}
el("openAudit").onclick=()=>el("auditDrawer").showModal();
function audit(){
  el("audit").replaceChildren(...book.log.slice().reverse().map(e=>{
    const row=node("li");
    row.append(node("time",e.time),node("b",e.category,["차단","거부"].includes(e.category)?"negative":"positive"),
      node("span",e.message),node("code",e.hash?.slice(0,8)||"…"));
    return row;
  }));
  renderEvents();
}
// 운용보드 이벤트 로그: 감사 로그와 같은 book.log를 시간순(오래된 것부터)으로 보여준다.
// 종류는 신호·접수·체결·차단·거부·청산 양보로 나눠 표시하고, 차단/거부는 이유를 붙인다.
function eventKind(e){
  if(e.category==="신호")return "신호";
  if(e.category==="청산")return "청산 양보";
  if(e.category==="차단"||e.category==="거부")return e.category;
  if(e.category==="주문")return /취소/.test(e.message)?"취소":"접수";
  if(e.category==="체결")return "체결";
  return "운영";
}
function blockReason(e){
  const m=e.message;
  if(/손실 한도|손실한도/.test(m))return "손실한도";
  if(/±5%|허용 거리|가격 범위/.test(m))return "가격 범위";
  if(/최대 수량|주문가능금액|금액 캡/.test(m))return "금액 캡";
  if(/긴급 정지|전체 정지/.test(m))return "긴급 정지";
  if(/시장가/.test(m))return "시장가 규칙";
  return "";
}
function renderEvents(){
  const list=el("eventLog");
  if(!list||!book)return;
  const filter=el("eventFilter")?.value||"all";
  const groups={signal:["신호"],order:["접수","체결","취소"],block:["차단","거부"],liquidate:["청산 양보"]};
  const rows=book.log.filter(e=>filter==="all"||groups[filter]?.includes(eventKind(e))).slice(-200);
  const nearBottom=list.scrollHeight-list.scrollTop-list.clientHeight<48;
  list.replaceChildren(...(rows.length?rows.map(e=>{
    const kind=eventKind(e),reason=["차단","거부"].includes(kind)?blockReason(e):"";
    const row=node("li",null,"event-"+kind.replace(" ","-"));
    row.append(node("time",e.time),
      node("b",kind+(reason?" · "+reason:""),["차단","거부"].includes(kind)?"negative":kind==="신호"?"event-signal":"positive"),
      node("span",e.message));
    return row;
  }):[node("li","아직 이벤트가 없습니다. 신호·주문 접수·차단·청산 양보가 생기면 시간순으로 쌓입니다.","event-empty")]));
  el("eventCount").textContent=book.log.length?"("+book.log.length+")":"";
  if(nearBottom&&!el("eventLogPanel").hidden)list.scrollTop=list.scrollHeight;
}
// 저장 시점에 해시가 계산 중이면 재진입 시 미완료 꼬리만 이어 쓴다.
function seal(start=0){
  const current=book;
  el("integrity").textContent="검증 중";
  chain=chain.then(async()=>{
    if(current!==book)return;
    let previous=start?current.log[start-1].hash:"";
    let changed=false;
    for(const entry of current.log.slice(start)){
      const hash=await digest(previous,entry);
      if(entry.hash!==null && entry.hash!==hash)throw Error();
      if(entry.hash===null)changed=true;
      entry.hash=previous=hash;
    }
    if(current!==book)return;
    el("integrity").textContent="● 체인 일치";
    if(changed)save();
    audit();
  }).catch(()=>{
    el("integrity").textContent="체인 검증 실패";
    broken=true;
  });
}
let broken=false;
function log(message,category="운영"){
  book.log.push({time:clock(),category,message,hash:null});
  renderEvents();
  if(!broken)seal(book.log.length-1);
}
// 차단(보호 규칙이 접수 전에 막음)과 거부(잔고·수량 등 검증에서 받아들여지지 않음)를 나눠 기록한다.
function orderError(message,kind="차단"){
  const error=Error(message);
  error.kind=kind;
  return error;
}
function commitError(error){
  commit(error.message,error.kind||"차단");
}
// 종목이 가동 중 전략의 종목인지 찾는다. 전략 파일 종목은 코드·이름 어느 쪽으로 적혀 있어도 맞춘다.
function runningStrategyFor(name){
  const code=spec.codes[names.indexOf(name)]||"";
  return strategies.find(s=>book.running.includes(s.id)&&(
    s.config?(s.config.symbols||[]).some(x=>x===name||x===code||String(x).endsWith(name))
            :s.info.split(" · ")[0]===name));
}
// 주문 접수 시점의 출처: 가동 전략 종목이면 그 전략 이름, 아니면 수동.
// 정정·미체결 체결로 이어지는 주문은 원래 주문 출처를, 매도는 보유 포지션 출처를 이어받는다.
function orderOrigin(symbol,direction,close,skip){
  if(skip?.origin)return skip.origin;
  if(direction==="매도"&&book.holdings[symbol]?.origin)return book.holdings[symbol].origin;
  if(close)return "수동";
  return runningStrategyFor(symbol)?.name||"수동";
}
function positionOrigin(name,p){
  return p.origin||[...book.orders].reverse().find(o=>o.symbol===name&&o.side==="매수"&&o.fill&&o.origin)?.origin||"수동";
}

const best=(s,d)=>quotes[s]+(d==="매수"?tick(s):0);
// 시장가는 코인 현물 매수(진입)에만 허용한다. 청산은 어떤 경로든 지정가 1틱 양보로만 나간다.
const marketAllowed=d=>d==="매수"&&market==="KRW 현물";

function reserved(direction, symbol, skip) {
  return book.orders.reduce((sum, o) => {
    if (o===skip || o.state !== "미체결" || o.side !== direction) return sum;
    if (direction === "매수") return sum + valueAt(o.symbol,o.price) * o.qty;
    return sum + (o.symbol === symbol ? o.qty : 0);
  }, 0);
}
const available = skip => book.cash - reserved("매수",null,skip);
const sellable = (symbol,skip) => (book.holdings[symbol]?.qty || 0) - reserved("매도", symbol,skip);

// 원·센트 단위 장부. 부분 매도 시 반올림 잔액은 마지막 청산에서 모두 반영한다.
function validate(symbol,direction,type,qty,price,close,skip) {
  if(!close&&!skip&&(!instrumentChosen || !direction || !type))
    throw orderError("관심종목을 누르고 방향과 주문 유형을 선택하세요.","거부");
  const quote = quotes[symbol];
  const buy = direction === "매수";
  if (book.stopped && !close) throw orderError("긴급 정지 중입니다.");
  if (type==="시장가" && !marketAllowed(direction)) throw orderError("시장가는 코인 매수에만 쓸 수 있습니다. 청산은 지정가 1틱 양보로만 나갑니다.");
  if (book.lossLocked && !close && buy) throw orderError("오늘 손실 한도에 닿아 신규 진입이 멈췄습니다. 청산만 가능합니다.");
  if (!Number.isSafeInteger(qty) || qty < 1) throw orderError("수량은 1"+unit+" 이상 정수로 입력하세요.","거부");
  if (!Number.isSafeInteger(price) || price < 1 || Math.abs(price - quote) * 100 > quote * 5)
    throw orderError("지정가는 현재가의 ±5% 안에서 입력하세요.");
  // 청산은 진입용 수량·거리 보호에 막히지 않는다(가격은 엔진이 현재가 기준으로 정한다).
  if(!seeding&&!close)guard(symbol,qty,price);
  if(price%tick(symbol))throw orderError("호가 단위 "+display(tick(symbol))+"에 맞춰 입력하세요.","거부");
  if (buy && qty * valueAt(symbol,price) > available(skip)) throw orderError("주문가능금액을 초과했습니다.");
  if (!buy && qty > sellable(symbol,skip)) throw orderError("매도 가능 수량을 초과했습니다. 미체결 매도를 확인하세요.","거부");
}
function order(symbol,direction,type,qty,price,close=false,skip=null){
  validate(symbol,direction,type,qty,price,close,skip);
  if(skip)skip.state="정정";
  const quote=best(symbol,direction);
  const buy=direction==="매수";
  const origin=orderOrigin(symbol,direction,close,skip);
  const fill = type === "시장가" || (buy ? price >= quote : price <= quote);
  const state = fill ? "체결" : "미체결";
  if (fill) {
    const pos = book.holdings[symbol] ||= {qty:0, cost:0};
    const amount = valueAt(symbol,quote) * qty;
    if (buy) {
      book.cash -= amount;
      // 출처가 다른 매수가 한 포지션에 섞이면 둘 다 남겨 표시한다.
      if(pos.qty>0&&pos.origin&&pos.origin!==origin&&!pos.origin.split(" + ").includes(origin))
        pos.origin=pos.origin+" + "+origin;
      else if(!pos.origin)pos.origin=origin;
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
  book.seq=(book.seq||0)+1;
  book.orders.unshift({id:book.seq,time:clock(),symbol,side:direction,type,qty,price,fill:fill ? quote : null,state,origin});
  const detail=symbol+" "+direction+" "+qty+unit+" × "+priceText(price)+quoteUnit();
  log((skip?"정정 · ":"")+detail+" · 출처 "+origin,"주문");
  if(fill&&!seeding){
    soundTick(640);
    if(buy)attachATM(symbol,qty,quote);
    else reduceATM(symbol);
  }
  if(fill)log(symbol+" "+direction+" "+qty+unit+" × "+priceText(quote)+quoteUnit(),"체결");
  return symbol + " " + direction + " " + qty + unit+" · " + state;
}

// 청산 엔진: 현재가(매수 1호가)에 지정가로 내고, 체결되지 않으면 1틱씩 양보한다.
// 정한 틱까지 양보해도 안 되면 멈추고 고객에게 직접 처리하도록 알린다. 시장가는 쓰지 않는다.
const giveupTicks=()=>Math.max(0,Math.min(10,Math.floor(Number(pro.giveup)||0)));
function liquidateLimit(name,qty,reason,maxGiveup){
  if(!Number.isSafeInteger(qty)||qty<1)throw Error("청산 수량을 확인하세요.");
  const job={name,qty,reason,step:0,max:maxGiveup??giveupTicks(),state:"진행",id:null};
  const message=placeLiquidation(job);
  (book.liqs||=[]).unshift(job);
  if(book.liqs.length>30)book.liqs.length=30;
  return message;
}
function placeLiquidation(job){
  const price=quotes[job.name]-job.step*tick(job.name);
  const message=order(job.name,"매도","지정가",job.qty,price,true);
  const placed=book.orders[0];
  job.id=placed.id;
  log(job.name+" "+job.reason+" · 지정가 "+priceText(price)+quoteUnit()+" · 양보 "+job.step+"/"+job.max+"틱","청산");
  if(placed.fill)job.state="완료";
  return message+" · "+job.reason+" 지정가";
}
function stepLiquidations(){
  if(!book?.liqs)return;
  let changed=false;
  for(const job of book.liqs){
    if(job.state!=="진행")continue;
    const placed=book.orders.find(o=>o.id===job.id);
    if(!placed||placed.state==="체결"){job.state=placed?"완료":"중단";changed=true;continue;}
    if(placed.state!=="미체결"){job.state="중단";changed=true;continue;}
    if(job.step>=job.max){
      job.state="직접 처리 필요";
      log(job.name+" "+job.reason+" · "+job.max+"틱까지 양보해도 체결되지 않음 · 주문은 그대로 두었습니다. 직접 정정하거나 취소하세요.","차단");
      changed=true;continue;
    }
    placed.state="취소";
    job.step++;
    try{placeLiquidation(job);}
    catch(e){job.state="직접 처리 필요";log(job.name+" 청산 양보 실패 · "+e.message,"차단");}
    changed=true;
  }
  if(changed){save();render();}
}
const activeLiquidation=name=>(book.liqs||[]).some(j=>j.name===name&&j.state==="진행");

function initialize() {
  try {
    const raw = localStorage.getItem(accountKey);
    if (!raw && book.orders.length) return;
    if (raw) {
      const saved = JSON.parse(raw);
      if (!Array.isArray(saved.orders) || !Array.isArray(saved.running) ||
          !Array.isArray(saved.log) || !saved.holdings || !Number.isSafeInteger(saved.cash)) throw Error();
      book = saved;
      broken=false;
      seal();
      return;
    }
  } catch {
    persistent = false;
    if (book.orders.length) return;
  }
  log(venueLabel(venue)+" · "+market+" 모의 시연 시작");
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

function ledger() {
  el("notice").textContent = [
    book.stopped ? "긴급 정지 중 · 보유분 청산만 가능합니다. 잠금을 해제해도 전략은 정지 상태로 유지됩니다." : "",
    book.lossLocked ? "오늘 손실 한도에 닿았습니다 · 신규 진입과 전략 가동이 멈췄고 청산만 가능합니다(내일 0시 한국 시간에 풀림)." : "",
    persistent ? "" : "저장소 사용 불가 · 이 화면에서만 변경됩니다."
  ].join(" ").trim();
  el("kill").lastChild.textContent = book.stopped ? "정지 잠금 해제" : "긴급 전체 정지";
  estimate();
  const items=Object.entries(book.holdings);
  const value=equity()-book.cash;
  const cost=items.reduce((sum,[,p])=>sum+p.cost,0);
  const pnl=value-cost;
  const positions=items.map(([name,p])=>{
    const gain=valueAt(name,quotes[name])*p.qty-p.cost;
    const label=node("span",name);
    label.title="평단 "+priceText(average(name,p))+" · 현재가 "+priceText(quotes[name]);
    const origin=positionOrigin(name,p);
    const originBadge=node("span",origin,"origin"+(origin==="수동"?"":" origin-strategy"));
    originBadge.title=origin==="수동"?"수동 주문으로 열린 포지션":"주문 접수 시점 가동 전략: "+origin;
    return [label,originBadge,p.qty,node("b",signed(gain),tone(gain)),pct(gain/p.cost),button("청산",()=>closePosition(name),!sellable(name))];
  });
  const open=book.orders.filter(o=>o.state==="미체결");
  const trades=book.orders.filter(o=>o.fill);
  el("orders").children[0].textContent="미체결 주문 "+open.length;
  el("orders").children[1].textContent="체결 내역 "+trades.length;
  if(!balances){
    table("positions",["종목","출처","수량","평가손익","수익률","관리"],positions);
    const total=node("div",null,"total");
    total.append("합계 ",node("b",signed(pnl)+suffix,tone(pnl)),node("span",pct(cost?pnl/cost:0)),
      "보유 비중 "+(equity()?100*value/equity():0).toFixed(1)+"%");
    el("positions").append(total);
  }
  if(!fills)table("rows",["종목","구분","수량","지정가","관리"],open.map(o=>{
    const actions=node("div");
    actions.append(button("정정",()=>{
      modal(o.symbol+" 지정가 정정",o.side+" "+o.qty+unit+" · 현재가 "+priceText(quotes[o.symbol])+quoteUnit()+" (±5%)",()=>{
        commitOrder(order(o.symbol,o.side,o.type,o.qty,inputPrice(el("editPrice")),false,o));
      });
      el("editLabel").hidden=el("editPrice").disabled=false;
      configurePrice(el("editPrice"),o.symbol,o.price);
    }),button("취소",()=>{
      o.state="취소";
      commit(o.symbol+" "+o.side+" "+o.qty+"주 취소","주문");
    }));
    return [o.symbol,node("span",o.side,o.side==="매수"?"buy":"sell"),o.qty,priceText(o.price),actions];
  }));
  const tradeLabels=["시각","종목","구분","수량","체결가"];
  const tradeRow=o=>{
      const price=node("span",priceText(o.fill));
      price.title=o.type+" · 체결금액 "+money(o.fill*o.qty*(spec.point||1))+suffix+" · 수수료 0"+suffix;
      return [o.time,o.symbol,node("span",o.side,o.side==="매수"?"buy":"sell"),o.qty,price];
    };
  if(fills)table("rows",tradeLabels,trades.map(tradeRow));
  updateRisk();
  if(balances){
    const balance=node("div");
    balance.id="balance";
    for(const [title,value] of [["예수금",book.cash],["증거금 (매수 예약)",reserved("매수")],["가용금액",available()],
      ["보유 평가액",equity()-book.cash],["당일 실현손익",book.realized],["누적 실현손익",book.realized],
      ["미실현손익",equity()-base-book.realized],["총 평가자산",equity()]]){
      const block=node("small",title);
      block.append(node("b",money(value)+suffix,title.includes("손익")?tone(value):""));
      balance.append(block);
    }
    el("positions").replaceChildren(balance);
  }
}

const equity=()=>Object.entries(book.holdings).reduce((v,[s,p])=>v+p.qty*valueAt(s,quotes[s]),book.cash);
const pct=n=>(n>0?"+":"")+(100*n).toFixed(2)+"%";
function render(){
  drawSpeed();
  ledger();
  const total=equity()-base-book.realized;
  const gain=(label,v)=>[label,(v<0?"−":"+")+currency+money(Math.abs(v)),tone(v),pct(v/base)];
  const metrics=[
    ["총 평가자산",currency+money(equity())],gain("오늘 실현손익",book.realized),gain("미실현손익",total),
    ["가동 전략",strategies.filter(s=>book.running.includes(s.id)).length+" / "+strategies.length,"positive"],
    ["미체결",book.orders.filter(o=>o.state==="미체결").length+"건"],["모의 지연","18 ms"]
  ];
  el("metrics").replaceChildren(...metrics.map(([label,value,color,rate])=>{
    const block=node("div"),strong=node("strong",value,color);
    if(rate)strong.append(node("em",rate));
    block.append(node("small",label),strong);
    return block;
  }));
  el("todayPnl").textContent=(book.realized<0?"−":"+")+currency+money(Math.abs(book.realized));
  el("todayPnl").className=tone(book.realized);
  el("todayTrades").textContent=book.orders.filter(o=>o.fill).length+"건";
  el("todayRunning").textContent=strategies.filter(s=>book.running.includes(s.id)).length+"개";
  table("strategies",["상태","전략 · 조건","진입 → 현재","수익률 · 평가손익","수량 / 체결","손절 · 청산","제어"],strategies.map(s=>{
    const active=book.running.includes(s.id);
    const info=node("div");
    info.append(node("b",s.name),node("small",s.info));
    const lastOff=loadOffReasons()[s.id];
    if(!active&&lastOff)info.append(node("small","끈 이유: "+lastOff));
    const smart=s.config?.smartLiquidation;
    if(s.config)info.append(node("small",smart?.enabled&&smart.consent?.agreed
      ?"스마트청산 켜짐 · 평가손실 "+smart.triggerLossPct+"% · 동의 "+smart.consent.agreedAt.replace("T"," ").slice(0,16)+" UTC"
      :"스마트청산 꺼짐",smart?.enabled?"positive":""));
    const controls=node("div");
    controls.append(button(active ? "끄기" : "켜기",()=>{
      if (book.stopped) return;
      if(!active&&book.lossLocked)return commit("오늘 손실 한도에 닿아 전략을 켤 수 없습니다.","차단");
      if(!active&&!lossLimitPct()){el("dailyLimit").focus();return commit("일일 손실 한도를 먼저 입력하세요. 맨 위 줄 '일일 손실 한도' 칸에서 직접 정합니다.","차단");}
      if(active){
        pendingOff=s;
        el("offReasonName").textContent=s.name+" 전략을 끕니다. 이유를 남기면 나중에 보기 좋습니다.";
        el("offReasonBox").showModal();
        return;
      }
      book.running=[...book.running,s.id];
      commit(s.name+" 켜짐 · 신호 감시 시작","신호");
    },book.stopped),button("설정",()=>{
      modal(s.name,s.info,null);
      el("config").hidden = false;
      el("config").textContent = s.config ? Object.entries(s.config).map(([k,v])=>k+": "+v).join("\n") : s.params;
    }));

    const name=s.info.split(" · ")[0],p=s.config?null:book.holdings[name];
    const rate=p?valueAt(name,quotes[name])*p.qty/p.cost-1:0;
    const status=node("span",active?"● 가동":"● 정지","cs-badge"+(active?"":" cs-badge--quiet"));
    const count=book.orders.filter(o=>o.symbol===name&&o.fill).length;
    const mark=quotes[name],step=tick(name);
    const price=node("span",p?priceText(average(name,p))+" → "+priceText(mark):"—");
    const result=node("b",p?pct(rate)+" · "+signed(valueAt(name,mark)*p.qty-p.cost)+suffix:"—",tone(rate));
    const size=p?p.qty+unit+" / "+count+"건":"—";
    const stopRule=s.config?.risk?.stopLoss;
    const limits=s.config?(stopRule?stopRule.label:"—")+" · 청산 지정가 최대 "+(s.config.execution?.exitOrderPolicy?.maxGiveupTicks??"?")+"틱 양보":p?"SL "+pro.sl+" / TP "+pro.tp:"—";
    if(p)price.title="모의 기준 · 손절 "+priceText(mark-step*pro.sl)+" / 목표 "+priceText(mark+step*pro.tp);
    return [status,info,price,result,size,limits,controls];
  }));
  audit();
  estimate();
  plot();
}
function commitOrder(message){
  el("orders").children[book.orders[0].fill?1:0].click();
  el("rows").scrollTop=0;
  commit(message,null);
}
function commit(message,category="운영"){
  if(category)log(message,category);
  save();
  render();
  el("status").textContent=easyMessage(message);
  showMode();
  if(category==="차단"||category==="거부")el("feedback").textContent="⚠ "+easyMessage(message);
}
function modal(title,description,callback) {
  pending = callback;
  el("editLabel").hidden=el("editPrice").disabled=true;
  el("question").textContent = title;
  el("explain").textContent = description;
  el("config").hidden = true;
  el("closeLabel").hidden = el("closeQty").disabled = true;
  el("approve").hidden = !callback;
  el("approve").classList.toggle("stop",title==="긴급 전체 정지");
  el("modal").showModal();
}
// 자동 가동 전략 종목에 수동 주문을 넣을 때는 확인창을 거친다. 가동 전략이 없으면 바로 실행한다.
function confirmManualOrder(name,detail,execute){
  const strategy=runningStrategyFor(name);
  if(!strategy){execute();return;}
  modal("자동 가동 종목 · 수동 주문 확인",
    name+"은(는) '"+strategy.name+"' 전략이 가동 중입니다. 수동 주문 "+detail+
    "을(를) 접수하면 전략 운용과 섞일 수 있습니다. 그래도 접수하시겠습니까?",execute);
}
// 5호가 패널 자리에서 5호가와 이벤트 로그를 탭으로 바꿔 본다.
for(const tab of el("depthTabs").children)tab.onclick=()=>{
  for(const other of el("depthTabs").children)other.setAttribute("aria-pressed",String(other===tab));
  const showEvents=tab.getAttribute("aria-controls")==="eventLogPanel";
  el("depthBook").hidden=showEvents;
  el("eventLogPanel").hidden=!showEvents;
  if(showEvents){renderEvents();el("eventLog").scrollTop=el("eventLog").scrollHeight;}
};
el("eventFilter").onchange=renderEvents;
function closePosition(symbol) {
  const max = sellable(symbol);
  modal(symbol+" 청산", "최대 "+max+unit+" · 미체결 매도 수량 제외. 수량을 줄이면 부분 청산합니다. 현재가에 지정가로 내고, 체결되지 않으면 1틱씩 최대 "+giveupTicks()+"틱 양보합니다. 시장가는 쓰지 않습니다.",
    ()=>commitOrder(liquidateLimit(symbol,el("closeQty").valueAsNumber,"포지션 청산")));
  el("closeLabel").hidden = el("closeQty").disabled = false;
  el("closeQty").max=max; el("closeQty").value="";
  el("closeQty").required = true;
}
el("dismiss").onclick = ()=>el("modal").close();
// 바깥 배경(backdrop) 클릭으로 대화상자를 닫는다. 대화상자 여백(패딩) 안쪽 클릭은 닫지 않는다.
for(const dialog of document.querySelectorAll("dialog")){
  let pressedDialog=false;
  dialog.addEventListener("pointerdown",e=>{pressedDialog=e.target===dialog;});
  dialog.addEventListener("click",e=>{
    if(!pressedDialog||e.target!==dialog)return;
    const box=dialog.getBoundingClientRect();
    if(e.clientX>=box.left&&e.clientX<=box.right&&e.clientY>=box.top&&e.clientY<=box.bottom)return;
    dialog.close();
  });
}
el("action").onsubmit = e=>{
  e.preventDefault();
  el("modal").close();
  try { pending?.(); } catch (error) { commitError(error); }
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
    resetFeed();
    book.stopped = true;
    for(const s of book.stops||[])if(s.state==="대기")s.state="취소";
    const count = book.running.length;
    book.running = [];
    const open = book.orders.filter(o=>o.state==="미체결");
    open.forEach(o=>o.state="취소");
    commit("긴급 전체 정지 · 전략 "+count+"건 정지 / 주문 "+open.length+"건 취소");
  });
};


function estimate(){
  if(coinView)return;
  el("orderPanel").dataset.side=side;
  const price=el("price");
  const marketTab=el("kind").children[1];
  marketTab.disabled=!marketAllowed(side||"매수");
  marketTab.title=marketTab.disabled?"시장가는 코인 매수에만 쓸 수 있습니다":"";
  price.disabled=kind==="시장가";
  if(price.disabled)price.value=display(best(symbol,side));
  const qty=el("qty").valueAsNumber,value=inputPrice(price);
  const amount=valueAt(symbol,value)*qty;
  el("amount").textContent=Number.isSafeInteger(amount)&&amount>0?money(amount)+suffix:"—";
  el("buying").textContent=side==="매수"?"가용 "+currency+money(available()):"매도 가능 "+sellable(symbol)+unit;
  el("submit").textContent=(side||"주문")+" 접수 (모의)";
  let error="";
  try{validate(symbol,side,kind,qty,value);}
  catch(e){error=e.message;}
  el("submit").disabled=!!error||book.stopped;
  el("guide").textContent=error||(price.disabled?"최우선 호가로 전량 체결":"현재가 ±5% 이내 · 호가 선택 시 자동 입력");
  el("guide").className=error?"negative":"positive";
  for(const row of el("ladder").children)row.classList.toggle("selected",Number(row.value)===value);
}
el("pad").oninput=()=>{el("status").textContent="";estimate();};
el("pad").onsubmit=e=>{
  e.preventDefault();
  const qty=el("qty").valueAsNumber,price=inputPrice(el("price"));
  confirmManualOrder(symbol,symbol+" "+side+" "+qty+unit+" · "+kind+" "+priceText(price)+quoteUnit(),()=>{
    try{commitOrder(order(symbol,side,kind,qty,price));}
    catch(error){commitError(error);}
  });
};
for(const id of ["assets","orders","kind","side"]){
  const buttons=el(id).querySelectorAll("button");
  buttons.forEach((b,i)=>b.onclick=()=>{
    buttons.forEach(other=>other.setAttribute("aria-pressed",String(other===b)));
    if(id==="assets"||id==="orders"){
      if(id==="assets")balances=!!i;
      else fills=!!i;
      ledger();
      return;
    }
    if(id==="kind")kind=b.textContent;
    else side=b.textContent;
    el("pad").oninput();
  });
}

function selectSymbol(name,moving=false){
  if(coinView)return;
  if(!moving)resetFeed();
  symbol=name;
  if(!moving)resetRisk();
  showMode();
  for(const b of el("ticker").children)b.setAttribute("aria-pressed",String(instrumentChosen&&b.dataset.name===name));
  el("instrument").textContent=name+" · 5호가";
  configurePrice(el("price"),name,quotes[name]);
  if(!moving){
    side=kind="";
    for(const b of document.querySelectorAll("#side button,#kind button"))b.setAttribute("aria-pressed","false");
    for(const id of ["price","qty","units","ticks"])el(id).value="";
  }
  for(const id of ["qty","closeQty"])el(id).parentElement.firstChild.textContent="수량 ("+unit+")";
  el("price").parentElement.firstChild.textContent="가격 ("+quoteUnit()+")";
  el("editLabel").firstChild.textContent="정정 가격 ("+quoteUnit()+")";
  el("amount").previousElementSibling.textContent=spec.margin?"예상 증거금":"주문 총액";
  const collateral=spec.margin?"기준가 증거금 20% · 1pt당 "+currency+number(spec.point*(spec.usd?1:100)):"현금 증거금 100%";
  el("mobileRules").textContent="모의 틱 "+display(tick(name))+quoteUnit()+" · "+collateral+" · 수수료 "+currency+"0";
  el("rules").textContent=venueLabel(venue)+" · "+market+" · 모의 틱 "+display(tick(name))+quoteUnit()+" · "+collateral+" · 수수료·세금 "+currency+"0 · 가상 시세 · 실거래 미연동 · 실주문 없음";
  el("quote").textContent=priceText(quotes[name])+quoteUnit();
  el("ladder").replaceChildren();
  for(let i=5;i>=-4;i--){
    const price=quotes[name]+i*tick(name);
    const row=button("",()=>{
      el("kind").firstElementChild.click();
      el("price").value=display(price);
      estimate();
    });
    row.value=price;
    row.className="level "+(i>0?"sell":"buy");
    row.append(node("span"),node("b",priceText(price)),node("span"));
    el("ladder").append(row);
  }
  if(!moving)centerOffset=0;
  changes.clear();
  volumes.clear();
  drawSpeed();
  pulse();
  el("pad").oninput();
}
function pulse(){
  if(coinView)return;
  el("time").textContent=clock();
  el("metrics").lastChild.lastChild.textContent=(14+Math.floor(Math.random()*9))+" ms";
  if(!settings.fixed||!volumes.size){
    for(let i=-18;i<=18;i++){
      const price=quotes[symbol]+i*tick(symbol);
      const before=volumes.get(price)??(500+Math.floor(Math.random()*3000));
      const next=i===4?6500:Math.min(3999,Math.max(100,before+Math.floor(Math.random()*401)-200));
      volumes.set(price,next);
      changes.set(price,next-before);
    }
  }
  paintVolumes();
  updateFeed();
}
// 관심목록은 주문 장부와 분리한다. 가격·틱·코드의 기준은 항상 시장 원본 순서다.
const watchKey=()=>"clickquant.paper.watch.v1."+venue+"."+market;
let watch=[];
function loadWatch(){
  try{
    const items=JSON.parse(localStorage.getItem(watchKey()));
    if(Array.isArray(items)&&items.length>=1&&items.length<=8&&
       new Set(items).size===items.length&&items.every(name=>names.includes(name)))return items;
  }catch{}
  return names.slice(0,6);
}
function setWatch(next){
  if(next.length<1||next.length>8){
    el("watchStatus").textContent=next.length?"최대 8종목까지 추가할 수 있습니다.":"최소 1종목은 유지해야 합니다.";
    return;
  }
  watch=next;
  el("watchStatus").textContent="변경 사항을 저장했습니다.";
  try{localStorage.setItem(watchKey(),JSON.stringify(watch));}
  catch{el("watchStatus").textContent="저장소 사용 불가 · 현재 화면에만 반영됩니다.";}
  buildTicker();
  if(!watch.includes(symbol)){
    el("ticker").scrollLeft=0;
    selectSymbol(watch[0]);
  }
  renderWatchEditor();
}
function renderWatchEditor(){
  el("watchTitle").textContent=venueLabel(venue)+" · "+market+" ("+watch.length+"/8)";
  const query=el("watchSearch").value.trim().toUpperCase();
  const rows=[];
  for(const name of [...watch,...names.filter(n=>!watch.includes(n))]){
    const i=watch.indexOf(name),code=spec.codes[names.indexOf(name)];
    const display=spec.labels?.[names.indexOf(name)]||name;
    if(![display,name,code].some(s=>s.toUpperCase().includes(query)))continue;
    const row=node("div",null,"watchRow"),label=node("label");
    const box=node("input");
    box.type="checkbox";
    box.checked=i>=0;
    const remove=()=>setWatch(watch.filter(n=>n!==name));
    box.onchange=()=>{
      if(box.checked)setWatch([...watch,name]);
      else remove();
      box.checked=watch.includes(name);
    };
    label.append(box,node("b",display),node("small",code));
    row.append(label);
    const control=(text,title,fn,disabled=false)=>{
      const b=button(text,fn,disabled);
      b.setAttribute("aria-label",name+" "+title);
      row.append(b);
    };
    const move=direction=>{
      const next=watch.slice();
      next.splice(i,1);
      next.splice(i+direction,0,name);
      setWatch(next);
    };
    if(i>=0){
      control("↑","위로",()=>move(-1),i===0);
      control("↓","아래로",()=>move(1),i===watch.length-1);
      control("×","삭제",remove);
    }else control("+ 추가","추가",()=>setWatch([...watch,name]));
    rows.push(row);
  }
  el("watchList").replaceChildren(...(rows.length?rows:[node("p","일치하는 종목이 없습니다.")]));
}
el("watchEditor").onbeforetoggle=e=>{
  if(e.newState!=="open")return;
  el("watchSearch").value="";
  el("watchStatus").textContent="체크하면 바로 반영됩니다. 보유분과 주문은 유지됩니다.";
  renderWatchEditor();
};
el("watchSearch").oninput=renderWatchEditor;
el("watchReset").onclick=()=>{
  el("watchSearch").value="";
  setWatch(names.slice(0,6));
};
function tickerCard(name){
  const i=names.indexOf(name),mark=quotes[name],step=tick(name);
  const ref=spec.quotes[name];
  const prior=ref-step*[9,-8,6,11,-6,5,-4,7,8][i];
  const diff=mark-prior;
  const history=sessions.get(accountKey+"/"+name)?.bars;
  const series=Array.from({length:20},(_,j)=>Math.round((prior+(ref-prior)*j/19)/step+
    2*Math.sin(j*.8+i)+Math.cos(j*2+i))*step);
  series.push(...(history||[]).slice(-10).map(bar=>bar.close),mark);
  const hi=Math.max(...series,...(history||[]).map(bar=>bar.high));
  const lo=Math.min(...series,...(history||[]).map(bar=>bar.low));
  const volume=120000+i*23500+(sessions.get(accountKey+"/"+name)?.seq||0)*100;
  const code=spec.codes[i];
  const card=button("",()=>{instrumentChosen=true;selectSymbol(name);});
  card.dataset.name=name;
  card.setAttribute("aria-pressed",String(name===symbol));
  card.title="모의 시세 · "+name+" "+code+" · 전일 "+priceText(prior)+" · 거래량 "+number(volume)+unit+
    " · 고가 "+priceText(hi)+" · 저가 "+priceText(lo);
  const top=node("span"),middle=node("span"),spark=node("span",null,tone(diff));
  const points=series.map((p,j)=>(j*39/(series.length-1)).toFixed(1)+","+(13-12*(p-lo)/(hi-lo||1)).toFixed(1));
  spark.innerHTML=`<svg width="40" height="14" aria-hidden="true"><polyline points="${points.join(" ")}" stroke="currentColor" stroke-width="1.5" fill="none"/></svg>`;
  top.append(node("b",spec.labels?.[i]||name),node("small",code),spark);
  middle.append(node("strong",priceText(mark)),node("span",(diff>0?"+":"")+priceText(diff)+" "+pct(diff/prior),tone(diff)));
  card.append(top,middle,node("small","거래 "+(volume/10000).toFixed(1)+"만 · 고"+priceText(hi)+" 저"+priceText(lo)));
  return card;
}
function buildTicker(){
  if(coinView)return;
  const strip=el("ticker");
  strip.style.setProperty("--cards",Math.min(6,watch.length));
  strip.replaceChildren(...watch.map(tickerCard));
  el("watchBar").classList.toggle("long",watch.length>6);
}
for(const id of ["watchPrev","watchNext"])el(id).onclick=()=>{
  el("ticker").scrollBy({left:el("ticker").firstChild.offsetWidth*(id==="watchPrev"?-1:1),behavior:"smooth"});
};

function plot(){
  const pnl=equity()-base;
  el("return").textContent=signed(pnl)+suffix+"  ("+pct(pnl/base)+")";
  const svg=el("curve"),w=svg.clientWidth,h=svg.clientHeight;
  if(!w||!h)return;
  // 고정 예시 경로에 마지막 평가액을 연결한다.
  const data=[0,4,3,9,7,5,1,-3,-2,-6,-5,-9,-4,2,0,6,3,8,12,7,8,4,6,10,9,14,11,16,21,20,24,19,22,17,15,12,15,14,18,22,21,26,25,29,27,32,28,23,21,25,23,pnl/1000];
  const min=Math.min(...data),max=Math.max(...data);
  const y=n=>9+(max-n)/(max-min)*(h-37);
  const path=data.map((n,i)=>(w-85)*i/(data.length-1)+","+y(n)).join(" ");
  const label=(x,y,text)=>`<text x="${x}" y="${y}" fill="var(--quiet)" font-size="11">${text}</text>`;
  svg.innerHTML=`<defs><linearGradient id="curveFade" x2="0" y2="1"><stop stop-color="var(--accent)" stop-opacity=".28"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs>`+
    [max,(min+max)/2,min].map(n=>`<path d="M0 ${y(n)}H${w-80}" stroke="var(--line)" stroke-dasharray="4 3"/>`+label(w-76,y(n)+4,money(base+n*1000))).join("")+
    `<polygon points="0,${h-21} ${path} ${w-85},${h-21}" fill="url(#curveFade)"/><polyline points="${path}" fill="none" stroke="var(--accent)" stroke-width="2"/><circle cx="${w-85}" cy="${y(pnl/1000)}" r="4" fill="var(--accent)"/>`+
    (w<400?["09:00","12:00","15:30"]:["09:00","10:00","11:00","12:00","13:00","14:00","15:30"]).map((t,i,a)=>label((w-110)*i/(a.length-1),h-4,t)).join("");
  const bars=el("bars"),step=bars.clientWidth/7,mid=(bars.clientHeight-18)*.6;
  const days=[18000,-11000,31000,14000,-18000,22000,pnl];
  const scale=(bars.clientHeight-20)/Math.max(55000,Math.abs(pnl)*3);
  bars.innerHTML=days.map((v,i)=>`<rect x="${step*(i+.2)}" y="${mid-Math.max(0,v)*scale}" width="${step*.6}" height="${Math.abs(v)*scale}" rx="2" fill="var(--${v<0?"danger":"accent"})"><title>${signed(v)}${suffix}</title></rect>`+label(step*i,bars.clientHeight-3,i===6?"오늘":(step>23?"D":"")+(i-6))).join("");
}
new ResizeObserver(plot).observe(el("chart"));
function refresh() {
  seeding=true;
  try{initialize();}finally{seeding=false;}
  Object.assign(quotes,book.marks);
  buildTicker();
  try { loadStrategies(); }
  catch { el("status").textContent = "등록 데이터를 읽을 수 없습니다. 빌더 저장 상태를 확인하세요."; }
  render();
}
window.addEventListener("storage",e=>{
  if (e.key===accountKey || e.key===configKey) {
    el("modal").close();
    refresh();
  }
});
window.addEventListener("pageshow",e=>{ if (e.persisted) refresh(); });
const volumes=new Map(),changes=new Map();
let centerOffset=0,dragOrder=null;
el("levels").addEventListener("wheel",e=>{
  if(settings.fixed||!e.deltaY)return;
  e.preventDefault();
  centerOffset=Math.max(-4,Math.min(4,centerOffset-Math.sign(e.deltaY)));
  drawSpeed();
},{passive:false});
document.addEventListener("keydown",e=>{
  if(coinView||e.repeat||e.ctrlKey||e.metaKey||e.altKey||e.isComposing||dragOrder||
    e.target.closest("input,textarea,select,[contenteditable]")||
    document.querySelector("dialog[open],:popover-open"))return;
  const key=e.key===" "?"Space":e.key==="Escape"?"Esc":e.key.toUpperCase();
  const action=pro.keys.indexOf(key);
  if(action===3){el("side").children[side==="매수"?1:0].click();return;}
  if(action===0){
    e.preventDefault();
    previousCenter=quotes[symbol]+centerOffset*tick(symbol);
    centerOffset=0;
    drawSpeed();
  }else if(action===2)el("lock").click();
  else if(action===1&&openOrders().length){
    e.preventDefault();
    const cancel=()=>cancelOrders(openOrders());
    if(orderMode==="confirm")modal("미체결 일괄취소",symbol+" 지정가 "+openOrders().length+"건을 취소합니다.",cancel);
    else cancel();
  }
});
// Only a completed drop within the page can cancel a V11 simulated order.
function finishDrag(){
  dragOrder=null;
  el("dropHint").hidden=true;
  document.querySelectorAll("#levels .target").forEach(row=>row.classList.remove("target"));
}
document.addEventListener("dragover",e=>{
  if(!dragOrder)return;
  const hint=el("dropHint");
  hint.hidden=el("grid").contains(e.target);
  if(hint.hidden)return;
  e.preventDefault();
  e.dataTransfer.dropEffect="move";
  hint.style.left=Math.max(0,Math.min(innerWidth-100,e.clientX+12))+"px";
  hint.style.top=Math.max(0,Math.min(innerHeight-34,e.clientY+12))+"px";
});
document.addEventListener("drop",e=>{
  if(!dragOrder||el("grid").contains(e.target))return;
  e.preventDefault();
  const order=dragOrder;
  finishDrag();
  if(!openOrders().includes(order))return;
  order.state="취소";
  commit(symbol+" "+order.side+" "+order.qty+unit+" · 드래그 취소","주문");
});
document.addEventListener("dragleave",e=>{
  if(!e.relatedTarget)el("dropHint").hidden=true;
});
function enableDrop(line,price){
  line.ondragover=e=>{
    if(!dragOrder)return;
    e.preventDefault();
    line.classList.add("target");
  };
  line.ondragleave=e=>{if(!line.contains(e.relatedTarget))line.classList.remove("target");};
  line.ondrop=e=>{
    e.preventDefault();
    line.classList.remove("target");
    const o=dragOrder;
    finishDrag();
    if(!o||!openOrders().includes(o)||price===o.price)return;
    try{
      commitOrder(order(symbol,o.side,o.type,o.qty,price,false,o));
    }catch(error){commitError(error);}
  };
}
const defaults={qty:"",fixed:false,rows:21,oco:false,oso:false};
const prefKey="clickquant.paper.speed.v2";
let settings={...defaults};
try{
  const saved=JSON.parse(localStorage.getItem(prefKey));
  if(saved){
    Object.assign(settings,saved);
    delete settings.confirm;
    // 이전 버전은 사용자가 선택하지 않은 15행도 자동 저장했다.
    if(saved.layout!==2 || ![11,15,21,25].includes(saved.rows))settings.rows=defaults.rows;
  }
}catch{ /* Storage is optional in the local demo. */ }

function applySettings(){
  try{localStorage.setItem(prefKey,JSON.stringify({...settings,layout:2}));}catch{}
  el("lock").checked=settings.fixed;
  el("depthMode").textContent=settings.fixed?"스태틱":"추적";
  showMode();
  el("oco").disabled=!settings.oco||book.stopped;
  el("oso").disabled=!settings.oso||book.stopped;
}
el("prefs").onbeforetoggle=e=>{
  if(e.newState!=="open")return;
  loadControls();
  el("singleVenue").checked=locked;
  el("defaultQty").value=settings.qty;
  el("ask").value=orderMode;
  el("fixed").checked=settings.fixed;
  el("count").value=settings.rows;
  el("allowOco").checked=settings.oco;
  el("allowOso").checked=settings.oso;
};
el("prefs").onsubmit=e=>{
  e.preventDefault();
  const options=readControls();
  if(!options)return;
  const next={qty:el("defaultQty").valueAsNumber,fixed:el("fixed").checked,
    rows:Number(el("count").value),oco:el("allowOco").checked,oso:el("allowOso").checked};
  const pin=el("singleVenue").checked;
  el("prefs").hidePopover();
  changeMode(el("ask").value,()=>{
    locked=pin;
    storeVenue();
    settings=next;
    pro=options;
    savePro();
    if(pro.sound) soundTick(520);
    setUnits(settings.qty);
    estimate();
    drawSpeed();
  });
};
el("lock").onchange=e=>{settings.fixed=e.target.checked;applySettings();};

// 주문 방식은 저장하지 않는다. 이전 세션의 원클릭 동의를 재사용하지 않는다.
const modes={
  double:["더블클릭","한 번 선택 · 같은 칸 더블클릭으로 접수 또는 취소"],
  confirm:["주문확인","한 번 클릭 후 확인창에서 접수 또는 취소"],
  single:["원클릭","주의! 한 번 클릭하면 즉시 접수 또는 취소"]
};
let orderMode="double",selection=null;
function clearSelection(){
  clearTimeout(selection?.timer);
  selection?.button.classList.remove("armed");
  selection=null;
}
function showMode(){
  clearSelection();
  const [name,hint]=modes[orderMode];
  el("speed").dataset.mode=orderMode;
  el("mode").textContent=name;
  el("feedback").textContent=name+" · "+hint;
}
function changeMode(next,onApply){
  const apply=()=>{
    orderMode=next;
    showMode();
    onApply?.();
  };
  if(next==="single" && orderMode!=="single"){
    modal("원클릭 사용 주의","주문 칸과 시장가 버튼을 한 번만 눌러도 확인 없이 모의 주문이 접수됩니다. 대기 주문 칩도 한 번에 취소됩니다. 원클릭을 켜시겠습니까?",apply);
    el("approve").classList.add("stop");
  }else apply();
}
el("mode").onclick=()=>changeMode({double:"confirm",confirm:"single",single:"double"}[orderMode]);

// 마우스·터치·키보드 모두 같은 버튼에서 연속 두 번 입력해야 한다.
function speedAction(button,execute){
  button.onclick=()=>{
    if(orderMode==="double"){
      const now=performance.now();
      if(selection?.button!==button || now-selection.at>500){
        clearSelection();
        selection={button,at:now,timer:setTimeout(clearSelection,500)};
        button.classList.add("armed");
        return;
      }
    }
    clearSelection();
    execute();
  };
}
document.addEventListener("pointerdown",e=>{
  if(selection && !selection.button.contains(e.target))clearSelection();
});
function setUnits(n){
  el("units").value=n;
  el("units").oninput();
}
function speedReady(){
  const n=el("units").valueAsNumber;
  return instrumentChosen && Number.isSafeInteger(n) && n>0 && n<=pro.maxQty && pro.slip>0;
}
el("units").oninput=()=>{
  if(book)drawSpeed();
  clearSelection();
  for(const b of el("chips").children)b.classList.toggle("active",Number(b.textContent)===el("units").valueAsNumber);
};


function paintVolumes(){
  if(coinView)return;
  for(const row of el("ladder").children){
    const volume=volumes.get(Number(row.value));
    if(!volume)continue;
    const bar=node("i");
    bar.style.width=Math.min(100,volume/40)+"%";
    const cell=row.classList.contains("sell")?row.firstChild:row.lastChild;
    cell.replaceChildren(number(volume),bar);
  }
  for(const badge of el("levels").querySelectorAll("[data-change]")){
    const diff=changes.get(Number(badge.dataset.change))||0;
    badge.className="delta "+tone(diff);
    badge.textContent=(diff>0?"+":"")+number(diff);
    badge.title=diff>0?"Stack · 잔량 증가":diff<0?"Pull · 잔량 감소":"변동 없음";
  }
  for(const cell of el("levels").querySelectorAll("[data-price]")){
    const volume=volumes.get(Number(cell.dataset.price));
    if(!volume)continue;
    cell.textContent=number(volume);
    const sell=cell.classList.contains("sell");
    cell.style.backgroundImage="linear-gradient(to "+(sell?"left":"right")+",var(--"+(sell?"info":"danger")+"-soft) "+Math.min(100,volume/40)+"%,transparent 0)";
  }
}
const openOrders=()=>book.orders.filter(o=>o.symbol===symbol && o.state==="미체결");
function cancelOrders(orders){
  orders.forEach(o=>o.state="취소");
  commit(symbol+" 지정가 "+orders.length+"건 취소","주문");
}
[...el("cancel").children].forEach((b,i)=>b.onclick=()=>{
  cancelOrders(openOrders().filter(o=>i===1||o.side===(i===0?"매도":"매수")));
});
function submitSpeed(direction,limit){
  if(!speedReady())return;
  const qty=el("units").valueAsNumber;
  const price=limit??best(symbol,direction);
  const execute=()=>{
    try{commitOrder(order(symbol,direction,limit?"지정가":"시장가",qty,price));}
    catch(e){commitError(e);}
  };
  try{guard(symbol,qty,price);}catch(e){commitError(e);return;}
  const detail=symbol+" "+direction+" "+qty+unit+" · "+(limit?"지정가 ":"시장가 예상 ")+priceText(price)+quoteUnit();
  if(runningStrategyFor(symbol))confirmManualOrder(symbol,detail,execute);
  else if(orderMode==="confirm")modal("모의 주문 확인",detail,execute);
  else execute();
}
for(const b of document.querySelectorAll("[data-market]"))speedAction(b,()=>submitSpeed(b.dataset.market));
el("liquidate").onclick=()=>modal(symbol+" 전량 청산","해당 종목의 미체결 및 대기 조건을 취소하고, 보유 전량을 현재가에 지정가로 냅니다. 체결되지 않으면 1틱씩 최대 "+giveupTicks()+"틱 양보하고, 그래도 안 되면 멈추고 알려 드립니다. 시장가는 쓰지 않습니다.",()=>{
  openOrders().forEach(o=>o.state="취소");
  for(const s of book.stops||[])if(s.symbol===symbol&&s.state==="대기")s.state="취소";
  commitOrder(liquidateLimit(symbol,book.holdings[symbol].qty,"전량 청산"));
});

function drawSpeed(){
  if(coinView)return;
  applySettings();
  el("speedName").textContent=symbol+" "+priceText(quotes[symbol]);
  el("free").textContent="가용 "+currency+money(available());
  el("liquidate").disabled=!book.holdings[symbol];
  el("stopBtn").disabled=book.stopped||!speedReady()||!(el("ticks").valueAsNumber>0);
  el("levels").dataset.rows=settings.rows;
  el("atm").textContent=["ATM OFF","ATM 기본","ATM 사용자"][pro.template];
  el("atm").setAttribute("aria-pressed",String(!!pro.template));
  const half=(settings.rows-1)/2;
  const open=openOrders();
  el("levels").replaceChildren();
  const position=book.holdings[symbol];
  const last=book.orders.find(o=>o.symbol===symbol&&o.fill);
  for(let i=half+centerOffset;i>=-half+centerOffset;i--){
    const price=quotes[symbol]+i*tick(symbol);
    const line=node("div",null,"line");
    const quote=node("b",priceText(price),i===0?"spot":i===half?"high":i===-half?"low":"");
    quote.title=i===0?"현재가":i===half?"모의 고가":i===-half?"모의 저가":"";
    line.dataset.level=price;
    quote.ondblclick=()=>editMemo(price);
    quote.oncontextmenu=e=>{e.preventDefault();editMemo(price);};
    const note=book.notes?.[symbol]?.[price];
    if(pro.memo&&note){quote.classList.add("noted");quote.title+=" · "+note;}
    enableDrop(line,price);
    if(position){
      const gain=valueAt(symbol,price)*position.qty-position.cost;
      quote.append(node("small",signed(gain),i?tone(gain):""));
      quote.title+=" · 보유 "+position.qty+unit+" 전량 체결 시 예상손익";
    }
    if(last?.fill===price){
      quote.classList.add("latest");
      quote.title+=" · 최근 체결 "+last.time+" "+last.qty+unit;
    }
    function cells(direction){
      const sell=direction==="매도";
      const orders=open.filter(o=>o.price===price&&o.side===direction);
      const n=orders.length;
      const action=button(n?orders[0].qty:"",null,book.stopped||(!n&&!speedReady()));
      speedAction(action,()=>{
        if(!n)return submitSpeed(direction,price);
        if(orderMode==="confirm"){
          const qty=orders.reduce((sum,o)=>sum+o.qty,0);
          modal("대기 주문 취소",symbol+" "+direction+" "+qty+unit+" · "+priceText(price)+quoteUnit()+" · "+n+"건",()=>cancelOrders(orders));
        }else cancelOrders(orders);
      });
      action.className=(n?"pending ":"")+(sell?"sell":"buy");
      action.setAttribute("aria-label",direction+" "+display(price)+quoteUnit()+" "+(n?n+"건 취소":"주문"));
      if(n){
        action.draggable=true;
        action.title="최근 주문 · 호가 안으로 끌면 정정, 밖에 놓으면 취소";
        action.ondragstart=e=>{
          clearSelection();
          dragOrder=orders[0];
          e.dataTransfer.setData("text/plain",String(price));
          e.dataTransfer.effectAllowed="move";
        };
        action.ondragend=finishDrag;
      }
      const volume=node("span");
      if(sell===(i>0)){
        volume.dataset.price=price;
        volume.className=sell?"sell":"buy";
      }
      else volume.dataset.change=price;
      const count=node("span",n||"",n?"positive":"");
      if(n&&pro.apq){
        const badge=node("small",null,"queue");
        badge.title="대기 순번 · 모의 추정치";
        badge.dataset.queue=price;
        action.append(badge);
      }
      return [action,count,volume];
    }
    line.append(node("span",null,"profile"),...cells("매도"),quote,...cells("매수").reverse());
    el("levels").append(line);
  }
  for(const b of document.querySelectorAll("[data-market]")){
    const ok=marketAllowed(b.dataset.market);
    b.style.visibility=ok?"":"hidden";
    b.disabled=!ok||book.stopped||!speedReady();
  }
  paintVolumes();
  paintProfile();
  chart();
  historyRows();
}

// 고정 시세에서 조건 도달은 사용자가 내역에서 직접 시연한다.
function conditional(type){
  const qty=el("units").valueAsNumber,ticks=el("ticks").valueAsNumber;
  const direction=type==="OSO"?"매수":"매도";
  if(!Number.isInteger(ticks)||ticks<1||ticks>50)return commit("STOP Ticks 1~50 정수","차단");
  const trigger=quotes[symbol]-ticks*tick(symbol);
  const descriptions={
    STOP:"하락 시 지정가 1틱 양보 매도",
    OCO:"상승·하락 매도 조건 중 하나가 체결되면 나머지 취소(지정가 1틱 양보)",
    OSO:"지금 매도 1호가에 지정가 매수 체결 후 하락 매도 조건 등록"
  };
  modal(type+" · 모의",symbol+" "+qty+unit+" · "+ticks+"틱 · "+descriptions[type]+" (내역에서 수동 발동)",()=>{
    validate(symbol,direction,"지정가",qty,best(symbol,direction),direction==="매도");
    if(type==="OSO")order(symbol,"매수","지정가",qty,best(symbol,"매수"));
    const group=(book.stops||=[]).length;
    const add=price=>book.stops.unshift({symbol,qty,type,price,group,state:"대기"});
    add(trigger);
    if(type==="OCO")add(quotes[symbol]+ticks*tick(symbol));
    commit(symbol+" "+type+" "+qty+"주 등록","주문");
  });
}
for(const [id,type] of [["stopBtn","STOP"],["oco","OCO"],["oso","OSO"]])el(id).onclick=()=>conditional(type);
function historyRows(){
  const stops=book.stops||[];
  el("historyBtn").textContent="STOP 내역 "+stops.filter(s=>s.state==="대기").length;
  el("stops").replaceChildren(...stops.map(s=>{
    const row=node("div");
    row.append(node("span",s.symbol+" "+s.type+" "+s.qty+unit+" · "+priceText(s.price)+quoteUnit()));
    if(s.state!=="대기")row.append(s.state);
    else row.append(button("발동",()=>{
      try{
        validate(s.symbol,"매도","지정가",s.qty,quotes[s.symbol],true);
        if(s.atm)cancelGroup(s);
        log(s.symbol+" "+s.type+" 발동 신호 · 기준가 "+priceText(s.price)+quoteUnit(),"신호");
        const message=liquidateLimit(s.symbol,s.qty,s.type+" 발동");
        s.state="체결";
        for(const other of stops)if(other.group===s.group&&other.state==="대기")other.state="취소";
        log(s.type+" 발동 · "+message,"체결");
        commitOrder(message);
      }catch(e){commitError(e);}
    }),button("취소",()=>{if(s.atm)cancelGroup(s);s.state="취소";commit(s.symbol+" "+s.type+" 취소","주문");}));
    return row;
  }));
  if(!stops.length)el("stops").textContent="조건 주문이 없습니다.";
}
// 로컬 시연 설정. 오디오는 탭을 열 때마다 명시적으로 켠다.
const proKey="clickquant.paper.dom.v2";
const flags={counts:"건수",apq:"APQ",svp:"SVP",memo:"메모",pull:"Pull/Stack"};
const numbers=["maxQty","slip","whale","recenter","template","tp","sl","ts","giveup"];
let pro={maxQty:0,slip:0,whale:0,recenter:0,template:0,tp:0,sl:0,ts:0,giveup:0,
  counts:true,apq:true,svp:true,memo:true,pull:true,presets:[],keys:["Space","Esc","F","R"]};
try{Object.assign(pro,JSON.parse(localStorage.getItem(proKey)));}catch{}
pro.sound=false;
let seeding=false,audio,playing=false,previousCenter,feed,editAt;
const sessions=new Map();
for(const [id,name] of Object.entries(flags)){
  const label=node("label",name),input=node("input");
  input.type="checkbox";
  input.id=id;
  label.append(input);
  el("columns").append(label);
}
function loadControls(){
  for(const id of [...numbers,"presets","keys"])el(id).value=pro[id]===0&&id!=="template"?"":pro[id];
  for(const id of [...Object.keys(flags),"sound"])el(id).checked=pro[id];
  el("keyHelp").textContent=pro.keys.map((k,i)=>k+" "+["중앙","취소","고정","방향 반전"][i]).join(" · ");
}
function readControls(){
  const options={};
  for(const id of numbers)options[id]=Number(el(id).value);
  for(const id of [...Object.keys(flags),"sound"])options[id]=el(id).checked;
  options.presets=el("presets").value.trim()?el("presets").value.split(",").map(Number):[];
  options.keys=el("keys").value.split(",").map(k=>k.trim().length===1?k.trim().toUpperCase():k.trim());
  for(const [id,valid,message] of [
    ["presets",!options.presets.length||options.presets.length===7&&options.presets.every(n=>Number.isInteger(n)&&n>0&&n<=999),"1~999 정수 7개"],
    ["keys",options.keys.length===4&&new Set(options.keys).size===4&&options.keys.every(k=>/^(Space|Esc|[A-Z])$/.test(k)),"서로 다른 단축키 4개"]
  ]){
    if(!valid){
      el(id).setCustomValidity(message);
      el(id).oninput=()=>el(id).setCustomValidity("");
      el(id).reportValidity();
      return null;
    }
  }
  if(options.template && !(options.tp&&options.sl&&options.ts)){el("tp").focus();return null;}
  return options;
}
function savePro(){
  try{localStorage.setItem(proKey,JSON.stringify(pro));}catch{}
  for(const id of Object.keys(flags))el("grid").classList.toggle("no-"+id,!pro[id]);
  el("chips").replaceChildren(...pro.presets.map(n=>button(n,()=>setUnits(n))));
  el("units").oninput();
}
function soundTick(hz){
  if(!pro.sound||!window.AudioContext)return;
  audio ||= new AudioContext();
  if(audio.state==="suspended")audio.resume().catch(()=>{});
  const osc=audio.createOscillator(),gain=audio.createGain();
  osc.frequency.value=hz;
  gain.gain.value=.04;
  gain.gain.exponentialRampToValueAtTime(.0001,audio.currentTime+.07);
  osc.connect(gain).connect(audio.destination);
  osc.start();
  osc.stop(audio.currentTime+.08);
}
function guard(name,qty,price){
  if(!pro.maxQty||!pro.slip)throw orderError("설정에서 최대 수량과 허용 거리를 입력하세요.");
  if(qty>pro.maxQty)throw orderError("차단 · 최대 수량 "+pro.maxQty+unit);
  if(Math.abs(price-quotes[name])>tick(name)*pro.slip)throw orderError("차단 · 허용 거리 ±"+pro.slip+"틱");
}
el("atm").onclick=()=>{
  if(!pro.tp||!pro.sl||!pro.ts){el("prefs").showPopover();return;}
  pro.template=pro.template?0:2;
  savePro();
  drawSpeed();
};
function attachATM(name,qty,entry){
  if(!pro.template)return;
  const {tp,sl,ts}=pro;
  const stops=book.stops||=[];
  const group=stops.length;
  for(const [type,distance] of [["TP",tp],["SL",-sl],["TS",-ts]]){
    stops.unshift({atm:true,group,symbol:name,qty,type,state:"대기",price:entry+distance*tick(name),ts});
  }
  log(name+" ATM · TP "+tp+" / SL "+sl+" / TS "+ts,"주문");
}
const activeATM=name=>(book.stops||[]).filter(s=>s.atm&&s.symbol===name&&s.state==="대기");
function cancelGroup(s){
  for(const leg of activeATM(s.symbol))if(leg.group===s.group)leg.state="취소";
}
function reduceATM(name){
  const legs=activeATM(name);
  // 일반 매도는 브래킷이 없는 기존 보유분부터 소진한다.
  const protectedQty=legs.filter(s=>s.type==="TP").reduce((sum,s)=>sum+s.qty,0);
  let qty=Math.max(0,protectedQty-(book.holdings[name]?.qty||0));
  if(!qty)return;
  for(const group of new Set(legs.map(s=>s.group))){
    const current=legs.filter(s=>s.group===group);
    const removed=Math.min(qty,current[0].qty);
    for(const s of current){
      if(s.qty===removed)s.state="취소";
      else s.qty-=removed;
    }
    qty-=removed;
    if(!qty)break;
  }
}
function triggerATM(){
  const mark=quotes[symbol];
  for(const leg of activeATM(symbol)){
    if(leg.state!=="대기")continue;
    if(leg.type==="TS")leg.price=Math.max(leg.price,mark-leg.ts*tick(symbol));
    if(leg.type==="TP"?mark<leg.price:mark>leg.price)continue;
    if(sellable(symbol)<leg.qty){
      if(!leg.warned)log(symbol+" ATM · 매도 가능 수량과 한도 확인","차단");
      leg.warned=true;
      continue;
    }
    cancelGroup(leg);
    log(symbol+" ATM "+leg.type+" 신호 · 현재가 "+priceText(mark)+quoteUnit(),"신호");
    liquidateLimit(symbol,leg.qty,"ATM "+leg.type);
    leg.state="체결";
    log(symbol+" "+leg.type+" 체결 · 반대 조건 취소","체결");
  }
}
function editMemo(price){
  if(!pro.memo)return;
  editAt=price;
  el("memoText").value=book.notes?.[symbol]?.[price]||"";
  el("memoBox").showModal();
}
el("memoClose").onclick=()=>el("memoBox").close();
el("memoForm").onsubmit=e=>{
  e.preventDefault();
  book.notes||={};
  book.notes[symbol]||={};
  book.notes[symbol][editAt]=el("memoText").value.trim();
  el("memoBox").close();
  save();
  drawSpeed();
};

// 가격대별 세션 거래량과 캔들은 같은 모의 체결 스트림을 사용한다.
function resetFeed(){
  playing=false;
  el("play").textContent="시세 재생";
  previousCenter=null;
  feed=null;
}
function session(){
  const id=accountKey+"/"+symbol;
  if(!sessions.has(id)){
    const profile=new Map(),bars=[];
    const mark=quotes[symbol],step=tick(symbol);
    let close=mark;
    for(let i=0;i<54;i++){
      const open=close;
      close=mark+Math.round(5*Math.sin(i*.34)+2*Math.sin(i*1.4))*step;
      bars.push({open,close,high:Math.max(open,close)+step,low:Math.min(open,close)-step});
      profile.set(close,(profile.get(close)||0)+25+i%19);
    }
    sessions.set(id,{profile,bars,seq:0,whales:new Set()});
  }
  return sessions.get(id);
}
function updateFeed(){
  feed=session();
  const mark=quotes[symbol],step=tick(symbol);
  const price=mark+(feed.seq%3-1)*step;
  feed.profile.set(price,(feed.profile.get(price)||0)+5+feed.seq%11);
  if(feed.seq++%4===0){
    feed.bars.push({open:feed.bars.at(-1).close,close:mark,high:mark,low:mark});
    feed.bars.shift();
  }
  const bar=feed.bars.at(-1);
  bar.close=mark;
  bar.high=Math.max(bar.high,bar.open,price,mark);
  bar.low=Math.min(bar.low,bar.open,price,mark);
  paintProfile();
  chart();
  const card=el("ticker").children[watch.indexOf(symbol)];
  if(card){
    const updated=tickerCard(symbol);
    card.title=updated.title;
    card.replaceChildren(...updated.childNodes);
  }
}
function paintProfile(){
  if(coinView)return;
  feed=session();
  const entries=[...feed.profile];
  const [poc,max]=entries.reduce((a,b)=>a[1]>=b[1]?a:b);
  const vwap=entries.reduce((s,[p,v])=>s+p*v,0)/entries.reduce((s,[,v])=>s+v,0);
  const rows=[...el("levels").children];
  const mean=rows.reduce((s,r)=>s+(volumes.get(+r.dataset.level)||0),0)/rows.length;
  const whales=new Set();
  for(const row of rows){
    const price=+row.dataset.level;
    const v=feed.profile.get(price)||0;
    const cell=row.firstChild;
    cell.style.setProperty("--volume",100*v/max+"%");
    cell.title="SVP "+v+" · VPOC "+priceText(poc)+" · VWAP "+priceText(vwap);
    row.classList.toggle("poc",pro.svp&&price===poc);
    row.classList.toggle("vwap",pro.svp&&Math.round(vwap/tick(symbol))*tick(symbol)===price);
    row.classList.toggle("previous",price===previousCenter);
    const depth=row.querySelector("[data-price]");
    const size=volumes.get(price)||0;
    const whale=pro.whale>0&&size>0&&size>=mean*pro.whale;
    if(whale)whales.add(price);
    depth.classList.toggle("whale",whale);
    depth.title="평균 대비 "+(size/(mean||1)).toFixed(2)+"배";
    for(const badge of row.querySelectorAll(".queue"))badge.textContent="Q:"+Math.ceil((size+1)/100);
  }
  if([...whales].some(p=>!feed.whales.has(p)))soundTick(390);
  feed.whales=whales;
}
function stepMarket(direction){
  if(coinView)return;
  if(book.stopped||dragOrder||selection||document.querySelector("dialog[open],:popover-open"))return;
  const step=tick(symbol),old=quotes[symbol],next=old+direction*step;
  if(Math.abs(next-spec.quotes[symbol])>50*step)return;
  const center=old+centerOffset*step;
  if(settings.fixed){
    centerOffset-=direction;
    if(pro.recenter>0&&Math.abs(centerOffset)>=pro.recenter){
      previousCenter=center;
      centerOffset=0;
    }
  }else{
    previousCenter=center;
    centerOffset=0;
  }
  quotes[symbol]=next;
  (book.marks||={})[symbol]=next;
  for(const o of openOrders()){
    if(o.side==="매수"?o.price<best(symbol,o.side):o.price>next)continue;
    try{order(symbol,o.side,o.type,o.qty,o.price,false,o);}
    catch(e){o.state="취소";log(e.message,e.kind||"차단");}
  }
  triggerATM();
  save();
  const typed=el("price").value;
  selectSymbol(symbol,true);
  el("price").value=typed;
  render();
}
el("up").onclick=()=>stepMarket(1);
el("down").onclick=()=>stepMarket(-1);
el("play").onclick=()=>{
  playing=!playing;
  el("play").textContent=playing?"일시정지":"시세 재생";
};
el("views").querySelectorAll("button").forEach((b,i)=>b.onclick=()=>{
  for(const other of el("views").children)other.setAttribute("aria-pressed",String(other===b));
  document.querySelector(".plots").hidden=!!i;
  el("instrumentChart").hidden=!i;
  el("return").hidden=!!i;
  if(i)chart();else{playing=false;el("play").textContent="시세 재생";plot();}
});
function chart(){
  const svg=el("candles"),w=svg.clientWidth,h=svg.clientHeight;
  if(!w||!h||!quotes)return;
  el("chartName").textContent=symbol+" · "+priceText(quotes[symbol]);
  const bars=session().bars.slice(w<420?-28:-50);
  const levels=[["현재",quotes[symbol],"accent"]];
  const pos=book.holdings[symbol];
  if(pos)levels.push(["평단",average(symbol,pos),"info"]);
  for(const o of openOrders())levels.push([o.side==="매수"?"매수":"매도",o.price,o.side==="매수"?"danger":"info"]);
  for(const s of activeATM(symbol))if(["TP","SL","TS"].includes(s.type))levels.push([s.type,s.price,"danger"]);
  const lo=Math.min(...bars.map(b=>b.low),...levels.map(l=>l[1]));
  const hi=Math.max(...bars.map(b=>b.high),...levels.map(l=>l[1]));
  const y=p=>10+(hi-p)*(h-20)/(hi-lo||1);
  const dx=(w-103)/bars.length;
  const shapes=bars.map(({open,close,high,low},i)=>{
    const x=dx*(i+.5),c=close>=open?"accent":"danger";
    return `<g stroke="var(--${c})" fill="var(--${c})"><path d="M${x} ${y(high)}V${y(low)}"/><rect x="${x-dx*.3}" y="${y(Math.max(open,close))}" width="${dx*.6}" height="${Math.max(1,Math.abs(y(open)-y(close)))}"/></g>`;
  });
  for(const [,price,color] of levels)
    shapes.push(`<path d="M0 ${y(price)}H${w-100}" stroke="var(--${color})" stroke-dasharray="3 3"/>`);
  const labels=levels.slice(0,Math.floor(h/15)).sort((a,b)=>b[1]-a[1]);
  let last=-8;
  labels.forEach(([title,p,c],i)=>{
    const cy=Math.min(h-8-(labels.length-i-1)*15,Math.max(last+15,y(p)));
    last=cy;
    shapes.push(`<path d="M${w-100} ${y(p)}L${w-94} ${cy}" fill="none" stroke="var(--${c})" stroke-dasharray="3 3"/><text x="${w-91}" y="${cy+4}" fill="var(--${c})" font-size="11">${title} ${priceText(p)}</text>`);
  });
  svg.innerHTML=shapes.join("");
}
new ResizeObserver(chart).observe(el("candles"));
savePro();

// 한 시연 세션을 하루로 간주한다. 일일 손실 한도는 고객이 정한 값을 쓰고, 닿으면 신규 진입을 멈춘다.
const riskKey="clickquant.paper.risk.v1";
let riskPrefs={};
try{riskPrefs=JSON.parse(localStorage.getItem(riskKey))||{};}catch{riskPrefs={};}
function lossLimitPct(){const v=Number(riskPrefs.dailyLossPct);return v>=0.5&&v<=20?v:0;}
function strategyLossPct(){
  const list=strategies.map(s=>Number(s.config?.risk?.dailyMaxLossPct)).filter(v=>v>=0.5&&v<=20);
  return list.length?Math.min(...list):0;
}
function syncLossInput(){
  if(!riskPrefs.dailyLossPct&&strategyLossPct()){riskPrefs={dailyLossPct:strategyLossPct(),source:"전략 파일"};storeRisk();}
  const input=el("dailyLimit");
  if(document.activeElement!==input)input.value=lossLimitPct()||"";
  el("dailySource").textContent=lossLimitPct()?(riskPrefs.source||"직접 입력"):"미입력";
}
function storeRisk(){try{localStorage.setItem(riskKey,JSON.stringify(riskPrefs));}catch{}}
el("dailyLimit").onchange=e=>{
  const v=e.target.valueAsNumber;
  if(!(v>=0.5&&v<=20)){e.target.value=lossLimitPct()||"";return commit("일일 손실 한도는 0.5~20% 사이로 직접 입력하세요.","차단");}
  if(book.lossLocked){e.target.value=lossLimitPct();return commit("오늘은 이미 한도에 닿아 내일 0시(한국 시간) 이후에 바꿀 수 있습니다.","차단");}
  riskPrefs={dailyLossPct:v,source:"직접 입력"};
  storeRisk();
  commit("일일 손실 한도 "+v+"%로 설정");
};
// 손실 한도는 하루(한국 시간 0시 기준) 단위: 날이 바뀌면 그날 시작 평가자산을 새 기준으로 잡고 잠금을 푼다.
const kstDay=()=>new Date(Date.now()+9*3600e3).toISOString().slice(0,10);
function rollDay(){
  const today=kstDay();
  if(book.day===today)return;
  const first=!book.day;
  book.day=today;
  book.dayStart=first&&book.lossLocked?base:equity();
  if(!first&&book.lossLocked){book.lossLocked=false;log("새 날 · 일일 손실 한도 잠금 해제");}
  save();
}
function updateRisk(){
  const count=book.orders.length;
  el("orderCount").textContent="주문 "+count+"/100건";
  syncLossInput();
  const limitPct=lossLimitPct();
  if(!limitPct){
    el("headroom").value=0;
    el("remaining").textContent=book.stopped?"전체 정지":"한도 미입력 · 직접 입력해야 전략을 켤 수 있습니다";
    calculateRisk();
    return;
  }
  rollDay();
  const limit=base*limitPct/100,loss=Math.max(0,(book.dayStart??base)-equity());
  const left=Math.max(0,Math.round(100*(1-loss/limit)));
  if(!book.lossLocked&&loss>=limit&&!seeding){
    book.lossLocked=true;
    const n=book.running.length;
    book.running=[];
    log("일일 손실 한도 "+limitPct+"% 도달 · 신규 진입 정지 · 전략 "+n+"건 정지 · 청산만 가능","차단");
    save();
  }
  el("headroom").value=book.stopped||book.lossLocked?0:left;
  el("remaining").textContent=book.stopped?"전체 정지":book.lossLocked?"한도 도달 · 오늘은 신규 진입 정지"
    :"남은 여유 "+currency+money(Math.max(0,Math.round(limit-loss)))+" ("+left+"%)";
  calculateRisk();
}
// 스마트청산: 고객이 켜고 동의한 가동 전략만, 정한 손실률에 닿은 보유 종목을 지정가 1틱 양보로 정리한다.
function checkSmart(){
  if(!book||coinView)return;
  for(const s of strategies){
    const smart=s.config?.smartLiquidation;
    if(!smart?.enabled||!smart.consent?.agreed||!book.running.includes(s.id))continue;
    const trigger=Number(smart.triggerLossPct),max=Number(smart.maxGiveupTicks);
    if(!(trigger>0))continue;
    for(const [name,p] of Object.entries(book.holdings)){
      const code=spec.codes[names.indexOf(name)]||"";
      if(!(s.config.symbols||[]).some(x=>x===name||x===code||String(x).endsWith(name)))continue;
      const lossPct=(p.cost-valueAt(name,quotes[name])*p.qty)/p.cost*100;
      if(lossPct<trigger||activeLiquidation(name))continue;
      const qty=sellable(name);
      if(qty<1)continue;
      log(name+" 스마트청산 신호 · "+s.name+" · 평가손실 "+lossPct.toFixed(2)+"% ≥ "+trigger+"%","신호");
      try{commitOrder(liquidateLimit(name,qty,"스마트청산("+s.name+")",Number.isFinite(max)?max:giveupTicks()));}
      catch(e){commit(name+" 스마트청산 실패 · "+e.message,e.kind||"차단");}
    }
  }
}
function calculateRisk(){
  const [entry,sl,tp]=["entry","loss","target"].map(id=>inputPrice(el(id)));
  const point=spec.point||1;
  const out=el("forecast");
  el("applyRisk").disabled=true;
  if(![entry,sl,tp].every(v=>Number.isSafeInteger(v*point)&&v>0&&v%tick(symbol)===0)||!(sl<entry&&entry<tp)){
    out.textContent="매수 기준 · 호가 단위 및 손절 < 진입 < 목표 확인";
    return;
  }
  if(!el("riskRate").value){out.textContent="위험 비율을 직접 선택하세요.";return;}
  const budget=equity()*parseFloat(el("riskRate").value)/100;
  const risk=(entry-sl)*point,gain=(tp-entry)*point;
  const qty=Math.max(0,Math.min(pro.maxQty,Math.floor(budget/risk),
    Math.floor(available()/Math.max(1,valueAt(symbol,entry)))));
  if(!Number.isSafeInteger(qty*gain)){out.textContent="가격 범위를 확인하세요";return;}
  out.textContent=qty+unit+" · 1:"+(gain/risk).toFixed(1)+" · "+signed(-qty*risk)+" / "+signed(qty*gain)+suffix;
  try{validate(symbol,"매수","지정가",qty,entry);}
  catch(e){out.textContent+=" · "+e.message;return;}
  el("applyRisk").disabled=book.stopped||!qty;
  return {entry,qty};
}
el("ratio").oninput=calculateRisk;
el("applyRisk").onclick=()=>{
  if(coinView)return;
  const result=calculateRisk();
  if(!result||el("applyRisk").disabled)return;
  el("side").firstElementChild.click();
  el("kind").firstElementChild.click();
  el("price").value=display(result.entry);
  el("qty").value=result.qty;
  el("pad").oninput();
  el("status").textContent="매수 가격·수량 입력 완료 · SL/TP 미등록";
};
for(const tab of el("riskTabs").children)tab.onclick=()=>{
  for(const b of el("riskTabs").children){
    b.setAttribute("aria-pressed",String(b===tab));
    el(b.getAttribute("aria-controls")).hidden=b!==tab;
  }
  calculateRisk();
};
function resetRisk(){
  const mark=quotes[symbol],step=tick(symbol);
  configurePrice(el("entry"),symbol,mark);
  configurePrice(el("loss"),symbol,mark-5*step);
  configurePrice(el("target"),symbol,mark+10*step);
  for(const id of ["entry","loss","target","riskRate"])el(id).value="";
  el("prints").replaceChildren();
  el("tapeName").textContent=symbol+" · 모의";
  updateRisk();
  printTrades();
}
// 별도 시장 스트림. 고객 장부와 주문 시뮬레이터에 영향을 주지 않는다.
function printTrades(){
  const count=1+Math.floor(Math.random()*5),list=el("prints");
  el("perSec").textContent=count+"건/초";
  el("intensity").querySelector("progress").value=count*20;
  for(let i=0;i<count;i++){
    const buy=Math.random()>.5,qty=1+Math.floor(Math.random()*100);
    const row=node("div",null,buy?"buy":"sell");
    if(qty>=85)row.classList.add("blockTrade");
    row.append(node("span",clock()),node("b",priceText(quotes[symbol]+(buy?1:-1)*tick(symbol))),
      node("span",buy?"매수":"매도"),node("b",(qty>=85?"대량 ":"")+qty+unit));
    list.prepend(row);
    if(list.children.length>30)list.lastChild.remove();
  }
}
setInterval(printTrades,1000);

el("ticks").oninput=drawSpeed;
setUnits("");
for(const name of [...brokers,...exchanges])el("venue").add(new Option(venueLabel(name)+(pendingVenues.includes(name)?" · 연결 중":""),name));
el("venue").onchange=e=>{venue=e.target.value;switchMarket();};
el("market").onchange=e=>{market=e.target.value;switchMarket();};
// 수동 매매 창: 같은 화면을 매매 전용 보기로 열어 스피드주문 2개를 나란히 둔다(모든 사용자).
const viewParams=new URLSearchParams(location.search);
if(viewParams.get("view")==="trade")document.body.classList.add("view-trade");
el("popTrade").onclick=()=>{
  const w=window.open("trade.html","clickquant-trade","width=1480,height=900");
  if(!w)location.href="trade.html";
};
switchMarket();
if(viewParams.get("slot")==="2"&&watch[1])selectSymbol(watch[1]);
// 창이 여러 개(운용보드·수동 매매 창 2개)여도 같은 장부를 한 창만 움직이게 한다: 청산 양보·스마트청산과 모의 시세는 담당 창 하나만 돌린다.
const winId=Math.random().toString(36).slice(2);
function lead(key){
  try{
    const now=Date.now(),cur=JSON.parse(localStorage.getItem(key)||"null");
    if(cur&&cur.id!==winId&&now-cur.t<5000)return false;
    localStorage.setItem(key,JSON.stringify({id:winId,t:now}));
    return true;
  }catch{return true;}
}
const engineKey="clickquant.paper.engine.v1",marketKey="clickquant.paper.market.v1";
window.addEventListener("pagehide",()=>{for(const k of [engineKey,marketKey]){try{if(JSON.parse(localStorage.getItem(k)||"null")?.id===winId)localStorage.removeItem(k);}catch{}}});
setInterval(()=>{if(playing&&lead(marketKey))stepMarket(Math.random()<.5?-1:1);else pulse();},1800);
setInterval(()=>{if(lead(engineKey)){stepLiquidations();checkSmart();}},1800);

// The bridge has a separate ledger. No V11 shortcut or strategy routes to this form.
(()=>{
  const desk=el("localDesk"),toggle=el("localToggle"),info=el("localInfo");
  const market=el("localMarket"),mode=el("localMode"),code=el("localSymbol");
  const endpoint="http://127.0.0.1:8787/v1/";
  const initial=toggle.textContent;
  let revision=0,ready=false;
  const pair=el("localPair");
  const isCoin=()=>["upbit","bithumb","coinone"].includes(market.value);
  function context(){
    if(isCoin())return {market:"coin",exchange:market.value,symbol:pair.value,mode:mode.value};
    return {market:market.value==="option"?"kr_deriv":market.value,
      kind:market.value,symbol:code.value.trim().toUpperCase(),mode:mode.value};
  }
  // The public feed never mutates paper prices, positions or order handlers.
  const view=el("viewCoin");
  const heading=el("orderPanel").querySelector("h2");
  const originalHeading=heading.textContent;
  const label=el("depth").querySelector(".labels b, .labels span:nth-child(2)");
  const columnsEl=el("grid").querySelector(".columns");
  const columnsHTML=columnsEl.innerHTML;
  let keepFeed=false,savedPad=null,coinTicker=null;
  const fmt=n=>Number(n).toLocaleString("ko-KR",{maximumFractionDigits:12});
  const fmtQty=n=>Number(n).toLocaleString("ko-KR",{maximumFractionDigits:8});
  function setView(active){
    if(coinView===active)return;
    coinView=active;
    document.body.classList.toggle("coin-view",active);
    for(const id of ["speed","orderPanel","venueBar","watchTools"])el(id).inert=active;
    label.textContent=active?"호가":"호가 선택";
    if(active)el("depthTabs").children[0].click(); // 코인 실시간 호가는 5호가 탭에서 보여준다
    if(active){
      columnsEl.replaceChildren(node("span","매도 잔량"),node("span","호가 (KRW)"),node("span","매수 잔량"));
      savedPad={qty:el("qty").value,status:el("status").textContent};
      el("qty").min=el("qty").step="0.00000001";
      el("qty").value="";
      el("price").min=el("price").step="1";
      el("price").disabled=false;
      el("submit").disabled=true;
    }else{
      columnsEl.innerHTML=columnsHTML;
      coinTicker=null;
      estimate();
      if(savedPad){
        el("qty").min=el("qty").step="1";
        el("qty").value=savedPad.qty;
        el("status").textContent=savedPad.status;
        savedPad=null;
      }
      heading.textContent=originalHeading;
      buildTicker();
      selectSymbol(symbol);
      toggle.textContent=initial;
    }
  }
  function coinChip(kpis,text,cls){
    const chip=node("div",null,"coinKpi"+(cls?" "+cls:"")),value=node("b"),val=node("span"),sub=node("em");
    value.append(val,sub);
    chip.append(node("small",text),value);
    kpis.append(chip);
    return {chip,val,sub};
  }
  function ensureCoinTicker(){
    if(coinTicker)return coinTicker;
    const main=node("div",null,"coinMain"),head=node("div",null,"coinHead");
    const venue=node("span",null,"coinVenue"),pairName=node("b"),price=node("strong",null,"coinPrice");
    const priceVal=node("span");
    head.append(venueLabel(venue),pairName);
    price.append(priceVal,node("small","원"),node("em","실시간 현재가"));
    main.append(head,price);
    const kpis=node("div",null,"coinKpis");
    const ask=coinChip(kpis,"최우선 매도","sell"),bid=coinChip(kpis,"최우선 매수","buy");
    const spread=coinChip(kpis,"스프레드"),latency=coinChip(kpis,"지연시간 (ms)");
    const stamp=coinChip(kpis,"기준시각"),account=coinChip(kpis,"거래 정보");
    const exit=button("시연 모드로",()=>{invalidate();setView(false);});
    exit.className="coinExit";
    el("ticker").replaceChildren(main,kpis,exit);
    return coinTicker={venue,pairName,priceVal,ask,bid,spread,latency,stamp,account};
  }
  function paintCoinTicker(venueName,p,q,d){
    const t=ensureCoinTicker(),asks=d.asks||[],bids=d.bids||[];
    t.venue.textContent=venueName;
    t.pairName.textContent=p.symbol;
    t.priceVal.textContent=fmt(q.price);
    if(asks.length&&bids.length){
      t.ask.val.textContent=fmt(asks[0][0]); t.ask.sub.textContent=fmtQty(asks[0][1]);
      t.bid.val.textContent=fmt(bids[0][0]); t.bid.sub.textContent=fmtQty(bids[0][1]);
      t.ask.chip.title="최우선 매도 잔량 "+fmtQty(asks[0][1]);
      t.bid.chip.title="최우선 매수 잔량 "+fmtQty(bids[0][1]);
      const spread=Number((asks[0][0]-bids[0][0]).toFixed(8));
      t.spread.val.textContent=fmt(spread)+"원";
      t.spread.sub.textContent=(bids[0][0]?spread/bids[0][0]*100:0).toFixed(4)+"%";
    }else{
      t.ask.val.textContent=t.bid.val.textContent="—";
      t.ask.sub.textContent=t.bid.sub.textContent="";
      t.spread.val.textContent="—"; t.spread.sub.textContent="";
    }
    t.latency.val.textContent=Math.round(q.latency_ms??0)+" / "+Math.round(d.latency_ms??0)+" ms";
    t.latency.sub.textContent="시세 / 호가";
    t.stamp.val.textContent=clock(); t.stamp.sub.textContent="3초 갱신";
    t.account.val.textContent="모의"; t.account.sub.textContent="조회 전용";
  }
  function paintBoard(p,q,d){
    setView(true);
    const venueName=market.selectedOptions[0].textContent.split(" ")[0];
    const mark=fmt(q.price)+"원",asset=p.symbol.split("-")[1]||"코인";
    toggle.textContent="로컬 브릿지 · "+venueName;
    paintCoinTicker(venueName,p,q,d);
    el("instrument").textContent=p.symbol+" · 실시간 호가";
    el("quote").textContent=mark;
    el("speedName").textContent=p.symbol+" "+mark;
    el("tapeName").textContent="실시간 체결 미연동 · 시연값";
    el("feedback").textContent="실시간 조회 전용 · 매도 잔량 / 호가 / 매수 잔량";
    // 일반주문 표시도 선택한 실시간 종목·현재가에 맞추고 접수는 잠금 상태로 둔다.
    el("orderPanel").dataset.side="매수";
    el("qty").parentElement.firstChild.textContent="수량 ("+asset+")";
    el("price").parentElement.firstChild.textContent="가격 (KRW)";
    el("qty").value="";
    el("price").value="";
    el("amount").textContent=fmt(Number((q.price*0.001).toFixed(2)))+"원";
    el("buying").textContent=p.symbol+" · 조회 전용";
    el("guide").textContent="실시간 현재가 기준 · 조회 전용";
    el("guide").className="positive";
    el("submit").textContent="조회 전용 · 주문은 로컬 브릿지에서";
    el("submit").disabled=true;
    const asks=(d.asks||[]).slice(0,10),bids=(d.bids||[]).slice(0,10);
    for(const id of ["levels","ladder"]){
      const rows=[],n=id==="levels"?10:5;
      const shownA=asks.slice(0,n),shownB=bids.slice(0,n);
      const scaleA=Math.max(...shownA.map(x=>x[1]),0)||1,scaleB=Math.max(...shownB.map(x=>x[1]),0)||1;
      for(const sell of [true,false]){
        const levels=(sell?shownA:shownB).slice(),scale=sell?scaleA:scaleB;
        if(sell)levels.reverse();
        levels.forEach(([price,qty],i)=>{
          const row=node("div",null,(id==="levels"?"line ":"level ")+(sell?"sell":"buy"));
          const cell=node("span"),bar=node("i");
          bar.style.width=Math.max(2,Math.min(100,qty/scale*100)).toFixed(1)+"%";
          cell.append(node("em",fmtQty(qty)),bar);
          const priceEl=node("b",fmt(price));
          if(id==="levels"&&sell&&i===levels.length-1)row.classList.add("split");
          row.append(sell?cell:node("span"),priceEl,sell?node("span"):cell);
          rows.push(row);
        });
      }
      el(id).replaceChildren(...rows);
    }
  }
  view.onclick=()=>{
    if(!coinView)return;
    keepFeed=true;
    desk.close();
  };
  function invalidate(){
    view.disabled=true;
    setView(false);
    revision++;
    ready=false;syncLocal();
    el("localPrice").value="";
    for(const id of ["localOrders","localDepth","localQuote","localBalance"])el(id).replaceChildren();
  }
  async function api(path,params,post=false){
    const response=await fetch(endpoint+path+(post?"":"?"+new URLSearchParams(params)),{
      method:post?"POST":"GET",cache:"no-store",signal:AbortSignal.timeout(6500),
      headers:post?{"Content-Type":"application/json"}:{},body:post?JSON.stringify(params):undefined});
    const data=await response.json();
    if(!response.ok)throw Object.assign(new Error(data.code),{status:response.status});
    return data;
  }
  function fail(e,write=false){
    ready=false;syncLocal();
    invalidate();
    const warning=write?" · 주문 상태 확인 후 재시도":"";
    if(e.status){
      if(!desk.open)toggle.textContent="시연 모드 · 시세 중단";
      info.textContent=(e.message||"조회 실패")+warning;
    }else{
      desk.close();
      toggle.textContent="시연 모드 · 연결 실패"+warning;
    }
  }
  function paint(p,q,d){
      const demo=[q,d].find(x=>x.code!=="OK");
      el("localDepth").replaceChildren();
      el("localQuote").textContent=p.symbol+" · "+q.price+" · "+(demo?demo.code+(demo.source==="stale"?" 이전 값":" 시연값"):q.source)+(p.market==="coin"?" · 시세 "+q.latency_ms+" / 호가 "+d.latency_ms+" ms":"");
      for(const k of ["asks","bids"]){
        const col=node("div",k==="asks"?"매도 호가 × 잔량":"매수 호가 × 잔량");
        for(const [price,qty] of d[k])col.append(button(price+" × "+qty,()=>{el("localPrice").value=price;syncLocal();}));
        el("localDepth").append(col);
      }
      view.disabled=p.market!=="coin"||!!demo;
      if(!view.disabled)paintBoard(p,q,d);
      else setView(false);
      return demo;
  }
  let polling=false;
  setInterval(async()=>{
    if(!isCoin()||(!coinView&&(!desk.open||!ready))||polling||document.hidden)return;
    const id=revision,p=context();
    polling=true;
    try{
      const [q,d]=await Promise.all(["quote","orderbook"].map(k=>api(k,p)));
      if(id===revision){
        const demo=paint(p,q,d);
        if(demo){
          if(!desk.open)toggle.textContent="시연 모드 · 시세 중단";
          info.textContent=demo.message;
          if(p.mode==="live")ready=false;
        }
      }
    }catch(e){if(id===revision)fail(e);}
    finally{polling=false;}
  },3000);
  async function refresh(message=""){
    invalidate();
    const id=revision,p=context();
    info.textContent="조회 중…";
    try{
      const status=await api("status",{});
      if(id!==revision)return;
      mode.lastElementChild.disabled=!status.live_allowed;
      const [q,d,a,h,o]=await Promise.all(["quote","orderbook","account","positions","orders"].map(k=>api(k,p)));
      if(id!==revision)return;
      const demo=paint(p,q,d);
      el("localBalance").textContent="평가 "+a.equity+"원 · 보유 "+(h.positions.map(x=>x.symbol+" × "+x.qty).join(", ")||"없음");
      for(const row of o.orders){
        const line=node("div",row.symbol+" × "+row.qty+" @ "+row.price,"bar");
        line.append(button("취소",()=>write("order/"+encodeURIComponent(row.id)+"/cancel",
          {...p,symbol:row.symbol.replace(/^A(?=\d{6}$)/,"")},"미체결 "+row.id+" 취소")));
        el("localOrders").append(line);
      }
      ready=!status.stopped&&(!demo||p.mode==="paper");syncLocal();
      info.textContent=[message,status.stopped?"긴급 정지":demo?.message,ready?"지정가 입력 가능":"주문 잠금"].filter(Boolean).join(" · ");
    }catch(e){if(id===revision)fail(e);}
  }
  async function write(path,p,label){
    if(p.mode==="live"&&!confirm("실거래 "+p.symbol+" "+label+" 진행할까요?"))return;
    invalidate();
    const id=revision;
    ready=false;syncLocal();
    el("localOrders").replaceChildren();
    info.textContent="처리 중 · 중복 주문 금지";
    try{
      const result=await api(path,{...p,request_id:crypto.randomUUID()},true);
      if(id===revision)await refresh(result.state||"정지됨");
    }catch(e){if(id===revision)fail(e,true);}
  }
  toggle.onclick=()=>{
    mode.value="paper";
    desk.classList.remove("live");
    desk.showModal();
    refresh();
  };
  el("exitLocal").onclick=()=>desk.close();
  desk.onclose=()=>{
    if(keepFeed){
      keepFeed=false;
      revision++;
      ready=false;syncLocal();
      mode.value="paper";
      desk.classList.remove("live");
      return;
    }
    invalidate();
    if(!toggle.textContent.includes("실패"))toggle.textContent=initial;
  };
  pair.onchange=()=>refresh();
  market.onchange=()=>{
    const coin=isCoin();
    view.hidden=!coin;
    pair.hidden=!coin;
    code.parentElement.hidden=coin;
    el("localQty").step=coin?"any":"1";
    el("localQty").min=coin?"0.00000001":"1";
    el("localQty").value="";
    mode.value="paper";
    desk.classList.remove("live");
    if(coin){refresh();return;}
    code.value="";
    code.placeholder="실제 종목코드 8자리";
    if(code.value)refresh();
    else{invalidate();info.textContent="거래할 만기 종목의 코드를 입력한 뒤 조회하세요.";}
  };
  mode.onchange=()=>{
    desk.classList.toggle("live",mode.value==="live");
    refresh();
  };
  code.oninput=()=>{invalidate();info.textContent="다시 조회하세요";};
  el("localRefresh").onclick=()=>refresh();
  function syncLocal(){
    const valid=ready&&["localPrice","localQty"].every(id=>el(id).valueAsNumber>0&&el(id).validity.valid);
    for(const button of el("localOrder").querySelectorAll("button"))button.disabled=!valid;
    return valid;
  }
  el("localOrder").oninput=syncLocal;
  syncLocal();
  el("localOrder").onsubmit=e=>{
    e.preventDefault();
    if(!syncLocal()){info.textContent="주문 잠금 · 상태를 다시 조회하세요";return;}
    const side=e.submitter.value,qty=el("localQty").valueAsNumber,price=el("localPrice").valueAsNumber;
    write("order",{...context(),side,qty,price},e.submitter.textContent+" "+qty+" × "+price);
  };
  el("localKill").onclick=()=>write("kill-switch",{},"정지");
})();

// Display only. Scheduled FOMC statement times at 14:00 New York time.
// https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm
(()=>{
  const events=[
    "2026-01-28","2026-03-18","2026-04-29","2026-06-17",
    "2026-07-29","2026-09-16","2026-10-28","2026-12-09",
    "2027-01-27","2027-03-17","2027-04-28","2027-06-09",
    "2027-07-28","2027-09-15","2027-11-03","2027-12-15"
  ].map(date=>{
    const utc=Date.parse(date+"T14:00:00Z");
    const hour=Number(new Intl.DateTimeFormat("en-US",{timeZone:"America/New_York",hour:"numeric",hourCycle:"h23"}).format(utc));
    return utc+(14-hour)*3600000;
  });
  const fmt=new Intl.DateTimeFormat("ko-KR",{timeZone:"Asia/Seoul",month:"long",day:"numeric",weekday:"short",hour:"2-digit",minute:"2-digit"});
  const pad=n=>String(n).padStart(2,"0");
  const day=86400000;
  let lastWeek,lastNext;
  function tickCalendar(){
    const now=Date.now(),kst=new Date(now+9*3600000);
    const monday=Math.floor(kst.getTime()/day)*day-((kst.getUTCDay()+6)%7)*day-9*3600000;
    const next=events.find(t=>t>now);
    if(lastWeek!==monday||lastNext!==next){
      const week=events.filter(t=>monday<=t&&t<monday+7*day);
      el("eventList").textContent=week.map(t=>fmt.format(t)+" · 미국 기준금리 발표").join(" / ")||"이번 주 등록된 발표가 없습니다.";
      el("nextEvent").textContent=next?"다음 발표 · "+fmt.format(next):"등록 일정 종료 · 공식 일정을 확인하세요.";
      lastWeek=monday;
      lastNext=next;
    }
    const left=Math.ceil((next-now)/1000);
    el("calendarBadge").textContent=next?
      "미 FOMC D-"+pad(Math.floor(left/86400))+":"+pad(Math.floor(left/3600)%24)+":"+pad(Math.floor(left/60)%60)
      :"지표 일정 확인";
  }
  tickCalendar();
  setInterval(tickCalendar,1000);
})();

el("offReasonCancel").onclick=()=>{pendingOff=null;el("offReasonBox").close();};
el("offReasonSave").onclick=()=>{
  if(!pendingOff)return;
  const reason=el("offReason").value;
  const all=loadOffReasons();all[pendingOff.id]=reason;
  try{localStorage.setItem(offReasonKey,JSON.stringify(all));}catch{}
  book.running=book.running.filter(id=>id!==pendingOff.id);
  const name=pendingOff.name;pendingOff=null;
  el("offReasonBox").close();
  commit(name+" 꺼짐 · 이유: "+reason);
};
