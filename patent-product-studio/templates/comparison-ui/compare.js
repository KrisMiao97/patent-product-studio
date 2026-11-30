(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const query = new URLSearchParams(location.search);
  const film = query.has('film');
  const spec = window.PRODUCT_COMPARISON;
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const ease = (n, lo, hi) => { const x=clamp((n-lo)/(hi-lo),0,1); return x*x*(3-2*x); };
  const camera = {time:0, yaw:.12, pitch:.12, zoom:1, closeup:0, section:true};
  let experiment, running=false, animation=0, lastTick=0, lastStates=[], inspecting=false;
  let ledger, cards;
  const plates = new Map();
  const cells = ['left','right'].map(id=>{
    const host=$(id), panel=host.parentElement;
    return {host,panel,title:panel.querySelector('h2'),condition:panel.querySelector('.panelTop span'),
      name:panel.querySelector('.panelBottom span'),status:panel.querySelector('.panelBottom strong'),pins:window.StudioPins.create(host.nextElementSibling,host)};
  });
  function element(tag, text) {
    const node=document.createElement(tag); if(text)node.textContent=text; return node;
  }
  function publicURL(source) {
    const url=new URL(source,location.href);
    if(!['file:','https:','http:'].includes(url.protocol))throw Error('来源需使用本地文件或网页链接');
    return url.href;
  }
  function validate() {
    if(!spec || typeof spec.build!=='function' || typeof spec.sample!=='function' ||
       !Number.isFinite(spec.duration) || spec.duration<=0 || !spec.title || !spec.product ||
       !spec.evidence?.length || !spec.experiments?.length)throw Error('对比项目配置缺失');
    ledger=window.readStudioEvidence(spec);
    cards=spec.evidence.map(ledger.resolveCard);
    const keys=new Set();
    for (const item of spec.experiments) {
      if(!/^[a-z][\w-]*$/.test(item.id)||keys.has(item.id)||!item.label||!item.legend||item.sides?.length!==2||
        item.sides.some(side=>!Object.hasOwn(spec.variants,side.variant)||!Object.hasOwn(spec.conditions,side.condition)))
        throw Error('对比组编号、配件、工况或标注无效');
      keys.add(item.id);
      const {phases,jumps}=item;
      if(!phases?.length||phases[0].at!==0||!jumps?.length||
        phases.some((phase,i)=>!Number.isFinite(phase.at)||phase.at>=spec.duration||
          (i>0&&phase.at<=phases[i-1].at)||!phase.title||!phase.text) ||
        jumps.some(j=>!j.label||!Number.isFinite(j.at)||j.at<0||j.at>spec.duration))
        throw Error('对比组的阶段或快捷时间无效');
      for(const phase of phases){
        if(phase.plates==null || plates.has(phase))continue;
        if(!Array.isArray(phase.plates)||phase.plates.length>2)throw Error('阶段镜头最多提供左右两栏依据');
        plates.set(phase,phase.plates.map(ledger.resolvePlate));
      }
    }
    for(const card of cards) {
      if(!card.title||!card.illustration||!card.facts?.length||
        card.facts.some(f=>!f.kind||!f.text||(!f.fact&&!spec.teaching&&!f.links?.length)))
        throw Error('逐项填写证据和示意边界');
    }
  }
  function evidence() {
    const keys=['figure','detail'];
    for (const item of cards) {
      const card=element('article'); card.append(element('h3',item.title));
      for (const key of keys) {
        if(!item[key])continue;
        const {src,caption,link}=item[key], figure=element('figure'), image=element('img'), cap=element('figcaption',caption);
        image.src=publicURL(src);image.alt=caption;
        if(link){const a=element('a',' 原页 ↗');a.href=publicURL(link);cap.append(a);}
        figure.append(image,cap);
        if(key==='detail'){const detail=element('details');detail.className='extraFig';detail.append(element('summary',item[key].label||'查看另一张原图'),figure);card.append(detail);}
        else card.append(figure);
      }
      const dl=element('dl');
      for(const fact of [...item.facts,{kind:'本页示意',text:item.illustration}]){
        const dd=element('dd',fact.text);
        if(fact.limit){const limit=element('p',fact.limit);limit.className='limits';dd.append(limit);}
        if(fact.links?.length){
          const links=element('div');links.className='links';
          for(const [label,url] of fact.links){const a=element('a',label+' ↗');a.href=publicURL(url);links.append(a);}
          dd.append(links);
        }
        dl.append(element('dt',fact.fact ? [fact.kind,fact.fact,'r'+fact.revision].join(' · ') : fact.kind),dd);
      }
      card.append(dl);$('sourceGrid').append(card);
    }
    if(spec.searchScope){
      const reading=$('reading');
      reading.hidden=false;
      reading.append(element('h3','检索范围与阅读记录'),element('p',spec.searchScope));
      const list=element('ul');
      for(const row of ledger.readings){
        const entry=element('li'), link=element('a',row.number);
        link.href=publicURL(ledger.sources.get(row.source).url);
        entry.append(link,document.createTextNode(' · '+[row.depth,row.date,row.match,
          (row.used?'采用 · ':'未采用 · ')+row.use].join(' · ')));
        list.append(entry);
      }
      if(list.children.length)reading.append(list);
    }
  }
  // A phase assigns evidence independently to each side; later phases start clean.
  function showFilmEvidence(panel, plate, opacity) {
    const figure = panel.querySelector('.filmEvidence');
    figure.hidden = !plate;
    figure.style.opacity=plate ? opacity : 0;
    if (!plate) return;
    if (!plate.source || !plate.note) throw Error('镜头依据需要出处与标注');
    const image = figure.querySelector('img');
    image.hidden = !plate.src;
    const changed = plate.src && image.getAttribute('src') !== plate.src;
    if (changed) {
      image.src = plate.src;
      image.alt = plate.source;
    }
    image.style.objectViewBox = plate.crop || 'none';
    figure.querySelector('strong').textContent = plate.source;
    figure.querySelector('span').textContent = plate.note;
    if (plate.src && (changed || !image.naturalWidth)) return image.decode();
  }
  function draw() {
    if(!experiment)return;
    lastStates=cells.map((cell,i)=>{
      const side=experiment.sides[i];
      cell.model.size();
      const sample=spec.sample(cell.model,side,inspecting ? {...camera,exactOrbit:true} : camera);
      if(!sample?.status || !Array.isArray(sample.pins))throw Error('每栏都需要当前状态与标记数组');
      cell.status.textContent=sample.status;
      cell.pins.draw(sample.pins,point=>cell.model.project(point));
      return sample.state;
    });
    const phase=experiment.phases.findLast(item=>camera.time>=item.at);
    $('stepTitle').textContent=phase.title;$('stepText').textContent=phase.text;
    $('scrub').value=camera.time;
    $('clock').textContent=camera.time.toFixed(1)+' / '+spec.duration+' s';
    for(const button of $('chapters').children)
      button.setAttribute('aria-pressed',String(Math.abs(Number(button.dataset.time)-camera.time)<.055));
  }
  function pause(){
    running=false;cancelAnimationFrame(animation);$('play').textContent='同步播放';
  }
  function resetView(){
    inspecting=false;
    Object.assign(camera,{yaw:.12,pitch:.12,zoom:1,closeup:0,section:true},spec.initialView);
    $('closeup').setAttribute('aria-pressed',String(!!camera.closeup));
    $('section').setAttribute('aria-pressed',String(camera.section));
  }
  function layout(value){
    $('pair').dataset.layout=value;
    for(const button of document.querySelectorAll('button[data-layout]'))
      button.setAttribute('aria-pressed',String(button.dataset.layout===value));
  }
  function activate(item) {
    pause(); resetView(); layout('both'); camera.time=item.start??0;
    experiment=item;
    const reserved=cells.map((_,i)=>item.phases.some(phase=>Boolean(plates.get(phase)?.[i])));
    $('pair').classList.toggle('hasFilmPlates',film&&reserved.some(Boolean));
    for (const [i,cell] of cells.entries()) cell.panel.classList.toggle('hasEvidenceSlot',film&&reserved[i]);
    const clip=window.productFilms?.[item.id];
    $('filmLink').hidden=!clip;
    if(clip){$('filmLink').href=publicURL(clip);}
    else $('filmLink').removeAttribute('href');
    for(const [i,cell] of cells.entries()){
      const side=item.sides[i], variant=spec.variants[side.variant];
      if(cell.variant!==side.variant){
        cell.model?.dispose();
        cell.model=spec.build(cell.host,side.variant);
        const canvas=cell.model.canvas;
        canvas?.addEventListener('webglcontextlost',()=>{if(canvas.isConnected)$('fallback').hidden=false;});
        cell.variant=side.variant;
      }
      cell.title.textContent=side.title||variant.title;
      cell.name.textContent=variant.title;
      cell.condition.textContent=spec.conditions[side.condition].label;
    }
    $('description').textContent=item.description;
    $('filmTitle').textContent=item.filmTitle||spec.title;
    $('legend').textContent=item.legend;
    if(window.productStudio)window.productStudio.comparison=item.id;
    for(const button of $('presets').children)
      button.setAttribute('aria-pressed',String(button.dataset.id===item.id));
    $('chapters').replaceChildren();
    for(const jump of item.jumps){
      const button=element('button',jump.label);button.dataset.time=jump.at;
      button.onclick=()=>{pause();setClose(!!jump.close);camera.time=jump.at;draw();};
      $('chapters').append(button);
    }
    draw();
  }
  function setClose(on) {
    camera.closeup=on?1:0;$('closeup').setAttribute('aria-pressed',String(on));
    if(on){camera.pitch=.17;camera.zoom=1;}
  }
  function activeCells(view) {
    return cells.filter(cell=>view==='both'||cell.host.id===view);
  }
  function audit(opts={}){
    const view=$('pair').dataset.layout, sides={};
    const intersections=[], geometryIssues=[], overlappingPins=[];
    let hiddenCount=0, pinCount=0;
    for(const cell of activeCells(view)){
      const side=cell.host.id;
      const result=window.StudioAudit.inspectGeometry(THREE,cell.model.auditRoot,{
        ...spec.auditOptions,...opts,mode:'comparison',progress:camera.time/spec.duration,layers:cell.model.auditCamera?.layers,
        allowedContacts:opts.allowedContacts??spec.allowedContacts
      });
      const labels=cell.pins.audit();
      sides[side]={...result,...labels};
      intersections.push(...result.intersections.map(hit=>({...hit,side})));
      geometryIssues.push(...result.geometryIssues.map(issue=>({...issue,side})));
      overlappingPins.push(...labels.overlappingPins.map(pins=>({side,pins})));
      hiddenCount+=labels.hiddenCount;
      pinCount+=labels.pinCount;
    }
    const coverage=Object.values(sides).map(side=>side.coverage);
    const result={coverage:coverage.every(value=>value===coverage[0])?coverage[0]:'partial',
      sides,intersections,geometryIssues,pinCount,hiddenCount,overlappingPins};
    return {...result,aabbAssessment:window.StudioAudit.assessment(result.coverage,intersections),
      hasErrors:window.StudioAudit.hasErrors(result)};
  }
  function inspect(opts={}){
    const item=spec.experiments.find(entry=>entry.id===(opts.comparison??experiment.id));
    if(!item)throw Error('未知对比组 '+opts.comparison);
    const view=opts.layout??(item===experiment?$('pair').dataset.layout:'both');
    if(!['both','left','right'].includes(view))throw Error('未知对比布局 '+view);
    pause();
    if(item!==experiment)activate(item);
    inspecting=true;
    camera.time=clamp(opts.time??camera.time,0,spec.duration);
    for(const key of ['yaw','pitch','zoom'])camera[key]=opts[key]??camera[key];
    camera.closeup=opts.closeup===undefined ? camera.closeup : clamp(Number(opts.closeup),0,1);
    camera.section=spec.supportsSection!==false && (opts.section??camera.section);
    $('closeup').setAttribute('aria-pressed',String(!!camera.closeup));
    $('section').setAttribute('aria-pressed',String(camera.section));
    const clean=opts.clean===true;
    document.body.classList.toggle('studio-clean',clean);
    layout(view);draw();
    const actualCamera=activeCells(view)[0].model.auditCamera;
    return {comparison:item.id,...camera,layout:view,clean,
      ...(actualCamera?{axes:window.studioAxes(actualCamera)}:{}),...(opts.audit?{audit:audit()}: {})};
  }
  function tick(now){
    if(!running)return;
    camera.time=Math.min(spec.duration,camera.time+Math.min(.08,(now-lastTick)/1000));
    lastTick=now;draw();
    if(camera.time>=spec.duration)pause();else animation=requestAnimationFrame(tick);
  }
  function bindCamera(host){
    let active=null;
    const orbit=(dx,dy)=>{
      const limit=camera.section?1.1:15;
      camera.yaw=clamp(camera.yaw+dx,-limit,limit);
      camera.pitch=clamp(camera.pitch+dy,-.85,1.22);
      draw();
    };
    host.onpointerdown=e=>{active={id:e.pointerId,x:e.clientX,y:e.clientY};host.setPointerCapture(e.pointerId);};
    host.onpointermove=e=>{
      if(!active||active.id!==e.pointerId)return;
      orbit((e.clientX-active.x)*.007,(e.clientY-active.y)*.007);
      active.x=e.clientX;active.y=e.clientY;
    };
    for(const event of ['pointerup','pointercancel','lostpointercapture'])
      host.addEventListener(event,e=>{if(active?.id===e.pointerId)active=null;});
    host.onkeydown=e=>{
      const directions={ArrowLeft:[-.12,0],ArrowRight:[.12,0],ArrowUp:[0,.12],ArrowDown:[0,-.12]};
      if(Object.hasOwn(directions,e.key)){e.preventDefault();orbit(...directions[e.key]);}
      if(e.key==='+'||e.key==='-'){
        e.preventDefault();camera.zoom=clamp(camera.zoom*(e.key==='+'?1.1:1/1.1),.7,1.7);draw();
      }
    };
  }
  try{
    validate();
    const ids=spec.experiments.map(item=>item.id);
    const requested=query.get('comparison');
    if(requested!==null&&!ids.includes(requested))throw Error('未知对比组 '+requested+'。可用 ID：'+ids.join(', '));
    if(film)document.body.classList.add('film');
    document.title=$('title').textContent=spec.title;
    $('productLabel').textContent=$('filmProduct').textContent=spec.product;
    $('section').hidden=spec.supportsSection===false;
    $('closeup').textContent=spec.detailLabel||'局部特写';
    $('scrub').max=spec.duration;
    evidence();
    for(const item of spec.experiments){
      const b=element('button',item.label);b.dataset.id=item.id;b.onclick=()=>activate(item);$('presets').append(b);
    }
    $('presets').hidden=ids.length<2;
    activate(spec.experiments.find(e=>e.id===requested)||spec.experiments[0]);
    const resize=new ResizeObserver(()=>{if(!film)draw();});
    for(const cell of cells){bindCamera(cell.host);resize.observe(cell.host);}
    for(const button of document.querySelectorAll('button[data-layout]'))button.onclick=()=>{layout(button.dataset.layout);draw();};
    $('reset').onclick=()=>{resetView();draw();};
    $('closeup').onclick=()=>{setClose(!camera.closeup);draw();};
    $('section').onclick=()=>{camera.section=!camera.section;$('section').setAttribute('aria-pressed',String(camera.section));draw();};
    $('play').onclick=()=>{
      if(running){pause();return;}
      if(camera.time>=spec.duration)camera.time=0;
      running=true;lastTick=performance.now();$('play').textContent='暂停';animation=requestAnimationFrame(tick);
    };
    $('scrub').oninput=e=>{pause();camera.time=Number(e.target.value);draw();};
    window.productStudio={duration:spec.duration,comparison:experiment.id,inspect,audit,async renderAt(time){
      document.body.classList.remove('studio-clean');
      resetView();
      layout('both');
      Object.assign(camera,experiment.film?.(time,ease),{time:clamp(time,0,spec.duration)});
      if (film) {
        const index=experiment.phases.findLastIndex(item=>camera.time>=item.at);
        const phase=experiment.phases[index], end=experiment.phases[index+1]?.at??spec.duration;
        const fade=Math.min(.25,(end-phase.at)/4);
        const opacity=ease(Math.min(camera.time-phase.at,end-camera.time),0,fade);
        await Promise.all(cells.map((cell,i)=>showFilmEvidence(cell.panel,plates.get(phase)?.[i],opacity)));
      }
      draw();
    }};
    window.capComparison={read:()=>lastStates,view:()=>({...camera}),experiment:()=>experiment.id};
    if(film)window.productStudio.renderAt(0).catch(error => { window.productStudioError = error.message; });
  }catch(error){
    $('fallback').hidden=false;$('fallback').textContent='三维对比无法打开。'+error.message;
    window.productStudioError=error.message;
    console.error(error);
  }
})();
