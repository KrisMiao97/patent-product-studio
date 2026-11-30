(() => {
  'use strict';
  const P=window.PRODUCT ? {...window.PRODUCT} : null, $=id=>document.getElementById(id);
  const root=$('scene'), fail=message=>{
    window.productStudioError=message;
    $('fallback').hidden=false;$('fallback').textContent=message;
  };
  if(!P){fail('没有读取到产品资料。请检查 product.js。');return;}
  const modeNames={whole:'整机视图',explode:'分解视图',work:'工作原理'};
  const clamp=(n,l=0,h=1)=>Math.max(l,Math.min(h,n));
  const angleDelta=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
  const ease=x=>{const f=clamp(x);return f*f*(3-2*f);};
  const mix=(a,b,f)=>a+(b-a)*f;
  const angleMix=(a,b,f)=>a+angleDelta(a,b)*f;
  const sources=new Map(), ids=new Set(), evidenceRequired=new Set(['型号已确认','原厂资料','专利实施例','条件推断']);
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
    if(!Number.isFinite(P.duration)||!(P.duration>0)||!P.chapters.length||P.chapters[0].at!==0)
      throw Error('时间轴需要从零开始并有有效时长');
    let previous;
    for (const chapter of P.chapters) {
      const {at,mode,from,to,yaw} = chapter;
      if(!Object.hasOwn(modeNames,mode)||!Number.isFinite(at)||at>=P.duration||(previous&&at<=previous.at)||
          ![from,to].every(n=>Number.isFinite(n)&&n>=0&&n<=1)||!Array.isArray(yaw)||yaw.length!==2||!yaw.every(Number.isFinite))
        throw Error('镜头时间或姿态无效：' + at);
      for (const field of ['pitch','zoom','targetY']) {
        const value = chapter[field];
        if (value === undefined) continue;
        const values = Array.isArray(value) ? value : [value];
        if ((Array.isArray(value) && values.length !== 2) ||
            !values.every(n => Number.isFinite(n) && (field !== 'zoom' || n > 0)))
          throw Error('镜头 ' + at + ' 秒的 ' + field + ' 无效');
      }
      for (const field of ['cut','rewind','section']) {
        if (chapter[field] !== undefined && typeof chapter[field] !== 'boolean')
          throw Error('镜头 ' + at + ' 秒的 ' + field + ' 需要布尔值');
      }
      if (chapter.transition !== undefined && (typeof chapter.transition !== 'string' || !chapter.transition.trim()))
        throw Error('镜头转换说明为空：' + at);
      if ((to < from || (previous?.mode === mode && from < previous.to)) && !chapter.rewind)
        throw Error('镜头 ' + at + ' 秒的动作进度倒退。需要明确标注 rewind: true');
      if (previous && !chapter.cut && Math.abs(angleDelta(previous.yaw[1],yaw[0])) > .6)
        console.warn('镜头 ' + at + ' 秒的水平转角变化超过 0.6 rad，已平滑过渡，请检查方位。');
      previous = chapter;
    }
  }
  function sourceLink(s,caption){
    const a=document.createElement('a');a.href=s.url;a.textContent=caption||s.label;a.target='_blank';a.rel='noopener';return a;
  }
  try {
    if (window.readStudioEvidence || P.facts || P.readings || P.searchScope) {
      const evidence = window.readStudioEvidence(P);
      P.parts = P.parts.map(part => ({...part, notes: part.notes.map(evidence.resolve)}));
      P.studies = (P.studies || []).map(evidence.resolve);
      P.chapters = P.chapters.map(evidence.resolveChapter);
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
  const partFilter=window.studioPartFilter(built.root);
  const annotations=window.StudioPins.create($('studioPins'),root);
  const customSection=typeof built.setSection==='function';
  const sectionSupported=P.supportsSection===true||customSection;
  const sectionPlane=sectionSupported&&!customSection ? window.StudioParts.createSectionPlane(THREE,P.sectionPlane) : null;
  if (!sectionSupported && P.chapters.some(c=>c.section)) {
    fail('影片要求剖视，请先为模型提供剖切支持。');
    return;
  }
  const sectionButton=$('studioSection');
  let section=false;
  function setSection(on){
    section=on;
    sectionButton.setAttribute('aria-pressed',String(on));
    if(customSection)built.setSection(on);
    else sectionPlane.setEnabled(on);
  }
  if(sectionSupported){
    sectionButton.hidden=false;
    sectionButton.onclick=()=>{setSection(!section);draw();};
    setSection(false);
  }
  const camera=new THREE.OrthographicCamera(),target=new THREE.Vector3(...P.camera.target), film=new URLSearchParams(location.search).has('film');
  if(film)document.body.classList.add('film');
  let mode='whole',progress=0,yaw=P.camera.yaw,pitch=P.camera.pitch,zoom=1,playing=false,raf=0,last=0;
  let studyUI, currentPins=[];
  const sceneFade=document.createElement('div');
  sceneFade.id='filmSceneFade';
  sceneFade.setAttribute('aria-hidden','true');
  root.after(sceneFade);
  const saved={whole:0,explode:.7,work:0};
  function draw(){
    const w=root.clientWidth||1,h=root.clientHeight||1,aspect=w/h;
    const size=renderer.getSize(new THREE.Vector2());if(size.x!==w||size.y!==h)renderer.setSize(w,h,false);
    const span=P.camera.span,half=span/(2*zoom*Math.min(1,aspect)),rad=span*3;
    camera.left=-half*aspect;camera.right=half*aspect;camera.top=half;camera.bottom=-half;
    camera.near=span*.005;camera.far=span*15;
    window.studioOrbit(camera,target,yaw,pitch,rad);camera.updateProjectionMatrix();
    partFilter.restore();
    const frame=built.pose(mode,progress,camera);
    if(section&&sectionPlane)sectionPlane.applyTo(built.root);
    partFilter.apply();renderer.render(scene,camera);
    const markers=frame?.pins??built.getPins?.(mode,progress)??[];
    currentPins=markers;
    annotations.draw(markers,point=>{
      const v=new THREE.Vector3(...point).project(camera);
      return [(v.x+1)*w/2,(1-v.y)*h/2];
    });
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
  function updateMode(){
    $('stageName').textContent=modeNames[mode];
    [$('modeTitle').textContent,$('modeText').textContent]=P.modes[mode];
    $('slider').parentElement.hidden=mode==='whole';$('slider').parentElement.style.display=mode==='whole'?'none':'';
    document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(mode===b.dataset.mode)));
    sync();
  }
  function changeMode(name){
    stop();studyUI?.release();target.fromArray(P.camera.target);mode=name;progress=saved[mode];
    updateMode();draw();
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
  const cameraDefaults={pitch:P.camera.pitch,zoom:1,targetY:P.camera.target[1]};
  function cameraRange(chapter,key) {
    const value=chapter[key]??cameraDefaults[key];
    return Array.isArray(value) ? value : [value,value];
  }
  function sampleChapter(t) {
    let i=P.chapters.length-1;
    while (i>0 && t<P.chapters[i].at) i--;
    const c=P.chapters[i], previous=P.chapters[i-1], next=P.chapters[i+1];
    const end=next?.at??P.duration, elapsed=t-c.at, length=end-c.at;
    const bridge=previous&&!c.cut ? Math.min(.55,length/3) : 0;
    const blend=ease(bridge ? elapsed/bridge : 1);
    const f=ease((elapsed-bridge)/(length-bridge));
    const fromPrevious=bridge>0 && elapsed<bridge;
    function cameraValue(key) {
      const [start,finish] = cameraRange(c,key);
      return fromPrevious ? mix(cameraRange(previous,key)[1],start,blend) : mix(start,finish,f);
    }
    const changesMode=(before,after)=>before&&after&&!after.cut&&before.mode!==after.mode;
    const switchesSection=previous && Boolean(previous.section)!==Boolean(c.section);
    const fadeWindow=Math.min(.28,length/4);
    const incoming=changesMode(previous,c) ? 1-ease(elapsed/fadeWindow) : 0;
    const outgoing=changesMode(c,next) ? 1-ease((end-t)/fadeWindow) : 0;
    const transition=previous && elapsed<Math.min(1.1,length/2)
      ? c.transition || (switchesSection ? (c.section ? '开启剖视' : '关闭剖视') :
        (changesMode(previous,c) ? modeNames[previous.mode]+' → '+modeNames[c.mode] : ''))
      : '';
    return {chapter:c, index:i, transition, sceneFade:Math.max(incoming,outgoing),
      mode:c.mode, section:c.section??false,
      plateOpacity:Math.min(switchesSection && previous.mode===c.mode ? 1 : ease(elapsed/fadeWindow),ease((end-t)/fadeWindow)),
      progress:fromPrevious && previous.mode===c.mode ? mix(previous.to,c.from,blend) : mix(c.from,c.to,f),
      yaw:fromPrevious ? angleMix(previous.yaw[1],c.yaw[0],blend) : angleMix(...c.yaw,f),
      pitch:cameraValue('pitch'),zoom:cameraValue('zoom'),targetY:cameraValue('targetY')};
  }
  const decodedPlates=new Map();
  let renderRequest=0;
  async function renderAt(seconds){
    const request=++renderRequest;
    const t=clamp(seconds,0,P.duration);
    const sampled=sampleChapter(t);
    const frame=built.filmView?.(sampled,t) ?? sampled, c=frame.chapter;
    if (c.figure) {
      if(!c.figure.src || !c.figure.caption) throw Error('镜头附图需要图片和图号说明');
      if (!decodedPlates.has(c.figure.src)) {
        const preload=new Image();
        preload.src=c.figure.src;
        decodedPlates.set(c.figure.src,preload.decode().catch(error=>{
          decodedPlates.delete(c.figure.src);
          throw error;
        }));
      }
      await decodedPlates.get(c.figure.src);
      if (request!==renderRequest) return;
    }
    partFilter.set({});
    document.body.classList.remove('studio-clean');
    if(sectionSupported && section!==frame.section) setSection(frame.section);
    target.fromArray(P.camera.target);
    target.y=frame.targetY;
    ({mode,progress,yaw,pitch,zoom}=frame);
    sceneFade.style.opacity=frame.sceneFade;
    $('filmKicker').textContent=[c.purpose,frame.transition].filter(Boolean).join(' \u00b7 ')||modeNames[mode];
    $('filmTitle').textContent=c.title;
    $('filmDesc').textContent=c.text;
    const plate=$('filmPlate'), image=plate.querySelector('img');
    plate.hidden=!c.figure;
    plate.style.opacity=c.figure ? String(frame.plateOpacity) : '0';
    $('filmtext').classList.toggle('hasPlate',!!c.figure);
    if(c.figure){
      if(image.getAttribute('src')!==c.figure.src) image.src=c.figure.src;
      image.alt=plate.querySelector('figcaption').textContent=c.figure.caption;
    }
    $('filmSource').textContent=[c.source||P.precision,c.limit].filter(Boolean).join(' · ');
    $('filmCount').textContent=Math.floor(t)+' s / '+P.duration+' s';
    draw();
    return frame;
  }
  function audit(opts={}){
    const result=window.StudioAudit.inspectGeometry(THREE,built.root,{...P.auditOptions,...opts,mode,progress,
      layers:camera.layers,allowedContacts:opts.allowedContacts??P.allowedContacts,pins:opts.pins??currentPins});
    return {...result,...annotations.audit(),hasErrors:window.StudioAudit.hasErrors(result)};
  }
  function inspect(opts={}){
    const nextMode=opts.mode??mode;
    if(!Object.hasOwn(modeNames,nextMode))throw Error('未知视图模式 '+nextMode);
    stop();studyUI?.release();
    if(opts.progress!==undefined)progress=clamp(opts.progress);
    else if(nextMode!==mode)progress=saved[nextMode];
    mode=nextMode;
    yaw=opts.yaw??yaw; pitch=opts.pitch??pitch; zoom=opts.zoom??zoom;
    if(opts.targetY!==undefined)target.y=opts.targetY??P.camera.target[1];
    if(sectionSupported&&typeof opts.section==='boolean'&&opts.section!==section)setSection(opts.section);
    partFilter.set(opts);
    const clean=opts.clean===true;
    if(clean && $('sources').open)$('sources').close();
    document.body.classList.toggle('studio-clean',clean);
    updateMode();draw();
    return {mode,progress,yaw,pitch,zoom,targetY:target.y,clean,pins:currentPins,axes:window.studioAxes(camera),
      ...(sectionSupported?{section}:{}),...partFilter.summary(),...(opts.audit?{audit:audit()}: {})};
  }
  function inspectDriveConnection(spec){
    const objects=new Map();
    built.root.traverse(object=>{
      if (object.name) objects.set(object.name,objects.has(object.name)?null:object);
    });
    function anchor({object:name,point}){
      const object=objects.get(name);
      if (!object) throw Error('锚点对象缺失或名称重复：'+name);
      return {object,point:new THREE.Vector3(...point)};
    }
    const ends=spec.ends.map(({driver,joint})=>[anchor(driver),anchor(joint)]);
    function visible(object){
      for (let item=object;item;item=item.parent) if (!item.visible) return false;
      let found=false;
      object.traverseVisible(item=>{if (item.isMesh && camera.layers.test(item.layers)) found=true;});
      return found;
    }
    inspect({mode:spec.mode,progress:spec.from,section:false,hide:[],isolate:[]});
    const steps=spec.to>spec.from?100:0;
    let worst={distance:-1};
    for (let index=0;index<=steps;index++){
      const progress=steps ? spec.from+(spec.to-spec.from)*index/steps : spec.from;
      built.pose(spec.mode,progress,camera);
      built.root.updateWorldMatrix(true,true);
      for (const [index,[driver,joint]] of ends.entries()){
        if (!visible(driver.object)) throw Error('采样姿态下驱动件不可见：'+driver.object.name);
        const a=driver.object.localToWorld(driver.point.clone());
        const b=joint.object.localToWorld(joint.point.clone());
        const distance=a.distanceTo(b);
        if (!Number.isFinite(distance)) throw Error('杆端或铰点坐标无效');
        if (distance>worst.distance) worst={distance,progress,end:index+1,driver:a.toArray(),joint:b.toArray()};
      }
    }
    return {sampleCount:steps+1,worst};
  }
  selectPart(P.parts[0].id);changeMode('whole');
  new ResizeObserver(draw).observe(root);
  function inspectAssemblyRelation(spec){
    partFilter.restore();
    try {
      return window.StudioAssembly.measure(THREE,built.root,(mode,progress)=>built.pose(mode,progress,camera),spec);
    } finally {
      draw();
    }
  }
  window.productStudio={duration:P.duration,renderAt,inspect,audit,inspectDriveConnection,inspectAssemblyRelation,
    viewState:()=>({mode,progress})};
  if(film)renderAt(0).catch(error=>{window.productStudioError=error.message;});
})();
