const express=require("express");
const http=require("http");
const {Server}=require("socket.io");
const crypto=require("crypto");
const app=express(), server=http.createServer(app), io=new Server(server,{cors:{origin:true}});
app.use(express.static("public"));
const rooms=new Map();
const code=()=>String(crypto.randomInt(100000,1000000));
const safeName=s=>String(s||"بازیکن").trim().slice(0,18)||"بازیکن";
const roles={
 mafia:{name:"مافیا",desc:"شب‌ها با مافیا برای انتخاب هدف هماهنگ شو."},
 citizen:{name:"شهروند",desc:"با گفت‌وگو و رأی‌گیری مافیا را پیدا کن."},
 detective:{name:"کارآگاه",desc:"هر شب هویت یک نفر را بررسی کن."},
 doctor:{name:"پزشک",desc:"هر شب از یک نفر در برابر حمله محافظت کن."},
 sniper:{name:"تفنگدار",desc:"یک‌بار در بازی می‌توانی به یک نفر شلیک کنی."},
 negotiator:{name:"مذاکره‌کننده",desc:"یک‌بار در بازی می‌توانی رأی‌گیری را به تعویق بیندازی."}
};
function pub(room){return {code:room.code,host:room.host,state:room.state,scenario:room.scenario,phase:room.phase,round:room.round,players:[...room.players.values()].map(p=>({id:p.id,name:p.name,alive:p.alive,connected:p.connected,isHost:p.id===room.host,role:p.id===room.host&&room.state==="lobby"?null:undefined})),votes:room.phase==="vote"?Object.keys(room.votes).length:0,log:room.log.slice(-12)}}
function sendRoom(r){io.to(r.code).emit("room",pub(r))}
function privateState(r,p){return {role:p.role?roles[p.role]:null,roleKey:p.role||null,alive:p.alive,used:p.used||{}}}
function notice(r,text){r.log.push({text,at:Date.now()});r.log=r.log.slice(-30);io.to(r.code).emit("notice",text)}
function alive(r){return [...r.players.values()].filter(p=>p.alive)}
function winCheck(r){let a=alive(r),m=a.filter(p=>p.role==="mafia").length,c=a.length-m;if(m===0){r.state="ended";r.phase="ended";notice(r,"شهروندان پیروز شدند.");}else if(m>=c){r.state="ended";r.phase="ended";notice(r,"مافیا پیروز شد.");}if(r.state==="ended")sendRoom(r)}
function start(r,socket){if(socket.id!==r.host)return socket.emit("errorMsg","فقط میزبان می‌تواند بازی را شروع کند.");let ps=[...r.players.values()];if(ps.length<5)return socket.emit("errorMsg","برای شروع حداقل ۵ بازیکن لازم است.");let mafia=Math.max(1,Math.min(Number(r.mafiaCount)||Math.floor(ps.length/4),Math.floor((ps.length-1)/3)));let deck=Array(mafia).fill("mafia");if(ps.length>=6)deck.push("detective");if(ps.length>=7)deck.push("doctor");if(r.scenario==="advanced"&&ps.length>=9)deck.push("sniper","negotiator");while(deck.length<ps.length)deck.push("citizen");for(let i=deck.length-1;i>0;i--){let j=crypto.randomInt(i+1);[deck[i],deck[j]]=[deck[j],deck[i]]}ps.forEach((p,i)=>{p.role=deck[i];p.alive=true;p.used={sniper:false,negotiator:false}});r.state="playing";r.phase="night";r.round=1;r.votes={};r.actions={};notice(r,"بازی شروع شد. نقش‌ها به‌صورت محرمانه ارسال شدند.");for(const p of ps)io.to(p.id).emit("private",privateState(r,p));sendRoom(r)}
function resolveNight(r){let acts=r.actions,mafiaVotes=Object.entries(acts).filter(([id,a])=>r.players.get(id)?.alive&&r.players.get(id)?.role==="mafia"&&a.type==="kill").map(x=>x[1].target);let target=null;if(mafiaVotes.length){let counts={};mafiaVotes.forEach(x=>counts[x]=(counts[x]||0)+1);target=Object.entries(counts).sort((a,b)=>b[1]-a[1])[0][0]}
let save=Object.entries(acts).find(([id,a])=>r.players.get(id)?.alive&&r.players.get(id)?.role==="doctor"&&a.type==="save")?.[1].target;
if(target&&target!==save&&r.players.get(target)){r.players.get(target).alive=false;notice(r,r.players.get(target).name+" از بازی خارج شد.");}else if(target)notice(r,"امشب کسی از بازی خارج نشد.");
for(const [id,a] of Object.entries(acts)){let p=r.players.get(id);if(p?.alive&&p.role==="detective"&&a.type==="inspect"){let targetP=r.players.get(a.target);if(targetP)io.to(id).emit("privateResult",{text:targetP.name+(targetP.role==="mafia"?" عضو مافیاست.":" عضو مافیا نیست.")})}}
r.phase="day";r.votes={};r.actions={};notice(r,"روز شد؛ گفت‌وگو را آغاز کنید.");winCheck(r);sendRoom(r)}
function resolveVote(r){let counts={};for(const [voter,target] of Object.entries(r.votes)){if(r.players.get(voter)?.alive&&r.players.get(target)?.alive)counts[target]=(counts[target]||0)+1}
let sorted=Object.entries(counts).sort((a,b)=>b[1]-a[1]);if(sorted.length&&(!sorted[1]||sorted[0][1]>sorted[1][1])){let p=r.players.get(sorted[0][0]);p.alive=false;notice(r,p.name+" با رأی شهر از بازی خارج شد.");}else notice(r,"رأی‌گیری مساوی شد؛ کسی حذف نشد.");
winCheck(r);if(r.state!=="ended"){r.phase="night";r.round++;r.votes={};r.actions={};notice(r,"شب "+r.round+" آغاز شد.");}sendRoom(r)}
io.on("connection",socket=>{
 socket.on("create",({name,scenario,mafiaCount})=>{let c;do{c=code()}while(rooms.has(c));let p={id:socket.id,name:safeName(name),alive:true,connected:true};let r={code:c,host:socket.id,players:new Map([[socket.id,p]]),state:"lobby",scenario:scenario==="advanced"?"advanced":"classic",mafiaCount:Number(mafiaCount)||1,phase:"lobby",round:0,votes:{},actions:{},log:[]};rooms.set(c,r);socket.join(c);socket.data.room=c;socket.emit("joined",{code:c,host:true});sendRoom(r)});
 socket.on("join",({code:c,name})=>{let r=rooms.get(String(c||""));if(!r)return socket.emit("errorMsg","اتاق پیدا نشد.");if(r.state!=="lobby")return socket.emit("errorMsg","بازی شروع شده و ورود بسته است.");if(r.players.size>=16)return socket.emit("errorMsg","ظرفیت اتاق تکمیل است.");let p={id:socket.id,name:safeName(name),alive:true,connected:true};r.players.set(socket.id,p);socket.join(r.code);socket.data.room=r.code;socket.emit("joined",{code:r.code,host:false});sendRoom(r)});
 socket.on("start",({scenario,mafiaCount}={})=>{let r=rooms.get(socket.data.room);if(r){r.scenario=scenario==="advanced"?"advanced":"classic";r.mafiaCount=Number(mafiaCount)||1;start(r,socket)}});
 socket.on("chat",({text})=>{let r=rooms.get(socket.data.room),p=r?.players.get(socket.id);if(!r||!p||!String(text||"").trim())return;if(String(text).length>300)return socket.emit("errorMsg","پیام بیش از ۳۰۰ نویسه است.");if(r.state==="ended")return;io.to(r.code).emit("chat",{name:p.name,text:String(text).trim().slice(0,300),at:Date.now()})});
 socket.on("action",({type,target})=>{let r=rooms.get(socket.data.room),p=r?.players.get(socket.id),t=r?.players.get(target);if(!r||r.state!=="playing"||!p?.alive||!t?.alive)return;if(r.phase!=="night")return socket.emit("errorMsg","این کنش فقط در شب مجاز است.");let allowed={mafia:["kill"],doctor:["save"],detective:["inspect"]}[p.role]||[];if(!allowed.includes(type))return socket.emit("errorMsg","این نقش اجازه این کنش را ندارد.");if(p.id===target&&type!=="save")return socket.emit("errorMsg","نمی‌توانی خودت را انتخاب کنی.");if(type==="kill"&&t.role==="mafia")return socket.emit("errorMsg","هدف باید از تیم مقابل باشد.");r.actions[p.id]={type,target};socket.emit("notice","انتخابت ثبت شد.");});
 socket.on("vote",({target})=>{let r=rooms.get(socket.data.room),p=r?.players.get(socket.id),t=r?.players.get(target);if(!r||r.phase!=="day"||!p?.alive||!t?.alive)return socket.emit("errorMsg","رأی معتبر نیست.");r.votes[p.id]=target;socket.emit("notice","رأی تو ثبت شد.");let n=alive(r).length;if(Object.keys(r.votes).filter(id=>r.players.get(id)?.alive).length>=n)resolveVote(r);else sendRoom(r)});
 socket.on("advance",()=>{let r=rooms.get(socket.data.room);if(!r||r.host!==socket.id)return socket.emit("errorMsg","فقط میزبان.");if(r.phase==="night")resolveNight(r);else if(r.phase==="day"){r.phase="vote";r.votes={};notice(r,"مرحله رأی‌گیری آغاز شد.");sendRoom(r)}else if(r.phase==="vote")resolveVote(r)});
 socket.on("disconnect",()=>{let r=rooms.get(socket.data.room);if(!r)return;let p=r.players.get(socket.id);if(p){p.connected=false;if(r.state==="lobby"){r.players.delete(socket.id);if(r.host===socket.id){let first=r.players.keys().next().value;r.host=first||null}if(!r.players.size)rooms.delete(r.code);else sendRoom(r)}else sendRoom(r)}});
});
const port=process.env.PORT||3000;server.listen(port,()=>console.log("Shab Sorkh listening on "+port));
