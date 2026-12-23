const {pathToFileURL}=require('node:url');

// Run after the real renderer. Read current vertices and matrices without changing the model.
async function observeRenderer(page) {
  await page.addInitScript(()=>{
    let three;
    const renders=new Map();
    Object.defineProperty(window,'THREE',{
      configurable:true,
      get:()=>three,
      set:value=>{
        three=value;
        if (!three) return;
        let renderer;
        Object.defineProperty(three,'WebGLRenderer',{
          configurable:true,
          get:()=>renderer,
          set:Original=>{
            renderer=class extends Original {
              constructor(...args) {
                super(...args);
                const draw=this.render;
                this.render=(scene,camera)=>{
                  draw.call(this,scene,camera);
                  renders.set(this.domElement,{scene,camera});
                };
              }
            };
          }
        });
      }
    });
    window.measureStudioComposition=parts=>{
      // Previously generated pages do not carry the shared material helper.
      const drawable=window.studioMaterialDrawable??(object=>{
        const material=object.material;
        return material===undefined || (Array.isArray(material)?material:[material]).some(item=>
          item && item.visible!==false && (!item.transparent || item.opacity>0));
      });
      const matches=[];
      for (const [canvas,{scene,camera}] of renders) {
        const rect=canvas.getBoundingClientRect();
        if (!rect.width || !rect.height || !canvas.isConnected) continue;
        const viewProjection=new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
        const bounds=Object.fromEntries(parts.map(id=>[id,[Infinity,Infinity,-Infinity,-Infinity]]));
        function measure(object,id) {
          if (object.visible!==true) return;
          id=object.userData.part || id;
          if (object.isMesh && Object.hasOwn(bounds,id) && camera.layers.test(object.layers) && drawable(object)) {
            if (object.isInstancedMesh) throw Error('实例化关键件需提供非实例的拍摄检查对象：'+id);
            const transform=new THREE.Matrix4().multiplyMatrices(viewProjection,object.matrixWorld);
            const position=object.geometry.getAttribute('position');
            const point=new THREE.Vector3();
            for (let i=0;i<position.count;i++) {
              object.getVertexPosition(i,point).applyMatrix4(transform);
              const x=(point.x+1)*rect.width/2, y=(1-point.y)*rect.height/2;
              const box=bounds[id];
              box[0]=Math.min(box[0],x); box[1]=Math.min(box[1],y);
              box[2]=Math.max(box[2],x); box[3]=Math.max(box[3],y);
            }
          }
          for (const child of object.children) measure(child,id);
        }
        measure(scene);
        const targets=parts.map(id=>{
          const box=bounds[id];
          return {id,bounds:box.every(Number.isFinite)?box:null,
            margin:box.every(Number.isFinite)?Math.min(box[0],box[1],rect.width-box[2],rect.height-box[3]):null};
        });
        if (targets.some(t=>t.bounds)) matches.push({viewport:[rect.x,rect.y,rect.width,rect.height],targets});
      }
      if (matches.length!==1 || matches[0].targets.some(t=>t.margin===null))
        throw Error('所选镜头须在同一模型视窗中找到全部关键件：'+parts.join(', '));
      return matches[0];
    };
  });
}

function validateShots(spec,duration) {
  if (spec===undefined) return [];
  if (!Array.isArray(spec)) throw Error('shots 须为数组');
  for (const shot of spec) {
    if (!shot || typeof shot.id!=='string' || !shot.id || !Array.isArray(shot.parts) || !shot.parts.length ||
        shot.parts.some(id=>typeof id!=='string' || !id) || !Number.isFinite(shot.from) || !Number.isFinite(shot.to) ||
        shot.from<0 || shot.from>=shot.to || shot.to>duration ||
        (shot.margin!==undefined && (!Number.isFinite(shot.margin) || shot.margin<0)))
      throw Error('镜头需有效的 id、from/to 秒、parts 和非负 margin 像素');
  }
  return spec;
}

async function checkShots(browser,entryPage,key,chapters,clip,spec) {
  const {width,height,fps,frameCount}=clip;
  const page=await browser.newPage({offline:true,viewport:{width,height},deviceScaleFactor:1});
  try {
    const selected=validateShots(spec,clip.duration);
    if (selected.length) await observeRenderer(page);
    const url=pathToFileURL(entryPage); url.searchParams.set('film','1');
    if (key!=='single') url.searchParams.set('comparison',key);
    await page.goto(url.href);
    await page.waitForFunction(()=>window.productStudio?.renderAt || window.productStudioError);
    const error=await page.evaluate(()=>window.productStudioError);
    if (error) throw Error(error);
    await page.evaluate(()=>document.fonts.ready);
    return await page.evaluate(async ({selected,chapters,fps,frameCount})=>{
      async function render(frame) {return productStudio.renderAt(frame/fps);}
      const shots=[], issues=[], transitions=[];
      const firstAt=time=>Math.ceil(time*fps-1e-7);
      const sample=(frame,geometry)=>({frame,time:frame/fps,...geometry});
      for (const shot of selected) {
        const begin=firstAt(shot.from), end=Math.min(frameCount,firstAt(shot.to));
        let worst, violations=0;
        if (begin>=end) throw Error('镜头内没有成片帧：'+shot.id);
        const checkpoints=[];
        for (let frame=begin;frame<end;frame++) {
          await render(frame);
          const geometry=window.measureStudioComposition(shot.parts);
          const margin=Math.min(...geometry.targets.map(t=>t.margin));
          const current=sample(frame,{margin,...geometry});
          if (!worst || margin<worst.margin) worst=current;
          if ((shot.checkpoints??[]).some(time=>firstAt(time)===frame)) checkpoints.push(current);
          if (margin<(shot.margin??0)) violations++;
        }
        shots.push({id:shot.id,frames:end-begin,requiredMargin:shot.margin??0,worst,violations,checkpoints});
        if (violations) issues.push({code:'shot-outside-margin',id:shot.id,frame:worst.frame,time:worst.time,margin:worst.margin});
      }
      if (!window.PRODUCT) return {shots,transitions,issues};
      for (const [i,chapter] of chapters.entries()) {
        if (i===0) continue;
        const prev=chapters[i-1];
        const switched=Boolean(prev.section)!==Boolean(chapter.section);
        const frame=Math.min(frameCount-1,firstAt(chapter.at));
        const state=await render(frame);
        if (typeof state?.section!=='boolean') continue;
        const view=document.querySelector('#filmSceneFade');
        const figure=document.querySelector('#filmPlate');
        const kicker=document.querySelector('#filmKicker')?.textContent??'';
        const sceneFade=view?Number(getComputedStyle(view).opacity):0;
        const figureOpacity=figure&&!figure.hidden?Number(getComputedStyle(figure).opacity):null;
        const record=sample(frame,{before:Boolean(prev.section),after:state.section,kicker,sceneFade,figureOpacity});
        transitions.push(record);
        if (switched && prev.mode===chapter.mode && sceneFade>=.99)
          issues.push({code:'section-scene-blank',...record});
        if (/(工作原理|分解视图|整机视图)\s*→\s*\1/.test(kicker))
          issues.push({code:'repeated-mode-label',...record});
        if ((!switched && /^(?:[^·]+·\s*)?(?:开启|关闭|合上|打开)(?:纵|横)?剖(?:视|面)/u.test(kicker)) ||
            (switched && state.section && /(?:关闭|合上)(?:纵|横)?剖(?:视|面)/u.test(kicker)) ||
            (switched && !state.section && /(?:开启|打开)(?:纵|横)?剖(?:视|面)/u.test(kicker)))
          issues.push({code:'section-caption-mismatch',...record});
      }
      return {shots,transitions,issues};
    },{selected,chapters,fps,frameCount});
  } finally { await page.close(); }
}

module.exports={checkShots};
