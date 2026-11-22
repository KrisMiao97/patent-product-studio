(() => {
  'use strict';
  const P=window.PRODUCT ? {...window.PRODUCT} : null, $=id=>document.getElementById(id);
  const root=$('scene'), fail=message=>{$('fallback').hidden=false;$('fallback').textContent=message;};
  if(!P){fail('没有读取到产品资料。请检查 product.js。');return;}
  const modeNames={whole:'整机视图',explode:'分解视图',work:'工作原理'};
  const clamp=(n,l=0,h=1)=>Math.max(l,Math.min(h,n));
  const sources=new Map(), ids=new Set(), evidenceRequired=new Set(['型号已确认','专利实施例','条件推断']);
  const allowed=new Set([...evidenceRequired,'细节未知','教学示意']);
  function validate(){
    for(const s of P.sources){
      const url=new URL(s.url,location.href);
      if(!s.id||sources.has(s.id)||!s.label||!s.url||!['https:','http:','file:'].includes(url.protocol))throw Error('来源缺少名称、链接或含重复编号');
      sources.set(s.id,s);
    }
    if(!P.parts.length)throw Error('需要至少一个可查看的部件');
    for(const p of P.parts){
      if(!p.id||ids.has(p.id)||!p.name||!p.notes?.length)throw Error('部件标识、名称或依据缺失');ids.add(p.id);
      for(const n of p.notes){
        if(!allowed.has(n.status)||!n.text)throw Error(p.name+' 的依据类别或说明缺失');
        if(evidenceRequired.has(n.status)&&!n.refs?.length)throw Error(p.name+' 的陈述缺少来源');
        for(const r of n.refs||[])if(!sources.has(r.id)||!r.where)throw Error(p.name+' 的来源或定位无效');
      }
    }
    for(const item of P.studies||[]){
      const view=item.view;
      if(!item.label||!item.title||!item.text||!ids.has(item.part)||!Object.hasOwn(modeNames,item.mode)
        ||!Number.isFinite(item.at)||item.at<0||item.at>1||!Array.isArray(view)||view.length<3
        ||view.length>4||!view.every(Number.isFinite)||view[2]<=0)
        throw Error('观察点的说明、部件或视角无效');
      if(item.figure&&(!item.figure.src||!item.figure.caption))throw Error('观察点的原图需要图片及图号说明');
      for(const ref of item.links||[]){
        if(!Array.isArray(ref)||!ref[0]||!ref[1]||!['https:','http:','file:'].includes(new URL(ref[1],location.href).protocol))
          throw Error('观察点的来源或定位无效');
      }
    }
    if(!(P.duration>0)||!P.chapters.length||P.chapters[0].at!==0)throw Error('时间轴需要从零开始并有有效时长');
    P.chapters.forEach((c,i)=>{if(!Object.hasOwn(modeNames,c.mode)||c.at>=P.duration||(i&&c.at<=P.chapters[i-1].at)||!Number.isFinite(c.at)||![c.from,c.to].every(n=>Number.isFinite(n)&&n>=0&&n<=1)||!Array.isArray(c.yaw)||c.yaw.length!==2||!c.yaw.every(Number.isFinite))throw Error('镜头时间或姿态无效');});
  }
  function sourceLink(s,caption){
    const a=document.createElement('a');a.href=s.url;a.textContent=caption||s.label;a.target='_blank';a.rel='noopener';return a;
  }
  try {
    if (window.readStudioEvidence || P.facts || P.readings || P.searchScope) {
      const evidence = window.readStudioEvidence(P);
      P.parts = P.parts.map(part => ({...part, notes: part.notes.map(evidence.resolve)}));
      P.studies = (P.studies || []).map(evidence.resolve);
      P.chapters = P.chapters.map(evidence.resolve);
      if ($('evidenceLink')) $('evidenceLink').hidden = !(evidence.facts.size || evidence.readings.length || P.searchScope);
    }
    validate();
  } catch (err) {
    const message = '资料检查失败。' + err.message;
    window.productStudioError = message;
    fail(message);
    console.error(err);
    return;
  }
  document.title=P.title+' · 结构图谱';$('title').textContent=$('filmProduct').textContent=P.title;
  $('category').textContent=P.category;$('accuracy').textContent=$('basis').textContent=P.precision;
  sources.forEach(v=>{const a=sourceLink(v);a.className='sourceLink';$('sourceList').append(a);});
  $('openSources').onclick=()=>$('sources').showModal();$('closeSources').onclick=()=>$('sources').close();
  const scene=new THREE.Scene();
  let renderer;
  try{renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});}catch(err){fail('当前浏览器未开启 WebGL。请使用支持三维显示的浏览器。');return;}
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.6));renderer.setClearColor(0,0);renderer.localClippingEnabled=true;
  root.append(renderer.domElement);
  scene.add(new THREE.HemisphereLight(0xfff9ed,0x66696a,2.25));
  for(const [x,y,z,power] of [[2,3,4,3],[-3,1,-2,2]]){const light=new THREE.DirectionalLight(0xffffff,power);light.position.set(x,y,z);scene.add(light);}
  const built=P.build(THREE);scene.add(built.root);
  const camera=new THREE.OrthographicCamera(),target=new THREE.Vector3(...P.camera.target), film=new URLSearchParams(location.search).has('film');
  if(film)document.body.classList.add('film');
  let mode='whole',progress=0,yaw=P.camera.yaw,pitch=P.camera.pitch,zoom=1,playing=false,raf=0,last=0;
  let studyUI;
  const saved={whole:0,explode:.7,work:0};
  function draw(){
    const w=root.clientWidth||1,h=root.clientHeight||1,aspect=w/h;
    const size=renderer.getSize(new THREE.Vector2());if(size.x!==w||size.y!==h)renderer.setSize(w,h,false);
    const span=P.camera.span,half=span/(2*zoom*Math.min(1,aspect)),rad=span*3;
    camera.left=-half*aspect;camera.right=half*aspect;camera.top=half;camera.bottom=-half;
    camera.near=span*.005;camera.far=span*15;
    camera.position.copy(target).add(new THREE.Vector3(Math.sin(yaw)*Math.cos(pitch)*rad,Math.sin(pitch)*rad,Math.cos(yaw)*Math.cos(pitch)*rad));
    camera.lookAt(target);camera.updateProjectionMatrix();built.pose(mode,progress);renderer.render(scene,camera);
  }
  function selectPart(id){
    const p=P.parts.find(x=>x.id===id);if(!p)return;
    for(const b of $('parts').children)b.setAttribute('aria-pressed',String(b.dataset.id===id));
    const box=$('partInfo');box.replaceChildren();
    for(const n of p.notes){
      const row=document.createElement('div');row.textContent=[n.status,n.purpose,n.text,n.fact && n.limit].filter(Boolean).join(' · ');box.append(row);
      for(const ref of n.refs||[]){const s=sources.get(ref.id);box.append(sourceLink(s,[s.label,ref.kind,ref.where,ref.view].filter(Boolean).join(' · ')),document.createElement('br'));}
    }
  }
  P.parts.forEach(p=>{const b=document.createElement('button');b.textContent=p.name;b.className='part';b.dataset.id=p.id;b.onclick=()=>{studyUI?.release();selectPart(p.id);};$('parts').append(b);});
  function sync(){
    $('value').textContent=mode==='whole'?'':Math.round(progress*100)+'%';$('slider').value=Math.round(progress*100);
    $('play').textContent=playing?'暂停':mode==='whole'?'自动旋转':progress>=1?'重新播放':'播放';
  }
  function stop(){playing=false;cancelAnimationFrame(raf);raf=0;sync();}
  function changeMode(name){
    stop();studyUI?.release();target.fromArray(P.camera.target);mode=name;progress=saved[mode];$('stageName').textContent=modeNames[mode];
    [$('modeTitle').textContent,$('modeText').textContent]=P.modes[mode];
    $('slider').parentElement.hidden=mode==='whole';$('slider').parentElement.style.display=mode==='whole'?'none':'';
    document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(mode===b.dataset.mode)));
    sync();draw();
  }
  function tick(now){
    if(!playing)return;const dt=clamp((now-last)/1000,0,.1);last=now;
    if(mode==='whole')yaw+=dt*.5;else {progress=clamp(progress+dt/6);saved[mode]=progress;if(progress===1)playing=false;}
    sync();draw();if(playing)raf=requestAnimationFrame(tick);
  }
  document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>changeMode(b.dataset.mode));
  $('play').onclick=()=>{studyUI?.release();if(playing){stop();return;}if(progress>=1&&mode!=='whole')progress=0;playing=true;last=performance.now();sync();raf=requestAnimationFrame(tick);};
  $('slider').oninput=()=>{studyUI?.release();const value=Number($('slider').value)/100;stop();progress=saved[mode]=value;sync();draw();};
  function magnify(factor){studyUI?.release();zoom=clamp(zoom*factor,.5,3);draw();}
  function reset(){studyUI?.release();target.fromArray(P.camera.target);yaw=P.camera.yaw;pitch=P.camera.pitch;zoom=1;draw();}
  $('plus').onclick=()=>magnify(1.17);$('minus').onclick=()=>magnify(1/1.17);$('reset').onclick=reset;
  root.onwheel=e=>{e.preventDefault();magnify(Math.exp(-e.deltaY*.0013));};
  const pointers=new Map();let traveled=0;
  root.onpointerdown=e=>{studyUI?.release();stop();root.focus({preventScroll:true});root.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);traveled=pointers.size===1?0:100;};
  root.onpointermove=e=>{const prev=pointers.get(e.pointerId);if(!prev)return;
    const x=e.clientX,y=e.clientY,dx=x-prev[0],dy=y-prev[1];traveled+=Math.hypot(dx,dy);
    if(pointers.size===2){const other=[...pointers.entries()].find(([id])=>id!==e.pointerId)[1];const a=Math.hypot(other[0]-prev[0],other[1]-prev[1]);if(a>1)magnify(Math.hypot(other[0]-x,other[1]-y)/a);}
    else{yaw-=dx*.009;pitch=clamp(pitch+dy*.008,-1.48,1.48);draw();}pointers.set(e.pointerId,[x,y]);};
  root.onpointerup=e=>{pointers.delete(e.pointerId);if(traveled>4)return;const rect=root.getBoundingClientRect(),ray=new THREE.Raycaster();
    ray.setFromCamera({x:(e.clientX-rect.left)/rect.width*2-1,y:1-(e.clientY-rect.top)/rect.height*2},camera);
    for(const hit of ray.intersectObject(built.root,true)){let obj=hit.object,id=null,visible=true;while(obj){id=id||obj.userData.part;visible=visible&&obj.visible;obj=obj.parent;}if(visible&&ids.has(id)){selectPart(id);break;}}};
  root.onpointercancel=e=>pointers.delete(e.pointerId);
  root.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-','Home'].includes(e.key))return;e.preventDefault();studyUI?.release();
    if(e.key==='Home')reset();if(e.key==='+'||e.key==='=')magnify(1.15);if(e.key==='-')magnify(1/1.15);
    if(e.key==='ArrowLeft')yaw-=.15;if(e.key==='ArrowRight')yaw+=.15;if(e.key==='ArrowUp')pitch=clamp(pitch+.12,-1.48,1.48);if(e.key==='ArrowDown')pitch=clamp(pitch-.12,-1.48,1.48);draw();};
  studyUI=window.mountStudies?.($('study'),P.studies,item=>{
    changeMode(item.mode);
    progress=saved[mode]=item.at;
    [yaw,pitch,zoom]=item.view; target.y=item.view[3]??P.camera.target[1];
    selectPart(item.part);sync();draw();
  });
  async function renderAt(seconds){
    target.fromArray(P.camera.target);
    const t=clamp(seconds,0,P.duration);let i=P.chapters.length-1;while(i>0&&t<P.chapters[i].at)i--;
    const c=P.chapters[i],end=P.chapters[i+1]?.at??P.duration,f=clamp((t-c.at)/(end-c.at)),smooth=f*f*(3-2*f);
    mode=c.mode;progress=c.from+(c.to-c.from)*smooth;yaw=c.yaw[0]+(c.yaw[1]-c.yaw[0])*smooth;pitch=c.pitch??P.camera.pitch;zoom=c.zoom??1;
    if (Number.isFinite(c.targetY)) target.y=c.targetY;
    $('filmKicker').textContent=c.purpose || modeNames[mode];$('filmTitle').textContent=c.title;$('filmDesc').textContent=c.text;
    const plate=$('filmPlate'), image=plate.querySelector('img');
    plate.hidden=!c.figure;
    $('filmtext').classList.toggle('hasPlate', !!c.figure);
    if(c.figure){
      if(!c.figure.src || !c.figure.caption) throw Error('镜头附图需要图片和图号说明');
      const changed=image.getAttribute('src')!==c.figure.src;
      if(changed) image.src=c.figure.src;
      image.alt=plate.querySelector('figcaption').textContent=c.figure.caption;
      if(changed || !image.naturalWidth) await image.decode();
    }
    $('filmSource').textContent=[c.source||P.precision,c.limit].filter(Boolean).join(' · ');$('filmCount').textContent=Math.floor(t)+' s / '+P.duration+' s';draw();
  }
  selectPart(P.parts[0].id);changeMode('whole');if(film)renderAt(0).catch(error=>{window.productStudioError=error.message;});
  new ResizeObserver(draw).observe(root);
  window.productStudio={duration:P.duration,renderAt};
})();
