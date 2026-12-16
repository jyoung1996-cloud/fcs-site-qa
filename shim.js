/* Cloud stand-in for the claude.ai runtime (window.claude.use: db, user, downloads, assets). */
(function(){
"use strict";
const subs={};const docs={};const seqs={};let seq=0;let timer=null;let ready=null;
window.__CLOUD_FILES=new Set();
const PKEY="fcs-qa-pending-v1";
function toLogin(r){if(r.status===401){location.href="/login";throw new Error("login")}return r}
// A save that can't reach the server (no signal, server waking up) is "offline": it is kept on the phone and sent later.
function offlineErr(){const e=new Error("offline");e.code="offline";return e}
async function j(url,opt,queueable){let r;
  const down=()=>{if(queueable)return offlineErr();const e=new Error("no connection");e.code="no_connection";return e};
  try{r=await fetch(url,Object.assign({credentials:"same-origin"},opt||{}))}catch(x){throw down()}
  if(r.status===401&&queueable){const e=new Error("login");e.code="login";throw e}
  toLogin(r);if(r.status===502||r.status===503||r.status===504)throw down();
  if(!r.ok){let e={};try{e=await r.json()}catch(x){}const err=new Error(e.message||e.error||("HTTP "+r.status));
    err.code=e.error==="storage_full"?"quota_exceeded":e.error==="conflict"?"conflict":"http_"+r.status;
    if(e.error==="conflict"){err.seq=e.seq;err.data=e.data;err.deleted=e.deleted;err.updatedAt=e.updatedAt}throw err}
  return r.json()}
const K=(c,id)=>c+"/"+id;
const own={};// newest version this phone itself wrote, per record
const bump=(k,s)=>{if(s!=null&&(seqs[k]==null||s>seqs[k]))seqs[k]=s};
function emit(c){(subs[c]||[]).forEach(s=>{try{s()}catch(e){console.error(e)}})}
function snapOf(c){const m=docs[c]||{};return{docs:Object.keys(m).map(id=>({id,data:()=>m[id],exists:true}))}}
function setLocal(c,id,data,s){const m=docs[c]||(docs[c]={});if(data==null)delete m[id];else m[id]=data;if(s!=null)bump(K(c,id),s)}
function apply(ch){const touched=new Set();ch.forEach(x=>{const k=K(x.col,x.id);if(pend[k])return;setLocal(x.col,x.id,x.deleted?null:x.data,x.seq);touched.add(x.col)});touched.forEach(emit)}
// ---- saves waiting on this phone ----
let pend={};try{pend=JSON.parse(localStorage.getItem(PKEY)||"{}")||{}}catch(e){pend={}}
function savePend(){try{localStorage.setItem(PKEY,JSON.stringify(pend))}catch(e){}}
// a queued save the server refused outright (too big, bad data) is set aside, never thrown away
function park(p,why){try{const f=JSON.parse(localStorage.getItem("fcs-qa-failed-v1")||"[]");f.push(Object.assign({},p,{why,parkedAt:Date.now()}));localStorage.setItem("fcs-qa-failed-v1",JSON.stringify(f.slice(-50)))}catch(e){}}
function note(detail){try{window.dispatchEvent(new CustomEvent("cloudsync",{detail}))}catch(e){}}
let sending=false;
const done=[];
async function sendPending(){if(sending)return;const keys=Object.keys(pend);if(!keys.length)return;sending=true;let sent=0,overwrote=0;done.length=0;
  const ok=(k,p,r)=>{bump(k,r.seq);own[k]=Math.max(own[k]||0,r.seq);if(pend[k]===p){delete pend[k];savePend()}sent++;done.push({c:p.c,id:p.id,seq:r.seq})};
  try{for(const k of keys){const p=pend[k];if(!p)continue;
      try{const base=own[k]!=null&&p.base!=null?Math.max(p.base,own[k]):p.base;ok(k,p,await rawPut(p.c,p.id,p.data,base))}
      catch(e){
        if(e.code==="conflict"){
          if(pend[k]!==p)continue; // a newer save from this phone already replaced it
          // changed on another device while this phone was offline: keep this phone's version, theirs stays in History
          try{ok(k,p,await rawPut(p.c,p.id,p.data,null));overwrote++}catch(e2){if(e2.code==="offline"||e2.code==="login")break}}
        else if(e.code==="offline"||e.code==="login")break;
        else if(/^http_(400|413|422)$/.test(e.code||"")){if(pend[k]===p){park(p,e.message);delete pend[k];savePend()}note({failed:1,message:e.message})}
        // anything else (server error, busy): keep it and try again later
      }}}
  finally{sending=false}
  if(sent){note({sent,overwrote,left:Object.keys(pend).length,done:done.slice()});poll()}}
window.addEventListener("online",()=>sendPending().catch(()=>{}));
setInterval(()=>{if(Object.keys(pend).length&&navigator.onLine!==false)sendPending().catch(()=>{})},20000);
async function load(){const a=await j("/api/all");seq=a.seq;a.docs.forEach(d=>setLocal(d.col,d.id,d.data,d.seq));window.__CLOUD_FILES=new Set(a.files);
  // show this phone's unsent changes until they reach the server
  Object.values(pend).forEach(p=>setLocal(p.c,p.id,p.data));sendPending().catch(()=>{});poll()}
async function poll(){clearTimeout(timer);try{const c=await j("/api/changes?since="+seq);if(c.changes.length){seq=c.seq;apply(c.changes)}}catch(e){}timer=setTimeout(poll,document.hidden?60000:12000)}
document.addEventListener("visibilitychange",()=>{if(!document.hidden){poll();sendPending().catch(()=>{})}});
function onSnap(c,isDoc,id){return function(cb,err){const fire=isDoc?()=>{const m=docs[c]||{};cb({exists:id in m,data:()=>m[id]})}:()=>cb(snapOf(c));(subs[c]||(subs[c]=[])).push(fire);ready.then(fire,e=>err&&err(e));return()=>{subs[c]=(subs[c]||[]).filter(f=>f!==fire)}}}
function rawPut(c,id,data,base){const h={"Content-Type":"application/json"};if(base!=null)h["x-base-seq"]=String(base);
  return j("/api/doc/"+c+"/"+encodeURIComponent(id),{method:"PUT",headers:h,body:JSON.stringify(data)},true)}
// opt.base: the version this save was based on (defaults to the newest this phone has seen)
async function put(c,id,data,opt){const k=K(c,id);let base=opt&&"base" in opt?opt.base:(seqs[k]!=null?seqs[k]:null);const copy=JSON.parse(JSON.stringify(data));
  // a version this phone wrote itself (e.g. sent later from the queue) is not someone else's change
  if(base!=null&&own[k]!=null&&own[k]>base)base=own[k];
  try{const r=await rawPut(c,id,data,base);if(pend[k]){delete pend[k];savePend()}setLocal(c,id,copy);bump(k,r.seq);own[k]=Math.max(own[k]||0,r.seq);emit(c);poll();return{seq:r.seq}}
  catch(e){
    if(e.code==="offline"||e.code==="login"){pend[k]={c,id,data:copy,base,at:Date.now()};savePend();setLocal(c,id,copy);emit(c);if(e.code==="login")setTimeout(()=>location.href="/login",1500);e.code="offline";throw e}
    if(e.code==="conflict"){setLocal(c,id,e.deleted?null:e.data);seqs[k]=e.seq;emit(c)}
    throw e}}
async function del(c,id){await j("/api/doc/"+c+"/"+encodeURIComponent(id),{method:"DELETE"});const k=K(c,id);if(pend[k]){delete pend[k];savePend()}if(docs[c])delete docs[c][id];emit(c);poll()}
const db={
  collection(c){return{onSnapshot:onSnap(c,false),doc(id){return{set:(d,o)=>put(c,id,d,o),delete:()=>del(c,id),onSnapshot:onSnap(c,true,id)}}}},
  doc(p){const [c,id]=p.split("/");return{set:(d,o)=>put(c,id,d,o),delete:()=>del(c,id),onSnapshot:onSnap(c,true,id)}}
};
const user={can:async()=>true,canEdit:async()=>true};
const downloads={async save({filename,data}){const b=data instanceof Blob?data:new Blob([data]);const u=URL.createObjectURL(b);const a=document.createElement("a");a.href=u;a.download=filename||"download";document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),60000);return{status:"saved"}}};
const assets={
  async upload(blob,o){const t=(o&&o.type)||blob.type||"application/octet-stream";const r=await j("/api/assets?type="+encodeURIComponent(t),{method:"POST",headers:{"Content-Type":"application/octet-stream"},body:blob});window.__CLOUD_FILES.add(r.id);return r},
  async list(){return j("/api/assets")},
  async delete(id){const r=await j("/api/assets/"+id,{method:"DELETE"});if(!r||!r.kept)window.__CLOUD_FILES.delete(id)}
};
const post=(u,b)=>j(u,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(b)});
// recycle bin, version history and backups (used by the app's History and Recycle bin screens)
window.__cloud={
  seqOf:(c,id)=>seqs[K(c,id)]!=null?seqs[K(c,id)]:null,
  ownSeq:(c,id)=>own[K(c,id)]!=null?own[K(c,id)]:null,
  pendingCount:()=>Object.keys(pend).length,
  isPending:(c,id)=>!!pend[K(c,id)],
  sendPending,
  history:(c,id)=>j("/api/history/"+c+"/"+encodeURIComponent(id)),
  version:hid=>j("/api/history/v/"+hid),
  restoreVersion:async hid=>{const r=await post("/api/history/restore",{hid});poll();return r},
  bin:()=>j("/api/bin"),
  restoreBin:async(c,id)=>{const r=await post("/api/bin/restore",{col:c,id});poll();return r},
  backup:()=>j("/api/backup/status")
};
ready=load();
const caps={db,user,downloads,assets};
window.claude={use:async n=>{if(!(n in caps))throw new Error("unavailable");if(n==="db")await ready;return caps[n]}};
})();
