"use strict";
const $=id=>document.getElementById(id);
const n=x=>x.toLocaleString("en-US",{maximumFractionDigits:2});
const usd=x=>"$"+n(x);
const hours=x=>n(x)+(x===1?" hour":" hours");
const ceiling=x=>Math.ceil(x-1e-9);
const cases={
discount:{
 label:"The cost of a discount",
 title:"Can we afford a discount?",
 intro:"Use a group of comparable deals. Keep delivery cost fixed per sale. Change the discount to see how many extra wins would cover it.",
 fields:[["Full price per deal ($)",30000],["Direct cost per deal ($)",18000],["Discount (%)",10,0,100,0.1],["Wins at full price",8,1]],
 calc:([p,c,d,w])=>{
 const before=p-c, after=p*(100-d)/100-c;
 if(before<=0)return ["Stop","The original price does not cover delivery with a positive margin.","Full price "+usd(p)+" less "+usd(c)+" direct cost leaves "+usd(before)+" per sale.","Check unit costs before considering a discount.","Finance should validate the cost base first. Revisit only after the full price shows a positive contribution."];
 const more=after>0?ceiling(before*w/after)-w:null;
 return [more===null?"No break-even":n(more)+" extra "+(more===1?"win":"wins"),more===null?"Each discounted sale contributes zero or less. Volume cannot cover the gap.":"To match "+usd(before*w)+" from "+w+" full-price wins at the proposed "+n(d)+"% discount.",
 "At "+usd(p)+" with "+usd(c)+" in delivery costs, each win contributes "+usd(before)+". At "+usd(p*(100-d)/100)+" it contributes "+usd(after)+". Across "+w+" wins we give up "+usd((before-after)*w)+".",
 more===null||more>0?"Hold the price until the buyer confirms a need-by date, the consequence of delay and what changes in return for a concession.":"Keep the existing terms. There is no contribution gap at this discount.",
 "Sales and finance should compare total contribution from similar quotes at the next monthly review. Check whether the additional wins actually happened and whether delivery had room for them."]}},
coaching:{
 label:"Manager coaching time",
 title:"Who gets time to coach?",
 intro:"One manager, four weeks. Assign each rep to one group. Count the manager’s call review, meeting and notes in each session.",
 fields:[["Reps coached weekly",6],["Reps coached monthly",8],["Meeting length (minutes)",30,1,240],["Review and notes (minutes)",15,0,240],["Protected hours per week",4,0,80,0.25]],
 calc:([a,b,t,r,h])=>{
 const s=4*a+b, total=s*(t+r)/60, gap=total-h*4;
 return [gap>0?hours(gap)+" short":gap<0?hours(-gap)+" spare":"Exact fit",s+" sessions require "+hours(total)+" of manager time over the next four weeks.",
 a+" reps × 4 sessions plus "+b+" reps × 1. Each takes "+t+" minutes together plus "+r+" minutes for review and notes. The calendar has "+hours(4*h)+" protected. Rep time is separate.",
 gap>0?"Ask the VP to free "+hours(gap/4)+" more per week on average or shrink the pilot before committing to the schedule.":"Confirm calendar slots with the manager before approving the pilot. Check peak weeks separately.",
 "After four weeks, compare completed sessions by group against plan. Ask each rep for one call where they used the coached behavior. Protect the time only if the sessions happen."]}},
training:{
 label:"Workshop budget",
 title:"Can we release the team?",
 intro:"Separate the cash request from staff time. Include travel and preparation in the outside quote. Use only confirmed reimbursement.",
 fields:[["People in the cohort",12,1],["Sessions",6,1],["Hours per session",1.5,0.25,24,0.25],["Loaded hourly cost ($)",50],["Outside quote ($)",12000],["Confirmed reimbursement ($)",3000]],
 calc:([a,b,t,w,p,r])=>{
 if(r>p)return null;
 const time=a*b*t, cost=time*w, cash=p-r;
 return [usd(cash)+" net","Cash after reimbursement. Allow up to "+usd(p)+" upfront if the reimbursement arrives later.",
 a+" people × "+b+" sessions × "+n(t)+" hours = "+hours(time)+" of staff time. At "+usd(w)+"/hour that is "+usd(cost)+". Quote "+usd(p)+" less "+usd(r)+" confirmed funding. Total including staff time is "+usd(cash+cost)+", or "+usd((cash+cost)/a)+" per person.",
 "Ask the budget owner to approve the cash limit and the line managers to cover "+hours(a*t)+" per session. Confirm terms and reimbursement timing first.",
 "Before session one, pick a behavior and score two examples per person. Repeat 30 days after the last session. Compare with the baseline before approving another cohort."]}},
credits:{
 label:"Vendor credits",
 title:"Which credits could still clear?",
 intro:"Start with one batch of returns. Use disjoint amounts in the same currency. Leave disputed credits out of the available balance.",
 fields:[["Total requested ($)",85000],["Credits already posted ($)",46000],["Disputed and unresolved ($)",14000],["Expected to clear anyway ($)",10000],["Review fee and extra cost ($)",6000]],
 calc:([t,c,d,e,f])=>{
 const open=t-c-d, eligible=open-e;
 if(eligible<0)return null;
 const rate=eligible>0?Math.ceil(1000*f/eligible)/10:null;
 return [f===0?"No added fee":f>eligible?"Doesn’t cover cost":n(rate)+"% needed",usd(eligible)+" is the most we could examine for additional recovery.",
 "Of "+usd(t)+" requested, remove "+usd(c)+" already posted and "+usd(d)+" disputed. Of the "+usd(open)+" left, set aside "+usd(e)+" expected under normal processing. The review costs "+usd(f)+".",
 f>=eligible?"Pause. Even clearing the full remaining balance would leave no surplus.":"Request a sample reconciliation before spending. We need "+usd(f)+" in additional posted credits just to break even.",
 "Match return IDs to vendor acknowledgements and posted credits. Agree a cutoff with finance and compare against ordinary processing. Do not count pending or disputed balances as recovered cash."]}},
parts:{
 label:"Parts and overtime",
 title:"Will fewer searches save cash?",
 intro:"Keep staff time separate from costs that disappear. Use monthly costs for the same group of work orders. Estimated cuts are assumptions.",
 fields:[["Searches per month",160],["Minutes freed per search",12],["Avoidable overtime ($)",3200],["Avoidable rush freight ($)",2800],["Expected cost reduction (%)",40,0,100,0.1],["Monthly project cost ($)",3500]],
 calc:([a,t,o,f,r,p])=>{
 const cash=(o+f)*r/100, net=cash-p, h=a*t/60;
 return [net<0?usd(-net)+" short":usd(net)+" surplus","Monthly cash estimate after fees. Keep "+hours(h)+" of capacity separate.",
 a+" searches × "+t+" minutes = "+hours(h)+" released. A "+n(r)+"% cut to "+usd(o)+" overtime and "+usd(f)+" rush freight would save "+usd(cash)+" against "+usd(p)+" in monthly costs.",
 net<=0?"Hold the purchase. Validate which costs could actually go away before counting staff time as cash.":"Ask operations and finance for a single-area trial with a monthly spending limit of "+usd(p)+".",
 "Compare overtime paid and freight invoices for similar work orders before and after. Track search time separately. Stop if costs move elsewhere or service worsens."]}},
proof:{
 label:"Evidence for the buyer",
 title:"Before we book another demo",
 intro:"Choose one buyer action to study. Use the same definition across two comparable groups. Each deal counts once.",
 fields:[["Buyer action","Tested a real workflow"],["Won deals reviewed",8,1],["Wins with this action",6],["Stalled deals reviewed",10,1],["Stalls with this action",2],["Decision owner (role)","Operations director"]],
 calc:([action,w,wy,s,sy,role])=>{
 if(wy>w||sy>s)return null;
 const delta=(wy/w-sy/s)*100;
 return [n(Math.abs(delta))+" pt gap","Observed action — "+action+".",
 "We saw this in "+wy+" of "+w+" wins ("+n(wy/w*100)+"%) and "+sy+" of "+s+" stalled deals ("+n(sy/s*100)+"%). These examples cannot establish cause.",
 delta>0?"Ask the "+role+" whether repeating this specific test with one real example would resolve an open question. Agree on what must pass before scheduling.":"This sample gives us no reason to add this step. Ask the "+role+" which decision is still unresolved.",
 "Write the success test in the buyer’s words, confirm the reviewer and agree a date. Record a yes, a no or the missing evidence. A demo alone does not count as a buyer decision."]}},
pilot:{
 label:"A smaller pilot",
 title:"What can we safely test first?",
 intro:"Write a request your sponsor can forward as is. Include the cost of internal work and agree when to stop.",
 fields:[["Budget owner (role)","VP of Operations"],["Smallest useful test","One team, one production line, 30 days"],["Outside cost ($)",3500],["Team hours",32],["Cost per hour ($)",60],["Pass condition","Cut rework by 10% with no extra overtime"],["Decision point","End of week four"]],
 calc:([who,test,price,hour,rate,gate,date])=>[usd(price+hour*rate)+" total","Budget request for the "+who+".",
 test+". Allow "+usd(price)+" in outside spend plus "+hours(hour)+" at "+usd(rate)+" per hour ("+usd(hour*rate)+" in staff time).",
 "Approve only this pilot. Confirm a baseline before kickoff and test the following condition — "+gate+".",
 date+". The "+who+" can stop, extend the test or request a separate rollout decision. If the evidence is missing, stop."]},
quote:{
 label:"A revised quote",
 title:"Should we revise this quote?",
 intro:"Check technical and purchasing approval separately. Mark each open point before setting aside engineering time.",
 fields:[["What engineering needs","A signed tolerance spec"],["What purchasing needs","A landed price for the first 500 units"],["Technical spec confirmed?",["No","Yes"]],["Buying process confirmed?",["No","Yes"]],["Engineering hours",14],["Cost per hour ($)",95]],
 calc:([tech,buy,tc,bc,h,r])=>[usd(h*r)+" at stake",hours(h)+" of engineering work at "+usd(r)+" per hour.",
 "Engineering — "+tech+" ("+(tc==="Yes"?"confirmed":"open")+"). Purchasing — "+buy+" ("+(bc==="Yes"?"confirmed":"open")+").",
 tc==="Yes"&&bc==="Yes"?"Both checks passed. Ask the sales owner to approve the engineering time and agree who reviews the revision.":"Hold the revision until "+[tc==="No"?"engineering confirms the spec":"",bc==="No"?"purchasing confirms the process":""].filter(Boolean).join(" and ")+".",
 "Write down which buying decision the revision enables, who makes it and the review date. Reopen the estimate if the scope changes."]},
renewal:{
 label:"A renewal decision",
 title:"What did we get for the money?",
 intro:"Enter verified savings and costs for the same completed period. Leave future benefits out. The next term requires its own decision.",
 fields:[["Prior fee ($)",18000],["Internal cost ($)",4000],["Documented cash saved ($)",26000],["Evidence source","Paid overtime records versus matched shifts"],["Open commitment","Add second-shift support"],["Next proposed fee ($)",20000]],
 calc:([fee,cost,saved,source,open,next])=>[usd(Math.abs(saved-fee-cost))+(saved<fee+cost?" gap":" net"),"Prior period based on the supplied estimates.",
 "Savings of "+usd(saved)+" less "+usd(fee)+" fee and "+usd(cost)+" internal expense. Evidence to check — "+source+". This difference does not establish what the vendor caused.",
 "Before approving "+usd(next)+" for the next term, ask the vendor to address this commitment — "+open+".",
 "Finance should verify attribution, compare the cost of stopping and agree the next term’s target. Do not carry forward savings automatically."]}}
function show(){
 const key=$("scenario").value, config=cases[key];
 $("topic").textContent=config.label;$("question").textContent=config.title;$("intro").textContent=config.intro;
 const wrap=$("fields");wrap.replaceChildren();
 config.fields.forEach(([name,value,min=0,max=1000000,step=1],index)=>{
 const field=document.createElement(Array.isArray(value)?"select":"input");
 const label=document.createElement("label");label.append(name);field.id="f"+index;
 if(Array.isArray(value)){value.forEach(v=>field.add(new Option(v,v)))}
 else if(typeof value==="number"){Object.assign(field,{type:"number",min,max,step,value,required:true})}
 else{Object.assign(field,{type:"text",maxLength:90,value,required:true});label.className="long"}
 label.append(field);wrap.append(label);
 });
 $("request").href="mailto:hello@brandonhuston.com?subject="+encodeURIComponent("Free sketch — "+config.label)+"&body="+encodeURIComponent("Here is our public offer link — \nThe last question our buyer asked was — \n\nPlease leave out personal and confidential details.");
 update();
}
function update(){
 $("say").textContent="";
 const config=cases[$("scenario").value],controls=[...$("fields").querySelectorAll("input,select")];
 const values=controls.map(i=>i.type==="number"?i.valueAsNumber:i.value.trim());
 const valid=controls.every((el,i)=>el.validity.valid&&values[i]!=="");
 const data=valid&&config.calc(values);
 const out=$("output");out.replaceChildren();
 function part(tag,copy,cls=""){let node=document.createElement(tag);node.className=cls;node.textContent=copy;out.append(node)}
 $("copy").disabled=$("print").disabled=!data;
 $("status").textContent=!data?"Check inputs":config.fields.every((f,i)=>(Array.isArray(f[1])?f[1][0]:f[1])===values[i])?"Illustration":"Working draft";
 if(!data){part("p",!valid?"Complete each field using the allowed range and increments.":config===cases.training?"Reimbursement cannot exceed the outside quote.":config===cases.proof?"A count with the action cannot exceed its group total.":"The three amounts set aside cannot exceed total returns.");return}
 part("strong",data[0]);part("p",data[1]);part("p",data[2],"math");part("h3","Decision requested");part("p",data[3]);part("h3","How we’ll check");part("p",data[4]);
}
function route(){
 const key=location.hash.slice(1);
 if(Object.hasOwn(cases,key)){$("scenario").value=key;show();$("try").scrollIntoView()}
}
Object.entries(cases).forEach(([key,c])=>$("scenario").add(new Option(c.label,key)));
$("inputs").onsubmit=e=>e.preventDefault();
$("fields").oninput=update;$("reset").onclick=show;
$("scenario").onchange=()=>{history.replaceState(null,"","#"+$("scenario").value);show()};
$("print").onclick=()=>window.print();
$("copy").onclick=async()=>{
 const label=$("status").textContent+" • "+cases[$("scenario").value].label+"\n\n";
 try{await navigator.clipboard.writeText(label+$("output").innerText);$("say").textContent="Memo copied."}
 catch{const r=document.createRange();r.selectNodeContents($("output"));getSelection().removeAllRanges();getSelection().addRange(r);$("say").textContent="Select Copy or use Ctrl/Cmd+C."}
};
window.addEventListener("hashchange",route);
show();route();
