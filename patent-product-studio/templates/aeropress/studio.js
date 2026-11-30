(() => {
  const $=id=>document.getElementById(id);
  const refs={
    patent:['US 7,849,784 B2 · 图 1、图 2','https://patents.google.com/patent/US7849784B2/en#description'],
    dimensions:['厂家尺寸 · 压筒及柱塞','https://help.aeropress.com/en-US/what-are-the-dimensions-of-the-aeropress-original-and-aeropress-clear-124496'],
    marking:['型号与专利对应表 · Original','https://aeropress.com/pages/patents'],
    parts:['官方替换部件 · Original','https://aeropress.com/collections/aeropress-original-replacement-parts'],
    manual:['官方使用说明 · 安装、压滤与清理','https://aeropress.com/pages/how-to-use'],
    product:['Original · 整机与实物照片','https://aeropress.com/products/aeropress-coffee-maker']
  };
  const components={
    plunger:['柱塞','从筒口向下按，带动底端的密封件一起移动。厂家给出的含密封件总高约 133.6 mm。','dimensions'],
    seal:['密封件','柔性密封件装在柱塞下端，外缘贴住筒壁，使柱塞能对液面上方的空气加压。','patent'],
    chamber:['压筒','盛放咖啡粉和水，底部六角支撑边架在杯口。厂家给出的支撑边最大宽度约 107.2 mm。','dimensions'],
    paper:['滤纸','圆形滤纸放在多孔滤盖内，装好后由压筒下缘压住；咖啡液从纸面穿过，粉渣留在筒内。','manual'],
    cap:['多孔滤盖','标准滤盖旋合在筒底，托住滤纸并让咖啡液经孔口流出。孔数与锁合转角以示意方式绘制。','parts']
  };
  const modes={
    whole:['整机视图','整机观察','看清杯口上的结构','六角支撑边架在杯口，柱塞从上方伸入压筒。拖动模型，可以从侧面和底部观察。'],
    explode:['分件视图','部件拆解','五个部件如何配合','拖动滑块把部件沿轴线拉开，观察密封件、滤纸和滤盖各自装在哪里。'],
    work:['剖视模型','工作原理','从加压到出杯','剖开朝向观察者的一侧筒壁，播放或拖动进度，沿柱塞、液面和滤纸查看压滤过程。']
  };
  const link=([name,url])=>'<a href="'+url+'" target="_blank" rel="noopener">'+name+' ↗</a>';
  $('sourceList').innerHTML=Object.values(refs).map(([name,url])=>'<a class="sourceLink" href="'+url+'" target="_blank" rel="noopener">'+name+'<span>↗</span></a>').join('');
  $('openSources').onclick=()=>$('sources').showModal();$('closeSources').onclick=()=>$('sources').close();
  $('sources').onclick=e=>{if(e.target===$('sources')){const r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close();}};
  let model;
  try { model=makePress($('scene')); } catch (error) {
    console.error(error);
    window.productStudioError=error.message;
    $('fallback').hidden=false;
    $('modeTitle').textContent='三维视图暂不可用';
    $('modeText').textContent='请使用支持 WebGL 的浏览器查看交互模型。';
    return;
  }
  const s=model.state, filmMode=new URLSearchParams(location.search).has('film');
  let selected='chamber',playing=false,spin=false,filmTime=0,lastTime=0,pending=false;
  const progress={explode:.8,work:0}, pins=$('annotations'), partBox=$('parts'), actions=$('actionZone');
  let frame;
  let inspected=false;
  const studyData=window.pressStudies;
  let studyUI;
  function setPins(entries){
    const names=entries.map(x=>x[0]).join('/');
    if(pins.dataset.names===names)return;
    pins.dataset.names=names;pins.replaceChildren();
    entries.forEach(([name,left])=>{const p=document.createElement('div');p.className='pin';p.innerHTML='<b class="dot '+(left?'reverse':'')+'"></b><i></i><span></span>';p.querySelector('span').textContent=name;pins.appendChild(p);});
  }
  function labels(){
    let entries=[];
    if(s.mode==='whole')entries=[['柱塞',false,'plunger'],['六角支撑边',true,[ -42,8,0]]];
    else if(s.mode==='explode')entries=s.explosion>.30?[['密封件',false,'seal'],['滤纸',true,'paper'],['多孔滤盖',false,'cap']]:[['压筒',true,'chamber'],['多孔滤盖',false,'cap']];
    else if(s.progress<.70){const surface=frame.liquidSurface,seal=frame.sealY;entries=[['密封件',false,'seal'],['受压空气',true,[-12,(surface+seal)/2,5]],['滤纸',false,'paper']];}
    else if(s.progress<.8)entries=[['咖啡液',true,[-27,-43,0]]];
    else entries=[['粉饼',true,[-20,frame.puckY,1]],['滤盖',false,'cap']];
    if(s.feature==='ports') entries=[['滤纸 8',true,'paper'],['滤盖侧孔',false,'sidePort']];
    if(s.feature==='lock') entries=[['旋锁接合处',false,'lockLug'],['压筒下缘',true,[-30,7,1]]];
    if(s.feature==='air' && s.progress<.70) entries=[['密封件 12',false,'seal'],['空气 20',true,[-12,(frame.liquidSurface+frame.sealY)/2,5]],['液体 5',false,[16,frame.liquidSurface*.53,9]]];
    if(s.feature==='eject') entries=[['密封端',false,'sealLip'],['粉饼',true,[-20,frame.puckY,1]]];
    setPins(entries);
    const height=$('scene').clientHeight,width=$('scene').clientWidth;
    const occupied=[[],[]];
    entries.forEach((entry,i)=>{const [,preferredLeft,pos]=entry,node=pins.children[i];const pt=typeof pos==='string'?model.anchor(pos):model.project(pos);
      const labelWidth=node.offsetWidth;
      const left=preferredLeft ? (pt.x>=labelWidth || pt.x+labelWidth>width) : (pt.x+labelWidth>width && pt.x>=labelWidth);
      node.querySelector('.dot').classList.toggle('reverse',left);
      node.style.left=pt.x+'px';node.style.top=(pt.y-node.offsetHeight/2)+'px';
      const visible=pt.x>=3&&pt.x<=width-3&&pt.y>=12&&pt.y<=height-18;
      node.style.opacity=visible?1:0;
      const lane=occupied[left?0:1],tag=node.querySelector('span'),line=node.querySelector('i');
      let dy=0;
      if(visible){
        while(lane.some(y=>Math.abs(y-(pt.y+dy))<24))dy+=(pt.y<height/2?1:-1)*25;
        lane.push(pt.y+dy);
      }
      tag.style.transform='translateY('+dy+'px)';
      line.style.transformOrigin=left?'right':'left';
      line.style.transform='skewY('+Math.atan2(left?-dy:dy,Math.max(1,line.offsetWidth))+'rad)';
    });
  }
  function draw(){frame=model.draw(s);labels();}
  function invalidate(){if(pending)return;pending=true;requestAnimationFrame(()=>{pending=false;draw();});}
  function setPart(id){
    selected=id;
    for(const el of partBox.children)el.setAttribute('aria-pressed',String(el.dataset.id===id));
    const item=components[id];$('partInfo').innerHTML=item[1]+'<br>'+link(refs[item[2]]);
  }
  Object.entries(components).forEach(([id,item])=>{const b=document.createElement('button');b.className='part';b.dataset.id=id;b.textContent=item[0];b.onclick=()=>{studyUI?.release();setPart(id);};partBox.appendChild(b);});setPart(selected);
  function stageText(t){if(t<.12)return '就位 · 液面上方留有空气';if(t<.70)return '按压 · 咖啡液向下穿过滤纸';if(t<.80)return '出杯 · 移开接液杯';if(t<.91)return '解锁 · 旋开标准滤盖';return '清理 · 柱塞推出粉饼';}
  function updateProgress(){
    if(s.mode==='whole'){if($('spin'))$('spin').textContent=spin?'暂停旋转':'自动旋转';return;}
    const val=s.mode==='explode'?s.explosion:s.progress;
    $('slider').value=Math.round(val*100);$('readout').textContent=Math.round(100*val)+'%';
    if(s.mode==='work'){$('play').textContent=playing?'暂停':(val>=1?'重新播放':'播放过程');$('actionNote').textContent=stageText(val);}
  }
  function reset(){studyUI?.release();s.feature=null;s.focusY=null;s.yaw=s.mode==='work'?.12:.34;s.pitch=s.mode==='work'?.12:.19;s.zoom=1;invalidate();}
  function setMode(mode){
    playing=spin=false;s.mode=mode;s.explosion=mode==='explode'?progress.explode:0;s.progress=mode==='work'?progress.work:0;
    document.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.mode===mode)));
    const data=modes[mode];$('stageName').textContent=data[0];$('modeLabel').textContent=data[1];$('modeTitle').textContent=data[2];$('modeText').textContent=data[3];
    if(mode==='whole'){
      actions.innerHTML='<div class="dimrow"><strong>120.7</strong><small>mm　压筒高度</small></div><div class="controlRow"><button id="spin" class="secondary">自动旋转</button></div>';
      $('spin').onclick=()=>{spin=!spin;updateProgress();if(spin)startLoop();};
    }else{
      actions.innerHTML='<div class="controlRow">'+(mode==='work'?'<button id="play" class="secondary">播放过程</button>':'<label for="slider">分解距离</label>')+'<span class="readout" id="readout"></span></div><div class="rangeRow"><input id="slider" type="range" min="0" max="100" step="1" aria-label="'+(mode==='work'?'工作过程进度':'分解距离')+'"></div><div class="rangeRow" id="actionNote">'+(mode==='explode'?'合拢 <span>完全展开</span>':'')+'</div>';
      $('slider').oninput=ev=>{studyUI?.release();s.feature=null;playing=false;const val=Number(ev.target.value)/100;progress[mode]=val;if(mode==='work')s.progress=val;else s.explosion=val;updateProgress();invalidate();};
      if(mode==='work')$('play').onclick=()=>{studyUI?.release();s.feature=null;if(s.progress>=1)s.progress=progress.work=0;playing=!playing;updateProgress();if(playing)startLoop();};
    }
    updateProgress();setPart(mode==='work'?'seal':mode==='explode'?'paper':'chamber');reset();
  }
  document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>setMode(b.dataset.mode));
  function zoom(mult){studyUI?.release();s.zoom=model.clamp(s.zoom*mult,.57,2.3);invalidate();}
  $('zoomIn').onclick=()=>zoom(1.15);$('zoomOut').onclick=()=>zoom(1/1.15);$('resetCam').onclick=reset;
  function observe(item){
    progress[item.mode]=item.at;
    setMode(item.mode);setPart(item.part);
    [s.yaw,s.pitch,s.zoom,s.focusY]=item.view;s.feature=item.feature;
    draw();
  }
  studyUI=window.mountStudies($('study'),studyData,observe);
  const host=$('scene'), pointers=new Map();let travel=0;
  host.addEventListener('pointerdown',e=>{host.focus({preventScroll:true});host.setPointerCapture(e.pointerId);pointers.set(e.pointerId,[e.clientX,e.clientY]);studyUI?.release();travel=pointers.size>1?99:0;spin=false;updateProgress();});
  host.addEventListener('pointermove',e=>{if(!pointers.has(e.pointerId))return;const prev=pointers.get(e.pointerId),next=[e.clientX,e.clientY],dx=next[0]-prev[0],dy=next[1]-prev[1];travel+=Math.hypot(dx,dy);
    if(pointers.size===2){const other=[...pointers.entries()].find(x=>x[0]!==e.pointerId)[1];const a=Math.hypot(prev[0]-other[0],prev[1]-other[1]),b=Math.hypot(next[0]-other[0],next[1]-other[1]);if(a>1)zoom(b/a);}
    else{s.yaw-=dx*.009;s.pitch=model.clamp(s.pitch+dy*.008,-1.48,1.48);}
    pointers.set(e.pointerId,next);invalidate();
  });
  host.addEventListener('pointerup',e=>{pointers.delete(e.pointerId);if(travel<4){const box=host.getBoundingClientRect(),id=model.pick(e.clientX-box.left,e.clientY-box.top);if(id)setPart(id);}});
  host.addEventListener('pointercancel',e=>pointers.delete(e.pointerId));
  host.addEventListener('wheel',e=>{e.preventDefault();zoom(Math.exp(-e.deltaY*.0013));},{passive:false});
  host.addEventListener('keydown',e=>{const key=e.key;if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','=','-','Home'].includes(key))return;e.preventDefault();studyUI?.release();if(key==='ArrowLeft')s.yaw-=.13;if(key==='ArrowRight')s.yaw+=.13;if(key==='ArrowUp')s.pitch=model.clamp(s.pitch+.1,-1.48,1.48);if(key==='ArrowDown')s.pitch=model.clamp(s.pitch-.1,-1.48,1.48);if(key==='+'||key==='=')zoom(1.12);if(key==='-')zoom(1/1.12);if(key==='Home')reset();invalidate();});
  let ticking=false;
  function startLoop(){if(ticking)return;ticking=true;lastTime=performance.now();requestAnimationFrame(tick);}
  function tick(now){const dt=Math.min(.08,(now-lastTime)/1000);lastTime=now;
    if(spin)s.yaw+=dt*.42;if(playing){s.progress=Math.min(1,s.progress+dt/13);progress.work=s.progress;if(s.progress>=1)playing=false;updateProgress();}
    draw();if(spin||playing)requestAnimationFrame(tick);else ticking=false;
  }
  const chapters=[
    [0,'整机观察','AeroPress Original','一只压筒、一根柱塞。先看它如何坐在杯口，再打开内部结构。','依据　Original 产品页 · 厂家尺寸表'],
    [6,'沿轴拆解','五件如何装配','柱塞带着密封件进入压筒；下方的圆形滤纸，夹在筒底与多孔滤盖之间。','依据　官方替换部件 · 专利图 1、图 2'],
    [16,'装回滤盖','滤纸托在哪里？','看图 1 的滤纸 8。它坐在滤盖内，装好后压筒下缘将它夹紧。','US 7,849,784 B2　图 1 · 滤纸与滤盖'],
    [21,'剖开压筒','空气推动液体','正置时，液面上方留有空气。密封件 12 下移，压缩空气层 20，推动下方的液体 5 穿过滤纸。','US 7,849,784 B2　图 2 · 按压阶段与具体实施方式'],
    [32,'使用与清理','推出咖啡粉饼','压滤完成后移开杯子，旋开滤盖，再向下推柱塞，将粉饼推出筒外。','US 7,849,784 B2　权利要求 12 · 厂家清理步骤'],
    [39,'整机回看','一次手动压滤','柱塞负责加压，滤纸拦住粉渣，滤盖托住滤纸。三者配合，咖啡液流进杯中。','公开资料重建　·　内部几何与流动为示意']
  ];
  function renderFilm(time){
    inspected=false;model.partFilter.set({});
    document.body.classList.remove('studio-clean');
    filmTime=time;document.body.classList.add('film');model.size();
    let idx=0;chapters.forEach((c,i)=>{if(time>=c[0])idx=i;});const c=chapters[idx];
    $('filmKicker').textContent=c[1];$('filmTitle').textContent=c[2];$('filmDesc').textContent=c[3];$('filmSource').textContent=c[4];$('filmCount').textContent=Math.floor(time).toString().padStart(2,'0')+' s　 /　42 s';
    const picture=idx===2?studyData[1].figure:idx===3?studyData[0].figure:null;
    const plate=$('filmPlate');
    plate.hidden=!picture;
    $('filmtext').classList.toggle('hasPlate',!!picture);
    if(picture && plate.dataset.src!==picture.src){
      plate.dataset.src=picture.src;plate.querySelector('img').src=picture.src;
      plate.querySelector('img').alt=picture.caption;plate.querySelector('figcaption').textContent=picture.caption;
    }
    s.mode='whole';s.progress=0;s.explosion=0;s.zoom=.94;s.pitch=.16;s.focusY=null;s.feature=idx===2?'ports':idx===3?'air':(idx===4&&time>=36.4?'eject':null);
    if(time<6){s.yaw=.34+Math.sin(time*Math.PI/6)*.82;}
    else if(time<21){s.mode='explode';const out=model.phase(time,6,10.5),back=model.phase(time,16,20.7);s.explosion=out*(1-back);s.yaw=.34+.9*model.phase(time,8,16)-1.09*back;s.pitch=.16+.13*s.explosion;
      if(time>=16){
        const close=model.phase(time,16,17.3);
        s.zoom=.94+1.35*close;s.pitch=.29+.10*close;
        s.focusY=(1-close)*125+close*(-18+20*back);
      }
    }
    else if(time<39){s.mode='work';s.yaw=.15;s.pitch=.10;s.progress=time<=32?.72*model.clamp((time-21)/11):.72+.28*model.clamp((time-32)/6);
      if(time<32){
        const close=model.phase(time,21,23);
        s.zoom=.94+.80*close;
        s.focusY=67-close*(12+39*model.phase(s.progress,.12,.70));
      }else{
        const close=model.phase(time,32,34.3);
        s.zoom=.94+.98*close;s.focusY=63-60*close;
      }
    }
    else{s.yaw=.15+(time-39)*.20;}
    draw();return {mode:s.mode,time,chapter:idx};
  }
  function inspect(opts={}){
    const mode=opts.mode??s.mode;
    if(!Object.hasOwn(modes,mode))throw Error('未知视图模式 '+mode);
    const {yaw=s.yaw,pitch=s.pitch,zoom=s.zoom,targetY=s.focusY}=opts;
    playing=spin=false;inspected=true;studyUI?.release();
    if(mode!==s.mode)setMode(mode);
    Object.assign(s,{yaw,pitch,zoom,focusY:targetY,feature:null});
    const at=opts.progress===undefined ? (mode==='explode'?s.explosion:s.progress) : model.clamp(opts.progress,0,1);
    if(mode==='explode')s.explosion=at;
    else s.progress=at;
    const clean=opts.clean===true;
    if(clean && $('sources').open)$('sources').close();
    document.body.classList.toggle('studio-clean',clean);
    model.partFilter.set(opts);
    updateProgress();model.size();draw();
    return {mode,progress:at,yaw,pitch,zoom,targetY:frame.targetY,clean,
      axes:window.studioAxes(model.camera),...model.partFilter.summary()};
  }
  new ResizeObserver(()=>{model.size();if(filmMode&&!inspected)renderFilm(filmTime);else invalidate();}).observe(host);
  setMode('whole');if(filmMode)renderFilm(0);else draw();
  window.pressDemo={model,renderFilm,inspect,observe,frame:()=>({...frame}),ready:true,
    chapters:chapters.map(([at,,title])=>({at,title})),viewState:()=>({mode:s.mode,progress:s.mode==='explode'?s.explosion:s.progress})};
})();
