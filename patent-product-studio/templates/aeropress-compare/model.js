/* All lengths are in millimetres. The public envelope sets scale; interior geometry is illustrative. */
function makeComparisonPress(host, type) {
  const controlled = type === "control";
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
  let environmentTarget;
  function studioEnv(){
    const canvas=document.createElement('canvas');canvas.width=768;canvas.height=384;
    const ctx=canvas.getContext('2d');const g=ctx.createLinearGradient(0,0,0,384);
    g.addColorStop(0,'#f5f3ef');g.addColorStop(.48,'#8b9094');g.addColorStop(.53,'#38373c');g.addColorStop(1,'#a29fa1');
    ctx.fillStyle=g;ctx.fillRect(0,0,768,384);
    [[39,26,80,230],[275,34,36,174],[401,64,157,132],[637,10,22,220]].forEach(([x,y,w,h])=>{ctx.fillStyle='#fffef4';ctx.fillRect(x,y,w,h);});
    const tx=new T.CanvasTexture(canvas);tx.mapping=T.EquirectangularReflectionMapping;tx.colorSpace=T.SRGBColorSpace;
    const pmrem=new T.PMREMGenerator(renderer);environmentTarget=pmrem.fromEquirectangular(tx);scene.environment=environmentTarget.texture;tx.dispose();pmrem.dispose();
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
  const flowCap = new T.Group();
  machine.add(flowCap);
  const valveMat=material(0x2ba995,.41);
  const lining=material(0x49605e,.50);
  if(controlled) {
    groups.cap.visible=false;
    const profile=[[7,-18],[10,-18],[12,-15],[13,-12],[31,-12],[37,-10],[38,-8],[38,5],[36,7],[33,7],[32,3],[32,-3],[30,-5],[7,-5],[7,-18]];
    lathe(flowCap,profile,capMat);
    lathe(flowCap,[[6.9,-15],[8.5,-15],[8.5,-5],[6.6,-5],[6.2,-8],[6.9,-15]],lining);
    for(let i=0;i<52;i++){
      const a=tau*i/52;
      const m=mesh(flowCap,new T.BoxGeometry(1.3,13.5,.9),capMat);
      m.rotation.y=a;m.position.set(37.95*Math.sin(a),-1.6,37.95*Math.cos(a));
    }
    for(const x of [-26,-18,-10,-2,6,14,22]){
      for(const z of [-26,-18,-10,-2,6,14,22]){
        const r=Math.hypot(x,z);if(r<9||r>30)continue;
        const m=mesh(flowCap,new T.BoxGeometry(3.5,3.2,3.5),lining);
        m.position.set(x,-3.5,z);m.rotation.y=((x+z)%3<1?1:-1)*Math.PI/4;
      }
    }
  }
  const valvePetals = new T.Group();
  machine.add(valvePetals);
  if(controlled){
    lathe(valvePetals,[[4.5,-13.1],[6.8,-13.1],[6.8,-12],[4.5,-12],[4.5,-13.1]],valveMat);
    for(let i=0;i<4;i++){
      const swivel = new T.Group();const a=(i+.5)*Math.PI/2;
      swivel.position.set(4.3*Math.sin(a),-12.7,4.3*Math.cos(a));swivel.rotation.y=a;
      const shape=new T.Shape();
      shape.moveTo(-4.1,0);shape.quadraticCurveTo(0,1.4,4.1,0);
      shape.lineTo(.14,4.1);shape.quadraticCurveTo(0,4.25,-.14,4.1);shape.closePath();
      const petal=new T.Mesh(new T.ShapeGeometry(shape,12),valveMat);
      valveMat.side=T.DoubleSide;petal.rotation.x=-Math.PI/2;swivel.add(petal);valvePetals.add(swivel);
    }
  }
  const sectionPlane=new T.Plane(v(0,0,-1),.4);
  const clipMaterials=new Map();
  const sectionMeshes=[flange,collar,...groups.cap.children,...flowCap.children].map(obj=>{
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
  const streamMat=new T.MeshBasicMaterial({color:0xc16225});
  const dropMat=material(0xad531f,.23);
  const routeMat=new T.MeshBasicMaterial({color:0xf6a247,depthTest:false});
  const waterRoutes=new T.Group();waterRoutes.renderOrder=5;brew.add(waterRoutes);
  function route(points){
    const curve=new T.CatmullRomCurve3(points.map(p=>v(...p)));
    const meshLine=mesh(waterRoutes,new T.TubeGeometry(curve,22,.48,7,false),routeMat);
    meshLine.renderOrder=6;
    return {curve,segment:meshLine};
  }
  const routes=controlled?
    [route([[-16,6,7],[-16,-1.9,7],[-14,-3,5],[-9,-3,4],[-6,-4,1],[0,-5,0],[0,-9,0]]) , route([[17,6,4],[17,-2,4],[15,-3,6],[9,-3,3],[5,-4,3],[0,-5,0],[0,-9,0]])]:
    [route([[-14,6,5],[-14,-1.5,5],[-14,-4.4,5]]),route([[12,6,3],[12,-1.5,3],[12,-4.4,3]]),
      route([[22,4,5],[22,-1.45,5],[27,-1.45,5],[32,-1.45,5],[34,-1,5]])];
  const traces=routes.map(()=>{const m=mesh(waterRoutes,new T.SphereGeometry(.9,12,8),routeMat);m.renderOrder=7;return m;});
  function baseHole(radius,count,phase,index) {
    const angle=tau*(index+phase)/count;
    return [radius*Math.cos(angle),-4.55,-radius*Math.sin(angle)];
  }
  const outlets=controlled?[[0,-18.2,0]]:[
    baseHole(20.2,23,.35,12),baseHole(10,12,.35,7),[0,-4.55,0],
    baseHole(10,12,.35,11),baseHole(20.2,23,.35,21),[34,-1.1,5]];
  const streamParts=outlets.map(([x,y,z])=>{
    const line=cylinder(brew,controlled?.95:.48,controlled?.85:.4,1,y,streamMat,10);
    line.position.x=x;line.position.z=z;
    const beads=Array.from({length:3},()=>{const d=mesh(brew,new T.SphereGeometry(controlled?1.15:.90,12,8),dropMat);d.position.set(x,y,z);d.scale.y=1.6;return d;});
    return {line,beads,y};
  });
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
  const state={yaw:.12,pitch:.15,zoom:1,section:true,closeup:false,time:4};
  function size(){
    const w=Math.max(1,host.clientWidth),h=Math.max(1,host.clientHeight);
    if(w===width&&h===height)return;width=w;height=h;renderer.setSize(w,h,false);
  }
  function draw(s=state){
    const t=s.time, seated=phase(t,8,11), stroke=phase(t,11,25);
    // A dimensionless teaching signal separates seating, pressure rise, and opening.
    const pressure=phase(t,11,17)*(1-phase(t,25,29));
    const opening=phase(pressure,.41,.76);
    const output=controlled?phase(opening,.10,.62):phase(pressure,.13,.52);
    const sealY=135-27*seated-76*stroke;
    const surface=80-(controlled?0:2.2*phase(t,0,8))-51*phase(t,controlled?14.3:11.8,26.2);
    const collection=(controlled?0:1.7*phase(t,0,8))+29*phase(t,controlled?14.4:11.9,26.8);
    groups.plunger.position.y=groups.seal.position.y=sealY;
    groups.plunger.visible=groups.seal.visible=t>8;
    fullShell.visible=!s.section;cutShell.visible=cutEdges.visible=s.section;print.visible=!s.section;
    sectionMeshes.forEach(({obj,normal,section})=>{obj.material=s.section?section:normal;});
    for(const petal of valvePetals.children.slice(1))petal.children[0].rotation.x=-Math.PI/2-opening*.84;
    valvePetals.visible=controlled&&(s.section||s.pitch<-.23);
    brewLiquid.visible=puck.visible=s.section;
    column(brewLiquid,5.4,Math.max(6,surface));
    air.visible=s.section&&seated>.98&&sealY>surface+1;
    if(air.visible)column(air,surface,sealY);
    airArrows.visible=air.visible&&pressure>.10;
    airArrows.position.y=(surface+sealY)/2+2;
    column(coffee,-71,-71+collection);
    coffee.visible=collection>.08;
    const slow=!controlled&&t<8;
    waterRoutes.visible=s.section&&s.closeup>.35;
    routes.forEach(({curve,segment},i)=>{
      segment.visible=output>.12||slow&&i===0;
      traces[i].visible=segment.visible;
      traces[i].position.copy(curve.getPoint((t*(slow?.61:1.35)+i*.33)%1));
    });
    let activeOutlets=0;
    streamParts.forEach(({line,beads,y},i)=>{
      line.visible=output>.15&&(controlled||i<5);
      const bottom=-71+collection;
      if(line.visible)column(line,bottom+1,y);
      beads.forEach((d,j)=>{
        const pulser=slow&&i<2&&j===i||!controlled&&i===5&&j===0&&output>.2;
        const cycle=(t*(slow?.62:1.52)+i*.36+j*.17)%1;
        d.visible=pulser&&cycle>.18;
        if(d.visible)d.position.y=y-(y-bottom-1)*Math.pow((cycle-.18)/.82,1.55);
      });
      if(line.visible||beads.some(d=>d.visible))activeOutlets++;
    });
    const focus=Number(s.closeup)||0, defaultY=s.targetY??(t<8?25:58-21*stroke);
    const look=v(0,defaultY*(1-focus)-9*focus,0);
    const aspect=width/height;
    const half=Math.max((151-106*focus), (64-15*focus)/aspect)/(s.zoom||1);
    camera.left=-half*aspect;camera.right=half*aspect;camera.top=half;camera.bottom=-half;
    camera.updateProjectionMatrix();
    const yaw=s.yaw,pitch=s.pitch,rad=650;
    camera.position.copy(look).add(v(Math.sin(yaw)*Math.cos(pitch)*rad,Math.sin(pitch)*rad,Math.cos(yaw)*Math.cos(pitch)*rad));
    camera.lookAt(look);camera.updateMatrixWorld();scene.updateMatrixWorld(true);renderer.render(scene,camera);
    return {type,t,seated,stroke,pressure,opening:controlled?opening:null,activeOutlets,collection,surface,sealY,section:s.section};
  }
  function project(point){
    const projected=v(...point).project(camera);
    return [(projected.x+1)*width/2,(1-projected.y)*height/2];
  }
  size();draw();
  function dispose(){
    const materials=new Set(), geometries=new Set(), textures=new Set();
    scene.traverse(object=>{
      if(object.geometry)geometries.add(object.geometry);
      for(const item of [object.material].flat())if(item)materials.add(item);
    });
    for(const item of materials)for(const value of Object.values(item))if(value?.isTexture)textures.add(value);
    for(const {section,normal} of sectionMeshes){materials.add(section);materials.add(normal);}
    for(const item of [...textures,...materials,...geometries])item.dispose();
    environmentTarget?.dispose();renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();
  }
  return {state,draw,size,project,dispose,canvas:renderer.domElement};
}
