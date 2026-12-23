/* Teaching fixture. Replace this specification and geometry for a real product. */
window.PRODUCT = {
  ...JSON.parse(String.raw`{
    "title": "三节平合页",
    "category": "机械基础 / 教学示意",
    "precision": "本例为自建几何练习。尺寸、开合角和展示时序为示意值。",
    "sources": [],
    "studio": true,
    "requireChapterFacts": true,
    "supportsSection": true,
    "sectionPlane": {"normal": [1, 0, 0], "constant": 0},
    "facts": [
      {"id": "fact.pin-withdrawal", "revision": 1, "status": "教学示意", "purpose": "装配示意", "text": "先沿轴线抽出销轴，露出中间和两侧交错的轴套。", "limit": "分解距离用于观察穿插关系。"},
      {"id": "fact.pivot", "revision": 1, "status": "教学示意", "text": "固定页保持原位，活动页绕中间的销轴转动。"}
    ],
    "parts": [
      {"id": "fixed", "name": "固定页", "notes": [{"status": "教学示意", "text": "两段轴套与固定页连成一体。孔位为演示用。"}]},
      {"id": "moving", "name": "活动页", "notes": [{"status": "教学示意", "text": "中段轴套套在销轴外，活动页绕同一根轴线转动。"}]},
      {"id": "pin", "name": "销轴", "notes": [{"fact": "fact.pin-withdrawal"}]}
    ],
    "modes": {"whole": ["合页怎样连接两侧？", "观察两侧叶片和中间的销轴。点选部件可以查看其作用和依据。"], "explode": ["销轴穿过哪几段？", "拖动分解滑块。先沿轴线抽出销轴，再将两侧叶片横向拉开。"], "work": ["开合时哪一侧在动？", "固定页保持原位，活动页绕销轴转动。播放过程或拖动进度观察。"]},
    "studies": [
      {"label": "销轴穿过哪里？", "title": "把销轴沿轴线抽出", "mode": "explode", "at": 0.52, "part": "pin", "view": [0.6, 0.24, 1.22, 14], "fact": "fact.pin-withdrawal"}
    ],
    "camera": {"target": [0, 9, 0], "span": 165, "yaw": 0.49, "pitch": 0.22},
    "allowedContacts": [
      {"parts": ["pin", "fixed"], "maxDepth": 4.05},
      {"parts": ["pin", "moving"], "maxDepth": 4.05},
      {"parts": ["fixed", "moving"], "maxDepth": 0.65}
    ],
    "duration": 12,
    "chapters": [
      {"at": 0, "mode": "whole", "title": "三节平合页", "editorial": true, "text": "观察合拢的合页。", "from": 0, "to": 0, "yaw": [0.25, 0.65]},
      {"at": 3, "mode": "explode", "title": "抽出销轴", "fact": "fact.pin-withdrawal", "from": 0, "to": 1, "yaw": [0.65, 0.8], "targetY": [9, 24], "section": true, "transition": "切开轴套观察销轴"},
      {"at": 6, "mode": "explode", "title": "装回轴套", "editorial": true, "text": "回到装配状态，准备观察开合。", "from": 1, "to": 0, "yaw": [0.8, 0.48], "rewind": true, "section": true, "targetY": [24, 9]},
      {"at": 9, "mode": "work", "title": "绕轴开合", "fact": "fact.pivot", "from": 0, "to": 1, "yaw": [0.48, 0.78]}
    ]
  }`),
  build(T){
    // mm, right-handed, +Y points up. Define the pivot once in assembly coordinates.
    const DIM={
      axis:[0,0,0], leafWidth:26, leafHalfHeight:25, leafThickness:2,
      boreRadius:2.1, barrelRadius:4.1, pinRadius:2, pinLength:52,
      pinHeadY:26.4, withdrawal:55, leafSeparation:14
    };
    const root=new T.Group(), groups={};
    const metal=color=>new T.MeshStandardMaterial({color,metalness:.58,roughness:.36});
    const fixedMat=metal(0x66796f),movingMat=metal(0xb5734e),pinMat=metal(0x4d5358);
    for (const part of this.parts) {
      const group=new T.Group();
      group.userData.part=part.id;
      group.position.fromArray(DIM.axis);
      groups[part.id]=group;
      root.add(group);
    }
    // Rotate a carrier around a point in its parent's coordinates.
    function pivotAt(group,center) {
      const pivot=new T.Group();
      const parent=group.parent;
      pivot.position.fromArray(center);
      parent.add(pivot);
      pivot.add(group);
      group.position.sub(pivot.position);
      return pivot;
    }
    // Compute a world anchor from the same parent-child transform as its mesh.
    function bindPin(label,object,localPoint,partId) {
      const local=new T.Vector3().fromArray(localPoint);
      return ()=>{
        const marker=[label,object.localToWorld(local.clone()).toArray(),partId];
        if (object.isMesh && object.name) marker.push({mesh:object.name});
        return marker;
      };
    }
    const movingPivot=pivotAt(groups.moving,DIM.axis);
    function leaf(group,side,mat){
      const {leafWidth:w,leafHalfHeight:h}=DIM;
      const start=DIM.barrelRadius-.12;
      const s=new T.Shape();s.moveTo(start,-h);s.lineTo(w,-h);s.lineTo(w,h);s.lineTo(start,h);s.closePath();
      for(const y of [-15,15]){const hole=new T.Path();hole.absarc(17,y,3.15,0,Math.PI*2,true);s.holes.push(hole);}
      const geom=new T.ExtrudeGeometry(s,{depth:DIM.leafThickness,bevelEnabled:true,bevelSize:.28,bevelThickness:.28,bevelSegments:2});
      const plate=new T.Mesh(geom,mat);if(side<0)plate.rotation.y=Math.PI;
      plate.position.z=side<0?-2:-4;group.add(plate);
    }
    function barrel(group,start,end,mat){
      const {boreRadius:r,barrelRadius:R}=DIM;
      const profile=[[r,start],[R,start],[R,end],[r,end],[r,start]];
      group.add(new T.Mesh(new T.LatheGeometry(profile.map(pt=>new T.Vector2(...pt)),48),mat));
    }
    leaf(groups.fixed,-1,fixedMat);leaf(groups.moving,1,movingMat);
    barrel(groups.fixed,-25,-9,fixedMat);barrel(groups.fixed,9,25,fixedMat);barrel(groups.moving,-8.6,8.6,movingMat);
    groups.pin.add(new T.Mesh(new T.CylinderGeometry(DIM.pinRadius,DIM.pinRadius,DIM.pinLength,36),pinMat));
    const head=new T.Mesh(new T.CylinderGeometry(3.5,3.5,1.7,36),pinMat);head.position.y=DIM.pinHeadY;groups.pin.add(head);
    head.name='pin-head';
    const markers={
      explode:bindPin('销轴',head,[0,0,0],'pin'),
      work:bindPin('旋转轴线',groups.fixed,[0,0,0],'fixed'),
      whole:bindPin('交错轴套',groups.fixed,[0,9,0],'fixed')
    };
    const clamp=x=>Math.max(0,Math.min(1,x));
    return {root,pose(mode,progress){
      const e=mode==='explode'?progress:0;
      groups.pin.position.y=DIM.axis[1]+DIM.withdrawal*clamp(e/.72);
      const gap=DIM.leafSeparation*clamp((e-.72)/.28);
      groups.fixed.position.x=DIM.axis[0]-gap;
      movingPivot.position.x=DIM.axis[0]+gap;
      movingPivot.rotation.y=mode==='work'?-Math.PI*.62*progress:0;
      root.updateMatrixWorld(true);
      return {pins:[markers[mode]()]};
    }};
  }
};
