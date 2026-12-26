(() => {
  'use strict';
  const P=window.PRODUCT ? {...window.PRODUCT} : null, $=id=>document.getElementById(id);
  const root=$('scene'), fail=message=>{
    window.productStudioError=message;
    $('fallback').hidden=false;$('fallback').textContent=message;
  };
  if(!P){fail('没有读取到产品资料。请检查 product.js。');return;}
  const modeNames={whole:'整机视图',explode:'分解视图',work:'工作原理'};
  const shellModes=['translucent','solid','hidden'];
  const shellLabels={translucent:'外壳：透视',solid:'外壳：实体',hidden:'外壳：隐藏',...P.shellLabels};
  const validFocus=value=>value===null || (typeof value==='string' && value.trim()===value && value.length>0);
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
        ||view.length>5||!view.every(Number.isFinite)||view[2]<=0)
        throw Error('观察点的说明、部件或视角无效');
      if (item.section!==undefined && typeof item.section!=='boolean' ||
          item.shellMode!==undefined && !shellModes.includes(item.shellMode) ||
          item.focus!==undefined && !validFocus(item.focus)) throw Error('观察点的剖视、外壳或焦点无效');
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
      for (const field of ['pitch','zoom','targetY','targetZ']) {
        const value = chapter[field];
        if (value === undefined) continue;
        const values = Array.isArray(value) ? value : [value];
        if ((Array.isArray(value) && values.length !== 2) ||
            !values.every(n => Number.isFinite(n) && (field !== 'zoom' || n > 0)))
          throw Error('镜头 ' + at + ' 秒的 ' + field + ' 无效');
      }
      if (chapter.shellMode!==undefined && !shellModes.includes(chapter.shellMode) ||
          chapter.focus!==undefined && !validFocus(chapter.focus)) throw Error('镜头的外壳或焦点无效：'+at);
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
  function createRenderer(){
    const instance=new THREE.WebGLRenderer({antialias:true,alpha:true});
    instance.setPixelRatio(Math.min(devicePixelRatio,1.6));
    instance.setClearColor(0,0);
    instance.localClippingEnabled=true;
    return instance;
  }
  try{renderer=createRenderer();}catch(err){fail('当前浏览器未开启 WebGL。请使用支持三维显示的浏览器。');return;}
  function legacyLights(){
    scene.add(new THREE.HemisphereLight(0xfff9ed,0x66696a,2.25));
    for(const [x,y,z,power] of [[2,3,4,3],[-3,1,-2,2]]){
      const light=new THREE.DirectionalLight(0xffffff,power);
      light.position.set(x,y,z);
      scene.add(light);
    }
  }
  const built=P.build(THREE);scene.add(built.root);
  const partFilter=window.studioPartFilter(built.root);
  let filters={isolate:[],hide:[]};
  function setFilters(opts){
    filters={isolate:[...(opts.isolate??[])],hide:[...(opts.hide??[])]};
    partFilter.set(filters);
  }
  const shellSupported=typeof built.setShellMode==='function' && typeof built.getShellMode==='function';
  const opacitySupported=shellSupported && typeof built.setShellOpacityScale==='function';
  const focusSupported=typeof built.setFocus==='function';
  const initialShellMode=shellSupported ? built.getShellMode() : undefined;
  const shellParts=shellSupported ? [...new Set(built.getShellParts?.()??built.shellParts??[])] : [];
  if(shellSupported && (!shellModes.includes(initialShellMode) || shellParts.some(id=>!ids.has(id)))){
    fail('外壳初态或登记的部件 ID 无效。');return;
  }
  if(!shellSupported && [...(P.studies??[]),...P.chapters].some(item=>item.shellMode!==undefined)){
    fail('观察点或影片使用了外壳状态，但模型未提供外壳控制。');return;
  }
  const shellButton=$('studioShell');
  let shellMode=initialShellMode, shellOpacityOverride=null, preWorkShellMode=null;
  let renderRequest=0, pendingPlayback=null;
  function invalidateRender(){
    pendingPlayback=null;
    ++renderRequest;
  }
  function syncShell(){
    if(!shellButton || !shellSupported)return;
    shellButton.textContent=shellLabels[shellMode];
    shellButton.setAttribute('aria-pressed',String(shellMode!=='translucent'));
  }
  function setShell(value){
    if(!shellSupported || !shellModes.includes(value))throw Error('模型不支持外壳状态：'+value);
    shellMode=value;
    built.setShellMode(value);
    syncShell();
  }
  if(shellButton && shellSupported){
    shellButton.hidden=false;
    syncShell();
    shellButton.onclick=()=>{
      const next=shellModes[(shellModes.indexOf(shellMode)+1)%shellModes.length];
      viewTransaction({shellMode:next},()=>setShell(next));
      beginInteraction();
    };
  }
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
    sectionButton?.setAttribute('aria-pressed',String(on));
    sectionPlane?.setEnabled(on);
  }
  if(sectionSupported){
    if(sectionButton){
      sectionButton.hidden=false;
      sectionButton.onclick=()=>{
        const next=!section;
        viewTransaction({section:next},()=>setSection(next));
        beginInteraction();
      };
    }
    setSection(false);
  }
  const camera=new THREE.OrthographicCamera(),target=new THREE.Vector3(...P.camera.target), film=new URLSearchParams(location.search).has('film');
  if(film)document.body.classList.add('film');
  let mode='whole',progress=0,yaw=P.camera.yaw,pitch=P.camera.pitch,zoom=1,playing=false,raf=0,last=0;
  let focus=null, clean=false;
  let studyUI, currentPins=[];
  let stage, renderPath='legacy';
  const studioOptions=P.studio===true ? {} : P.studio && typeof P.studio==='object' && P.studio.enabled!==false ? P.studio : null;
  if(studioOptions){
    try{
      placeCamera(root.clientWidth||1,root.clientHeight||1);
      poseModel('whole',0);
      built.root.updateMatrixWorld(true);
      stage=window.StudioStage.install(THREE,renderer,scene,built.root,camera,studioOptions,film);
      renderPath='studio';
    }catch(error){
      renderer.dispose();
      renderer.forceContextLoss();
      try{renderer=createRenderer();}catch(err){fail('当前浏览器无法恢复 WebGL。');return;}
      renderPath='fallback';
    }
  }
  if(!stage)legacyLights();
  root.append(renderer.domElement);
  let missingMaterial;
  if(stage || typeof built.dispose==='function')window.addEventListener('pagehide',event=>{
    if(event.persisted)return;
    stage?.dispose();
    missingMaterial?.dispose();
    built.dispose?.();
    renderer.dispose();
  });
  const sceneFade=document.createElement('div');
  sceneFade.id='filmSceneFade';
  sceneFade.setAttribute('aria-hidden','true');
  root.after(sceneFade);
  const saved={whole:0,explode:.7,work:0};
  function setFocus(value){
    if(!validFocus(value))throw Error('焦点 ID 无效');
    if(!focusSupported && value!==null)throw Error('模型未提供焦点控制（setFocus）');
    focus=value;
    if(focusSupported)built.setFocus(value);
  }
  function setClean(on){
    clean=on;
    document.body.classList.toggle('studio-clean',clean);
  }
  function opacityScale(){
    if(!shellSupported)return undefined;
    const scale=built.getShellOpacityScale?.()??shellOpacityOverride??1;
    if(!validOpacityScale(scale))throw Error('模型未提供有效的外壳透明倍率控制');
    return scale;
  }
  function validOpacityScale(scale){
    return Number.isFinite(scale) && scale>=0 && scale<=1 && (opacitySupported || scale===1);
  }
  function poseModel(nextMode,at){
    partFilter.restore();
    const frame=built.pose(nextMode,at,camera);
    if(shellSupported){
      const scale=opacityScale();
      built.setShellMode(shellMode);
      if(opacitySupported)built.setShellOpacityScale(shellOpacityOverride??scale);
    }
    if(customSection)built.setSection(section);
    if(section && sectionPlane)sectionPlane.applyTo(built.root);
    partFilter.apply();
    return frame;
  }
  function visibleHierarchy(object){
    for(let item=object;item;item=item.parent)if(item.visible!==true)return false;
    return true;
  }
  function draws(mesh){
    if(!mesh.isMesh || !camera.layers.test(mesh.layers) || (mesh.isInstancedMesh && !mesh.count))return false;
    for(let item=mesh;item;item=item.parent)if(item.userData.auditIgnore===true)return false;
    return visibleHierarchy(mesh);
  }
  function worldVertexBounds(mesh){
    const positions=mesh.geometry?.getAttribute('position');
    if(!Number.isInteger(positions?.count) || positions.count<1 || positions.isGLBufferAttribute ||
        typeof mesh.getVertexPosition!=='function' || mesh.isBatchedMesh || mesh.morphTexture)return null;
    const point=new THREE.Vector3(), boxes=[];
    const matrix=new THREE.Matrix4(), instance=new THREE.Matrix4();
    const slots=mesh.isInstancedMesh?mesh.count:1;
    if(!Number.isInteger(slots) || slots<1 || slots>(mesh.instanceMatrix?.count??1))return null;
    for(let slot=0;slot<slots;slot++){
      matrix.copy(mesh.matrixWorld);
      if(mesh.isInstancedMesh){
        mesh.getMatrixAt(slot,instance);
        if(!stableAffine(instance))return null;
        matrix.multiply(instance);
      }
      if(!stableAffine(matrix))return null;
      const box=new THREE.Box3();
      for(let i=0;i<positions.count;i++){
        mesh.getVertexPosition(i,point).applyMatrix4(matrix);
        if(!Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z))return null;
        box.expandByPoint(point);
      }
      boxes.push(box);
    }
    return boxes;
  }
  function stableAffine(matrix){
    const e=matrix.elements;
    if(!e.every(Number.isFinite) || e[3] || e[7] || e[11] || e[15]!==1)return false;
    const norms=Math.hypot(e[0],e[1],e[2])*Math.hypot(e[4],e[5],e[6])*Math.hypot(e[8],e[9],e[10]);
    const quality=Math.abs(matrix.determinant()/norms);
    return Number.isFinite(quality) && quality>1e-12;
  }
  function meshOwner(mesh){
    for(let item=mesh;item;item=item.parent)if(item.userData.part)return item.userData.part;
    return null;
  }
  function showPins(markers){
    if((shellMode!=='hidden' && opacityScale()!==0) || !markers.some(([, ,id])=>shellParts.includes(id)))return markers;
    const owned=new Map();
    built.root.traverse(mesh=>{
      if(!mesh.isMesh || !camera.layers.test(mesh.layers))return;
      const id=meshOwner(mesh);
      if(!shellParts.includes(id))return;
      for(let node=mesh;node;node=node.parent)if(node.userData.auditIgnore===true)return;
      if(!owned.has(id))owned.set(id,[]);
      owned.get(id).push(mesh);
    });
    const measured=new Map();
    return markers.filter(([,point,id,options])=>{
      const meshes=owned.get(id);
      if(!meshes || point?.length!==3 || !point.every(Number.isFinite))return true;
      const found=options?.mesh===undefined ? meshes : meshes.filter(mesh=>mesh.name===options.mesh);
      const bounds=new THREE.Box3();
      let entries=0;
      for(const mesh of found){
        if(!measured.has(mesh)){
          try{measured.set(mesh,worldVertexBounds(mesh));}
          catch{measured.set(mesh,null);}
        }
        const actual=measured.get(mesh);
        if(!actual)return true;
        entries+=actual.length;
        for(const box of actual)bounds.union(box);
      }
      if(options?.mesh!==undefined && entries!==1)return true;
      if(bounds.isEmpty())return true;
      const size=bounds.getSize(new THREE.Vector3()).length();
      const tolerance=options?.tolerance??Math.max(size*.02,1e-6);
      return !Number.isFinite(tolerance) || tolerance<0 || tolerance>Math.max(size*.05,1e-6) ||
        bounds.distanceToPoint(new THREE.Vector3(...point))>tolerance;
    });
  }
  function placeCamera(w,h){
    const aspect=w/h;
    const span=P.camera.span,half=span/(2*zoom*Math.min(1,aspect)),rad=span*3;
    camera.left=-half*aspect;camera.right=half*aspect;camera.top=half;camera.bottom=-half;
    camera.near=span*.005;camera.far=span*15;
    window.studioOrbit(camera,target,yaw,pitch,rad);camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  }
  function renderModel(){
    const missing=[];
    built.root.traverseVisible(object=>{
      if(!(object.isMesh || object.isLine || object.isPoints || object.isSprite) || object.material!=null)return;
      missing.push([object,object.material]);
      missingMaterial??=new THREE.MeshBasicMaterial({visible:false});
      object.material=missingMaterial;
    });
    try{
      renderer.render(scene,camera);
    }finally{
      // Three r160 dereferences single materials, even when a child is the only drawable object.
      for(const [object,material] of missing)object.material=material;
    }
  }
  function draw(render=true){
    const w=root.clientWidth||1,h=root.clientHeight||1;
    if(render){
      const size=renderer.getSize(new THREE.Vector2());if(size.x!==w||size.y!==h)renderer.setSize(w,h,false);
    }
    placeCamera(w,h);
    const frame=poseModel(mode,progress);
    if(render){
      stage?.update({mode,section,clean,filtered:filters.isolate.length>0 || filters.hide.length>0});
      renderModel();
    }else built.root.updateMatrixWorld(true);
    const markers=frame?.pins??built.getPins?.(mode,progress)??[];
    currentPins=showPins(markers);
    annotations.draw(currentPins,point=>{
      const v=new THREE.Vector3(...point).project(camera);
      return [(v.x+1)*w/2,(1-v.y)*h/2];
    });
  }
  function selectPart(id){
    const p=P.parts.find(x=>x.id===id);if(!p)return;
    for(const b of $('parts').querySelectorAll('button.part'))b.setAttribute('aria-pressed',String(b.dataset.id===id));
    const box=$('partInfo');box.replaceChildren();
    for(const n of p.notes){
      const row=document.createElement('div');row.textContent=[n.status,n.purpose,n.text,n.fact && n.limit].filter(Boolean).join(' · ');box.append(row);
      for(const ref of n.refs||[]){const s=sources.get(ref.id);box.append(sourceLink(s,[s.label,ref.kind,ref.where,ref.view].filter(Boolean).join(' · ')),document.createElement('br'));}
    }
  }
  const partsHost=$('parts');
  const tieredParts=P.parts.some(p=>typeof p.group==='string' && p.group.trim());
  if(tieredParts)partsHost.classList.add('partsTiered');
  let partButtons=partsHost, lastGroup;
  for(const part of P.parts){
    const group=typeof part.group==='string' ? part.group.trim() : '';
    if(tieredParts && group!==lastGroup){
      const segment=document.createElement('div'), label=document.createElement('div');
      segment.className='partTierGroup';
      label.className='partTierLabel';label.textContent=group || '其他部件';
      partButtons=document.createElement('div');partButtons.className='partTierBtns';
      segment.setAttribute('role','group');segment.setAttribute('aria-label',label.textContent);
      segment.append(label,partButtons);partsHost.append(segment);
      lastGroup=group;
    }
    const button=document.createElement('button');
    button.textContent=part.name;button.className='part';button.dataset.id=part.id;
    button.onclick=()=>{invalidateRender();studyUI?.release();selectPart(part.id);};
    partButtons.append(button);
  }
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
  function transitionMode(name,explicitShell,interactive){
    if(!Object.hasOwn(modeNames,name))throw Error('未知视图模式 '+name);
    let next=explicitShell;
    if(shellSupported && interactive && name!==mode){
      const entering=mode!=='work' && name==='work';
      const leaving=mode==='work' && name!=='work';
      if(entering)preWorkShellMode=shellMode;
      if(next===undefined)next=entering?'translucent':leaving?preWorkShellMode??undefined:undefined;
      if(leaving)preWorkShellMode=null;
      shellOpacityOverride=null;
      if(opacitySupported)built.setShellOpacityScale(1);
    }
    if(next!==undefined)setShell(next);
    mode=name;
  }
  function beginInteraction(){
    invalidateRender();
    stop();
    studyUI?.release();
  }
  function changeMode(name,item){
    const [nextYaw,nextPitch,nextZoom,targetY,targetZ]=item?.view??[];
    const opts={mode:name,focus:item?.focus??null,shellMode:item?.shellMode,progress:item?.at,
      yaw:nextYaw,pitch:nextPitch,zoom:nextZoom,targetY,targetZ,section:item?.section};
    viewTransaction(opts,()=>{
      target.fromArray(P.camera.target);
      setFocus(opts.focus);
      transitionMode(name,opts.shellMode,true);
      progress=item ? opts.progress : saved[mode];
      if(item){
        yaw=opts.yaw;pitch=opts.pitch;zoom=opts.zoom;
        target.y=opts.targetY??P.camera.target[1];
        target.z=opts.targetZ??P.camera.target[2];
        if(opts.section!==undefined)setSection(opts.section);
      }
    });
    beginInteraction();
    if(item){
      saved[mode]=progress;
      selectPart(item.part);
    }
    updateMode();
  }
  function tick(now){
    if(!playing)return;const dt=clamp((now-last)/1000,0,.1);last=now;
    invalidateRender();
    if(mode==='whole')yaw+=dt*.5;else {progress=clamp(progress+dt/6);saved[mode]=progress;if(progress===1)playing=false;}
    sync();draw();if(playing)raf=requestAnimationFrame(tick);
  }
  document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>changeMode(b.dataset.mode));
  $('play').onclick=()=>{invalidateRender();studyUI?.release();if(playing){stop();return;}if(progress>=1&&mode!=='whole'){progress=saved[mode]=0;draw();}playing=true;last=performance.now();sync();raf=requestAnimationFrame(tick);};
  $('slider').oninput=e=>{
    progress=saved[mode]=clamp(Number(e.currentTarget.value)/100);
    beginInteraction();
    draw();
  };
  function magnify(factor){invalidateRender();studyUI?.release();zoom=clamp(zoom*factor,.5,4.8);draw();}
  function reset(){invalidateRender();studyUI?.release();target.fromArray(P.camera.target);yaw=P.camera.yaw;pitch=P.camera.pitch;zoom=1;draw();}
  $('plus').onclick=()=>magnify(1.17);$('minus').onclick=()=>magnify(1/1.17);$('reset').onclick=reset;
  root.onwheel=e=>{e.preventDefault();magnify(Math.exp(-e.deltaY*.0013));};
  const pointers=new Map();let traveled=0;
  root.onpointerdown=e=>{beginInteraction();root.focus({preventScroll:true});root.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);traveled=pointers.size===1?0:100;};
  root.onpointermove=e=>{const prev=pointers.get(e.pointerId);if(!prev)return;
    const x=e.clientX,y=e.clientY,dx=x-prev[0],dy=y-prev[1];traveled+=Math.hypot(dx,dy);
    if(pointers.size===2){const other=[...pointers.entries()].find(([id])=>id!==e.pointerId)[1];const a=Math.hypot(other[0]-prev[0],other[1]-prev[1]);if(a>1)magnify(Math.hypot(other[0]-x,other[1]-y)/a);}
    else{invalidateRender();yaw-=dx*.009;pitch=clamp(pitch+dy*.008,-1.48,1.48);draw();}pointers.set(e.pointerId,[x,y]);};
  root.onpointerup=e=>{pointers.delete(e.pointerId);if(traveled>4)return;const rect=root.getBoundingClientRect(),ray=new THREE.Raycaster();
    ray.layers.mask=camera.layers.mask;
    ray.setFromCamera({x:(e.clientX-rect.left)/rect.width*2-1,y:1-(e.clientY-rect.top)/rect.height*2},camera);
    const drawing=window.studioDrawing;
    const point=new THREE.Vector3();
    let nearest=Infinity, part=null;
    function consider(object,id,distance){
      if(distance<nearest && visibleHierarchy(object)){nearest=distance;part=id;}
    }
    built.root.traverseVisible(object=>{
      const id=meshOwner(object);
      if(!ids.has(id) || !camera.layers.test(object.layers))return;
      if(!object.isMesh){
        if(drawing.isDrawable(object))for(const hit of ray.intersectObject(object,false))consider(object,id,hit.distance);
        return;
      }
      const geometry=drawing.description(object);
      if(!geometry?.ranges.length)return;
      // Intersect the same submitted faces as composition and visibility checks, including sparse material arrays.
      object.updateWorldMatrix(true,false);
      const mirrored=object.matrixWorld.determinant()<0;
      drawing.visitTriangles(object,geometry,(a,b,c,material)=>{
        const reverse=(material.side===THREE.BackSide)!==mirrored;
        const hit=reverse ? ray.ray.intersectTriangle(c,b,a,material.side!==THREE.DoubleSide,point) :
          ray.ray.intersectTriangle(a,b,c,material.side!==THREE.DoubleSide,point);
        if(hit)consider(object,id,point.distanceTo(ray.ray.origin));
      });
    });
    if(part!==null){invalidateRender();selectPart(part);}
  };
  root.onpointercancel=e=>pointers.delete(e.pointerId);
  root.onkeydown=e=>{if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-','Home'].includes(e.key))return;e.preventDefault();invalidateRender();studyUI?.release();
    if(e.key==='Home')reset();if(e.key==='+'||e.key==='=')magnify(1.15);if(e.key==='-')magnify(1/1.15);
    if(e.key==='ArrowLeft')yaw-=.15;if(e.key==='ArrowRight')yaw+=.15;if(e.key==='ArrowUp')pitch=clamp(pitch+.12,-1.48,1.48);if(e.key==='ArrowDown')pitch=clamp(pitch-.12,-1.48,1.48);draw();};
  studyUI=window.mountStudies?.($('study'),P.studies,item=>changeMode(item.mode,item));
  const cameraDefaults={pitch:P.camera.pitch,zoom:1,targetY:P.camera.target[1],targetZ:P.camera.target[2]};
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
      pitch:cameraValue('pitch'),zoom:cameraValue('zoom'),targetY:cameraValue('targetY'),targetZ:cameraValue('targetZ')};
  }
  const decodedPlates=new Map();
  async function renderAt(seconds){
    const request=++renderRequest;
    pendingPlayback??=playing;
    stop();
    try{
      return await renderFrame(seconds,request);
    }catch(error){
      if(request===renderRequest && pendingPlayback){
        playing=true;last=performance.now();sync();raf=requestAnimationFrame(tick);
      }
      throw error;
    }finally{
      if(request===renderRequest)pendingPlayback=null;
    }
  }
  async function renderFrame(seconds,request){
    const t=clamp(seconds,0,P.duration);
    const sampled=sampleChapter(t);
    const frame=(built.filmView ? viewAttempt(()=>built.filmView(sampled,t)) : null)??sampled, c=frame.chapter;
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
      try{
        await decodedPlates.get(c.figure.src);
      }catch(error){
        if(request===renderRequest)throw error;
        return;
      }
    }
    if(request!==renderRequest)return;
    const opts={mode:frame.mode,progress:frame.progress,section:frame.section??false,
      yaw:frame.yaw,pitch:frame.pitch,zoom:frame.zoom,targetY:frame.targetY,
      targetZ:frame.targetZ??sampled.targetZ,focus:c.focus??null,
      shellMode:shellSupported?c.shellMode??initialShellMode:undefined};
    viewTransaction(opts,()=>{
      target.fromArray(P.camera.target);
      applyView(opts,false);
      if(shellSupported){
        if(opacitySupported)built.setShellOpacityScale(1);
        shellOpacityOverride=null;
        preWorkShellMode=mode==='work'?initialShellMode:null;
      }
    });
    updateMode();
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
    return frame;
  }
  function audit(opts={}){
    const allowedContacts=opts.allowedContacts??P.allowedContacts;
    if(Array.isArray(allowedContacts) && allowedContacts.some(rule=>
      (Array.isArray(rule)?rule:rule?.parts)?.some?.(id=>shellParts.includes(id)) &&
      !Number.isFinite(rule.maxDepth))){
      const error=Error('外壳部件的接触声明须限定最大重叠深度');
      error.name='StudioAuditConfigurationError';
      throw error;
    }
    const result=window.StudioAudit.inspectGeometry(THREE,built.root,{...P.auditOptions,...opts,mode,progress,
      layers:camera.layers,allowedContacts,pins:opts.pins??currentPins});
    return {...result,...annotations.audit(),hasErrors:window.StudioAudit.hasErrors(result)};
  }
  function captureState(){
    return {mode,progress,yaw,pitch,zoom,targetY:target.y,targetZ:target.z,section,clean,
      isolate:[...filters.isolate],hide:[...filters.hide],focus,shellMode,
      shellOpacityScale:opacityScale(),shellOpacityOverride,preWorkShellMode};
  }
  function restoreView(snap,render=true){
    ({mode,progress,yaw,pitch,zoom,preWorkShellMode}=snap);
    target.y=snap.targetY;target.z=snap.targetZ;
    focus=snap.focus;
    if(shellSupported){
      shellMode=snap.shellMode;
      shellOpacityOverride=snap.shellOpacityScale??null;
    }
    if(sectionSupported)setSection(snap.section);
    setFilters(snap);
    setClean(snap.clean);
    try{
      setFocus(snap.focus);
      if(shellSupported)setShell(snap.shellMode);
      draw(render);
    }finally{
      shellOpacityOverride=snap.shellOpacityOverride;
      updateMode();
    }
  }
  function restoreState(snap){
    validateView(snap);
    if(snap.shellOpacityOverride!=null && !validOpacityScale(snap.shellOpacityOverride))
      throw Error('视图参数 shellOpacityOverride 无效');
    beginInteraction();
    restoreView(snap);
  }
  function applyView(opts,interactive){
    const nextMode=opts.mode??mode;
    const previousMode=mode;
    transitionMode(nextMode,opts.shellMode,interactive);
    if(opts.progress!==undefined)progress=clamp(opts.progress);
    else if(nextMode!==previousMode)progress=saved[nextMode];
    yaw=opts.yaw??yaw; pitch=opts.pitch??pitch; zoom=opts.zoom??zoom;
    if(opts.targetY!==undefined)target.y=opts.targetY??P.camera.target[1];
    if(opts.targetZ!==undefined)target.z=opts.targetZ??P.camera.target[2];
    if(opts.focus!==undefined)setFocus(opts.focus);
    if(opts.shellOpacityScale!==undefined)shellOpacityOverride=opts.shellOpacityScale;
    if(sectionSupported&&typeof opts.section==='boolean'&&opts.section!==section)setSection(opts.section);
    setFilters(opts);
    setClean(opts.clean===true);
  }
  function viewResult(){
    return {mode,progress,yaw,pitch,zoom,targetY:target.y,targetZ:target.z,clean,renderPath,
      ...(focusSupported?{focus}:{}),
      pins:currentPins,axes:window.studioAxes(camera),
      ...(shellSupported?{shellMode:built.getShellMode(),shellOpacityScale:opacityScale(),shellParts:[...shellParts]}:{}),
      ...(sectionSupported?{section}:{}),...partFilter.summary()};
  }
  function validateView(opts){
    if(!opts || typeof opts!=='object' || Array.isArray(opts))throw Error('视图参数须为对象');
    if(opts.mode!==undefined && !Object.hasOwn(modeNames,opts.mode))throw Error('未知视图模式 '+opts.mode);
    if(opts.shellMode!==undefined && (!shellSupported || !shellModes.includes(opts.shellMode)))
      throw Error('模型不支持外壳状态：'+opts.shellMode);
    if(opts.focus!==undefined){
      if(!validFocus(opts.focus))throw Error('焦点 ID 无效');
      if(!focusSupported && opts.focus!==null)throw Error('模型未提供焦点控制（setFocus）');
    }
    const unit=value=>Number.isFinite(value) && value>=0 && value<=1;
    const nullable=value=>value===null || Number.isFinite(value);
    const parts=value=>Array.isArray(value) && value.every(id=>typeof id==='string' && id.trim());
    const validators={progress:unit,yaw:Number.isFinite,pitch:Number.isFinite,
      zoom:value=>Number.isFinite(value) && value>0,targetY:nullable,targetZ:nullable,
      shellOpacityScale:value=>shellSupported && validOpacityScale(value),
      section:value=>value===false || value===true && sectionSupported,
      clean:value=>typeof value==='boolean',isolate:parts,hide:parts};
    for(const [key,valid] of Object.entries(validators)){
      if(opts[key]!==undefined && !valid(opts[key]))throw Error('视图参数 '+key+' 无效');
    }
  }
  function viewAttempt(run){
    const state=captureState();
    try{
      return run();
    }catch(error){
      try{restoreView(state);}
      catch(rollback){throw new AggregateError([error,rollback],error.message+'，且视图恢复失败：'+rollback.message);}
      throw error;
    }
  }
  function viewTransaction(opts,apply,read){
    validateView(opts);
    return viewAttempt(()=>{
      apply();
      draw();
      return read?.();
    });
  }
  function inspect(opts={}){
    const result=viewTransaction(opts,()=>applyView(opts,true),()=>
      ({...viewResult(),...(opts.audit?{audit:audit()}: {})}));
    beginInteraction();
    if(clean && $('sources').open)$('sources').close();
    updateMode();
    return result;
  }
  function measurementDrawing(mesh){
    if(!draws(mesh))return null;
    const drawing=window.studioDrawing;
    const geometry=drawing.description(mesh,mat=>
      drawing.isDrawableMat(mat) && !mat.transparent && mat.opacity>=1 &&
      !(Number.isFinite(mat.transmission) && mat.transmission>0));
    if(!geometry || !completeFaceRanges(geometry))return null;
    if(geometry.index)for(let i=0;i<geometry.total;i++){
      const vertex=drawing.vertexIndex(geometry,i);
      if(!Number.isInteger(vertex) || vertex<0 || vertex>=geometry.position.count)return null;
    }
    return geometry;
  }
  function hasMeasurementFaces(mesh){
    return window.studioDrawing.visitTriangles(mesh,measurementDrawing(mesh),()=>true);
  }
  function completeFaceRanges({start,end,total,ranges}){
    if(start!==0 || end!==total || total<3 || total%3!==0)return false;
    let covered=0;
    for(const range of ranges.sort((a,b)=>a.from-b.from)){
      if(range.from%3!==0 || range.to%3!==0 || range.from>covered)return false;
      covered=Math.max(covered,range.to);
    }
    return covered===total;
  }
  function assertShellCoverage(){
    if(!shellParts.length)return;
    const measured=new Map(shellParts.map(id=>[id,[]]));
    built.root.traverse(mesh=>{
      if(!mesh.isMesh)return;
      for(let node=mesh;node;node=node.parent)if(node.userData.auditIgnore===true)return;
      measured.get(meshOwner(mesh))?.push(mesh);
    });
    for(const [id,meshes] of measured){
      if(!meshes.length || meshes.some(mesh=>!hasMeasurementFaces(mesh)))throw Error('外壳部件未以实体网格参与采样：'+id);
    }
  }
  function withSampling(opts,measure){
    const snap=captureState();
    try{
      applyView({...opts,section:false,isolate:[],hide:[],focus:null,clean:snap.clean,
        ...(shellSupported?{shellMode:'solid',shellOpacityScale:1}:{})},false);
      return measure();
    }finally{
      restoreView(snap,false);
    }
  }
  function sampleAudit(opts={},auditOptions={}){
    return withSampling(opts,()=>{
      draw(false);
      assertShellCoverage();
      const state=viewResult();
      const visiblePinCount=[...$('studioPins').children].filter(marker=>
        getComputedStyle(marker).visibility==='visible' && getComputedStyle(marker).display!=='none').length;
      const pins=structuredClone(state.pins);
      return {...state,pins,visiblePinCount,...(auditOptions===false?{}:{audit:audit({...auditOptions,pins})})};
    });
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
    const steps=spec.to>spec.from?100:0;
    function checkAnchorMeshes(object,needsMesh){
      const meshes=[];
      if(object.isMesh)meshes.push(object);
      else object.traverse(node=>{if(node.isMesh)meshes.push(node);});
      if(!meshes.length)return !needsMesh;
      const visible=meshes.filter(draws);
      return visible.length>0 && visible.every(hasMeasurementFaces);
    }
    return withSampling({mode:spec.mode,progress:spec.from},()=>{
      // Set up the current camera once, then sample poses without a render per step.
      draw(false);
      let worst={distance:-1};
      for (let index=0;index<=steps;index++){
        const at=index===steps ? spec.to : spec.from+(spec.to-spec.from)*index/steps;
        poseModel(spec.mode,at);
        built.root.updateWorldMatrix(true,true);
        assertShellCoverage();
        for (const [index,[driver,joint]] of ends.entries()){
          if(!visibleHierarchy(joint.object))throw Error('采样姿态下铰点或所属对象不可见：'+joint.object.name);
          if(!visibleHierarchy(driver.object) || !checkAnchorMeshes(driver.object,true))
            throw Error('采样姿态下驱动件不可见或不透明网格缺失：'+driver.object.name);
          if(!checkAnchorMeshes(joint.object,false))
            throw Error('采样姿态下铰点的不透明网格缺失：'+joint.object.name);
          const a=driver.object.localToWorld(driver.point.clone());
          const b=joint.object.localToWorld(joint.point.clone());
          const distance=a.distanceTo(b);
          if (!Number.isFinite(distance)) throw Error('杆端或铰点坐标无效');
          if (distance>worst.distance) worst={distance,progress:at,end:index+1,driver:a.toArray(),joint:b.toArray()};
        }
      }
      return {sampleCount:steps+1,worst};
    });
  }
  selectPart(P.parts[0].id);changeMode('whole');
  new ResizeObserver(()=>draw()).observe(root);
  function assemblyMeshes(spec){
    const selected=new Map(), isRadial=spec.type==='radial-ribs';
    for(const id of isRadial?[spec.part]:spec.objects){
      const named=[];
      if(!isRadial)built.root.traverse(object=>{if(object.isMesh && object.name===id)named.push(object);});
      if(named.length>1 || !named.length && spec.type==='axial-exit')throw Error('接口网格缺失或名称重复：'+id);
      if(named.length){selected.set(named[0],id);continue;}
      const parts=[];
      built.root.traverse(object=>{if(object.userData.part===id)parts.push(object);});
      if(parts.length!==1)throw Error('部件 ID 缺失或重复：'+id);
      const part=parts[0];
      if(isRadial && !stableAffine(part.matrixWorld))throw Error('径向部件缺少有效的局部坐标：'+id);
      let found=false;
      function collect(object){
        if(object.visible!==true || object!==part && object.userData.part && object.userData.part!==id)return;
        if(object.isMesh){selected.set(object,id);found=true;}
        for(const child of object.children)collect(child);
      }
      if(visibleHierarchy(part))collect(part);
      if(!found)throw Error('装配目标没有可见网格：'+id);
    }
    return selected;
  }
  function copyAssemblyFaces(mesh,id,owned){
    const drawing=window.studioDrawing;
    const geometry=measurementDrawing(mesh);
    const missing=()=>Error('装配目标未以不透明网格参与采样：'+id+'，须提供完整的有效实体面');
    if(!geometry || mesh.isInstancedMesh || mesh.isSkinnedMesh ||
      mesh.isBatchedMesh || mesh.morphTargetInfluences?.length)throw missing();
    const indices=[], positions=[], map=new Map(), witnesses=[];
    function copy(index,world,local){
      if(map.has(index))return map.get(index);
      const next=positions.length/3;
      positions.push(local.x,local.y,local.z);
      map.set(index,next);
      witnesses.push(world.clone());
      return next;
    }
    drawing.visitTriangles(mesh,geometry,(a,b,c,_material,ia,ib,ic,_slot,localA,localB,localC)=>{
      indices.push(copy(ia,a,localA),copy(ib,b,localB),copy(ic,c,localC));
    });
    if(!indices.length)throw missing();
    const point=new THREE.Vector3();
    for(let i=0;i<geometry.position.count;i++){
      if(map.has(i))continue;
      // Three's lathe poles can duplicate the same point in collapsed faces.
      mesh.getVertexPosition(i,point).applyMatrix4(mesh.matrixWorld);
      if(!witnesses.some(vertex=>vertex.distanceToSquared(point)<=1e-18))throw missing();
    }
    const sample=new THREE.BufferGeometry();
    owned.push(sample);
    sample.setAttribute('position',new THREE.BufferAttribute(new Float64Array(positions),3));
    sample.setIndex(indices);
    return sample;
  }
  function inspectAssemblyRelation(spec){
    return withSampling({mode:spec.mode,progress:spec.from},()=>{
      placeCamera(root.clientWidth||1,root.clientHeight||1);
      const samplingRoot=new THREE.Group(), material=new THREE.MeshBasicMaterial();
      const owned=[];
      function clearSamples(){
        samplingRoot.clear();
        for(const geometry of owned.splice(0))geometry.dispose();
      }
      function samplingPose(mode,at){
        clearSamples();
        poseModel(mode,at);
        built.root.updateMatrixWorld(true);
        assertShellCoverage();
        const selected=assemblyMeshes(spec), copies=new Map();
        function copyNode(source){
          if(copies.has(source))return copies.get(source);
          const parent=source===built.root?samplingRoot:copyNode(source.parent);
          const copy=selected.has(source)?new THREE.Mesh(copyAssemblyFaces(source,selected.get(source),owned),material):
            new THREE.Group();
          copy.name=source.name;
          copy.userData={...source.userData};
          copy.matrixAutoUpdate=false;
          copy.matrixWorldAutoUpdate=false;
          copy.matrixWorld.copy(source.matrixWorld);
          copy.matrix.copy(source.matrixWorld);
          if(parent!==samplingRoot){
            if(stableAffine(parent.matrixWorld))copy.matrix.premultiply(parent.matrixWorld.clone().invert());
            else copy.matrix.copy(source.matrix);
          }
          parent.add(copy);
          copies.set(source,copy);
          return copy;
        }
        for(const mesh of selected.keys())copyNode(mesh);
      }
      try{
        return window.StudioAssembly.measure(THREE,samplingRoot,samplingPose,spec);
      }finally{
        clearSamples();
        material.dispose();
      }
    });
  }
  window.productStudio={duration:P.duration,renderAt,inspect,audit,inspectDriveConnection,inspectAssemblyRelation,
    captureState,restoreState,sampleAudit,viewState:()=>({mode,progress})};
  if(film)renderAt(0).catch(error=>{window.productStudioError=error.message;});
})();
