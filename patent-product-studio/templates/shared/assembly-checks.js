/* Measurements of ordinary mesh geometry in a declared world-axis frame. */
(function () {
  const directions = ['x', 'y', 'z'];

  function sampleMesh(T, mesh, axis) {
    const geometry = mesh.geometry;
    const positions = geometry?.attributes.position;
    if (!positions?.count || mesh.isInstancedMesh || mesh.isSkinnedMesh || mesh.morphTargetInfluences?.length) {
      throw Error('接口需要可读取的普通实体网格：'+mesh.name);
    }
    for (let item=mesh;item;item=item.parent) {
      if (!item.visible) throw Error('接口网格在测量姿态下隐藏：'+mesh.name);
    }
    const index = directions.indexOf(axis);
    const point = new T.Vector3();
    const points = Array.from({length:positions.count},(_,i)=>{
      point.fromBufferAttribute(positions,i).applyMatrix4(mesh.matrixWorld);
      const coords=point.toArray();
      const value=[coords[index],coords[(index+1)%3],coords[(index+2)%3]];
      if (!value.every(Number.isFinite)) throw Error('接口网格顶点无效：'+mesh.name);
      return value;
    });
    const low=[Infinity,Infinity,Infinity], high=[-Infinity,-Infinity,-Infinity];
    for (const point of points) for (let i=0;i<3;i++) {
      low[i]=Math.min(low[i],point[i]);
      high[i]=Math.max(high[i],point[i]);
    }
    const center=[(low[1]+high[1])/2,(low[2]+high[2])/2];
    let outer=0;
    const radii=points.map(([,u,v])=>{
      const r=Math.hypot(u-center[0],v-center[1]);
      outer=Math.max(outer,r);
      return r;
    });
    return {points,low,high,center,radii,outer,index:geometry.index?.array};
  }

  function surfaceTriangles(mesh,bound,epsilon) {
    const count=mesh.index?.length??mesh.points.length;
    const triangles=[];
    for (let i=0;i+2<count;i+=3) {
      const triangle=[0,1,2].map(j=>mesh.points[mesh.index?.[i+j]??i+j]);
      if (triangle.every(p=>Math.abs(p[0]-bound)<=epsilon)) triangles.push(triangle);
    }
    return triangles;
  }

  function projectedInside([,u,v], [[,a,b],[,c,d],[,e,f]]) {
    const cross=(x1,y1,x2,y2)=>x1*y2-y1*x2;
    const area=cross(c-a,d-b,e-a,f-b);
    if (Math.abs(area)<1e-12) return false;
    const s=cross(u-a,v-b,e-a,f-b)/area;
    const t=cross(c-a,d-b,u-a,v-b)/area;
    return s>=-1e-8 && t>=-1e-8 && s+t<=1+1e-8;
  }

  function projectedCrossing([,a,b],[,c,d],[,e,f],[,g,h]) {
    const cross=(x1,y1,x2,y2)=>x1*y2-y1*x2;
    const denominator=cross(c-a,d-b,g-e,h-f);
    if (Math.abs(denominator)<1e-12) return false;
    const s=cross(e-a,f-b,g-e,h-f)/denominator;
    const t=cross(e-a,f-b,c-a,d-b)/denominator;
    return s>=0 && s<=1 && t>=0 && t<=1;
  }

  function contact(first, second, direction, tolerance) {
    const epsilon=Math.max(1e-7,(second.high[0]-second.low[0])*1e-6);
    const bound=(direction===1?second.low:second.high)[0];
    const plane=surfaceTriangles(second,bound,epsilon);
    if (!plane.some(triangle=>projectedInside(triangle[0],triangle))) throw Error('目标网格的朝向端缺少可测平面');
    const extremum=(direction===1?first.high:first.low)[0];
    const gap=direction*(bound-extremum);
    const witnesses=first.points.filter(p=>direction*(extremum-p[0])<=tolerance);
    let projectedContact=witnesses.some(p=>plane.some(triangle=>projectedInside(p,triangle)));
    if (!projectedContact) {
      const patches=surfaceTriangles(first,extremum,tolerance);
      projectedContact=patches.some(patch=>plane.some(triangle=>
        triangle.some(p=>projectedInside(p,patch)) ||
        patch.some((a,i)=>triangle.some((b,j)=>projectedCrossing(a,patch[(i+1)%3],b,triangle[(j+1)%3])))));
    }
    return {gap,projectedContact,ok:projectedContact&&Math.abs(gap)<=tolerance};
  }

  function openingRadius(mesh,from,to) {
    if (to<=from) return null;
    const {points,radii,index}=mesh;
    const count=index?.length??points.length;
    let radius=Infinity;
    for (let i=0;i< count;i+=3) for (let j=0;j<3;j++) {
      let a=index?.[i+j]??i+j, b=index?.[i+(j+1)%3]??i+(j+1)%3;
      if (points[a][0]>points[b][0]) [a,b]=[b,a];
      const low=points[a][0], high=points[b][0];
      if (high<from || low>to) continue;
      if (high-low<1e-7) {
        radius=Math.min(radius,radii[a],radii[b]);
      } else for (const x of [Math.max(low,from),Math.min(high,to)]) {
        radius=Math.min(radius,radii[a]+(radii[b]-radii[a])*(x-low)/(high-low));
      }
    }
    return Number.isFinite(radius)?radius:null;
  }

  function exitPath(shaft,bore,spec,baseline,previousOverlap,index) {
    const direction=spec.direction;
    const overlap=Math.min(shaft.high[0],bore.high[0])-Math.max(shaft.low[0],bore.low[0]);
    const remaining=direction===1?shaft.high[0]-bore.low[0]:bore.high[0]-shaft.low[0];
    const offset=Math.hypot(bore.center[0]-shaft.center[0],bore.center[1]-shaft.center[1]);
    const inner=openingRadius(bore,Math.max(shaft.low[0],bore.low[0]),Math.min(shaft.high[0],bore.high[0]));
    const clearance=inner===null?null:inner-shaft.outer-offset;
    const movedSideways=Math.hypot(
      bore.center[0]-shaft.center[0]-baseline[0],bore.center[1]-shaft.center[1]-baseline[1]);
    const tolerance=spec.tolerance;
    let issue;
    if (index===0 && overlap<=tolerance) issue='最初姿态没有轴向配合';
    else if (overlap>0 && (clearance===null || clearance < -tolerance)) issue='配合轴向重叠时径向间隙不足';
    else if (remaining>tolerance && movedSideways>tolerance) issue='尚未退出指定端便发生横移';
    else if (remaining>tolerance && remaining>previousOverlap+tolerance) issue='轴向退出过程中发生逆向移动';
    return {overlap,remaining,clearance,movedSideways,issue,ok:!issue};
  }

  function visible(mesh) {
    for (let item=mesh; item; item=item.parent) if (!item.visible) return false;
    const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
    return materials.some(material=>material?.visible && (!material.transparent || material.opacity>0));
  }

  function partRoot(root,id) {
    const matches=[];
    root.traverse(node=>{if (node.userData.part===id) matches.push(node);});
    if (matches.length!==1) throw Error('部件 ID 缺失或重复：'+id);
    return matches[0];
  }

  function partMeshes(group,id) {
    const meshes=[];
    function visit(node) {
      if (node!==group && node.userData.part && node.userData.part!==id) return;
      if (node.isMesh && visible(node)) meshes.push(node);
      for (const child of node.children) visit(child);
    }
    visit(group);
    if (!meshes.length) throw Error('部件没有可见网格：'+id);
    return meshes;
  }

  function interfaceMeshes(T,root,name,spec) {
    const named=[];
    root.traverse(object=>{if (object.isMesh && object.name===name) named.push(object);});
    if (named.length>1 || (!named.length && spec.type==='axial-exit'))
      throw Error('接口网格缺失或名称重复：'+name);
    const meshes=named.length?named:partMeshes(partRoot(root,name),name);
    return meshes.map(mesh=>{
      if (!visible(mesh)) throw Error('接口网格在测量姿态下隐藏：'+name);
      return sampleMesh(T,mesh,spec.axis);
    });
  }

  function contactGroups(first,second,direction,tolerance) {
    let projected, nearest;
    for (const target of second) {
      const bound=(direction===1?target.low:target.high)[0];
      const epsilon=Math.max(1e-7,(target.high[0]-target.low[0])*1e-6);
      if (!surfaceTriangles(target,bound,epsilon).some(triangle=>projectedInside(triangle[0],triangle))) continue;
      for (const source of first) {
        const result=contact(source,target,direction,tolerance);
        if (!nearest || Math.abs(result.gap)<Math.abs(nearest.gap)) nearest=result;
        if (result.projectedContact && (!projected || Math.abs(result.gap)<Math.abs(projected.gap))) projected=result;
      }
    }
    if (!nearest) throw Error('目标网格的朝向端缺少可测平面');
    const result=projected??nearest;
    if (result.ok) return result;
    return {...result,code:projected?'endFaceGap':'endFaceProjection',issue:projected?
      '端面轴向间隙超容差：'+result.gap+'，允许 ±'+tolerance:'端面投影未接触'};
  }

  function radialRibs(T,root,spec) {
    const group=partRoot(root,spec.part);
    const toLocal=group.matrixWorld.clone().invert();
    const centerCounts=spec.centers.map(()=>0);
    const point=new T.Vector3();
    let firstAngle, measured=0;
    for (const mesh of partMeshes(group,spec.part)) {
      const {points}=sampleMesh(T,mesh,'x');
      // Remove duplicated indexed face vertices before fitting the horizontal major axis.
      const unique=new Map();
      for (const pos of points) {
        point.fromArray(pos).applyMatrix4(toLocal);
        unique.set(point.x+','+point.z,[point.x,point.z]);
      }
      const vertices=[...unique.values()];
      const [x,z]=vertices.reduce(([x,z],[u,v])=>[x+u/vertices.length,z+v/vertices.length],[0,0]);
      let xx=0,xz=0,zz=0;
      for (const [u,v] of vertices) {
        xx+=(u-x)*(u-x); xz+=(u-x)*(v-z); zz+=(v-z)*(v-z);
      }
      const anisotropy=Math.hypot(xx-zz,2*xz);
      if (!(anisotropy>(xx+zz)*.1) || !Number.isFinite(anisotropy))
        return {ok:false,code:'ribAxisUnclear',issue:'刮筋水平长轴不明确：'+(mesh.name||measured+1),centerCounts};
      const offsets=spec.centers.map(([u,v])=>[x-u,z-v,Math.hypot(x-u,z-v)]);
      const index=offsets.reduce((best,offset,i)=>offset[2]<offsets[best][2]?i:best,0);
      const [dx,dz,radius]=offsets[index];
      if (!(radius>1e-7) || offsets.some((offset,i)=>i!==index && Math.abs(offset[2]-radius)<1e-7))
        return {ok:false,code:'ribCenterUnclear',issue:'刮筋无法唯一归入一个径向中心',centerCounts};
      centerCounts[index]++;
      measured++;
      const heading=Math.atan2(2*xz,xx-zz)/2;
      const alignment=Math.min(1,Math.abs((Math.cos(heading)*dx+Math.sin(heading)*dz)/radius));
      const angle=Math.acos(alignment)*180/Math.PI;
      if (angle>spec.angleTolerance && !firstAngle) firstAngle={center:index+1,angle,mesh:mesh.name||measured};
    }
    if (firstAngle) return {ok:false,code:'ribDirection',...firstAngle,centerCounts,
      issue:'第 '+firstAngle.center+' 组刮筋长轴偏离径向 '+firstAngle.angle.toFixed(1)+'°'};
    if (centerCounts.some(count=>count<spec.minRibsPerCenter))
      return {ok:false,code:'ribCount',centerCounts,issue:'一个或多个中心的可见刮筋不足'};
    return {ok:true,centerCounts};
  }

  function measure(T,root,pose,spec) {
    let baseline,previousOverlap=Infinity,firstFailure,minClearance=Infinity;
    let worstGap=0,last;
    const steps=spec.to===spec.from?0:100;
    for (let i=0;i<=steps;i++) {
      const progress=steps?spec.from+(spec.to-spec.from)*i/steps:spec.from;
      pose(spec.mode,progress);
      root.updateWorldMatrix(true,true);
      if (spec.type==='radial-ribs') {
        last=radialRibs(T,root,spec);
      } else if (spec.type==='end-face-contact') {
        const groups=spec.objects.map(name=>interfaceMeshes(T,root,name,spec));
        last=contactGroups(...groups,spec.direction,spec.tolerance);
        worstGap=Math.max(worstGap,Math.abs(last.gap));
      } else {
        const [shaft,bore]=spec.objects.map(name=>interfaceMeshes(T,root,name,spec)[0]);
        baseline??=[bore.center[0]-shaft.center[0],bore.center[1]-shaft.center[1]];
        last=exitPath(shaft,bore,spec,baseline,previousOverlap,i);
        if (last.overlap>0 && last.clearance!==null) minClearance=Math.min(minClearance,last.clearance);
        previousOverlap=last.remaining;
        if (i===steps && last.remaining>spec.tolerance) {
          last={...last,ok:false,issue:last.issue??'终态尚未沿指定端退出'};
        }
      }
      if (!last.ok && !firstFailure) firstFailure={progress,...last};
    }
    return {sampleCount:steps+1,firstFailure:firstFailure??null,last,
      ...(spec.type==='end-face-contact'?{worstGap}:spec.type==='axial-exit'?
        {minClearance:Number.isFinite(minClearance)?minClearance:null}:{})};
  }

  window.StudioAssembly={measure};
})();
