"""patch.py <src index.html> <dst index.html> : add the 3D Model page to the FCS Site QA app (idempotent: refuses a file already patched)."""
import sys,os
HERE=os.path.dirname(os.path.abspath(__file__))
src,dst=sys.argv[1],sys.argv[2]
h=open(src,encoding='utf-8').read()
assert 'const M3={' not in h,'already patched'
def rep(old,new):
    global h
    assert h.count(old)==1,(old[:80],h.count(old)); h=h.replace(old,new)
css=open(os.path.join(HERE,'m3.css'),encoding='utf-8').read()
js=open(os.path.join(HERE,'m3.js'),encoding='utf-8').read()+'\n'+open(os.path.join(HERE,'m3b.js'),encoding='utf-8').read()
# 1 styles: after the existing model styles block
i=h.index('.mtabs{'); j=h.index('</style>',i); h=h[:j]+css+h[j:]
# 2 code: before the Model page
rep('function viewModel(){\n  const M=mdl();', js+'''
function m3TabOn(){return S.mtab?S.mtab==="3d":!!m3cfg()}
function m3Tabs(on){if(!m3cfg()&&!S.canEdit)return "";return '<div class="mtabs" role="tablist" aria-label="Model type"><button role="tab" data-act="mtab" data-v="3d" aria-selected="'+on+'">3D model</button><button role="tab" data-act="mtab" data-v="pics" aria-selected="'+!on+'">Pictures</button></div>'}
function viewModel(){
  const M=mdl();''')
rep('''let h=head("Model","Screenshots of the Navisworks model with the equipment and test packs pinned. Tap a pin to see its ITRs, test pack and job pack.","");
  if(!S.loaded)return h+loadingOr("");''',
'''const m3on=m3TabOn()&&(!!m3cfg()||S.canEdit);
  let h=head("Model",m3on?"3D model of the MFRO building. Tap an item to see its ITRs, test pack and job pack.":"Screenshots of the Navisworks model with the equipment and test packs pinned. Tap a pin to see its ITRs, test pack and job pack.","")+m3Tabs(m3on);
  if(!S.loaded)return h+loadingOr("");
  if(m3on){requestAnimationFrame(m3Mount);return h+'<div id="m3host"></div>'}''')
# 3 actions
rep('if(a==="mview"){S.mv=b.dataset.v;S.mpin="";', 'if(a==="mtab"){S.mtab=b.dataset.v;render();return}\n  if(a==="m3go"){S.view="model";S.mtab="3d";S.openGrp={};render();m3Goto(b.dataset.v);window.scrollTo(0,0);return}\n  if(a==="mview"){S.mtab="pics";S.mv=b.dataset.v;S.mpin="";')
open(dst,'w',encoding='utf-8').write(h); print('patched',dst,len(h),'bytes (+%d)'%(len(h)-os.path.getsize(src)))
