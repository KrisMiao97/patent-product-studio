/* Teaching fixture. Replace this specification and geometry for a real product. */
window.PRODUCT = {
  title: '三节平合页', category: '机械基础 / 教学示意',
  precision: '本例为自建几何练习。尺寸、开合角和展示时序为示意值。',
  sources: [],
  facts: [{
    id:'fact.pin-withdrawal', revision:1, status:'教学示意', purpose:'装配示意',
    text:'先沿轴线抽出销轴，露出中间和两侧交错的轴套。',
    limit:'分解距离用于观察穿插关系。'
  }],
  parts: [
    {id:'fixed', name:'固定页', notes:[{status:'教学示意',text:'两段轴套与固定页连成一体。孔位为演示用。'}]},
    {id:'moving', name:'活动页', notes:[{status:'教学示意',text:'中段轴套套在销轴外，活动页绕同一根轴线转动。'}]},
    {id:'pin', name:'销轴', notes:[{fact:'fact.pin-withdrawal'}]}
  ],
  modes: {
    whole:['合页怎样连接两侧？','观察两侧叶片和中间的销轴。点选部件可以查看其作用和依据。'],
    explode:['销轴穿过哪几段？','拖动分解滑块。先沿轴线抽出销轴，再将两侧叶片横向拉开。'],
    work:['开合时哪一侧在动？','固定页保持原位，活动页绕销轴转动。播放过程或拖动进度观察。']
  },
  studies:[{label:'销轴穿过哪里？',title:'把销轴沿轴线抽出',mode:'explode',at:.52,part:'pin',
    view:[.6,.24,1.22,14],fact:'fact.pin-withdrawal'}],
  camera:{target:[0,9,0],span:165,yaw:.49,pitch:.22},
  duration:12,
  chapters:[
    {at:0,mode:'whole',title:'三节平合页',text:'两侧叶片共用一根销轴。',from:0,to:0,yaw:[.25,.65]},
    {at:3,mode:'explode',title:'抽出销轴',fact:'fact.pin-withdrawal',from:0,to:1,yaw:[.65,.8]},
    {at:6,mode:'explode',title:'装回轴套',text:'中段和两侧轴套对齐，销轴沿同一轴线插回。',from:1,to:0,yaw:[.8,.48]},
    {at:9,mode:'work',title:'绕轴开合',text:'固定页静止，活动页围绕销轴转动。',from:0,to:1,yaw:[.48,.78]}
  ],
  build(T){
    const root=new T.Group(), groups={};
    const metal=color=>new T.MeshStandardMaterial({color,metalness:.58,roughness:.36});
    const fixedMat=metal(0x66796f),movingMat=metal(0xb5734e),pinMat=metal(0x4d5358);
    for(const p of this.parts){const g=new T.Group();g.userData.part=p.id;groups[p.id]=g;root.add(g);}
    function leaf(group,side,mat){
      const s=new T.Shape();s.moveTo(0,-25);s.lineTo(26,-25);s.lineTo(26,25);s.lineTo(0,25);s.closePath();
      for(const y of [-15,15]){const h=new T.Path();h.absarc(17,y,3.15,0,Math.PI*2,true);s.holes.push(h);}
      const geom=new T.ExtrudeGeometry(s,{depth:2,bevelEnabled:true,bevelSize:.28,bevelThickness:.28,bevelSegments:2});
      const plate=new T.Mesh(geom,mat);if(side<0)plate.rotation.y=Math.PI;
      plate.position.z=side<0?-2:-4;group.add(plate);
    }
    function barrel(group,start,end,mat){
      const profile=[[2.1,start],[4.1,start],[4.1,end],[2.1,end],[2.1,start]];
      group.add(new T.Mesh(new T.LatheGeometry(profile.map(pt=>new T.Vector2(...pt)),48),mat));
    }
    leaf(groups.fixed,-1,fixedMat);leaf(groups.moving,1,movingMat);
    barrel(groups.fixed,-25,-9,fixedMat);barrel(groups.fixed,9,25,fixedMat);barrel(groups.moving,-8.6,8.6,movingMat);
    groups.pin.add(new T.Mesh(new T.CylinderGeometry(2,2,52,36),pinMat));
    const head=new T.Mesh(new T.CylinderGeometry(3.5,3.5,1.7,36),pinMat);head.position.y=26.4;groups.pin.add(head);
    const clamp=x=>Math.max(0,Math.min(1,x));
    return {root,pose(mode,progress){
      const e=mode==='explode'?progress:0;
      groups.pin.position.y=55*clamp(e/.72);
      const gap=14*clamp((e-.72)/.28);
      groups.fixed.position.x=-gap;groups.moving.position.x=gap;
      groups.moving.rotation.y=mode==='work'?-Math.PI*.62*progress:0;
    }};
  }
};
