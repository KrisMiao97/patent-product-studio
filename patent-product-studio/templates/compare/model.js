// Synthetic lid used to exercise the comparison controls.
function buildLid(host, variant) {
  const T=THREE;
  const scene=new T.Scene();
  const renderer=new T.WebGLRenderer({alpha:true,antialias:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.6));
  host.append(renderer.domElement);
  const camera=new T.OrthographicCamera();
  const pivot=new T.Group();
  scene.add(pivot);
  const materials={
    base:new T.MeshStandardMaterial({color:0x455c57,roughness:.58}),
    lid:new T.MeshStandardMaterial({color:0x9e6541,roughness:.48}),
    stop:new T.MeshStandardMaterial({color:0xc69e45,roughness:.46})
  };
  function box(parent,key,size,position) {
    const part=new T.Mesh(new T.BoxGeometry(...size),materials[key]);
    part.userData.part=key;
    parent.add(part);part.position.set(...position);
  }
  box(scene,'base',[112,10,85],[0,0,36]);
  box(pivot,'lid',[106,6,74],[0,0,37]);
  box(scene,'base',[92,9,9],[0,13,0]);
  pivot.position.y=13;
  if(variant==='limited'){
    box(scene,'stop',[40,15,8],[0,9,-8]);
    box(scene,'stop',[34,6,8],[0,19,-11]);
  }
  scene.add(new T.HemisphereLight(0xffffff,0x67716a,2.1));
  const light=new T.DirectionalLight(0xfff5e4,2.65);light.position.set(3,7,5);scene.add(light);
  let width=0,height=0;
  function size(){
    if(width===host.clientWidth&&height===host.clientHeight)return;
    width=host.clientWidth;height=host.clientHeight;renderer.setSize(Math.max(1,width),Math.max(1,height),false);
  }
  function draw(pose,angle){
    pivot.rotation.x=-angle;
    const aspect=Math.max(1,width)/Math.max(1,height);
    // At the default inspection zoom, leave room for the lid in a narrow pane.
    const widthHalf=pose.exactOrbit ? 84-29*pose.closeup : 55;
    const h=Math.max(80-26*pose.closeup,widthHalf/aspect)/pose.zoom;
    camera.left=-h*aspect;camera.right=h*aspect;camera.top=h;camera.bottom=-h;
    camera.near=1;camera.far=1200;camera.updateProjectionMatrix();
    const target=new T.Vector3(0,25-10*pose.closeup,25-14*pose.closeup);
    if(pose.exactOrbit){
      window.studioOrbit(camera,target,pose.yaw,pose.pitch,380);
    }else{
      const pitch=pose.pitch+.14;
      camera.up.set(0,1,0);
      camera.position.copy(target).add(new T.Vector3(Math.sin(pose.yaw)*330,Math.sin(pitch)*380,Math.cos(pose.yaw)*380));
      camera.lookAt(target);
    }
    camera.updateMatrixWorld();renderer.render(scene,camera);
  }
  function project(coordinates){
    const v=new T.Vector3(...coordinates).project(camera);
    return [(v.x+1)*width/2,(1-v.y)*height/2];
  }
  function dispose(){
    scene.traverse(o=>o.geometry?.dispose());
    Object.values(materials).forEach(m=>m.dispose());renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();
  }
  return {size,draw,project,dispose,canvas:renderer.domElement,auditRoot:scene,auditCamera:camera};
}
