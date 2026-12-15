/* --- model 3D: page shell, tree, properties, search, loading --- */
const M3_MODES=[["normal","Normal"],["itr","ITR status"],["tpres","Test pack result"],["tp","Test pack"],["weld","Welds"],["svc","Pipe service"]];
const M3_KIND={eq:"Equipment",pipe:"Pipe",valve:"Valve",struct:"Structure"};
const M3_CONF={dim:"Position from drawing dimensions",scaled:"Position scaled off the drawing",approx:"Position approximate"};
function m3Shell(){const R=M3.root=m3el("div","m3");
  R.innerHTML='<div class="m3-bar" role="toolbar" aria-label="Model tools"></div>'+
    '<div class="m3-body"><aside class="m3-tree" aria-label="Selection tree"><div class="m3-th"><div class="m3-search"><input type="search" placeholder="Find tag, line no. or TP no." aria-label="Find a tag, line number or test pack number" autocomplete="off"><div class="m3-res" hidden></div></div><button type="button" class="m3-x" data-m3="treeclose" aria-label="Close tree">'+icon("x",16)+'</button></div><div class="m3-tl"></div></aside>'+
    '<div class="m3-stage"><div class="m3-tip" hidden></div><div class="m3-meas" hidden></div><div class="m3-note" role="status" aria-live="polite" hidden></div><div class="m3-load" role="status" aria-live="polite"></div>'+
      '<div class="m3-sec" hidden></div>'+
      '<div class="m3-compass" title="Compass: F1/F15 and FA/FJ sides of the building. Tap a side to look from it."><canvas width="92" height="92"></canvas><div class="m3-cbtn"><button type="button" data-m3="snap" data-v="F1">F1</button><button type="button" data-m3="snap" data-v="F15">F15</button><button type="button" data-m3="snap" data-v="FA">FA</button><button type="button" data-m3="snap" data-v="FJ">FJ</button><button type="button" data-m3="snap" data-v="top">Top</button></div></div>'+
      '<div class="m3-zoom"><button type="button" data-m3="zin" aria-label="Zoom in">+</button><button type="button" data-m3="zout" aria-label="Zoom out">−</button></div>'+
      '<div class="m3-joy" hidden><button type="button" data-joy="0,1" aria-label="Walk forward">▲</button><div><button type="button" data-joy="-1,0" aria-label="Step left">◀</button><button type="button" data-joy="1,0" aria-label="Step right">▶</button></div><button type="button" data-joy="0,-1" aria-label="Walk back">▼</button></div>'+
      '<div class="m3-leg" hidden></div></div>'+
    '<aside class="m3-props" aria-label="Properties"></aside></div>';
  R.addEventListener("click",m3OnClick);
  R.addEventListener("click",e=>{if(e.target.closest("[data-act]")&&R.classList.contains("m3-full"))m3Full(false)},true);
  R.addEventListener("scroll",e=>{const t=e.target;if(t.classList&&(t.classList.contains("m3-tl")||t.classList.contains("m3-props")))(M3.scr||(M3.scr={}))[t.classList.contains("m3-tl")?"m3-tl":"m3-props"]=t.scrollTop},true);
  R.addEventListener("focusin",e=>{M3.foc=e.target});R.addEventListener("focusout",e=>{if(R.isConnected&&!(e.relatedTarget&&R.contains(e.relatedTarget)))M3.foc=null});
  R.addEventListener("input",e=>{const t=e.target;if(t.dataset.m3sec){const ax=t.dataset.m3sec[0],side=t.dataset.m3sec.slice(1);const s=M3.sec;if(!s)return;let v=+t.value;if(side==="lo")v=Math.min(v,s.hi[ax]-0.2);else v=Math.max(v,s.lo[ax]+0.2);s[side][ax]=v;m3SecApply();return}
    if(t.closest(".m3-search"))m3Search(t.value)});
  R.addEventListener("change",e=>{const t=e.target;if(t.dataset.m3==="mode"){M3.mode=t.value;m3Paint();m3Legend();m3TreeDots()}if(t.dataset.m3==="view"){if(t.value)m3View(t.value)}if(t.dataset.m3==="files"){const f=[...t.files];t.value="";m3Upload(f)}});
  R.addEventListener("keydown",e=>{if(e.target.closest(".m3-search")){if(e.key==="Enter"){const b=R.querySelector(".m3-res button");if(b)b.click()}if(e.key==="Escape"){e.target.value="";m3Search("")}}});
  const joy=R.querySelector(".m3-joy");const jset=(e,on)=>{const b=e.target.closest("[data-joy]");if(!b)return;e.preventDefault();const [x,y]=b.dataset.joy.split(",").map(Number);M3.joy=on?{x,y}:{x:0,y:0};M3.wt=0};
  joy.addEventListener("pointerdown",e=>jset(e,true));["pointerup","pointerleave","pointercancel"].forEach(t=>joy.addEventListener(t,e=>{M3.joy={x:0,y:0}}));
  return R}
function m3Mount(){const host=document.getElementById("m3host");if(!host)return;if(!M3.root)m3Shell();if(M3.root.parentNode!==host){const foc=M3.foc;host.appendChild(M3.root);if(M3.ptrReset)M3.ptrReset();
    for(const c in (M3.scr||{})){const el=M3.root.getElementsByClassName(c)[0];if(el)el.scrollTop=M3.scr[c]}
    if(foc&&M3.root.contains(foc)&&document.activeElement===document.body){try{foc.focus({preventScroll:true})}catch(e){}}}
  const cfg=m3cfg();if(!cfg){m3Empty();return}
  const key=cfg.link+"|"+Object.keys(cfg.files).map(k=>cfg.files[k].aid).join(",");
  if(M3.key!==key){M3.key=key;m3Load(cfg)}else if(M3.st==="ready"){m3Sync();if(M3.renderer)m3Resize()}}
function m3Empty(){M3.st="empty";const L=M3.root.querySelector(".m3-load");L.hidden=false;
  L.innerHTML='<b>No 3D model loaded yet</b><span>The 3D model files (model3d.json and the .glb files) are in the project folder under Claude outputs › 3D model.</span>'+(S.canEdit?'<label class="btn sm m3-up">Load model files<input type="file" data-m3="files" multiple accept=".glb,.json"></label>':'<span>Ask the QA coordinator to load them.</span>');
  m3BarBasic()}
function m3BarBasic(){M3.root.querySelector(".m3-bar").innerHTML=""}
async function m3Load(cfg){const tok=M3.tok=(M3.tok||0)+1;const stale=()=>tok!==M3.tok;M3.st="loading";const L=M3.root.querySelector(".m3-load");L.hidden=false;const say=t=>{L.innerHTML='<b>Loading the 3D model…</b><span>'+esc(t)+'</span>'};
  try{say("Getting the viewer");await m3script(M3_THREE);if(stale())return;
    if(M3.scene){if(M3.measure)m3SetMeasure(false);if(M3.sec)m3Section(false);M3.anim=null}
    if(M3.scene){/* new files: start clean */for(const n in M3.mesh)M3.mesh[n].forEach(m=>{m.geometry.dispose();m.parent&&m.parent.remove(m)});[...M3.scene.children].forEach(c=>{if(c!==M3.cam)M3.scene.remove(c)});M3.scene.add(new THREE.HemisphereLight(0xffffff,0x555555,0.72))}
    M3.items={};M3.mesh={};M3.byId={};M3.sel=new Set();M3.hid=new Set();M3.cache={};
    say("Reading the link file");const lr=await fetch(blobUrl(cfg.link),{credentials:"same-origin"});if(!lr.ok)throw new Error("The model link file is not in the cloud (model3d.json).");const lk=await lr.json();if(stale())return;M3.link=lk;
    M3.link.items=M3.link.items||{};M3.link.files=M3.link.files||{};
    for(const n of Object.keys(M3.link.items)){const it=M3.link.items[n]=m3Clean(M3.link.items[n],n);if(it.id&&!M3.byId[it.id])M3.byId[it.id]=it}
    if(!M3.renderer)m3Init();
    const keys=Object.keys(cfg.files).sort((a,b)=>(a==="building"?-1:b==="building"?1:0));let done=0,first=true;const miss=[];
    for(const k of keys){const f=cfg.files[k];say("Area "+(done+1)+" of "+keys.length+": "+((M3.link.files[k]||{}).name||k));
      try{const r=await fetch(blobUrl(f.aid),{credentials:"same-origin"});if(!r.ok)throw new Error("not in cloud");const g=m3ParseGlb(await r.arrayBuffer());if(stale())return;m3AddGlb(g,k)}catch(err){if(stale())return;miss.push((M3.link.files[k]||{}).name||k)}
      done++;if(first&&M3.box){first=false;const v=(M3.link.views||[])[0];if(v){M3.cam.position.fromArray(v.pos);M3.tgt.fromArray(v.look);M3.hfov=v.hfov||50;m3Fov();M3.cam.lookAt(M3.tgt);M3.view=v.id}else m3FitBox(M3.box)}}
    if(!Object.keys(M3.mesh).length)throw new Error("None of the model files could be read.");
    M3.st="ready";L.hidden=true;m3Bar();m3Tree();m3Props();m3Legend();m3Paint();
    if(miss.length)toast("Not loaded: "+miss.join(", ")+". Load the model files again.",true);
    if(M3.want){const w=M3.want;M3.want=null;m3Goto(w)}
  }catch(err){if(stale())return;M3.st="error";L.innerHTML='<b>The 3D model did not load</b><span>'+esc(err.message||String(err))+'</span><button type="button" class="btn sm" data-m3="retry">Try again</button>'+(S.canEdit?'<label class="btn sm ghost m3-up">Load model files<input type="file" data-m3="files" multiple accept=".glb,.json"></label>':"")}}
function m3Sync(){/* app data changed (ITRs, register): refresh statuses */M3.cache={};if(M3.mode!=="normal")m3Paint();m3TreeDots();m3Props()}
async function m3Upload(files){files=[...(files||[])];if(!files.length)return;const L=M3.root.querySelector(".m3-load");L.hidden=false;
  try{if(!assets)throw new Error("Files can only be loaded in the online app.");
    const lf=files.find(f=>/model3d.*\.json$/i.test(f.name));if(!lf)throw new Error("Pick model3d.json together with the .glb files.");
    const link=JSON.parse(await lf.text());if(!link.items||!link.files)throw new Error("model3d.json is not a model link file.");
    const want=Object.keys(link.files);const got={};const missing=[];
    want.forEach(k=>{const f=files.find(x=>x.name===link.files[k].file);if(f)got[k]=f;else missing.push(link.files[k].file)});
    if(missing.length)throw new Error("Missing: "+missing.join(", ")+". Pick every .glb file in the folder.");
    const big=Object.values(got).find(f=>f.size>20*1024*1024);if(big)throw new Error(big.name+" is over the 20 MB upload limit.");
    const out={dated:link.dated||"",stage:link.stage||"",files:{}};let i=0;
    for(const k of want){i++;L.innerHTML='<b>Uploading the 3D model…</b><span>File '+i+' of '+(want.length+1)+': '+esc(got[k].name)+'</span>';const r=await assets.upload(got[k],{type:"model/gltf-binary"});out.files[k]={aid:r.id,name:got[k].name,size:got[k].size}}
    L.innerHTML='<b>Uploading the 3D model…</b><span>Link file</span>';const r=await assets.upload(lf,{type:"application/json"});out.link=r.id;
    await putSettings(Object.assign({},S.settings||{},{model3d:out}));if(!S.settings||!S.settings.model3d){S.settings=Object.assign({},S.settings||{},{model3d:out})}
    toast("3D model loaded");render()
  }catch(err){toast(err.code==="quota_exceeded"?"Cloud storage is full.":(err.message||String(err)),true);if(M3.st==="ready")L.hidden=true;else if(m3cfg())m3Load(m3cfg());else m3Empty()}}

/* toolbar */
function m3Bar(){const b=M3.root.querySelector(".m3-bar");if(M3.st!=="ready"){b.innerHTML="";return}const V=M3.link.views||[];const fa=b.contains(document.activeElement)?document.activeElement.dataset.m3:null;
  const tb=(act,label,on,extra)=>'<button type="button" class="m3-b" data-m3="'+act+'"'+(on!=null?' aria-pressed="'+!!on+'"':"")+(extra||"")+'>'+label+'</button>';
  b.innerHTML='<div class="m3-g">'+tb("tree","Tree",null,' data-only="narrow"')+tb("home","Home")+
    '<label class="m3-sel"><span>View</span><select data-m3="view" aria-label="Saved viewpoints"><option value="">Saved views…</option>'+V.map(v=>'<option value="'+esc(v.id)+'"'+(M3.view===v.id?" selected":"")+'>'+esc(v.name)+'</option>').join("")+'</select></label>'+
    '<label class="m3-sel"><span>Colour</span><select data-m3="mode" aria-label="Colour mode">'+M3_MODES.map(m=>'<option value="'+m[0]+'"'+(M3.mode===m[0]?" selected":"")+'>'+m[1]+'</option>').join("")+'</select></label></div>'+
    '<div class="m3-g">'+tb("walk","Walk",M3.walk)+tb("measure","Measure",!!M3.measure)+tb("section","Section",!!M3.sec)+tb("shell","Roof &amp; columns",M3.shell)+tb("grid","Grid",M3.grid)+
    (M3.hid.size?tb("unhide","Unhide all ("+M3.hid.size+")"):"")+tb("full",M3.root.classList.contains("m3-full")?"Exit full screen":"Full screen")+
    (S.canEdit?'<label class="m3-b m3-up" title="Replace the model files">Load files<input type="file" data-m3="files" multiple accept=".glb,.json"></label>':"")+'</div>';
  if(fa){const n=b.querySelector('[data-m3="'+fa+'"]');if(n){try{n.focus({preventScroll:true})}catch(e){}}}
  M3.root.querySelector(".m3-joy").hidden=!M3.walk}
function m3Legend(){const l=M3.root.querySelector(".m3-leg");const d=(c,t)=>'<span><i style="background:#'+("00000"+c.toString(16)).slice(-6)+'"></i>'+t+'</span>';let h="";
  if(M3.mode==="itr")h=d(M3_STC.done,"All ITRs FCS complete")+d(M3_STC.prog,"Under way")+d(M3_STC.open,"Not started")+d(M3_STC.none,"No ITR yet");
  else if(M3.mode==="tpres")h=d(M3_STC.done,"Test pack passed")+d(M3_STC.prog,"Not tested yet")+d(M3_STC.bad,"Failed")+d(M3_STC.na,"No test pack");
  else if(M3.mode==="tp")h='<span>Each test pack has its own colour. Tap a pipe to see which.</span>'+d(M3_STC.na,"No test pack");
  else if(M3.mode==="weld")h=d(M3_STC.done,"All weld ITRs complete")+d(M3_STC.prog,"Some complete")+d(M3_STC.open,"None complete")+d(M3_STC.none,"No weld ITRs logged")+d(M3_STC.na,"Not a pipe");
  else if(M3.mode==="svc"){const sv=M3.link.services||{};const used=new Set(Object.values(M3.items).filter(i=>i.k==="pipe").map(i=>i.svc));h=Object.keys(sv).filter(k=>used.has(k)).map(k=>d(m3Hex(sv[k]),esc(k+" "+(sv[k].name||"")))).join("")}
  l.innerHTML=h;l.hidden=!h}

/* tree: Area -> group -> item */
function m3Groups(){const A={};const order=Object.keys(M3.link.areas||{});
  for(const n in M3.items){const it=M3.items[n];if(it.shell||it.id==="gridlines")continue;const ak=it.aid||(it.f==="building"?"building":it.f)||"other";const a=A[ak]||(A[ak]={});
    let g;if(it.k==="eq")g="Equipment";else if(it.k==="valve")g="Valves";else if(it.k==="pipe"){const t=m3TpOf(it);g=t?t.tp:"Pipes with no test pack"}else g=it.grp||"Structure";
    (a[g]||(a[g]=[])).push(n)}
  const rank=g=>g==="Equipment"?0:/^TP-/.test(g)?1:g==="Pipes with no test pack"?2:g==="Valves"?3:4;
  return Object.keys(A).sort((x,y)=>{const i=order.indexOf(x),j=order.indexOf(y);return (i<0?99:i)-(j<0?99:j)}).map(ak=>({ak,name:((M3.link.areas||{})[ak]||{}).name||ak,
    groups:Object.keys(A[ak]).sort((x,y)=>rank(x)-rank(y)||x.localeCompare(y)).map(g=>({g,names:A[ak][g].sort((x,y)=>String(M3.items[x].tag||M3.items[x].name).localeCompare(String(M3.items[y].tag||M3.items[y].name),undefined,{numeric:true}))}))}))}
function m3Tree(){const tl=M3.root.querySelector(".m3-tl");const G=M3.groups=m3Groups();const open=M3.treeOpen||(M3.treeOpen={});let h="";
  G.forEach(a=>{const n=a.groups.reduce((s,g)=>s+g.names.length,0);h+='<details class="m3-a" data-k="'+esc(a.ak)+'"'+(open[a.ak]?" open":"")+'><summary><span class="m3-sn">'+esc(a.name)+'</span><span class="m3-ct">'+n+'</span><button type="button" class="m3-pick" data-m3="selarea" data-v="'+esc(a.ak)+'" aria-label="Select all of '+esc(a.name)+'">Select</button></summary>';
    a.groups.forEach(g=>{const gk=a.ak+"|"+g.g;h+='<details class="m3-gp" data-k="'+esc(gk)+'"'+(open[gk]?" open":"")+'><summary><span class="m3-sn">'+esc(g.g.replace(/^TP-/,"TP "))+'</span><span class="m3-ct">'+g.names.length+'</span><button type="button" class="m3-pick" data-m3="selgrp" data-v="'+esc(gk)+'" aria-label="Select all in '+esc(g.g)+'">Select</button></summary>'+
        g.names.map(nm=>{const it=M3.items[nm];return '<div class="m3-row" data-n="'+esc(nm)+'"><button type="button" class="m3-it" data-m3="pick" data-v="'+esc(nm)+'"><i class="m3-d"></i><span class="t">'+esc(it.tag||it.name||nm)+'</span><span class="s">'+esc(it.tag?it.name||"":"")+'</span></button><button type="button" class="m3-eye" data-m3="eye" data-v="'+esc(nm)+'" aria-label="Hide or show '+esc(it.tag||it.name||nm)+'" aria-pressed="false">'+icon("x",12)+'</button></div>'}).join("")+'</details>'});
    h+='</details>'});
  tl.innerHTML=h;tl.querySelectorAll("details").forEach(d=>d.addEventListener("toggle",()=>{open[d.dataset.k]=d.open}));m3TreeDots();m3TreeSync()}
function m3TreeDots(){if(M3.st!=="ready")return;const col=n=>{const it=M3.items[n];if(it.k==="struct")return "na";return m3Stat(it).cls};
  const T={done:"All ITRs FCS complete",prog:"ITRs under way",open:"ITRs not started",none:"No ITR yet",na:""};
  M3.root.querySelectorAll(".m3-row").forEach(r=>{const d=r.querySelector(".m3-d");const c=col(r.dataset.n);d.className="m3-d c-"+c;d.title=T[c]||"";const b=r.querySelector(".m3-it");b.setAttribute("aria-label",b.querySelector(".t").textContent+(T[c]?", "+T[c]:""))})}
function m3TreeSync(){if(M3.st!=="ready")return;let first=null;M3.root.querySelectorAll(".m3-row").forEach(r=>{const n=r.dataset.n,on=M3.sel.has(n);r.classList.toggle("on",on);r.classList.toggle("off",M3.hid.has(n));r.querySelector(".m3-eye").setAttribute("aria-pressed",M3.hid.has(n));if(on&&!first)first=r});
  if(first&&M3.sel.size===1){let p=first.parentNode;while(p&&p.tagName==="DETAILS"){p.open=true;p=p.parentNode}const tl=M3.root.querySelector(".m3-tl");const a=first.getBoundingClientRect(),b=tl.getBoundingClientRect();if(a.top<b.top||a.bottom>b.bottom)tl.scrollTop+=a.top-b.top-b.height/3}}

/* search */
function m3Search(q){const box=M3.root.querySelector(".m3-res");const k=mNorm(q);if(M3.st!=="ready"||k.length<2){box.hidden=true;box.innerHTML="";return}const out=[];const tps=new Map();
  for(const n in M3.items){const it=M3.items[n];if(it.shell)continue;const hay=mNorm([it.tag,it.name,it.line,it.iso&&it.ln?it.iso+"-"+it.ln:"",n].join(" "));const t=it.k==="pipe"?m3TpOf(it):null;
    if(t&&mNorm(t.tp).includes(k)){if(!tps.has(t.tp))tps.set(t.tp,[]);tps.get(t.tp).push(n)}
    if(hay.includes(k))out.push(n)}
  const rk=n=>{const it=M3.items[n],T=mNorm(it.tag||"");return it.ln===q.trim()?0:T===k?0:T.startsWith(k)?1:T.includes(k)?2:3};out.sort((a,b)=>{const A=mNorm(M3.items[a].tag||""),B=mNorm(M3.items[b].tag||"");return rk(a)-rk(b)||A.localeCompare(B,undefined,{numeric:true})});
  let h="";[...tps.keys()].sort().slice(0,5).forEach(tp=>{h+='<button type="button" data-m3="picktp" data-v="'+esc(tp)+'"><b>'+esc(tp)+'</b><span>Test pack · '+tps.get(tp).length+' pipes</span></button>'});
  out.slice(0,14).forEach(n=>{const it=M3.items[n];h+='<button type="button" data-m3="find" data-v="'+esc(n)+'"><b>'+esc(it.tag||it.name||n)+'</b><span>'+esc([M3_KIND[it.k]||"",it.area||""].filter(Boolean).join(" · "))+'</span></button>'});
  box.innerHTML=h||'<p>Nothing in the model matches. Try a tag (PU4000), a line no. (5089) or a TP no. (2307).</p>';box.hidden=false}
function m3Goto(q){/* from other pages: a tag, line or TP */if(M3.st!=="ready"){M3.want=q;return}const k=mNorm(q);if(!k)return;const tp=tpItems().find(t=>mNorm(t.tp)===k);
  if(tp){const ns=Object.keys(M3.items).filter(n=>{const t=M3.items[n].k==="pipe"&&m3TpOf(M3.items[n]);return t&&t.tp===tp.tp});if(ns.length){m3Select(ns,{label:tp.tp});m3ZoomSel();return}}
  const n=Object.keys(M3.items).find(n=>mNorm(M3.items[n].tag)===k||mNorm(M3.items[n].id)===k)||Object.keys(M3.items).find(n=>mNorm([M3.items[n].tag,M3.items[n].line].join(" ")).includes(k));
  if(n){m3Select([n]);m3ZoomSel()}}

/* properties */
function m3ItrList(rs,max){return '<div class="m3-itrs">'+rs.slice(0,max).map(r=>{const x=itrState(r);const c=(x.s==="Closed"||x.s==="FCS complete")?"done":x.s==="In progress"?"prog":"open";
    return '<button type="button" class="m3-itr" data-act="open" data-c="itrs" data-id="'+esc(r.id)+'"><i class="m3-d c-'+c+'"></i><span><b>'+esc(r.tpl||"ITR")+'</b> '+esc(r.title||r.no||"")+'<br><em>'+esc(x.s)+'</em></span></button>'}).join("")+(rs.length>max?'<p class="m3-more">and '+(rs.length-max)+' more. Use Open ITRs to see them all.</p>':"")+'</div>'}
function m3TpBlock(t){const r=tpRes(t);return '<div class="m3-tp"><div class="m3-h">Test pack</div><button type="button" class="m3-itr" data-act="mtp" data-v="'+esc(t.tp)+'"><i class="m3-d c-'+(r[0]==="done"?"done":r[0]==="bad"?"open":"prog")+'"></i><span><b>'+esc(t.tp)+'</b><br><em>'+esc(r[1]+(t.date?" "+t.date:""))+(t.test?" · "+esc(t.test)+" bar.g":"")+'</em><br>'+esc(t.desc||"")+'</span></button></div>'}
function m3Props(){const P=M3.root.querySelector(".m3-props");if(M3.st!=="ready"){P.innerHTML="";return}const ns=[...M3.sel];
  const close='<button type="button" class="m3-x" data-m3="propsclose" aria-label="Close properties">'+icon("x",16)+'</button>';
  const acts=(extra)=>'<div class="m3-act">'+(extra||"")+'<button type="button" class="btn sm ghost" data-m3="zoomsel">Zoom to</button><button type="button" class="btn sm ghost" data-m3="isolate">Isolate</button><button type="button" class="btn sm ghost" data-m3="hidesel">Hide</button></div>';
  if(!ns.length){const n=Object.keys(M3.items).length;P.innerHTML=close+'<div class="m3-ey">Properties</div><h2>Nothing selected</h2><p class="m3-p">Tap an item in the model or in the tree to see its ITRs, test pack and job pack.</p>'+
      '<div class="m3-kv"><span>Model</span><b>'+esc(M3.link.stage==="A"?"Stage A: rebuilt from drawings":"Stage "+(M3.link.stage||""))+'</b><span>Built</span><b>'+esc(M3.link.dated||"")+'</b><span>Items</span><b>'+n+'</b></div>'+
      '<p class="m3-p m3-sm">Drag to orbit. Right-drag or two fingers to pan. Wheel or pinch to zoom. Double-tap an item to zoom to it. The model is for finding things; always work to the issued drawings.</p>';return}
  if(ns.length>1){const its=ns.map(n=>M3.items[n]);const tpn=M3.selLabel&&/^TP-/.test(M3.selLabel)?tpItems().find(t=>t.tp===M3.selLabel):null;const area=!tpn&&M3.selArea?((M3.link.areas||{})[M3.selArea]||null):null;
    let h=close+'<div class="m3-ey">'+(tpn?"Test pack":area?"Area":"Selection")+'</div><h2>'+esc(tpn?tpn.tp:area?area.name:ns.length+" items")+'</h2>';
    if(tpn){const w=[];const seen=new Set();its.forEach(it=>m3Welds(it).forEach(r=>{if(!seen.has(r.id)){seen.add(r.id);w.push(r)}}));const wd=w.filter(r=>{const s=itrState(r).s;return s==="Closed"||s==="FCS complete"}).length;
      h+='<p class="m3-p">'+esc(tpn.desc||"")+'</p><div class="m3-kv"><span>Result</span><b>'+esc(tpRes(tpn)[1]+(tpn.date?" "+tpn.date:""))+'</b>'+(tpn.test?'<span>Test pressure</span><b>'+esc(tpn.test)+' bar.g</b>':"")+'<span>Lines</span><b>'+esc(tpn.lines||"")+'</b>'+(tpn.pids?'<span>P&amp;IDs</span><b>'+esc(tpn.pids)+'</b>':"")+'<span>Weld ITRs</span><b>'+(w.length?wd+" of "+w.length+" FCS complete":"None logged")+'</b><span>In the model</span><b>'+ns.length+' pipe runs</b></div>';
      h+=acts('<button type="button" class="btn sm" data-act="mtp" data-v="'+esc(tpn.tp)+'">Open test pack</button>')}
    else if(area){const rs=area.area?S.itrs.filter(r=>r.area===area.area):[];const st=mStat(rs);
      h+='<div class="m3-kv"><span>ITRs</span><b>'+(st.n?st.d+" of "+st.n+" FCS complete"+(st.p?" · "+st.p+" under way":""):"None yet")+'</b><span>In the model</span><b>'+ns.length+' items</b></div>'+acts(area.pack?'<button type="button" class="btn sm" data-act="gopack" data-v="'+esc(area.pack)+'">Open job pack</button>':"")}
    else h+=acts();
    h+='<div class="m3-h">Selected</div><div class="m3-list">'+ns.slice(0,60).map(n=>'<button type="button" data-m3="pick" data-v="'+esc(n)+'">'+esc(M3.items[n].tag||M3.items[n].name||n)+'</button>').join("")+(ns.length>60?'<span>and '+(ns.length-60)+' more</span>':"")+'</div>';P.innerHTML=h;return}
  const it=M3.items[ns[0]];const st=it.k==="struct"?{n:0,rs:[]}:m3Stat(it);const rs=st.rs||[];const ar=(M3.link.areas||{})[it.aid]||{};const pack=it.pack||ar.pack||"";
  let h=close+'<div class="m3-ey">'+esc(M3_KIND[it.k]||"Item")+(it.conf&&M3_CONF[it.conf]?" · "+M3_CONF[it.conf].toLowerCase():"")+'</div><h2>'+esc(it.tag||it.name||ns[0])+'</h2>'+(it.tag&&it.name?'<p class="m3-p">'+esc(it.name)+'</p>':"");
  h+='<div class="m3-kv">'+(it.area?'<span>Area</span><b>'+esc(it.area)+'</b>':"");
  if(it.k==="pipe"||it.k==="valve"){h+=(it.line?'<span>Line no.</span><b>'+esc(it.line)+'</b>':"")+(it.dn?'<span>Size</span><b>DN'+esc(it.dn)+(it.od?" (OD "+Math.round(it.od*1000)+" mm)":"")+'</b>':"");
    if(it.svc){const s=(M3.link.services||{})[it.svc];h+='<span>Service</span><b>'+esc(it.svc+(s?" – "+s.name:""))+'</b>'}
    if(it.iso)h+='<span>Iso</span><b>'+esc(it.iso)+'</b>';if(it.len)h+='<span>Modelled length</span><b>'+esc(it.len)+' m</b>'}
  if(it.k!=="struct")h+='<span>ITRs</span><b>'+(st.n?st.d+" of "+st.n+" FCS complete"+(st.p?" · "+st.p+" under way":""):"None yet")+'</b>';
  if(it.k==="pipe"){const w=m3Welds(it);const wd=w.filter(r=>{const s=itrState(r).s;return s==="Closed"||s==="FCS complete"}).length;h+='<span>Weld ITRs</span><b>'+(w.length?wd+" of "+w.length+" FCS complete":"None logged")+'</b>'}
  h+='</div>';
  const tps=it.k==="eq"?m3TpsOfEq(it):m3TpsOf(it);tps.slice(0,4).forEach(t=>{h+=m3TpBlock(t)});
  if(tps[0]&&tps[0]._link)h+='<p class="m3-p m3-sm">Test pack taken from the drawing take-off. The register does not list this line number, so check it.</p>';
  if(it.k!=="struct"&&!tps.length&&it.k!=="eq")h+='<p class="m3-p m3-sm">No test pack in the register lists this line.</p>';
  if(rs.length)h+='<div class="m3-h">ITRs</div>'+m3ItrList(rs,8);
  const q=it.k==="pipe"?(it.ln||""):(it.tag||"");
  h+=acts((rs.length?'<button type="button" class="btn sm" data-act="mitrs" data-v="'+esc(q)+'">Open ITRs</button>':"")+(tps[0]?'<button type="button" class="btn sm" data-act="mtp" data-v="'+esc(tps[0].tp)+'">Open test pack</button>':"")+(pack?'<button type="button" class="btn sm" data-act="gopack" data-v="'+esc(pack)+'">Open job pack</button>':""));
  if(it.src||it.note)h+='<p class="m3-p m3-sm">'+(it.src?"Taken from "+esc(it.src)+". ":"")+esc(it.note||"")+'</p>';
  if(it._auto)h+='<p class="m3-p m3-sm">Linked by its name in the model file.</p>';
  P.innerHTML=h}

/* clicks inside the viewer */
function m3Full(on){M3.root.classList.toggle("m3-full",on);document.documentElement.classList.toggle("m3-lock",on);m3Bar();setTimeout(m3Resize,30)}
function m3OnClick(e){const b=e.target.closest("[data-m3]");if(!b||b.tagName==="SELECT"||b.tagName==="INPUT")return;const a=b.dataset.m3,v=b.dataset.v;
  if(a==="home")m3Home();else if(a==="walk")m3SetWalk(!M3.walk);else if(a==="measure")m3SetMeasure(!M3.measure);else if(a==="section")m3Section(!M3.sec);
  else if(a==="secreset")m3Section(true);else if(a==="secfit"){if(!M3.sel.size){toast("Select an item first.");return}const bb=m3ItemBox([...M3.sel]).expandByScalar(1);M3.sec.lo.copy(bb.min).max(M3.sec.full.min);M3.sec.hi.copy(bb.max).min(M3.sec.full.max);m3SecApply();m3SecUi()}
  else if(a==="shell"){M3.shell=!M3.shell;m3Paint();m3Bar()}else if(a==="grid"){M3.grid=!M3.grid;m3Paint();m3Bar()}
  else if(a==="unhide")m3Unhide();else if(a==="full")m3Full(!M3.root.classList.contains("m3-full"));
  else if(a==="zin")M3.zoomBy(0.75);else if(a==="zout")M3.zoomBy(1.33);else if(a==="snap")m3Snap(v);
  else if(a==="tree")M3.root.classList.toggle("m3-tree-open");else if(a==="treeclose")M3.root.classList.remove("m3-tree-open");else if(a==="propsclose"){M3.root.classList.remove("m3-props-open");if(innerWidth>=1000)m3Select([])}
  else if(a==="pick"){M3.selArea="";m3Select([v]);if(e.detail>1)m3ZoomSel()}
  else if(a==="find"){M3.selArea="";m3Select([v]);m3ZoomSel();M3.root.querySelector(".m3-res").hidden=true;M3.root.classList.remove("m3-tree-open")}
  else if(a==="picktp"){M3.selArea="";const ns=Object.keys(M3.items).filter(n=>{const t=M3.items[n].k==="pipe"&&m3TpOf(M3.items[n]);return t&&t.tp===v});m3Select(ns,{label:v});m3ZoomSel();M3.root.querySelector(".m3-res").hidden=true;M3.root.classList.remove("m3-tree-open")}
  else if(a==="selarea"){e.preventDefault();const g=(M3.groups||[]).find(x=>x.ak===v);if(g){M3.selArea=v;m3Select(g.groups.reduce((s,x)=>s.concat(x.names),[]));m3ZoomSel()}}
  else if(a==="selgrp"){e.preventDefault();const [ak,gn]=v.split("|");const g=(M3.groups||[]).find(x=>x.ak===ak);const gg=g&&g.groups.find(x=>x.g===gn);if(gg){M3.selArea="";m3Select(gg.names,{label:/^TP-/.test(gn)?gn:""});m3ZoomSel()}}
  else if(a==="eye"){M3.hid.has(v)?M3.hid.delete(v):M3.hid.add(v);M3.sel.delete(v);m3Paint();m3Props();m3TreeSync();m3Bar()}
  else if(a==="zoomsel")m3ZoomSel();else if(a==="isolate"){if(M3.sel.size)m3Isolate([...M3.sel])}else if(a==="hidesel"){if(M3.sel.size)m3Hide([...M3.sel])}
  else if(a==="retry"){const c=m3cfg();if(c){M3.key="";m3Mount()}}}
