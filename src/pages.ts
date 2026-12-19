// The three pages: home (with the judge demo), family setup, and the private dashboard.
// Server sends a static shell; the browser talks to the JSON API. No framework, no tracking.

import type { Env } from "./env";

const LAMP = `<svg class="lamp" viewBox="0 0 64 64" aria-hidden="true"><defs><radialGradient id="g" cx="50%" cy="55%" r="50%"><stop offset="0" stop-color="#FFD27A" stop-opacity=".95"/><stop offset="1" stop-color="#FFD27A" stop-opacity="0"/></radialGradient></defs><circle cx="32" cy="36" r="30" fill="url(#g)"/><path d="M24 14h16l4 8H20z" fill="#2B3A55"/><rect x="23" y="22" width="18" height="20" rx="3" fill="#FFE2A3" stroke="#2B3A55" stroke-width="3"/><path d="M32 26c3 4 3 7 0 10-3-3-3-6 0-10z" fill="#F29E38"/><rect x="26" y="42" width="12" height="4" rx="1" fill="#2B3A55"/><rect x="31" y="6" width="2" height="8" fill="#2B3A55"/></svg>`;

const CSS = `
:root{--paper:#FBF6EC;--card:#FFFFFF;--ink:#2A2118;--ink2:#5B5043;--ink3:#8A7E6E;--rule:#EADFCB;--amber:#F29E38;--amber2:#FFD27A;--dusk:#22314D;--dusk2:#33466B;--ok:#2F7D4F;--okbg:#E5F3E9;--warn:#A8650A;--warnbg:#FCEFD6;--bad:#B3261E;--badbg:#FBE3E0;--mute:#EFE8DA;
--serif:"Fraunces",Georgia,serif;--sans:Inter,-apple-system,"Segoe UI",Roboto,sans-serif}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--paper);color:var(--ink);font:17px/1.55 var(--sans);-webkit-font-smoothing:antialiased}
a{color:var(--dusk2)}
.wrap{max-width:1120px;margin:0 auto;padding:0 22px}
header.top{display:flex;align-items:center;justify-content:space-between;padding:18px 0}
.brand{display:flex;align-items:center;gap:10px;font:600 22px var(--serif);color:var(--dusk);text-decoration:none}
.brand .lamp{width:40px;height:40px}
.top nav a{margin-left:18px;color:var(--ink2);text-decoration:none;font-size:15px}
.hero{display:grid;grid-template-columns:1.05fr 1fr;gap:44px;align-items:start;padding:26px 0 56px}
@media(max-width:900px){.hero{grid-template-columns:1fr;gap:28px}}
.kick{color:var(--warn);font-weight:600;font-size:15px;letter-spacing:.01em}
h1{font:500 clamp(38px,5vw,58px)/1.04 var(--serif);margin:10px 0 18px;color:var(--dusk);letter-spacing:-.01em}
h1 em{font-style:normal;background:linear-gradient(transparent 62%,var(--amber2) 62%)}
h2{font:500 32px/1.15 var(--serif);color:var(--dusk);margin:0 0 14px}
h3{font:600 19px/1.3 var(--sans);margin:0 0 6px}
.lede{font-size:19px;color:var(--ink2);max-width:540px}
.line{display:inline-flex;align-items:center;gap:12px;margin-top:22px;padding:12px 18px;border-radius:14px;background:var(--dusk);color:#fff}
.line b{font:600 22px var(--serif);color:var(--amber2);letter-spacing:.01em}
.line a{color:inherit;text-decoration:none}
.card{background:var(--card);border-radius:22px;padding:26px;box-shadow:0 1px 0 var(--rule),0 18px 50px -24px rgba(34,49,77,.35)}
.card.glow{background:radial-gradient(600px 220px at 100% 0,rgba(255,210,122,.28),transparent 70%),var(--card)}
label{display:block;font-weight:600;font-size:15px;margin:14px 0 6px}
.help{font-weight:400;color:var(--ink3);font-size:13.5px}
input[type=text],input[type=tel],input[type=time],select{width:100%;padding:12px 14px;border:1.5px solid var(--rule);border-radius:12px;font:inherit;background:#fff;color:var(--ink)}
input:focus,select:focus{outline:3px solid rgba(242,158,56,.35);border-color:var(--amber)}
.row2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{position:relative}
.chip input{position:absolute;opacity:0;inset:0}
.chip span{display:inline-block;padding:8px 14px;border-radius:999px;border:1.5px solid var(--rule);font-size:15px;cursor:pointer;user-select:none}
.chip input:checked+span{background:var(--dusk);border-color:var(--dusk);color:#fff}
.chip input:focus-visible+span{outline:3px solid rgba(242,158,56,.5)}
.check{display:flex;gap:10px;align-items:flex-start;font-weight:400;font-size:15px;margin:12px 0 0}
.check input{width:20px;height:20px;margin-top:2px;accent-color:var(--dusk)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:10px;border:0;border-radius:14px;padding:15px 22px;font:600 18px var(--sans);cursor:pointer;background:var(--amber);color:#2A1A05;box-shadow:0 8px 24px -10px rgba(242,158,56,.9)}
.btn:hover{filter:brightness(1.04)}.btn[disabled]{opacity:.55;cursor:not-allowed;box-shadow:none}
.btn.wide{width:100%;margin-top:18px}
.btn.ghost{background:transparent;border:1.5px solid var(--rule);box-shadow:none;color:var(--ink);font-size:15px;padding:10px 14px}
.btn.danger{color:var(--bad)}
.err{color:var(--bad);font-size:15px;margin-top:10px;min-height:1em}
.note{background:var(--warnbg);color:#6B4300;border-radius:12px;padding:12px 14px;font-size:15px;margin-bottom:6px}
.small{font-size:14px;color:var(--ink3)}
.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
.live{display:flex;flex-direction:column;gap:14px}
.status{display:flex;align-items:center;gap:12px;font:600 20px var(--serif);color:var(--dusk)}
.dot{width:14px;height:14px;border-radius:50%;background:var(--amber);box-shadow:0 0 0 0 rgba(242,158,56,.7);animation:pulse 1.6s infinite}
.dot.done{background:var(--ok);animation:none}.dot.bad{background:var(--bad);animation:none}
@keyframes pulse{70%{box-shadow:0 0 0 14px rgba(242,158,56,0)}100%{box-shadow:0 0 0 0 rgba(242,158,56,0)}}
@media(prefers-reduced-motion:reduce){.dot{animation:none}}
.ticks{display:flex;flex-wrap:wrap;gap:8px}
.tick{padding:7px 12px;border-radius:999px;background:var(--mute);color:var(--ink2);font-size:15px}
.tick.on{background:var(--okbg);color:var(--ok);font-weight:600}
.tick.on::before{content:"\\2713  "}
.banner{border-radius:14px;padding:14px 16px;background:var(--badbg);color:var(--bad);font-weight:600}
.sum{border-top:1px solid var(--rule);padding-top:16px}
.sum h3{font:500 22px/1.25 var(--serif);color:var(--dusk);margin:0 0 10px}
.items{display:grid;grid-template-columns:auto auto 1fr;gap:8px 12px;align-items:baseline;font-size:15.5px}
.pill{display:inline-block;padding:2px 10px;border-radius:999px;font-size:13px;font-weight:600;white-space:nowrap}
.p-ok{background:var(--okbg);color:var(--ok)}.p-concern{background:var(--warnbg);color:var(--warn)}.p-not_discussed{background:var(--mute);color:var(--ink3)}.p-urgent{background:var(--badbg);color:var(--bad)}
blockquote{margin:12px 0 0;padding:10px 14px;background:var(--paper);border-radius:12px;font:italic 17px/1.45 var(--serif);color:var(--ink2)}
.msg{margin-top:12px;padding:12px 14px;border-radius:12px;background:#EEF2F9;color:var(--dusk)}
.flags{margin:12px 0 0;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px}
.meta{font-size:14px;color:var(--ink3);margin-bottom:8px}
section.band{padding:56px 0;border-top:1px solid var(--rule)}
.steps{display:grid;grid-template-columns:repeat(3,1fr);gap:18px}
@media(max-width:800px){.steps{grid-template-columns:1fr}}
.step{background:var(--card);border-radius:18px;padding:22px}
.step .n{width:34px;height:34px;border-radius:50%;background:var(--dusk);color:var(--amber2);display:grid;place-items:center;font:600 17px var(--serif);margin-bottom:10px}
.safe{display:grid;grid-template-columns:repeat(2,1fr);gap:14px}
@media(max-width:800px){.safe{grid-template-columns:1fr}}
.safe div{background:var(--card);border-radius:16px;padding:18px}
footer{padding:36px 0 60px;color:var(--ink3);font-size:14px;border-top:1px solid var(--rule)}
.callrow{background:var(--card);border-radius:18px;padding:20px;margin-top:14px}
.callrow.urgent{box-shadow:0 0 0 2px var(--badbg)}
.sample{margin-top:30px;max-width:540px;padding:22px}
.sample .sum{border-top:0;padding-top:0}
.toolbar{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
`;

function layout(title: string, body: string, script: string, env: Env): string {
  const phone = env.PHONE_NUMBER ?? "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><meta name="description" content="Porchlight: a warm daily check-in phone call for older parents who live alone.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,500;9..144,600&family=Inter:wght@400;600&display=swap">
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(LAMP.replace(' class="lamp"', ' xmlns="http://www.w3.org/2000/svg"'))}">
<style>${CSS}</style></head><body><div class="wrap">
<header class="top"><a class="brand" href="/">${LAMP}Porchlight</a><nav><a href="/#try">Try it</a><a href="/setup">Set up a daily call</a><a href="https://github.com/lcbasu/porchlight">Code</a></nav></header>
${body}
<footer>Porchlight is an open-source entry to the Twilio Voice AI Hackathon, built on Twilio Conversation Relay and Cloudflare Workers. June is an automated voice and never gives medical advice. Phone numbers are stored encrypted; demo data is deleted after 24 hours.${phone ? ` The line: ${phone}.` : ""} <a href="https://github.com/lcbasu/porchlight">github.com/lcbasu/porchlight</a> (MIT)</footer>
</div><script>${COMMON_JS}</script><script>${script}</script></body></html>`;
}

const CHECKLIST_FIELDS = `
<label>What should June ask about?</label>
<div class="chips" id="checklist">
  <label class="chip"><input type="checkbox" value="meals" checked><span>Meals</span></label>
  <label class="chip"><input type="checkbox" value="medicines" checked><span>Medicines</span></label>
  <label class="chip"><input type="checkbox" value="sleep" checked><span>Sleep</span></label>
  <label class="chip"><input type="checkbox" value="mood" checked><span>Mood</span></label>
  <label class="chip"><input type="checkbox" value="plans" checked><span>Plans for the day</span></label>
</div>`;

export function homePage(env: Env): string {
  const phone = env.PHONE_NUMBER;
  const body = `
<section class="hero">
  <div>
    <div class="kick">A daily phone call for parents who live alone</div>
    <h1>Someone kind <em>checks in</em>, every single day.</h1>
    <p class="lede">June rings your mum or dad at the time you choose and has an unhurried three-minute chat about meals, medicines, sleep and mood. She remembers yesterday, notices when something's wrong, and tells you how they really are. No app, no screen: just their own phone.</p>
    ${phone ? `<div class="line"><span>Parents can ring June any time</span><a href="tel:${phone.replace(/\s/g, "")}"><b>${phone}</b></a></div>` : ""}
    <div class="card sample" aria-label="Sample summary">
      <div class="meta">What Priya sees after the call · sample</div>
      <div id="sample"></div>
    </div>
  </div>
  <div class="card glow" id="try">
    <h2>Get a check-in call now</h2>
    <p class="small" style="margin-top:-6px">Enter your own number and a made-up parent. June calls you in seconds. You play the parent.</p>
    <div id="offline" class="note" hidden></div>
    <form id="demo" novalidate>
      <label for="phone">Your phone number <span class="help">with country code: US, Canada, UK, India, most of Europe</span></label>
      <input id="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="+1 415 555 0123" required>
      <div class="row2">
        <div><label for="parentName">Pretend parent</label><input id="parentName" type="text" value="Margaret" maxlength="30"></div>
        <div><label for="familyName">Your name</label><input id="familyName" type="text" value="Priya" maxlength="30"></div>
      </div>
      ${CHECKLIST_FIELDS}
      <label for="enjoys">Things they enjoy <span class="help">June chats about these</span></label>
      <input id="enjoys" type="text" value="her roses, the cricket" maxlength="160">
      <label for="level">How June speaks</label>
      <select id="level"><option value="everyday">Everyday, like a kind neighbour</option><option value="simple">Simple words, short sentences</option></select>
      <label for="lang">June speaks <span class="help">the family summary is always in English</span></label>
      <select id="lang"><option value="en">English</option><option value="hi">Hindi (हिन्दी)</option><option value="es">Spanish (Español)</option></select>
      <label for="familyPhone">A second phone for "your" side <span class="help">optional: on a red flag June offers to ring it and patch you in</span></label>
      <input id="familyPhone" type="tel" inputmode="tel" placeholder="+1 415 555 0199">
      <label class="check"><input type="checkbox" id="pretendHistory" checked> Pretend June has called before (shows memory)</label>
      <div id="historyBox">
        <label for="opener">June opens with <span class="help">a follow-up from "yesterday"</span></label>
        <input id="opener" type="text" value="Did your knee feel better after the walk to the market?" maxlength="140">
        <label class="check"><input type="checkbox" id="missedMeds"> They missed their medicines the last two days (forget them again today to see the alert)</label>
      </div>
      <div class="hp" aria-hidden="true"><label>Website<input id="website" type="text" tabindex="-1" autocomplete="off"></label></div>
      <label class="check"><input type="checkbox" id="consent"> These numbers are mine (or I have permission) and I agree to automated calls to them.</label>
      <button class="btn wide" id="go" type="submit">Call me now</button>
      <div class="err" id="err" role="alert"></div>
      <p class="small">One call, at most 4 minutes. Try: talk over June, say you forgot your tablets, mention a fall (with a second phone, say yes when she offers to ring "you"), or ask her to stop calling.</p>
    </form>
    <div id="livebox" hidden></div>
  </div>
</section>

<section class="band">
  <h2>How a check-in goes</h2>
  <div class="steps">
    <div class="step"><div class="n">1</div><h3>June calls at the usual time</h3><p>She greets them by name and opens with something from last time: "Did the knee feel better after the walk?"</p></div>
    <div class="step"><div class="n">2</div><h3>A real chat, not a survey</h3><p>Meals, medicines, sleep, mood and plans come up naturally, between talk of roses and cricket. Interrupt her any time; she stops and listens.</p></div>
    <div class="step"><div class="n">3</div><h3>You get the gist</h3><p>A short summary on your private page: each item OK, a concern, or not discussed, plus mood, their own words, and any flag.</p></div>
  </div>
</section>

<section class="band">
  <h2>Kind, and careful</h2>
  <div class="safe">
    <div><h3>Red flags, straight away</h3><p>A fall, chest pain, trouble breathing or confusion: June tells them to call 911 (or 999, or 112) right then, and the summary is marked urgent while the call is still going.</p></div>
    <div><h3>Patterns, not just moments</h3><p>Missed medicines three days running, or two unanswered calls in a row, raise an alert that no single call would.</p></div>
    <div><h3>Never medical advice</h3><p>June doesn't give doses or diagnoses. Medical questions go to their doctor or pharmacist, and to you.</p></div>
    <div><h3>Honest and in control</h3><p>June says she's an automated voice. "Stop calling me" ends the daily calls. Numbers are stored encrypted.</p></div>
  </div>
</section>`;
  return layout("Porchlight: a daily check-in call for parents who live alone", body, HOME_JS, env);
}

export function setupPage(env: Env): string {
  const body = `
<section class="hero">
  <div>
    <div class="kick">Set up a daily check-in</div>
    <h1>A call from June, <em>every day</em> at the same time.</h1>
    <p class="lede">Tell June who to call and what matters. You'll get a private page with every call's summary. Your parent can say "stop calling me" at any time.</p>
    <p class="small">During the hackathon pilot, Porchlight runs a small number of daily check-ins.</p>
  </div>
  <div class="card glow">
    <form id="setup" novalidate>
      <label for="phone">Parent's phone number <span class="help">with country code</span></label>
      <input id="phone" type="tel" inputmode="tel" placeholder="+44 7700 900123" required>
      <div class="row2">
        <div><label for="parentName">Parent's first name</label><input id="parentName" type="text" maxlength="30"></div>
        <div><label for="familyName">Your first name</label><input id="familyName" type="text" maxlength="30"></div>
      </div>
      <div class="row2">
        <div><label for="callTime">Daily call at</label><input id="callTime" type="time" value="10:00"></div>
        <div><label for="tz">Their time zone</label><input id="tz" type="text" maxlength="60"></div>
      </div>
      ${CHECKLIST_FIELDS}
      <label for="enjoys">Things they enjoy</label><input id="enjoys" type="text" placeholder="gardening, the cricket, her grandchildren" maxlength="160">
      <label for="notes">A note for June <span class="help">optional</span></label><input id="notes" type="text" placeholder="Evening tablets are at 8pm. Hard of hearing on the left." maxlength="200">
      <label for="level">How June speaks</label>
      <select id="level"><option value="everyday">Everyday, like a kind neighbour</option><option value="simple">Simple words, short sentences</option></select>
      <label for="lang">June speaks <span class="help">the family summary is always in English</span></label>
      <select id="lang"><option value="en">English</option><option value="hi">Hindi (हिन्दी)</option><option value="es">Spanish (Español)</option></select>
      <label for="familyPhone">Your phone, for emergencies <span class="help">optional: on a red flag June offers to ring you and connect you to the call</span></label>
      <input id="familyPhone" type="tel" inputmode="tel" placeholder="+44 7700 900456">
      <div class="hp" aria-hidden="true"><label>Website<input id="website" type="text" tabindex="-1" autocomplete="off"></label></div>
      <label class="check"><input type="checkbox" id="consent"> My parent knows about these calls and is happy to get them.</label>
      <button class="btn wide" id="go" type="submit">Start daily check-ins</button>
      <div class="err" id="err" role="alert"></div>
    </form>
    <div id="done" hidden></div>
  </div>
</section>`;
  return layout("Set up a daily check-in · Porchlight", body, SETUP_JS, env);
}

export function dashboardPage(env: Env): string {
  const body = `<section style="padding:18px 0 56px"><div id="dash"><p class="small">Loading…</p></div></section>`;
  return layout("Your check-ins · Porchlight", body, DASH_JS, env);
}

// ---------------------------------------------------------------- browser code

const COMMON_JS = `
const LABEL={meals:"Meals",medicines:"Medicines",sleep:"Sleep",mood:"Mood",plans:"Plans"};
const STATUS={ok:"OK",concern:"Concern",not_discussed:"Not discussed"};
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const $=id=>document.getElementById(id);
async function api(path,opts={}){const r=await fetch(path,{...opts,headers:{"content-type":"application/json",...(opts.headers||{})}});let j={};try{j=await r.json()}catch{}return {status:r.status,...j}}
let pow=null;
async function solve(){
  const {challenge}=await api("/api/challenge");if(!challenge)return null;
  const bits=Number(challenge.split(".")[2]);const enc=new TextEncoder();
  for(let i=0;;i++){
    const d=new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(challenge+":"+i)));
    let z=0;for(const b of d){if(b===0){z+=8;continue}z+=Math.clz32(b)-24;break}
    if(z>=bits)return {challenge,solution:String(i)};
    if(i%2000===0)await new Promise(r=>setTimeout(r,0));
  }
}
function startPow(){pow=solve().catch(()=>null)}
function picked(){return [...document.querySelectorAll("#checklist input:checked")].map(i=>i.value)}
const STEP={queued:"Calling you…",initiated:"Calling you…",ringing:"Your phone is ringing…","in-progress":"On the call with June","completed":"Call finished","no-answer":"No answer",busy:"Line busy",failed:"The call couldn't connect",canceled:"Call cancelled"};
function fmtTime(ms){return new Date(ms).toLocaleString([], {weekday:"short",hour:"numeric",minute:"2-digit"})}
function summaryHtml(s,checklist){
  if(!s)return "";
  const items=(checklist||Object.keys(s.items||{})).filter(k=>s.items&&s.items[k]).map(k=>{const it=s.items[k];return '<b>'+esc(LABEL[k]||k)+'</b><span class="pill p-'+esc(it.status)+'">'+esc(STATUS[it.status]||it.status)+'</span><span>'+esc(it.note)+'</span>'}).join("");
  const flags=(s.flags||[]).map(f=>'<li><span class="pill '+(f.urgent?"p-urgent":"p-concern")+'">'+(f.urgent?"Urgent":"Flag")+'</span> '+esc(f.detail)+'</li>').join("");
  const mood=s.mood&&s.mood.label&&s.mood.label!=="unclear"?'<p class="meta">Mood: <b>'+esc(s.mood.label)+'</b>'+(s.mood.note?" · "+esc(s.mood.note):"")+'</p>':"";
  return '<div class="sum">'+(s.urgent?'<div class="banner">Urgent: please check on them today.</div>':"")+'<h3>'+esc(s.headline)+(s.partial?' <span class="pill p-not_discussed">writing…</span>':"")+'</h3>'+mood+(items?'<div class="items">'+items+'</div>':"")+(flags?'<ul class="flags">'+flags+'</ul>':"")+(s.quotes||[]).map(q=>'<blockquote>"'+esc(q)+'"</blockquote>').join("")+(s.message?'<div class="msg"><b>Message for you:</b> '+esc(s.message)+'</div>':"")+(s.opener?'<p class="small">Next time June will ask: '+esc(s.opener)+'</p>':"")+'</div>';
}
function liveHtml(call,checklist,started){
  const st=call?call.status:"queued";const final=["completed","no-answer","busy","failed","canceled"].includes(st);
  const live=(call&&call.live)||{covered:[],flags:[]};
  const secs=call&&call.seconds!=null?call.seconds:started?Math.max(0,Math.round((Date.now()-started)/1000)):0;
  const clock=st==="in-progress"&&started?' · '+Math.floor(secs/60)+':'+String(secs%60).padStart(2,"0"):"";
  const ticks=(checklist||[]).map(k=>'<span class="tick'+(live.covered.includes(k)?" on":"")+'">'+esc(LABEL[k]||k)+'</span>').join("");
  const urgent=(live.flags||[]).filter(f=>f.urgent).map(f=>'<div class="banner">Red flag: '+esc(f.detail)+'. Marked urgent for the family.</div>').join("");
  const dot=final?(st==="completed"?"done":"bad"):"";
  const waiting=final&&st==="completed"&&(!call.summary||call.summary.partial)?'<p class="small">Writing the summary for the family…</p>':"";
  return '<div class="live"><div class="status"><span class="dot '+dot+'"></span>'+esc(STEP[st]||st)+esc(clock)+'</div>'+(final?"":'<div class="ticks">'+ticks+'</div>')+urgent+waiting+(call&&call.summary?summaryHtml(call.summary,checklist):"")+'</div>';
}
`;

const HOME_JS = `
startPow();
$("sample").innerHTML=summaryHtml({headline:"Margaret's in good spirits, but slept badly",items:{meals:{status:"ok",note:"Toast and tea for breakfast"},medicines:{status:"ok",note:"Took her tablets with breakfast"},sleep:{status:"concern",note:"Kept waking in the night"},mood:{status:"ok",note:"A bit tired, cheerful"}},mood:{label:"okay",note:"Tired but chatty"},quotes:["I might do a bit of work on my roses this afternoon."],flags:[],message:null,opener:"How did the roses look after your work on them?"},["meals","medicines","sleep","mood"]);
api("/api/status").then(s=>{if(!s.outbound){const o=$("offline");o.textContent=s.message||"Outbound calls are switched off right now.";o.hidden=false;$("go").disabled=true}});
$("pretendHistory").addEventListener("change",e=>{$("historyBox").hidden=!e.target.checked});
let started=0,inProgressAt=0;
$("demo").addEventListener("submit",async e=>{
  e.preventDefault();const err=$("err");err.textContent="";
  if(!$("consent").checked){err.textContent="Please tick the box to confirm the number is yours.";return}
  const go=$("go");go.disabled=true;go.textContent="Getting ready…";
  const p=await pow;if(!p){err.textContent="The bot check didn't load. Reload the page.";go.disabled=false;go.textContent="Call me now";return}
  const body={phone:$("phone").value,parentName:$("parentName").value,familyName:$("familyName").value,checklist:picked(),enjoys:$("enjoys").value,level:$("level").value,lang:$("lang").value,familyPhone:$("familyPhone").value,pretendHistory:$("pretendHistory").checked,opener:$("pretendHistory").checked?$("opener").value:"",missedMeds:$("missedMeds").checked,consent:true,website:$("website").value,...p};
  const r=await api("/api/demo",{method:"POST",body:JSON.stringify(body)});
  if(!r.ok){err.textContent=r.error||"Something went wrong.";go.disabled=false;go.textContent="Call me now";startPow();return}
  started=Date.now();const checklist=picked();
  $("demo").hidden=true;const box=$("livebox");box.hidden=false;
  const link=location.origin+"/d/"+r.dash;
  const render=(call)=>{box.innerHTML=liveHtml(call,checklist,inProgressAt)+'<p class="small" style="margin-top:16px">Your private family page for this demo: <a href="'+esc(link)+'">'+esc(link)+'</a> (deleted after 24 hours)</p>'};
  render(null);
  const tick=async()=>{const d=await api("/api/d/"+r.dash);const call=(d.calls||[]).find(c=>c.id===r.callId);
    if(call&&call.status==="in-progress"&&!inProgressAt)inProgressAt=Date.now();
    render(call);const final=call&&["completed","no-answer","busy","failed","canceled"].includes(call.status);
    if(final&&call.summary&&!call.summary.partial)return;if(Date.now()-started>8*60*1000)return;setTimeout(tick,1500)};
  setTimeout(tick,800);
});
`;

const SETUP_JS = `
startPow();
try{$("tz").value=Intl.DateTimeFormat().resolvedOptions().timeZone||""}catch{}
$("setup").addEventListener("submit",async e=>{
  e.preventDefault();const err=$("err");err.textContent="";
  if(!$("consent").checked){err.textContent="Please confirm your parent is happy to get these calls.";return}
  const go=$("go");go.disabled=true;
  const p=await pow;if(!p){err.textContent="The bot check didn't load. Reload the page.";go.disabled=false;return}
  const body={phone:$("phone").value,parentName:$("parentName").value,familyName:$("familyName").value,checklist:picked(),enjoys:$("enjoys").value,notes:$("notes").value,level:$("level").value,lang:$("lang").value,familyPhone:$("familyPhone").value,callTime:$("callTime").value,tz:$("tz").value,consent:true,website:$("website").value,...p};
  const r=await api("/api/checkins",{method:"POST",body:JSON.stringify(body)});
  if(!r.ok){err.textContent=r.error||"Something went wrong.";go.disabled=false;startPow();return}
  const link=location.origin+"/d/"+r.dash;$("setup").hidden=true;const d=$("done");d.hidden=false;
  d.innerHTML='<h2>All set</h2><p>June will ring every day at '+esc($("callTime").value)+' ('+esc($("tz").value)+').</p><p><b>Bookmark your private page.</b> It is the only way back in:</p><p><a href="'+esc(link)+'">'+esc(link)+'</a></p>';
});
`;

const DASH_JS = `
const token=location.pathname.split("/")[2]||"";let timer=null,inProgressAt=0;
async function load(){
  const d=await api("/api/d/"+token);const el=$("dash");
  if(!d.ok){el.innerHTML='<div class="card"><h2>Not found</h2><p>'+esc(d.error||"")+'</p></div>';return}
  const c=d.checkin;const calls=d.calls||[];
  const active=calls.find(x=>["queued","initiated","ringing","in-progress"].includes(x.status)||(x.status==="completed"&&x.summary&&x.summary.partial));
  if(active&&active.status==="in-progress"&&!inProgressAt)inProgressAt=Date.now();
  const recentUrgent=calls.filter(x=>!x.sample).slice(0,3).some(x=>x.urgent);
  const when=c.kind==="demo"?"Demo check-in · deleted "+fmtTime(c.expiresAt):c.callTime?("Daily at "+esc(c.callTime)+" ("+esc(c.tz)+")"+(c.active?"":" · paused")):"";
  el.innerHTML='<div class="card glow"><div class="kick">'+when+'</div><h1 style="font-size:42px;margin:6px 0 4px">'+esc(c.parentName)+'</h1><p class="small">Set up by '+esc(c.familyName)+' · phone ending '+esc(c.phoneHint)+' · asks about '+c.checklist.map(k=>esc(LABEL[k]||k)).join(", ")+'</p>'+(recentUrgent?'<div class="banner" style="margin:12px 0">A recent call was marked urgent. Please check on '+esc(c.parentName)+' today.</div>':"")+'<div class="toolbar" style="margin-top:14px"><button class="btn" id="callnow"'+(d.outbound&&c.active?"":" disabled")+'>Call '+esc(c.parentName)+' now</button>'+(c.kind==="family"?'<button class="btn ghost" id="pause">'+(c.active?"Pause daily calls":"Resume daily calls")+'</button>':"")+'<button class="btn ghost danger" id="del">Delete everything</button></div><div class="err" id="err" role="alert"></div>'+(c.memory&&c.memory.length?'<p class="small">June remembers: '+c.memory.map(esc).join("; ")+'</p>':"")+'</div>'+
    (active?'<div class="callrow">'+liveHtml(active,c.checklist,inProgressAt)+'</div>':"")+
    calls.filter(x=>x!==active).map(x=>'<div class="callrow'+(x.urgent?" urgent":"")+'"><div class="meta">'+(x.direction==="inbound"?"They rang June":"June rang")+' · '+fmtTime(x.createdAt)+(x.seconds?" · "+Math.round(x.seconds/60*10)/10+" min":"")+(x.sample?' · <span class="pill p-not_discussed">sample</span>':"")+'</div>'+(x.summary?summaryHtml(x.summary,c.checklist):'<p>'+esc(STEP[x.status]||x.status)+'</p>')+'</div>').join("")+
    (calls.length?"":'<div class="callrow"><p>No calls yet.</p></div>');
  const btn=$("callnow");if(btn)btn.onclick=async()=>{btn.disabled=true;const r=await api("/api/d/"+token+"/call",{method:"POST"});if(!r.ok){$("err").textContent=r.error;btn.disabled=false}else{inProgressAt=0;load()}};
  const pz=$("pause");if(pz)pz.onclick=async()=>{await api("/api/d/"+token+"/"+(c.active?"pause":"resume"),{method:"POST"});load()};
  $("del").onclick=async()=>{if(!confirm("Delete this check-in and every call summary? This can't be undone."))return;await api("/api/d/"+token,{method:"DELETE"});el.innerHTML='<div class="card"><h2>Deleted</h2><p>Everything for this check-in is gone.</p></div>'};
  clearTimeout(timer);timer=setTimeout(load,active?1500:15000);
}
load();
`;
