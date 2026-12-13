"use strict";
const el = id => document.getElementById(id);
const labels = ["Had the call","Scheduled","Closed / opt-out","Missed the call","Never booked"];
let counts = [4,2,1,1,2], mine = false, custom = false, summary = "";
const total = () => counts.reduce((a,b)=>a+b,0);
const plural = (n,word) => n+" "+word+(n===1?"":"s");
const usd = n => n.toLocaleString("en-US",{style:"currency",currency:"USD",minimumFractionDigits:0,maximumFractionDigits:2});
labels.forEach((label,i)=>{
  const row = document.createElement("div");
  row.className="stage";
  row.innerHTML='<span><i class="c'+i+'"></i>'+label+'</span><div><button aria-label="Subtract one from '+label+'">−</button><strong></strong><button aria-label="Add one to '+label+'">+</button></div>';
  row.querySelectorAll("button").forEach((button,j)=>button.onclick=()=>{
    if(j ? total()<10 : counts[i]>0){ counts[i]+=j?1:-1; mine=true; draw(); }
  });
  el("stages").append(row);
});
el("reset").onclick=()=>{counts=counts.map(()=>0);mine=true;draw()};
function draw(){
  el("mode").textContent=mine ? total()+" of 10 counted" : "Example · 10 people";
  el("reset").textContent=mine ? "Clear counts" : "Start with mine";
  const dots=counts.flatMap((n,i)=>Array(n).fill("c"+i));
  el("dots").innerHTML=Array.from({length:10},(_,i)=>'<span class="'+(dots[i]||"")+'">'+(i+1)+'</span>').join("");
  document.querySelectorAll(".stage").forEach((row,i)=>{
    row.querySelector("strong").textContent=counts[i];
    row.querySelector("button").disabled=!mine||counts[i]===0;
    row.querySelector("button:last-child").disabled=total()>=10;
  });
  const review=counts[3]+counts[4];
  const next=total()<10 ? "Count the remaining people before you draw conclusions." :
    review ? "Check for replies, permission and new bookings. Give each open file to one person on your team." :
    "No missed or unbooked calls here. Check another month before you spend money.";
  el("verdict").innerHTML="<b>"+plural(review,"file")+" to check</b><span>"+next+"</span>";
  draft();
}
const fields=["leads","keep","rate","extra"].map(el);
fields.forEach(field=>field.oninput=()=>{custom=true;math()});
el("defaults").onclick=()=>{fields.forEach(f=>f.value=f.defaultValue);custom=false;math()};
function math(){
  el("share").checked=false;
  const [n,keep,rate,extra]=fields.map(f=>f.valueAsNumber);
  el("calcMode").textContent=custom?"Your scenario":"Example numbers";
  summary="";
  if(fields.some(f=>!f.value||!f.validity.valid)){
    el("result").textContent="Check all four numbers. Use a whole count, nonnegative costs and a close rate between 0 and 100.";
  }else if(!rate||!keep||!n){
    el("result").textContent="Pass on the build for now. With zero eligible people, zero close rate or no cash left per sale, these numbers can’t cover the fee.";
  }else{
    const cost=500000+Math.round(extra*100);
    const sales=m=>Math.ceil(m*cost/Math.round(keep*100));
    const calls=m=>Math.ceil(10000*sales(m)/Math.round(rate*100));
    const share=100*calls(3)/(3*n);
    const pct=share<0.01?"less than 0.01%":"about "+share.toLocaleString("en-US",{maximumFractionDigits:2})+"%";
    const msg=share>100?"Pass. You’d need more calls than there are people.":
      share>20?"I’d test this by hand first. Even one in five coming back wouldn’t be enough.":
      "Check that your team has that many open slots. Test the follow-up before you count on the sales.";
    const one=plural(sales(1),"sale")+" · "+plural(calls(1),"held call");
    const term=usd(cost*3/100)+" over three months. "+plural(sales(3),"extra sale")+" from about "+plural(calls(3),"extra held call")+" at that close rate.";
    el("result").innerHTML='<b class="big">'+one+'</b><p>Monthly break-even target.</p><p>'+term+' That takes '+pct+' of three months of eligible people attending an extra call.</p><p><strong>'+msg+'</strong></p><p>Illustration only. No sales prediction.</p>';
    if(custom)summary="Monthly estimates (please verify)\nEligible: "+n+"\nKept per sale: "+usd(keep)+"\nClose rate: "+rate+"%\nExtra costs: "+usd(extra)+"\nMonthly target: "+one;
  }
  draft();
}
const source = new URLSearchParams(location.search).get("src");
function draft(){
  const lines=["Hi Brandon,","I’d like a private follow-up review.","I sell ___. The person taking calls is ___. We use ___ for our calendar."];
  if(mine && total()===10)lines.push("Last ten\n"+labels.map((l,i)=>l+": "+counts[i]).join("\n"));
  el("shareRow").hidden=!summary;
  if(summary && el("share").checked)lines.push(summary);
  if(!(mine && total()===10)&&!el("share").checked)lines.push("The part I’m unsure about is ___.");
  if(["partner","ten","missed","math","organic","referral","direct"].includes(source))lines.push("Source: "+source);
  el("draft").value=lines.join("\n\n");
  el("email").href="mailto:hello@brandonhuston.com?subject=Follow-up%20review&body="+encodeURIComponent(el("draft").value);
  el("copyNote").textContent="Send to hello@brandonhuston.com from your email app.";
}
el("copy").onclick=async()=>{
  try { await navigator.clipboard.writeText(el("draft").value); el("copyNote").textContent="Copied. Paste into an email to hello@brandonhuston.com."; }
  catch {el("draft").select();el("copyNote").textContent="Copy the selected text and email hello@brandonhuston.com."}
};
const cases=[
  ["R-02 · Two days ago","Check for a new booking or cancellation first. If neither happened, confirm they still want a conversation.","Looks like we missed each other. Do you want to find another time or leave it here?"],
  ["R-01 · Four days ago","Check the calendar link. Read the previous note. If it’s still appropriate, make this the last attempt.","Do you still want to pick this up? If I don’t hear back, I’ll leave it here."],
  ["R-01 · Six days ago","Open the proposal. Did you already agree on a decision date? Put that on the calendar before you write anything.","What’s still unclear in the proposal? I can answer here, or we can close it out."],
  ["Stop · Conflicting records","An opt-out appears on one copy of this file. Suppress both, flag the duplicate for review and preserve the opt-out.",""]
];
function show(i){
  document.querySelectorAll("[data-case]").forEach(b=>b.setAttribute("aria-pressed",String(+b.dataset.case===i)));
  const [name,step,note]=cases[i];
  el("case").innerHTML="<b>"+name+"</b><p>"+step+"</p><p>"+(note?"Draft for review · “"+note+"”":"No message drafted.")+"</p>";
}
document.querySelectorAll("[data-case]").forEach(b=>b.onclick=()=>show(+b.dataset.case));
el("share").onchange=draft;
show(0); draw(); math();
