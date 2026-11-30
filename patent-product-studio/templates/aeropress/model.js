/* All lengths are in millimetres. The public envelope sets scale; interior geometry is illustrative. */
function makePress(host) {
  const T = THREE, tau = Math.PI * 2;
  const renderer = new T.WebGLRenderer({antialias:true,alpha:true,powerPreference:'high-performance',preserveDrawingBuffer:false});
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));
  renderer.setClearColor(0xffffff,0);
  renderer.outputColorSpace=T.SRGBColorSpace;
  renderer.toneMapping=T.ACESFilmicToneMapping;
  renderer.toneMappingExposure=1.11;
  renderer.localClippingEnabled=true;
  host.appendChild(renderer.domElement);
  const scene=new T.Scene(), camera=new T.OrthographicCamera(-150,150,150,-150,.5,2200);
  const machine=new T.Group();scene.add(machine);
  const groups={}; for(const id of ['plunger','seal','chamber','paper','cap']){groups[id]=new T.Group();groups[id].userData.part=id;machine.add(groups[id]);}
  const vessel=new T.Group(), brew=new T.Group(); scene.add(vessel);machine.add(brew);
  const v=(x,y,z)=>new T.Vector3(x,y,z);
  const material=(color,roughness=.45,extra={})=>new T.MeshStandardMaterial({color,roughness,...extra});
  function mesh(parent,geometry,mat){const m=new T.Mesh(geometry,mat);parent.add(m);return m;}
  function lathe(parent,profile,mat,start=0,arc=tau){
    return mesh(parent,new T.LatheGeometry(profile.map(p=>new T.Vector2(...p)),80,start,arc),mat);
  }
  function cylinder(parent,rt,rb,height,y,mat,segments=72){
    const m=mesh(parent,new T.CylinderGeometry(rt,rb,height,segments),mat);m.position.y=y;return m;
  }
  function plate(parent,shape,depth,y,mat,bevel=.15){
    const geometry=new T.ExtrudeGeometry(shape,{depth,bevelEnabled:bevel>0,bevelSegments:2,steps:1,bevelSize:bevel,bevelThickness:bevel,curveSegments:14});
    geometry.rotateX(-Math.PI/2);const m=mesh(parent,geometry,mat);m.position.y=y;return m;
  }
  function hole(shape,x,y,r){const h=new T.Path();h.absarc(x,y,r,0,tau,true);shape.holes.push(h);}
  function studioEnv(){
    const canvas=document.createElement('canvas');canvas.width=768;canvas.height=384;
    const ctx=canvas.getContext('2d');const g=ctx.createLinearGradient(0,0,0,384);
    g.addColorStop(0,'#f5f3ef');g.addColorStop(.48,'#8b9094');g.addColorStop(.53,'#38373c');g.addColorStop(1,'#a29fa1');
    ctx.fillStyle=g;ctx.fillRect(0,0,768,384);
    [[39,26,80,230],[275,34,36,174],[401,64,157,132],[637,10,22,220]].forEach(([x,y,w,h])=>{ctx.fillStyle='#fffef4';ctx.fillRect(x,y,w,h);});
    const tx=new T.CanvasTexture(canvas);tx.mapping=T.EquirectangularReflectionMapping;tx.colorSpace=T.SRGBColorSpace;
    const pmrem=new T.PMREMGenerator(renderer);const env=pmrem.fromEquirectangular(tx);scene.environment=env.texture;tx.dispose();pmrem.dispose();
  }
  studioEnv();
  scene.add(new T.HemisphereLight(0xf8f9ff,0x716e70,1.05));
  for(const [pos,power,col] of [[[140,230,210],1.85,0xfff7ee],[[-180,130,-100],2.1,0xe9f3ff],[[80,-20,-160],.75,0xffefe0]]){
    const l=new T.DirectionalLight(col,power);l.position.set(...pos);scene.add(l);
  }
  const shell=material(0x353a3b,.24,{metalness:.10,side:T.DoubleSide});
  const stem=material(0x515554,.22,{metalness:.13,side:T.DoubleSide});
  const rubber=material(0x202423,.76),capMat=material(0x292d2b,.52),paperMat=material(0xefdbb1,.91,{side:T.DoubleSide});
  const edge=material(0x515650,.26),cutEdge=material(0xc28154,.59);
  const liquidMat=material(0x492210,.34,{metalness:.02});
  const glass=material(0x899496,.16,{transparent:true,opacity:.20,depthWrite:false,side:T.FrontSide,metalness:.25});
  const glassRim=material(0x839198,.22,{transparent:true,opacity:.66,depthWrite:false});
  const chamberProf=[[28.6,-1],[31.1,-1],[31.6,1],[32,8],[32,114.8],[32.5,118.2],[31.9,119.65],[29.5,119.65],[28.9,118.3],[28.7,3],[28.6,-1]];
  const fullShell=lathe(groups.chamber,chamberProf,shell);
  // Removing the sector facing +Z reveals the internal layers and the wall thickness.
  const cutShell=lathe(groups.chamber,chamberProf,shell,1.05,tau-2.1);
  const cutEdges=new T.Group();groups.chamber.add(cutEdges);
  function edgeSlice(parent,points,angle,mat){
    const shape=new T.Shape(points.map(([r,h])=>new T.Vector2(r,h)));
    const g=new T.ShapeGeometry(shape);g.rotateY(angle-Math.PI/2);
    const m=mesh(parent,g,mat);m.material.side=T.DoubleSide;return m;
  }
  edgeSlice(cutEdges,chamberProf,1.05,cutEdge);edgeSlice(cutEdges,chamberProf,-1.05,cutEdge);
  const flangeShape=new T.Shape();
  for(let i=0;i<6;i++){const a=tau*i/6;const x=Math.cos(a)*53.35,y=Math.sin(a)*53.35;i?flangeShape.lineTo(x,y):flangeShape.moveTo(x,y);}
  flangeShape.closePath();hole(flangeShape,0,0,29.1);
  const flange=plate(groups.chamber,flangeShape,2.4,6.6,shell,.24);
  const collar=lathe(groups.chamber,[[31.7,9],[37.4,9],[37.3,10.5],[32.4,11.7],[31.7,12]],edge);
  const plungerProf=[[24,8],[27,8],[27.45,11],[27.25,122],[27.6,128.5],[39.8,131],[41.65,132.35],[41.25,133.6],[38.8,133.55],[25.6,130.4],[24.7,128],[24.85,12],[24,8]];
  lathe(groups.plunger,plungerProf,stem);
  cylinder(groups.plunger,25,25,2,10,stem);
  lathe(groups.seal,[[.1,0],[26.7,0],[28.45,.8],[28.7,2.4],[28.4,3.8],[27.7,4.3],[28,7.7],[27.1,10.5],[25,11],[24.5,9.1],[.1,9.1]],rubber);
  // Paper slightly exaggerated in thickness so that its edge remains visible in an exploded view.
  cylinder(groups.paper,31.15,31.15,.63,-1.45,paperMat);
  const capShape=new T.Shape();capShape.absarc(0,0,33,0,tau,false);
  hole(capShape,0,0,1.5);
  [[5,6],[10,12],[15,17],[20.2,23],[25.3,29],[29.8,32]].forEach(([rad,n],j)=>{
    for(let i=0;i<n;i++){const angle=tau*(i+.35*(j%2))/n;hole(capShape,rad*Math.cos(angle),rad*Math.sin(angle),1.45);}
  });
  plate(groups.cap,capShape,1.55,-4.45,capMat,0);
  // Keep an open band between the basket base and rim. Slots are illustrative.
  lathe(groups.cap,[[32,-4.45],[34.8,-4.45],[35.4,-2.6],[32.8,-2.6],[32,-2.9]],capMat);
  lathe(groups.cap,[[32.8,.8],[35.4,.8],[35.4,5.1],[34.8,6.2],[33.1,6.2],[32.8,4.8],[32.8,.8]],capMat);
  for(let i=0;i<20;i++){
    const angle=tau*i/20;
    lathe(groups.cap,[[32.8,-2.6],[35.4,-2.6],[35.4,.8],[32.8,.8],[32.8,-2.6]],capMat,angle,.19);
  }
  for(let i=0;i<40;i++){const a=tau*i/40;const m=mesh(groups.cap,new T.BoxGeometry(2.65,7.9,.9),capMat);m.rotation.y=a;m.position.set(35.4*Math.sin(a),.3,35.4*Math.cos(a));}
  for(let i=0;i<3;i++){const a=tau*i/3+.15;lathe(groups.cap,[[31.7,4.4],[34.2,4.4],[34.2,6.4],[31.9,6.4],[31.7,4.4]],capMat,a,.35);}
  const sectionPlane=new T.Plane(v(0,0,-1),13);
  const clipMaterials=new Map();
  const sectionMeshes=[flange,collar,...groups.cap.children].map(obj=>{
    const normal=obj.material;
    if(!clipMaterials.has(normal)){const clipped=normal.clone();clipped.clippingPlanes=[sectionPlane];clipMaterials.set(normal,clipped);}
    return {obj,normal,section:clipMaterials.get(normal)};
  });
  function imprint(){
    const c=document.createElement('canvas');c.width=512;c.height=1024;const d=c.getContext('2d');
    d.fillStyle='#f9f7eb';d.strokeStyle='#f9f7eb';d.textAlign='center';d.textBaseline='middle';
    d.save();d.translate(172,512);d.rotate(-Math.PI/2);d.font='bold 136px Arial';d.fillText('AeroPress',0,0,850);d.restore();
    d.lineWidth=4;d.font='56px Arial';
    for(let i=0;i<4;i++){const y=895-i*249;d.beginPath();d.arc(391,y,43,0,tau);d.stroke();d.fillText(String(i+1),391,y+3);
      if(i<3){d.beginPath();d.arc(391,y-124,6,0,tau);d.fill();}}
    const texture=new T.CanvasTexture(c);texture.colorSpace=T.SRGBColorSpace;
    const mat=new T.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-2});
    const print=mesh(groups.chamber,new T.CylinderGeometry(32.15,32.15,83,34,1,true,-.55,1.18),mat);print.position.y=63;return print;
  }
  const print=imprint();
  // Clear demonstration cup used to show the outlet; it is not an AeroPress component.
  const cupProf=[[.1,-76],[36,-76],[38,-74],[39,-69],[40.6,4.3],[40.4,6.4],[38.9,6.4],[38.4,4.7],[37,-67],[34.5,-72],[.1,-72]];
  lathe(vessel,cupProf,glass);
  lathe(vessel,[[38.9,5.4],[40.8,5.4],[40.8,6.4],[39,6.4]],glassRim);
  lathe(vessel,[[35,-75],[38,-74],[38.3,-72],[36.7,-72.8]],glassRim);
  const handle=new T.CatmullRomCurve3([v(39,-5,0),v(59,-1,0),v(68,-13,0),v(64,-31,0),v(53,-46,0),v(38,-51,0)]);
  mesh(vessel,new T.TubeGeometry(handle,36,3.35,12,false),glassRim);
  const coffee=cylinder(vessel,36.7,35,1,-71,liquidMat);
  const brewLiquid=cylinder(brew,28.35,28.35,1,0,liquidMat);
  function grainTexture(base,palette,count){
    const c=document.createElement('canvas');c.width=c.height=256;const ctx=c.getContext('2d');
    let seed=841;const rnd=()=>{seed=(seed*16807)%2147483647;return seed/2147483647;};
    ctx.fillStyle=base;ctx.fillRect(0,0,256,256);
    for(let i=0;i<count;i++){ctx.fillStyle=palette[i%palette.length];const x=rnd()*256,y=rnd()*256,r=.4+rnd()*1.9;ctx.beginPath();ctx.ellipse(x,y,r,r*.55,0,0,tau);ctx.fill();}
    const tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace;return tex;
  }
  const grounds=material(0xffffff,.94,{map:grainTexture('#382414',['#68462e','#1f150c','#483120'],4200)});
  const coffeeTop=material(0xffffff,.48,{map:grainTexture('#60371f',['#785238','#915c36','#46301c'],560)});
  const cupLiquid=liquidMat.clone(),cupSurface=coffeeTop.clone();
  cupLiquid.transparent=cupSurface.transparent=true;
  coffee.material=[cupLiquid,cupSurface,cupLiquid];brewLiquid.material=[liquidMat,coffeeTop,liquidMat];
  const puck=cylinder(brew,28.4,28.3,6.4,2.1,grounds);
  const airColor=new T.MeshBasicMaterial({color:0x93b4a3,transparent:true,opacity:.23,depthWrite:false,side:T.DoubleSide});
  const air=cylinder(brew,28.35,28.35,1,60,airColor);
  const flow=new T.Group();brew.add(flow);
  const drops=new T.Group();brew.add(drops);
  for(let i=0;i<5;i++){
    const x=[-12,-6,0,6,12][i];const z=[-3,3,-4,4,0][i];const m=cylinder(flow,.42,.54,1,-12,liquidMat,8);m.position.x=x;m.position.z=z;
    const d=mesh(drops,new T.SphereGeometry(1.15,10,8),liquidMat);d.position.set(x,0,z);d.scale.y=1.55;
  }
  const airArrows=new T.Group();brew.add(airArrows);
  for(const x of [-13,0,13]){
    const arrow=new T.ArrowHelper(v(0,-1,0),v(x,0,15),8,0x4c776c,3.4,2.1);airArrows.add(arrow);
  }
  function makeShadow(){const c=document.createElement('canvas');c.width=c.height=128;const d=c.getContext('2d');const g=d.createRadialGradient(64,64,1,64,64,63);
    g.addColorStop(0,'rgba(34,38,30,.34)');g.addColorStop(.35,'rgba(34,38,30,.21)');g.addColorStop(1,'rgba(34,38,30,0)');d.fillStyle=g;d.fillRect(0,0,128,128);
    const m=mesh(scene,new T.PlaneGeometry(205,132),new T.MeshBasicMaterial({map:new T.CanvasTexture(c),transparent:true,depthWrite:false}));m.rotation.x=-Math.PI/2;m.position.y=-77;return m;}
  const shadow=makeShadow();
  const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
  const ease=x=>{x=clamp(x);return x*x*(3-2*x);};
  function phase(x,a,b){return ease((x-a)/(b-a));}
  function column(obj,base,top){obj.scale.y=Math.max(.02,top-base);obj.position.y=(base+top)/2;}
  let width=1,height=1;
  const state={yaw:.34,pitch:.19,zoom:1,mode:'whole',explosion:0,progress:0};
  const partFilter=window.studioPartFilter(scene);
  function size(){const w=Math.max(1,host.clientWidth),h=Math.max(1,host.clientHeight);if(w===width&&h===height)return;width=w;height=h;renderer.setSize(w,h,false);}
  function draw(s=state){
    partFilter.restore();
    const e=clamp(s.explosion),w=s.mode==='work', t=clamp(s.progress);
    const press=phase(t,.12,.70), removeCup=phase(t,.73,.81), capAway=phase(t,.82,.91), eject=phase(t,.91,1);
    const lift=phase(e,0,.57), detach=phase(e,.50,1), basket=phase(e,.20,.70);
    const sealY=w?106-93*press-18*eject:65+74*lift;
    let puckTop=5.4, liquidSurface= w?80-74*press:0;
    machine.position.set(0,0,0);
    groups.chamber.position.y=0;
    groups.plunger.position.y=sealY+46*detach;
    groups.seal.position.y=sealY;
    groups.cap.position.set(w?64*capAway:0,-51*basket-(w?20*capAway:0),0);
    groups.cap.rotation.y=-.62*(w?phase(t,.8,.84):phase(e,.03,.24));
    groups.paper.position.set(w?64*capAway:0,-51*basket+28*phase(e,.58,1)-(w?20*capAway:0),0);
    fullShell.visible=!w;cutShell.visible=cutEdges.visible=w;print.visible=!w;
    sectionMeshes.forEach(({obj,normal,section})=>{obj.material=w&&capAway<.4?section:normal;});
    brew.visible=w;air.visible=w&&t<.72;airArrows.visible=w&&t>.08&&t<.68;
    puck.position.y=2.2-15*eject; if(eject>.66) puck.position.y-=13*phase(eject,.66,1);
    column(brewLiquid,puckTop,Math.max(puckTop+.1,liquidSurface));brewLiquid.visible=w&&t<.72;
    column(air,liquidSurface,sealY);airArrows.position.y=(liquidSurface+sealY)/2+3;
    const inCup=w?1+39*press:26;
    column(coffee,-71,-71+inCup);
    const cupAlpha=1-phase(e,0,.22);
    glass.opacity=.20*cupAlpha;glassRim.opacity=.66*cupAlpha;cupLiquid.opacity=cupSurface.opacity=cupAlpha;
    vessel.visible=cupAlpha>.005&&removeCup<.995;
    vessel.position.set(104*removeCup,-16*removeCup,-10*removeCup);
    shadow.visible=e<.85&&removeCup<.9;shadow.material.opacity=(1-e)*(1-removeCup);
    drops.visible=flow.visible=w&&t>.13&&t<.69;
    for(let i=0;i<flow.children.length;i++){
      const m=flow.children[i],length=(44-inCup*.54)*(.55+.20*Math.sin(t*64+i*2));
      column(m,-4.6-length,-4.6);m.scale.x=m.scale.z=.74+.22*Math.sin(t*90+i*2);
      const distance=(-4.6-length)-(-71+inCup);
      drops.children[i].position.y=-4.6-length-((t*15+i*.32)%1)*Math.max(0,distance);
    }
    const explodedTop=groups.plunger.position.y+133.6;
    const defaultY=w?64+(1-press)*4:62+e*(explodedTop-65-124)/2;
    const targetY=Number.isFinite(s.focusY)?s.focusY:defaultY;
    const extent=w?345:(318+e*112);
    const aspect=width/height;
    const viewHalf=Math.max(extent/2,93/aspect)/(s.zoom||1);
    camera.left=-viewHalf*aspect; camera.right=viewHalf*aspect; camera.top=viewHalf;camera.bottom=-viewHalf;
    camera.updateProjectionMatrix();
    const look=v(w&&capAway>.01?11*capAway:0,targetY,0);
    const yaw=s.yaw,pitch=s.pitch,rad=650;
    window.studioOrbit(camera,look,yaw,pitch,rad);camera.updateMatrixWorld();scene.updateMatrixWorld(true);
    partFilter.apply();
    renderer.render(scene,camera);
    return {sealY,liquidSurface,puckY:puck.position.y,capY:groups.cap.position.y,paperY:groups.paper.position.y,plungerY:groups.plunger.position.y,capAway,targetY};
  }
  const anchors={plunger:[27,114,0],seal:[24,3,1],chamber:[29,75,0],paper:[27,-1,0],cap:[30,-2,4]};
  function project(point,parent){const p=v(...point);if(parent)parent.localToWorld(p);p.project(camera);return{x:(p.x+1)*width/2,y:(1-p.y)*height/2};}
  function anchor(id){
    if(id==='sidePort')return project([26,-.9,22],groups.cap);
    if(id==='lockLug')return project([10.8,5.9,31.8],groups.cap);
    if(id==='sealLip')return project([18,2.4,22],groups.seal);
    return project(anchors[id],groups[id]);
  }
  function pick(x,y){
    const ray=new T.Raycaster();ray.setFromCamera({x:2*x/width-1,y:1-2*y/height},camera);
    const hits=ray.intersectObjects(Object.values(groups),true);
    for(const hit of hits){let o=hit.object;let visible=true,part=null;while(o){visible=visible&&o.visible;part=part||o.userData.part;o=o.parent;}if(visible&&part)return part;}
    return null;
  }
  size();draw();
  return {state,draw,size,anchor,project,pick,canvas:renderer.domElement,clamp,ease,phase,partFilter,camera};
}
