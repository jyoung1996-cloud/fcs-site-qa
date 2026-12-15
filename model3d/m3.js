/* ---------- model 3D (Navisworks-style viewer; Stage A geometry from drawings, IFC-ready) ----------
   Data: settings.model3d = {dated, link:<aid of model3d.json>, files:{<areaKey>:{aid,name,size}}}.
   model3d.json maps mesh name -> item (tag / line no. / test pack / area), so the geometry can be swapped
   (e.g. IFC converted to GLB) without touching the QA links.  Uses app helpers: S, sett, esc, icon, toast, blobUrl,
   inCloud, mItrs, mStat, itrState, tpItems, tpRes, mdl, assets, putSettings, render. */
const M3={st:"idle",root:null,items:{},mesh:{},byId:{},sel:new Set(),hid:new Set(),mode:"normal",walk:false,measure:null,sec:null,shell:false,grid:true,cache:{}};
const M3_THREE="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js";
const M3_STC={done:0x1f9d55,prog:0xe6a100,open:0xd9302c,bad:0xd9302c,none:0x8c9097,na:0x5f6368};
const M3_BG=0x6b6d68;
function m3cfg(){const c=sett().model3d;return c&&c.link&&c.files?c:null}
function m3el(tag,cls,html){const e=document.createElement(tag);if(cls)e.className=cls;if(html!=null)e.innerHTML=html;return e}
function m3script(src){return new Promise((ok,no)=>{if(window.THREE)return ok();const s=document.createElement("script");s.src=src;s.onload=()=>ok();s.onerror=()=>no(new Error("Could not load the 3D library. Check your signal and try again."));document.head.appendChild(s)})}

/* --- QA links --- */
function m3LineSet(t){/* line numbers a test pack names (ex) and the ones only implied by a "nnnn to nnnn" range (rg) */
  const k="ls:"+t.tp+"|"+t.lines;if(M3.cache[k])return M3.cache[k];const L=String(t.lines||""),ex=new Set(),rg=new Set();let m;
  const re=/(?:^|[-\s,;(])(\d{4})(?:\s*(?:\.\.|to)\s*(\d{4}))?(?=$|[\s,;)])/g;
  while((m=re.exec(L))){ex.add(m[1]);if(m[2]){ex.add(m[2]);const a=+m[1],b=+m[2];if(b>a&&b-a<200)for(let i=a+1;i<b;i++)rg.add(String(i))}}
  return M3.cache[k]={ex,rg}}
function m3TpsOf(it){/* every test pack for a pipe/valve: named in the register first, then the link file, then a range */
  if(!it||(it.k!=="pipe"&&it.k!=="valve"))return [];const k="tps:"+it._n;if(M3.cache[k])return M3.cache[k];const all=tpItems(),ln=it.ln==null?"":String(it.ln);
  let r=ln?all.filter(t=>m3LineSet(t).ex.has(ln)):[];
  if(!r.length&&it.tp){const t=all.find(t=>t.tp===it.tp);if(t)r=[Object.assign({},t,{_link:1})]}
  if(!r.length&&ln)r=all.filter(t=>m3LineSet(t).rg.has(ln)).slice(0,1);
  return M3.cache[k]=r}
function m3TpOf(it){return m3TpsOf(it)[0]||null}
function m3TagLines(r){const k="tl:"+r.id+"|"+r.tag;if(M3.cache[k])return M3.cache[k];const s=new Set();let m;const re=/(?:^|[^0-9])(\d{4})(?:\s*(?:\.\.|to)\s*(\d{4}))?(?![0-9])/g;
  while((m=re.exec(String(r.tag||"")))){s.add(m[1]);if(m[2]){const a=+m[1],b=+m[2];if(b>a&&b-a<200)for(let i=a;i<=b;i++)s.add(String(i))}}return M3.cache[k]=s}
function m3Clean(it,n){if(!it||typeof it!=="object")it={k:"struct",name:n};it._n=n;
  if(it.ln!=null){it.ln=String(it.ln);if(!/^\d{1,6}$/.test(it.ln))delete it.ln}
  if(it.q!=null&&!Array.isArray(it.q))it.q=[String(it.q)];
  if(!Object.prototype.hasOwnProperty.call(M3_CONF,it.conf))delete it.conf;return it}
function m3Hex(s){const m=/^#?([0-9a-f]{6})$/i.exec(String(s&&s.col||""));return m?parseInt(m[1],16):0x9aa0a6}
function m3TpsOfEq(it){const q=(it.q||[it.tag]).map(mNorm).filter(t=>t.length>=5);return q.length?tpItems().filter(t=>q.some(x=>mNorm(t.desc+" "+t.lines).includes(x))):[]}
function m3Welds(it){if(!it||!it.ln)return [];const re=new RegExp("(^|[^0-9])"+it.ln+"([^0-9]|$)");
  return S.itrs.filter(r=>(r.tpl==="M1.T092"||r.tpl==="M1.T091")&&re.test(String(r.tag||"")))}
function m3Itrs(it){if(!it)return [];
  if(it.k==="eq"||it.k==="valve"){const M=mdl();const live=M&&M.items&&M.items[it.id];return mItrs(live||it)}
  if(it.k==="pipe"){const w=m3Welds(it);const seen=new Set(w.map(r=>r.id));const keys=[it.ln?"PE1-"+it.ln:"",it.iso&&it.ln?it.iso+"-"+it.ln:""].filter(Boolean).map(mNorm);
    const t=m3TpOf(it);const tk=t?mNorm(t.tp):"";
    const o=S.itrs.filter(r=>{if(seen.has(r.id))return false;const x=mNorm([r.tag,r.title,r.no].join(" "));return keys.some(k=>x.includes(k))||(tk&&x.includes(tk))||(it.ln&&r.tpl!=="M1.T092"&&r.tpl!=="M1.T091"&&/PE1|^\s*\d{4}\b/.test(String(r.tag||""))&&m3TagLines(r).has(String(it.ln)))});
    return w.concat(o)}
  return []}
function m3Stat(it){const k="st:"+it._n;if(M3.cache[k])return M3.cache[k];const rs=m3Itrs(it);const st=mStat(rs);st.rs=rs;return M3.cache[k]=st}
function m3WeldStat(it){if(it.k!=="pipe")return "na";const w=m3Welds(it);if(!w.length)return "none";const d=w.filter(r=>{const s=itrState(r).s;return s==="Closed"||s==="FCS complete"}).length;return d===w.length?"done":d?"prog":"open"}
function m3TpCol(tp){let h=0;for(let i=0;i<tp.length;i++)h=(h*31+tp.charCodeAt(i))>>>0;const c=new THREE.Color();c.setHSL((h%360)/360,0.72,0.5);return c.getHex()}
function m3ItemColor(it){const m=M3.mode;
  if(m==="itr"){if(it.k==="struct")return M3_STC.na;return M3_STC[m3Stat(it).cls]}
  if(m==="tp"||m==="tpres"){if(it.k==="struct")return M3_STC.na;let t=m3TpOf(it);if(!t&&it.k==="eq"){const ts=m3TpsOfEq(it);t=ts[0]||null}
    if(!t)return M3_STC.na;if(m==="tp")return m3TpCol(t.tp);const r=tpRes(t)[0];return r==="done"?M3_STC.done:r==="bad"?M3_STC.bad:M3_STC.prog}
  if(m==="weld"){return M3_STC[m3WeldStat(it)]}
  if(m==="svc"){if(it.k!=="pipe")return M3_STC.na;return m3Hex((M3.link.services||{})[it.svc])}
  return null}

/* --- GLB (uncompressed glTF 2.0 binary) --- */
function m3ParseGlb(buf){const dv=new DataView(buf);if(dv.getUint32(0,true)!==0x46546C67)throw new Error("Not a GLB file");
  let off=12,json=null,bin=null;while(off<buf.byteLength){const len=dv.getUint32(off,true),type=dv.getUint32(off+4,true);off+=8;
    if(type===0x4E4F534A)json=JSON.parse(new TextDecoder().decode(new Uint8Array(buf,off,len)));else if(type===0x004E4942)bin=buf.slice(off,off+len);off+=len}
  if(!json||!bin)throw new Error("GLB file is missing its data");
  const need=(json.extensionsRequired||[]).filter(x=>x!=="KHR_mesh_quantization"&&x!=="KHR_materials_unlit");if(need.length)throw new Error("This GLB uses "+need.join(", ")+". Export it without compression.");
  const T={5120:Int8Array,5121:Uint8Array,5122:Int16Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array},N={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16};
  const acc=i=>{const a=json.accessors[i],v=json.bufferViews[a.bufferView],C=T[a.componentType],n=N[a.type],o=(v.byteOffset||0)+(a.byteOffset||0);
    const stride=v.byteStride||0,sz=C.BYTES_PER_ELEMENT*n;let arr;
    if(stride&&stride!==sz){arr=new C(a.count*n);const d=new DataView(bin);const rd={5120:"getInt8",5121:"getUint8",5122:"getInt16",5123:"getUint16",5125:"getUint32",5126:"getFloat32"}[a.componentType];
      for(let k=0;k<a.count;k++)for(let c=0;c<n;c++)arr[k*n+c]=d[rd](o+k*stride+c*C.BYTES_PER_ELEMENT,true)}
    else arr=new C(bin.slice(o,o+a.count*sz));
    return {arr,n,norm:!!a.normalized}};
  const mats=(json.materials||[]).map(m=>{const p=m.pbrMetallicRoughness||{},c=p.baseColorFactor||[1,1,1,1];return {col:new THREE.Color(c[0],c[1],c[2]),a:m.alphaMode==="BLEND"?c[3]:1,ds:!!m.doubleSided}});
  const geo=(json.meshes||[]).map(m=>m.primitives.map(p=>{const g=new THREE.BufferGeometry();const A=p.attributes;
    const P=acc(A.POSITION);g.setAttribute("position",new THREE.BufferAttribute(P.arr,3,P.norm));
    if(A.NORMAL!=null){const X=acc(A.NORMAL);g.setAttribute("normal",new THREE.BufferAttribute(X.arr,3,X.norm))}
    if(A.COLOR_0!=null){const X=acc(A.COLOR_0);g.setAttribute("color",new THREE.BufferAttribute(X.arr,X.n,X.norm))}
    if(p.indices!=null)g.setIndex(new THREE.BufferAttribute(acc(p.indices).arr,1));
    if(A.NORMAL==null)g.computeVertexNormals();g.computeBoundingSphere();g.computeBoundingBox();
    return {g,mat:p.material!=null?mats[p.material]:{col:new THREE.Color(0.7,0.7,0.7),a:1,ds:false},vc:A.COLOR_0!=null}}));
  const out=new THREE.Group();const mk=i=>{const n=json.nodes[i];const o=new THREE.Group();o.name=n.name||"";
    if(n.matrix)o.applyMatrix4(new THREE.Matrix4().fromArray(n.matrix));else{if(n.translation)o.position.fromArray(n.translation);if(n.rotation)o.quaternion.fromArray(n.rotation);if(n.scale)o.scale.fromArray(n.scale)}
    if(n.mesh!=null)o.userData.prims=geo[n.mesh];(n.children||[]).forEach(c=>o.add(mk(c)));return o};
  ((json.scenes||[{}])[json.scene||0].nodes||[]).forEach(i=>out.add(mk(i)));return out}

/* --- scene --- */
function m3Mat(key,make){return M3.mats[key]||(M3.mats[key]=make())}
function m3BaseMat(p){if(p.a<1)return m3Mat("a"+p.a+p.ds+p.vc+p.col.getHexString(),()=>new THREE.MeshLambertMaterial({vertexColors:p.vc,color:p.vc?0xffffff:p.col,transparent:true,opacity:p.a,side:THREE.DoubleSide,depthWrite:false}));
  if(p.vc)return m3Mat("vc"+p.ds,()=>new THREE.MeshLambertMaterial({vertexColors:true,side:p.ds?THREE.DoubleSide:THREE.FrontSide}));
  return m3Mat("c"+p.col.getHexString()+p.ds,()=>new THREE.MeshLambertMaterial({color:p.col,side:p.ds?THREE.DoubleSide:THREE.FrontSide}))}
function m3FlatMat(hex){return m3Mat("f"+hex,()=>new THREE.MeshLambertMaterial({color:hex,side:THREE.DoubleSide}))}
function m3AutoItem(name){/* meshes not in the link file (e.g. an IFC export): link by any known tag or line no. found in the name */
  const up=mNorm(name);for(const id in M3.byId){const it=M3.byId[id];const t=mNorm(it.tag);if(t.length>=5&&up.includes(t))return Object.assign({},it,{_auto:1})}
  const m=String(name).match(/(\d{5})-(\d{4})/)||String(name).match(/PE1-(\d{4})/);if(m){const ln=m[2]||m[1];return {k:"pipe",id:name,tag:name,name:"Pipe",ln,iso:m[2]?m[1]:"",line:name,area:"",_auto:1}}
  return {k:"struct",id:name,tag:"",name:name||"Unnamed part",area:"",grp:"Other"}}
function m3AddGlb(group,fileKey){const add=[];group.traverse(o=>{if(o.userData.prims)add.push(o)});
  group.updateMatrixWorld(true);
  add.forEach(o=>{let it=M3.link.items[o.name]||(M3.link.alias&&M3.link.items[M3.link.alias[o.name]]);if(!it){it=m3AutoItem(o.name);it.f=fileKey;M3.link.items[o.name]=it}
    it._n=o.name;if(!it.f)it.f=fileKey;const ms=[];
    o.userData.prims.forEach(p=>{const m=new THREE.Mesh(p.g,m3BaseMat(p));m.userData.base=m.material;m.userData.n=o.name;o.add(m);ms.push(m)});
    M3.mesh[o.name]=ms;M3.items[o.name]=it;if(it.id&&!M3.byId[it.id])M3.byId[it.id]=it;
    if(it.shell&&!M3.shell)ms.forEach(m=>m.visible=false)});
  M3.scene.add(group);m3Bounds();M3.need=true}
function m3Bounds(){const b=new THREE.Box3();let any=false;for(const n in M3.mesh){if(M3.items[n].shell)continue;M3.mesh[n].forEach(m=>{b.expandByObject(m);any=true})}if(any)M3.box=b}
function m3ItemBox(names){const b=new THREE.Box3();names.forEach(n=>(M3.mesh[n]||[]).forEach(m=>b.expandByObject(m)));return b}
function m3Visible(n){const it=M3.items[n];if(!it)return false;if(M3.hid.has(n))return false;if(it.shell&&!M3.shell)return false;if(it.id==="gridlines"&&!M3.grid)return false;return true}
function m3Paint(){for(const n in M3.mesh){const it=M3.items[n],vis=m3Visible(n),sel=M3.sel.has(n);let mat=null;
    if(sel)mat=m3Mat("sel",()=>new THREE.MeshLambertMaterial({color:0x2f7fff,emissive:0x0b2a66,side:THREE.DoubleSide}));
    else if(M3.mode!=="normal"&&!it.shell&&it.id!=="gridlines"){const c=m3ItemColor(it);if(c!=null)mat=m3FlatMat(c)}
    M3.mesh[n].forEach(m=>{m.visible=vis;m.material=mat||m.userData.base})}
  M3.need=true}
function m3Init(){const R=M3.root,st=R.querySelector(".m3-stage");
  const r=M3.renderer=new THREE.WebGLRenderer({antialias:true,alpha:false,preserveDrawingBuffer:true});r.setPixelRatio(Math.min(2,window.devicePixelRatio||1));r.setClearColor(M3_BG);r.localClippingEnabled=true;
  M3.canvas=r.domElement;M3.canvas.className="m3-canvas";M3.canvas.setAttribute("aria-label","3D model. Drag to orbit, right-drag or two fingers to pan, wheel or pinch to zoom, tap an item to select it.");M3.canvas.tabIndex=0;st.insertBefore(M3.canvas,st.firstChild);
  M3.scene=new THREE.Scene();M3.cam=new THREE.PerspectiveCamera(27,2,0.3,2000);M3.scene.add(M3.cam);
  M3.scene.add(new THREE.HemisphereLight(0xffffff,0x555555,0.72));const hl=new THREE.DirectionalLight(0xffffff,0.55);hl.position.set(0.4,0.8,1);M3.cam.add(hl);
  M3.mats={};M3.tgt=new THREE.Vector3(52,4.5,20);M3.hfov=50;M3.ray=new THREE.Raycaster();
  M3.cam.position.set(120,70,90);M3.cam.lookAt(M3.tgt);
  new ResizeObserver(()=>m3Resize()).observe(st);m3Resize();m3Controls();
  M3.canvas.addEventListener("webglcontextrestored",()=>{M3.need=true});document.addEventListener("visibilitychange",()=>{if(!document.hidden)M3.need=true});
  window.addEventListener("blur",()=>{M3.keys={};M3.joy={x:0,y:0}});
  const loop=()=>{requestAnimationFrame(loop);if(!M3.root.isConnected){if(M3.root.classList.contains("m3-full")){M3.root.classList.remove("m3-full");document.documentElement.classList.remove("m3-lock")}return}m3Walk();if(M3.anim)m3AnimStep();if(M3.need){M3.need=false;M3.renderer.render(M3.scene,M3.cam);m3Overlay()}};loop()}
function m3Resize(){const st=M3.root.querySelector(".m3-stage");const w=st.clientWidth,h=st.clientHeight;if(!w||!h)return;M3.renderer.setSize(w,h,false);M3.cam.aspect=w/h;m3Fov();M3.need=true}
function m3Fov(){/* keep the saved view's frame (hfov at 1389x709) inside the window whatever its shape */
  const t=Math.tan(M3.hfov*Math.PI/360);const v0=2*Math.atan(t*709/1389),v1=2*Math.atan(t/M3.cam.aspect);M3.cam.fov=Math.max(v0,v1)*180/Math.PI;M3.cam.updateProjectionMatrix()}

/* --- camera moves --- */
function m3Fly(pos,look,opt){opt=opt||{};const c=M3.cam;M3.anim={t0:performance.now(),d:opt.d==null?600:opt.d,p0:c.position.clone(),p1:pos.clone(),l0:M3.tgt.clone(),l1:look.clone(),u0:c.up.clone(),u1:(opt.up||new THREE.Vector3(0,1,0)).clone(),h0:M3.hfov,h1:opt.hfov||M3.hfov};
  if(matchMedia("(prefers-reduced-motion: reduce)").matches)M3.anim.d=0;M3.need=true}
function m3AnimStep(){const a=M3.anim;let k=a.d?Math.min(1,(performance.now()-a.t0)/a.d):1;const e=k<0.5?2*k*k:1-Math.pow(-2*k+2,2)/2;
  M3.cam.position.lerpVectors(a.p0,a.p1,e);M3.tgt.lerpVectors(a.l0,a.l1,e);M3.cam.up.lerpVectors(a.u0,a.u1,e).normalize();M3.hfov=a.h0+(a.h1-a.h0)*e;m3Fov();M3.cam.lookAt(M3.tgt);M3.need=true;if(k>=1)M3.anim=null}
function m3View(id){const v=(M3.link.views||[]).find(x=>x.id===id);if(!v)return;M3.view=id;if(M3.walk)m3SetWalk(false);
  let up=v.up?new THREE.Vector3().fromArray(v.up):null;const P=new THREE.Vector3().fromArray(v.pos),Lk=new THREE.Vector3().fromArray(v.look);
  if(v.roll&&window.__m3roll){/* check renders only: reproduce the screenshot camera's roll */const d=Lk.clone().sub(P).normalize();up=new THREE.Vector3(0,1,0).applyAxisAngle(d,-v.roll*Math.PI/180)}
  m3Fly(P,Lk,{hfov:v.hfov||50,up});m3Bar()}
function m3Home(){if(M3.link.views&&M3.link.views.length)return m3View(M3.link.views[0].id);m3FitBox(M3.box)}
function m3FitBox(b,keepDir){if(!b||b.isEmpty())return;const c=b.getCenter(new THREE.Vector3()),s=b.getSize(new THREE.Vector3());const rad=Math.max(1.2,s.length()/2);
  const vf=M3.cam.fov*Math.PI/360,hf=Math.atan(Math.tan(vf)*M3.cam.aspect);const dist=rad/Math.sin(Math.min(vf,hf))*1.15;
  let dir=M3.cam.position.clone().sub(M3.tgt);if(!keepDir||dir.lengthSq()<1e-6)dir.set(0.55,0.6,0.58);if(M3.walk)m3SetWalk(false);
  if(dir.y<0.15*dir.length())dir.y=0.35*dir.length();dir.normalize();m3Fly(c.clone().add(dir.multiplyScalar(dist)),c)}
function m3ZoomSel(){if(M3.sel.size)m3FitBox(m3ItemBox([...M3.sel]),true)}

/* --- controls: orbit / pan / zoom, touch, walk --- */
function m3Controls(){const el=M3.canvas;const P=new Map();let mode=null,moved=0,last=null,pinch=null,down=null;
  const orbit=(dx,dy)=>{const c=M3.cam,off=c.position.clone().sub(M3.tgt);const sp=new THREE.Spherical().setFromVector3(off);
    if(M3.walk){const dir=M3.tgt.clone().sub(c.position);const s2=new THREE.Spherical().setFromVector3(dir);s2.theta-=dx*0.005;s2.phi=Math.max(0.2,Math.min(Math.PI-0.2,s2.phi+dy*0.005));M3.tgt.copy(c.position).add(new THREE.Vector3().setFromSpherical(s2));c.lookAt(M3.tgt);M3.need=true;return}
    c.up.set(0,1,0);sp.theta-=dx*0.006;sp.phi=Math.max(0.03,Math.min(Math.PI-0.03,sp.phi-dy*0.006));c.position.copy(M3.tgt).add(new THREE.Vector3().setFromSpherical(sp));c.lookAt(M3.tgt);M3.need=true};
  const pan=(dx,dy)=>{const c=M3.cam;const d=c.position.distanceTo(M3.tgt);const k=2*d*Math.tan(c.fov*Math.PI/360)/el.clientHeight;
    const x=new THREE.Vector3().setFromMatrixColumn(c.matrix,0),y=new THREE.Vector3().setFromMatrixColumn(c.matrix,1);const mv=x.multiplyScalar(-dx*k).add(y.multiplyScalar(dy*k));
    if(M3.walk)mv.y=0;c.position.add(mv);M3.tgt.add(mv);M3.need=true};
  const zoom=(f,cx,cy)=>{const c=M3.cam;if(M3.walk){const dir=M3.tgt.clone().sub(c.position);dir.y=0;dir.normalize().multiplyScalar((1-f)*8);c.position.add(dir);M3.tgt.add(dir);M3.need=true;return}
    const off=c.position.clone().sub(M3.tgt);const d0=off.length(),d1=Math.max(0.8,Math.min(900,d0*f));
    if(cx!=null){const r=el.getBoundingClientRect();const nx=((cx-r.left)/r.width)*2-1,ny=-((cy-r.top)/r.height)*2+1;const k=(d0-d1)*Math.tan(c.fov*Math.PI/360);
      const x=new THREE.Vector3().setFromMatrixColumn(c.matrix,0),y=new THREE.Vector3().setFromMatrixColumn(c.matrix,1);const sh=x.multiplyScalar(nx*k*c.aspect).add(y.multiplyScalar(ny*k));M3.tgt.add(sh)}
    c.position.copy(M3.tgt).add(off.setLength(d1));c.lookAt(M3.tgt);M3.need=true};
  M3.zoomBy=f=>zoom(f);
  el.addEventListener("contextmenu",e=>e.preventDefault());
  el.addEventListener("pointerdown",e=>{el.setPointerCapture(e.pointerId);P.set(e.pointerId,{x:e.clientX,y:e.clientY});M3.anim=null;moved=0;down={x:e.clientX,y:e.clientY,t:performance.now()};
    if(P.size===1){mode=(e.button===2||e.button===1||e.shiftKey)?"pan":"orbit";last={x:e.clientX,y:e.clientY}}
    else if(P.size===2){mode="pinch";const a=[...P.values()];pinch={d:Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y),cx:(a[0].x+a[1].x)/2,cy:(a[0].y+a[1].y)/2}}});
  el.addEventListener("pointermove",e=>{if(!P.has(e.pointerId)){if(e.pointerType==="mouse")m3Hover(e);return}P.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(mode==="pinch"&&P.size>=2){const a=[...P.values()];const d=Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y),cx=(a[0].x+a[1].x)/2,cy=(a[0].y+a[1].y)/2;
      if(pinch.d>0&&d>0)zoom(pinch.d/d,cx,cy);pan(cx-pinch.cx,cy-pinch.cy);pinch={d,cx,cy};moved=99;return}
    if(!last)return;const dx=e.clientX-last.x,dy=e.clientY-last.y;moved+=Math.abs(dx)+Math.abs(dy);last={x:e.clientX,y:e.clientY};if(moved<4)return;
    if(mode==="pan")pan(dx,dy);else orbit(dx,dy)});
  const up=e=>{const had=P.has(e.pointerId);P.delete(e.pointerId);if(!had)return;if(P.size===1){mode="orbit";const a=[...P.values()][0];last={x:a.x,y:a.y};moved=99;return}
    if(P.size===0){if(moved<6&&down&&e.type==="pointerup"&&e.button!==2)m3Click(e);mode=null;last=null}};
  el.addEventListener("pointerup",up);el.addEventListener("pointercancel",up);el.addEventListener("lostpointercapture",up);M3.ptrReset=()=>{P.clear();mode=null;last=null};
  el.addEventListener("wheel",e=>{e.preventDefault();M3.anim=null;zoom(Math.pow(1.0016,e.deltaY*(e.deltaMode===1?30:1)),e.clientX,e.clientY)},{passive:false});
  el.addEventListener("dblclick",e=>{const h=m3Pick(e);if(h){m3Select([h.n]);m3ZoomSel()}});
  M3.keys={};const kd=e=>{if(!M3.root.isConnected)return;const k=String(e.key||"").toLowerCase();const inField=/INPUT|TEXTAREA|SELECT/.test((e.target.tagName||""));
    if(inField&&!(e.type==="keydown"&&k==="escape"&&!(e.target.type==="search"&&e.target.value)))return;
    if(e.type==="keydown"){if(k==="escape"){if(M3.measure){m3SetMeasure(false);return}if(M3.root.classList.contains("m3-full")){m3Full(false);return}if(M3.sel.size){m3Select([]);return}}
      if(inField)return;if(document.activeElement!==M3.canvas&&!M3.walk)return;
      if(k==="h"&&M3.sel.size){m3Hide([...M3.sel]);return}if(k==="f"){m3ZoomSel();return}}
    if(["w","a","s","d","arrowup","arrowdown","arrowleft","arrowright"].includes(k)&&M3.walk){M3.keys[k]=e.type==="keydown";e.preventDefault()}};
  window.addEventListener("keydown",kd);window.addEventListener("keyup",kd)}
function m3Walk(){if(!M3.walk)return;const K=M3.keys||{},J=M3.joy||{x:0,y:0};let f=(K.w||K.arrowup?1:0)-(K.s||K.arrowdown?1:0)+J.y,s=(K.d||K.arrowright?1:0)-(K.a||K.arrowleft?1:0)+J.x;if(!f&&!s)return;
  const now=performance.now(),dt=Math.min(0.1,(now-(M3.wt||now))/1000)||0.016;M3.wt=now;const c=M3.cam;const dir=M3.tgt.clone().sub(c.position);dir.y=0;dir.normalize();const rt=new THREE.Vector3(-dir.z,0,dir.x);
  const mv=dir.multiplyScalar(f*4*dt).add(rt.multiplyScalar(s*3*dt));c.position.add(mv);M3.tgt.add(mv);M3.need=true}
function m3SetWalk(on){M3.walk=on;M3.wt=0;M3.keys={};M3.joy={x:0,y:0};const c=M3.cam,ffl=(M3.link.frame||{}).ffl||3.47;
  if(on){let p;if(M3.sel.size){p=m3ItemBox([...M3.sel]).getCenter(new THREE.Vector3())}else p=M3.tgt.clone();const dir=M3.tgt.clone().sub(c.position);dir.y=0;if(dir.lengthSq()<1e-6)dir.set(1,0,0);dir.normalize();
    const pos=new THREE.Vector3(p.x-dir.x*6,ffl+1.7,p.z-dir.z*6);M3.hfov=75;m3Fly(pos,new THREE.Vector3(pos.x+dir.x*5,ffl+1.5,pos.z+dir.z*5),{hfov:75})}
  else{M3.hfov=50;m3Fov();const dir=M3.tgt.clone().sub(c.position).normalize();M3.tgt.copy(c.position).add(dir.multiplyScalar(12))}
  m3Bar();M3.need=true}

/* --- picking, selection, visibility --- */
function m3Pick(e){const r=M3.canvas.getBoundingClientRect();const v=new THREE.Vector2(((e.clientX-r.left)/r.width)*2-1,-((e.clientY-r.top)/r.height)*2+1);M3.ray.setFromCamera(v,M3.cam);
  const objs=[];for(const n in M3.mesh){const it=M3.items[n];if(m3Visible(n)&&it.id!=="gridlines"&&(M3.measure||it.grp!=="Slab"))M3.mesh[n].forEach(m=>objs.push(m))}
  const planes=M3.renderer.clippingPlanes||[];const hits=M3.ray.intersectObjects(objs,false);
  for(const h of hits){if(planes.every(p=>p.distanceToPoint(h.point)>=0)){const it=M3.items[h.object.userData.n];if(it&&it.shell)continue;return {n:h.object.userData.n,p:h.point}}}return null}
function m3Click(e){const h=m3Pick(e);if(M3.measure){if(h)m3MeasurePt(h.p);return}
  if(!h){if(!(e.ctrlKey||e.metaKey))m3Select([]);return}
  if(e.ctrlKey||e.metaKey){const s=new Set(M3.sel);s.has(h.n)?s.delete(h.n):s.add(h.n);m3Select([...s])}else m3Select(M3.sel.size===1&&M3.sel.has(h.n)?[]:[h.n]);}
function m3Hover(e){if(M3.hoverT)return;M3.hoverT=setTimeout(()=>{M3.hoverT=0;const tip=M3.root.querySelector(".m3-tip");if(!M3.root.isConnected)return;const h=m3Pick(e);
    if(!h){tip.hidden=true;M3.canvas.style.cursor="";return}const it=M3.items[h.n];const r=M3.root.querySelector(".m3-stage").getBoundingClientRect();
    tip.textContent=(it.tag||it.name||h.n)+(it.tag&&it.name?" · "+it.name:"");tip.style.left=(e.clientX-r.left+14)+"px";tip.style.top=(e.clientY-r.top+14)+"px";tip.hidden=false;M3.canvas.style.cursor="pointer"},60)}
function m3Select(names,opt){M3.sel=new Set(names.filter(n=>M3.items[n]));M3.selLabel=(opt&&opt.label)||"";m3Paint();m3Props();m3TreeSync();
  if(M3.sel.size&&innerWidth<1000)M3.root.classList.add("m3-props-open")}
function m3Hide(names){names.forEach(n=>M3.hid.add(n));M3.sel=new Set();m3Paint();m3Props();m3TreeSync();m3Bar()}
function m3Isolate(names){const keep=new Set(names);M3.hid=new Set(Object.keys(M3.items).filter(n=>!keep.has(n)&&!M3.items[n].shell&&M3.items[n].id!=="gridlines"));m3Paint();m3TreeSync();m3Bar();m3FitBox(m3ItemBox(names),true)}
function m3Unhide(){M3.hid=new Set();m3Paint();m3TreeSync();m3Bar()}

/* --- section box --- */
function m3Section(on){if(!on){M3.sec=null;M3.renderer.clippingPlanes=[];M3.need=true;m3Bar();m3SecUi();return}
  const b=M3.box.clone().expandByScalar(0.5);M3.sec={lo:b.min.clone(),hi:b.max.clone(),full:b};m3SecApply();m3Bar();m3SecUi()}
function m3SecApply(){const s=M3.sec;if(!s)return;const P=THREE.Plane,V=THREE.Vector3;
  M3.renderer.clippingPlanes=[new P(new V(1,0,0),-s.lo.x),new P(new V(-1,0,0),s.hi.x),new P(new V(0,1,0),-s.lo.y),new P(new V(0,-1,0),s.hi.y),new P(new V(0,0,1),-s.lo.z),new P(new V(0,0,-1),s.hi.z)];M3.need=true}
function m3SecUi(){const box=M3.root.querySelector(".m3-sec");const s=M3.sec;box.hidden=!s;if(!s)return;const f=s.full;
  const row=(ax,l,a,b)=>'<div class="m3-secrow"><span>'+l+'</span><input type="range" aria-label="'+l+' from" data-m3sec="'+ax+'lo" min="'+f.min[ax].toFixed(1)+'" max="'+f.max[ax].toFixed(1)+'" step="0.1" value="'+s.lo[ax].toFixed(1)+'"><input type="range" aria-label="'+l+' to" data-m3sec="'+ax+'hi" min="'+f.min[ax].toFixed(1)+'" max="'+f.max[ax].toFixed(1)+'" step="0.1" value="'+s.hi[ax].toFixed(1)+'"></div>';
  box.innerHTML='<div class="m3-sech"><b>Section box</b><span><button type="button" data-m3="secfit">Fit to selection</button><button type="button" data-m3="secreset">Reset</button><button type="button" data-m3="section" aria-label="Close section box">'+icon("x",14)+'</button></span></div>'+row("x","F1 → F15")+row("z","FA → FJ")+row("y","Height")}

/* --- measure --- */
function m3DropMg(){if(M3.mg){M3.mg.traverse(o=>{if(o.geometry)o.geometry.dispose();if(o.material)o.material.dispose()});M3.scene.remove(M3.mg);M3.mg=null}}
function m3SetMeasure(on){m3DropMg();M3.measure=on?{pts:[]}:null;M3.root.querySelector(".m3-meas").hidden=true;M3.canvas.style.cursor=on?"crosshair":"";m3Bar();M3.need=true;
  if(on)m3Note("Measure: tap the first point, then the second.");else m3Note("")}
function m3MeasurePt(p){const m=M3.measure;if(m.pts.length>=2){m.pts=[];m3DropMg()}m.pts.push(p.clone());
  if(!M3.mg){M3.mg=new THREE.Group();M3.scene.add(M3.mg)}const sph=new THREE.Mesh(new THREE.SphereGeometry(0.09,12,8),new THREE.MeshBasicMaterial({color:0xffe600,depthTest:false}));sph.position.copy(p);sph.renderOrder=9;M3.mg.add(sph);
  if(m.pts.length===2){const g=new THREE.BufferGeometry().setFromPoints(m.pts);const l=new THREE.Line(g,new THREE.LineBasicMaterial({color:0xffe600,depthTest:false}));l.renderOrder=9;M3.mg.add(l);
    const d=m.pts[1].clone().sub(m.pts[0]);m.text=d.length().toFixed(2)+" m";m.sub="along F "+Math.abs(d.x).toFixed(2)+" · across "+Math.abs(d.z).toFixed(2)+" · height "+Math.abs(d.y).toFixed(2);m3Note("Distance "+m.text+" ("+m.sub+" m). Tap again for a new measurement.")}
  else m3Note("Now tap the second point.");M3.need=true}
function m3Note(t){const n=M3.root.querySelector(".m3-note");n.textContent=t;n.hidden=!t}

/* --- overlays: measure label, compass --- */
function m3Overlay(){const c=M3.cam,st=M3.root.querySelector(".m3-stage");const w=st.clientWidth,h=st.clientHeight;
  const lab=M3.root.querySelector(".m3-meas");const m=M3.measure;
  if(m&&m.pts.length===2){const mid=m.pts[0].clone().add(m.pts[1]).multiplyScalar(0.5).project(c);lab.hidden=mid.z>1;lab.style.left=((mid.x+1)/2*w)+"px";lab.style.top=((1-mid.y)/2*h)+"px";lab.textContent=m.text}else lab.hidden=true;
  const cv=M3.root.querySelector(".m3-compass canvas");const g=cv.getContext("2d");const S2=cv.width,R=S2/2;g.clearRect(0,0,S2,S2);
  g.beginPath();g.arc(R,R,R-2,0,7);g.fillStyle="rgba(20,22,26,.62)";g.fill();
  const q=c.quaternion.clone().invert();const fr=M3.link.frame||{};const nx=fr.u?fr.u[1]:0.81,nz=fr.v?fr.v[1]:-0.58;
  const ax=[["F15",1,0,0,"#ffb04a"],["F1",-1,0,0,"#ffb04a"],["FJ",0,0,1,"#7fd0ff"],["FA",0,0,-1,"#7fd0ff"],["N",nx,0,nz,"#ffffff"]];
  const pts=ax.map(a=>{const v=new THREE.Vector3(a[1],a[2],a[3]).normalize().applyQuaternion(q);return {l:a[0],x:R+v.x*(R-17),y:R-v.y*(R-17),z:v.z,c:a[4]}}).sort((a,b)=>a.z-b.z);
  g.font="700 11px Arial";g.textAlign="center";g.textBaseline="middle";
  pts.forEach(p=>{g.strokeStyle=p.c;g.globalAlpha=p.z<0?0.55:1;g.lineWidth=p.l==="N"?1:2;g.setLineDash(p.l==="N"?[3,3]:[]);g.beginPath();g.moveTo(R,R);g.lineTo(p.x,p.y);g.stroke();g.setLineDash([]);g.fillStyle=p.c;g.fillText(p.l,R+(p.x-R)*1.24,R+(p.y-R)*1.24)});g.globalAlpha=1}
function m3Snap(dir){const b=M3.box,c=b.getCenter(new THREE.Vector3()),r=b.getSize(new THREE.Vector3()).length()/2;const vf=M3.cam.fov*Math.PI/360;const d=r/Math.sin(Math.min(vf,Math.atan(Math.tan(vf)*M3.cam.aspect)))*1.05;
  const D={F1:[-1,0.35,0],F15:[1,0.35,0],FA:[0,0.35,-1],FJ:[0,0.35,1],top:[0,1,0.0001]}[dir];const v=new THREE.Vector3().fromArray(D).normalize().multiplyScalar(d);if(M3.walk)m3SetWalk(false);
  m3Fly(c.clone().add(v),c,{up:dir==="top"?new THREE.Vector3(0,0,-1):null})}
