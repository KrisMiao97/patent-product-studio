const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const vm=require('node:vm');
const {execFileSync}=require('node:child_process');
const {pathToFileURL,fileURLToPath}=require('node:url');
const {launchBrowser,resolveFfmpeg}=require('../scripts/runtime-tools.cjs');
const {checkShots}=require('../scripts/shot-checks.cjs');
const {parse,checkCapabilities}=require('../scripts/snapshot.cjs');
const {parseRegistry,updateRegistry}=require('../scripts/film-index.cjs');

const root=path.resolve(__dirname,'..');
const python=process.env.STUDIO_PYTHON||'python3';
const header='window.productFilms = Object.create(null);\n';
const add=(key,file)=>'window.productFilms['+JSON.stringify(key)+'] = '+JSON.stringify(encodeURIComponent(file))+';\n';

async function filmIndex(temp) {
  const directory=path.join(temp,'clip');
  await fs.mkdir(directory);
  const registry=path.join(directory,'films.js');
  for (const file of ['主片.mp4','备用.mp4','上一版.mp4']) await fs.writeFile(path.join(directory,file),'fixture');
  await fs.writeFile(registry,header+add('single','主片.mp4')+add('single','上一版.mp4')+add('stale','deleted.mp4'));
  await fs.unlink(path.join(directory,'上一版.mp4'));
  await Promise.all([updateRegistry(directory,'accessories','备用.mp4'),updateRegistry(directory,'conditions','主片.mp4')]);
  const read=async()=>Object.fromEntries(parseRegistry(await fs.readFile(registry,'utf8')));
  assert.deepEqual(await read(),{accessories:encodeURIComponent('备用.mp4'),conditions:encodeURIComponent('主片.mp4'),single:encodeURIComponent('主片.mp4')});
  const malformed=header+'unknown invocation\n';
  await fs.writeFile(registry,malformed);
  await assert.rejects(updateRegistry(directory,'conditions','主片.mp4'),/无法识别/);
  assert.equal(await fs.readFile(registry,'utf8'),malformed);
  await assert.rejects(updateRegistry(directory,'conditions','../主片.mp4'),/同目录/);
}

async function readDocument(name) {
  return (await fs.readFile(path.join(root,name),'utf8')).replace(/\r\n/g,'\n');
}

async function dialogueContract() {
  const rule=await readDocument('SKILL.md');
  const cases=[
    {prompt:'做网页和讲解动画',contract:/任意轮次提出视频、动画、讲解片或 MP4.*直接执行/s},
    {prompt:'不要视频，只要网页',contract:/明确只要网页或明确拒绝视频时，锁定网页交付/},
    {prompt:'做一个三维图解（交付形式未定）',contract:/只有用户完全未提出视频且未限定只要网页时.*已经问过就不得重新询问/s}
  ];
  for (const item of cases) assert.match(rule,item.contract,item.prompt);
  assert.doesNotMatch(rule,/即使开场提到了动画|简短确认后执行/);
  const mcp=await readDocument('references/recommendations.md');
  assert.match(mcp,/最后一条聊天回复末尾/);
  assert.match(mcp,/\n---\n\n### 下一步\n[\s\S]*\n> \*\*/);
  assert.match(mcp,/同一对话的主动提示合计最多一次/);
  assert.match(mcp,/任何交付文件均不得写入主动提示/);
  assert.match(mcp,/去掉积分入口，保留教程/);
}

async function browserChecks(temp) {
  const {browser,detail}=await launchBrowser();
  assert.ok(browser,detail);
  try {
    const projects={};
    const entries={};
    for (const example of ['starter','aeropress','compare','aeropress-compare']) {
      const directory=path.join(temp,example);
      const product='测试 (A+B) #1 50%';
      execFileSync(python,[path.join(root,'scripts/new_project.py'),directory,'--example',example,'--product',product],
        {timeout:15000,killSignal:'SIGKILL',env:{...process.env,PYTHONUTF8:'1'}});
      projects[example]=directory;
      const role=example.includes('compare')?'三维对比图解':'三维图解';
      entries[example]=pathToFileURL(path.join(directory,product+'-'+role+'.html')).href;
    }
    const page=await browser.newPage({offline:true});
    const errors=[];
    page.on('pageerror',err=>errors.push(err.message));
    for (const width of [1440,375]) {
      await page.setViewportSize({width,height:900});
      for (const [example,entry] of Object.entries(entries)) {
        await page.goto(entry);
        await page.waitForFunction(()=>window.productStudio?.inspect);
        if (example.includes('compare')) {
          await page.locator('[data-layout="left"]').click();
          assert.equal(await page.locator('#pair').getAttribute('data-layout'),'left');
        } else {
          await page.locator('[data-mode="explode"]').click();
          assert.equal(await page.locator('[data-mode="explode"]').getAttribute('aria-pressed'),'true');
          if (example==='aeropress') {
            assert.equal(await page.locator('#parts.partsTiered, #study.studyTiered').count(),0);
            assert.equal(await page.locator('#parts').evaluate(el=>getComputedStyle(el).flexDirection),'row');
          }
          if (example==='starter') {
            const evidence=await page.locator('#evidenceLink').evaluate(link=>link.href);
            await page.goto(evidence);
            assert.equal(await page.locator('#error').innerText(),'');
            await page.getByRole('link',{name:'返回三维图解'}).click();
            assert.equal(fileURLToPath(page.url()),fileURLToPath(entry));
          }
        }
      }
    }
    const verifier=path.join(root,'scripts/verify_delivery.cjs');
    const starter=fileURLToPath(entries.starter), stats=path.join(temp,'verified');
    const verification=execFileSync(process.execPath,[verifier,starter,stats,'--web-only'],
      {encoding:'utf8',timeout:45000,killSignal:'SIGKILL'});
    const report=JSON.parse(await fs.readFile(path.join(stats,'delivery-stats.json'),'utf8'));
    assert.deepEqual(JSON.parse(verification),report);
    assert.equal(report.layers.web.status,'passed',JSON.stringify(report.layers.web));
    const legacy=path.join(projects.starter,'index.html');
    await fs.copyFile(starter,legacy);
    assert.throws(()=>execFileSync(process.execPath,[verifier,starter,path.join(temp,'duplicate-entry'),'--web-only'],
      {stdio:'pipe',timeout:15000,killSignal:'SIGKILL'}),/同时包含/);
    await fs.unlink(legacy);
    await page.goto(entries.compare+'?film=1');
    await page.waitForFunction(()=>window.productStudio?.renderAt);
    const paired=await page.evaluate(async()=>{
      const output=[];
      for (const t of [1.96,2.04,4,7.04]) {
        await window.productStudio.renderAt(t);
        const panel=document.querySelector('[data-side="right"]');
        output.push([panel.querySelector('.model').clientHeight,Number(panel.querySelector('.filmEvidence').style.opacity)]);
      }
      return output;
    });
    assert.equal(new Set(paired.map(([height])=>height)).size,1);
    assert.ok(paired[1][1]>0 && paired[1][1]<1);
    assert.equal(paired[2][1],1);
    assert.equal(paired[3][1],0);
    const productFile=path.join(projects.starter,'product.js');
    const stock=await fs.readFile(productFile,'utf8');
    const sample=stock+'\n'+[
      "PRODUCT.chapters[0].yaw = [3,3.11];",
      "PRODUCT.chapters[1].yaw = [-3.11,-2.94];",
      "PRODUCT.chapters[1].figure = {src:'figures/plate.png',caption:'固定的测试附图'};",
      "PRODUCT.chapters[1].pitch = [.30,.48];",
      "PRODUCT.chapters[1].zoom = [1.15,1.34];"
    ].join('\n');
    await fs.mkdir(path.join(projects.starter,'figures'));
    await fs.copyFile(path.join(projects.aeropress,'figures','air.png'),path.join(projects.starter,'figures','plate.png'));
    await fs.writeFile(productFile,sample);
    const url=entries.starter+'?film=1';
    await page.goto(url);
    const result=await page.evaluate(async()=>{
      const api=window.productStudio;
      const a=await api.renderAt(2.999), b=await api.renderAt(3.001), c=await api.renderAt(3.2);
      await api.renderAt(9.4);
      const rewind=await api.renderAt(3.2);
      const plate=document.getElementById('filmPlate');
      return {a,b,c,rewind,opacity:Number(plate.style.opacity),
        section:document.getElementById('studioSection').getAttribute('aria-pressed')};
    });
    assert.deepEqual(result.c,result.rewind);
    assert.equal(result.a.section,false);
    assert.equal(result.b.section,true);
    assert.equal(result.section,'true');
    assert.ok(result.b.sceneFade>.99);
    const delta=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
    assert.ok(Math.abs(delta(result.a.yaw,result.b.yaw))<.002);
    assert.ok(delta(result.a.yaw,result.c.yaw)>0 && delta(result.a.yaw,result.c.yaw)<.07);
    assert.ok(result.c.pitch>result.a.pitch && result.c.zoom>result.a.zoom);
    assert.ok(result.opacity>0 && result.opacity<1);
    await fs.writeFile(productFile,sample+'\nPRODUCT.chapters[2].from=.2; delete PRODUCT.chapters[2].rewind;');
    await page.goto(url);
    assert.match(await page.locator('#fallback').innerText(),/进度倒退/);
    await fs.writeFile(productFile,stock+'\nPRODUCT.chapters[1]={...PRODUCT.chapters[1]}; delete PRODUCT.chapters[1].fact;');
    await page.goto(url);
    assert.match(await page.locator('#fallback').innerText(),/fact/);
    await fs.writeFile(productFile,stock+'\nPRODUCT.chapters[2].section=false;');
    await page.goto(url);
    const sectionCut=await page.evaluate(async()=>{
      const state=await productStudio.renderAt(6);
      return {section:state.section,fade:state.sceneFade,kicker:document.querySelector('#filmKicker').textContent};
    });
    assert.deepEqual(sectionCut,{section:false,fade:0,kicker:'关闭剖视'});
    await fs.writeFile(productFile,stock);
    await page.goto(url);
    const geometry=await page.evaluate(()=>{
      const T=THREE, root=new T.Group();
      const box=(id,x,y,size)=>{
        const mesh=new T.Mesh(new T.BoxGeometry(size,size,size),new T.MeshBasicMaterial());
        mesh.userData.part=id;mesh.position.set(x,y,0);root.add(mesh);return mesh;
      };
      box('frame',0,0,20);box('plug',11,0,4);
      const contact={parts:['frame','plug'],modes:['whole','work'],maxDepth:1.01};
      const run=(mode,allowedContacts,progress=0)=>StudioAudit.inspectGeometry(T,root,{mode,progress,allowedContacts});
      const fitted=run('whole',[contact]);
      const moving=run('explode',[contact],.5);
      const capped=run('whole',[{...contact,maxDepth:.4}]);
      const blanket=run('whole',[['frame','plug']]);
      const outlier=box('plug',0,-85,3);
      outlier.name='displaced washer';
      const detached=run('whole',[contact]);
      const notAssembled=run('explode',[contact],.5);
      return {fitted,moving,capped,blanket,detached,notAssembled,
        fails:[blanket,detached].map(StudioAudit.hasErrors)};
    });
    assert.equal(geometry.fitted.intersections.length,0);
    assert.equal(geometry.fitted.boundedExemptions,1);
    assert.equal(geometry.moving.intersections.length,1);
    assert.equal(geometry.capped.intersections.length,1);
    assert.equal(geometry.blanket.geometryIssues.find(issue=>issue.type==='contactCoverage').ratio,1);
    assert.equal(geometry.detached.geometryIssues.find(issue=>issue.type==='detachedMesh').mesh,'displaced washer');
    assert.ok(!geometry.notAssembled.geometryIssues.some(issue=>issue.type==='detachedMesh'));
    assert.deepEqual(geometry.fails,[true,true]);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
}

async function tempDirectory(t) {
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'studio-regression-'));
  t.after(()=>fs.rm(temp,{recursive:true,force:true}));
  return temp;
}

test('影片登记并发更新、清理失效项并保留不可解析的原件',async t=>{
  await filmIndex(await tempDirectory(t));
});

test('对话范围锁定和仅在聊天里出现的提示契约',dialogueContract);

test('单品与双栏保留离线渲染及影片入口的静态骨架',async ()=>{
  const load=file=>fs.readFile(path.join(root,'templates',file),'utf8');
  const [single,paired,viewer,comparison]=await Promise.all([
    load('starter/index.html'),load('comparison-ui/index.html'),load('starter/viewer.js'),
    load('comparison-ui/compare.js')
  ]);
  for (const page of [single,paired]) {
    assert.match(page,/<script src="films\.js"><\/script>/);
    assert.match(page,/<script (?:defer )?src="lib\/three\.min\.js"><\/script>/);
  }
  assert.match(single,/data-single-film/);
  assert.match(paired,/id="filmLink"/);
  assert.match(viewer,/renderAt/);
  assert.match(comparison,/renderAt/);
});

test('真实浏览器验证四种模板的交互、影片分镜渲染、几何和验收',async t=>{
  if (process.env.STUDIO_SLOW_TESTS!=='1') return t.skip('需要 STUDIO_SLOW_TESTS=1 和真实浏览器');
  await browserChecks(await tempDirectory(t));
});

test('新脚手架显式启用棚拍，截图参数和单品能力按字段校验',async t=>{
  const html=await readDocument('templates/starter/index.html');
  const product=await readDocument('templates/starter/product.js');
  const json=product.split(String.fromCharCode(96))[1];
  assert.equal(JSON.parse(json).studio,true);
  assert.match(product,/,\n  build\(T\)\{/);
  assert.match(html,/studio-stage\.js"><\/script><script src="product\.js"/);
  assert.doesNotMatch(await readDocument('templates/starter/evidence.html'),/studio-stage/);
  const args=['studio.html','view.png'];
  const options={shellMode:'solid',targetZ:-4.5,focus:'pivot'};
  assert.deepEqual((await parse([...args,'--shell-mode','solid','--target-z','-4.5','--focus','pivot'])).options,options);
  for(const [flag,value] of [['shell-mode','open'],['target-z','Infinity'],['focus',' ']]){
    await assert.rejects(parse([...args,'--'+flag,value]),/Invalid value/);
  }
  assert.doesNotThrow(()=>checkCapabilities(options,{mode:'whole',...options}));
  assert.throws(()=>checkCapabilities(options,{comparison:'example'}),/targetZ.*focus/);
  assert.throws(()=>checkCapabilities(options,{mode:'whole',targetZ:0,focus:null}),/shellMode/);
  assert.throws(()=>checkCapabilities({focus:'pivot'},{mode:'whole'}),/focus/);
  const temp=await tempDirectory(t), spec=path.join(temp,'shots.json');
  const read=()=>parse(['studio.html','--spec',spec,'--out-dir',temp]);
  await fs.writeFile(spec,JSON.stringify([{name:'one',...options}]));
  assert.deepEqual((await read()).shots[0].options,options);
  await fs.writeFile(spec,JSON.stringify([{name:'one',targetZ:'4.5'}]));
  await assert.rejects(read(),/Invalid value for targetZ/);
});

test('观察点只按连续段分组，索引与旧平铺逻辑一致',async ()=>{
  const element=tag=>({tag,children:[],attributes:{},setAttribute(key,value){this.attributes[key]=value;},
    classList:{add(token){this.token=token;}}, append(...nodes){this.children.push(...nodes);},
    replaceChildren(){this.children=[];}});
  const context={window:{},document:{createElement:element,querySelector:()=>null},matchMedia:()=>({matches:false})};
  vm.runInNewContext(await readDocument('templates/shared/study.js'),context);
  const studies=['结构','拆解','结构',''].map((tier,id)=>({tier,id,label:'问题 '+id,title:'观察 '+id,status:'示意'}));
  const host=element('section'), visits=[];
  context.window.mountStudies(host,studies,item=>visits.push(item.id));
  assert.equal(host.classList.token,'studyTiered');
  const sections=host.children[1].children;
  assert.deepEqual(sections.map(section=>section.attributes['aria-label']),['结构','拆解','结构','其他观察问题']);
  const buttons=sections.map(section=>section.children[1]);
  buttons.forEach(b=>b.onclick());
  assert.deepEqual(visits,[0,1,2,3]);
  assert.equal(buttons[3].attributes['aria-pressed'],'true');
  assert.equal(host.children[2].children[0].textContent,'示意');
  const legacy=element('section');
  context.window.mountStudies(legacy,[{label:'旧问题',title:'旧标题'}],()=>{});
  assert.equal(legacy.classList.token,undefined);
  assert.equal(legacy.children[1].children[0].tag,'button');
  assert.equal(legacy.children[1].attributes['aria-label'],'选择观察问题');
});

function newStarter(temp) {
  const directory=path.join(temp,'studio');
  execFileSync(python,[path.join(root,'scripts/new_project.py'),directory,'--keep-index'],{timeout:15000});
  return {directory,entry:path.join(directory,'index.html'),product:path.join(directory,'product.js')};
}

async function modelPixels(page) {
  const png=await page.locator('#scene').screenshot();
  return page.evaluate(async data=>{
    const image=new Image();
    image.src='data:image/png;base64,'+data;
    await image.decode();
    const canvas=document.createElement('canvas');
    canvas.width=48;canvas.height=48;
    const ctx=canvas.getContext('2d');
    ctx.drawImage(image,0,0,48,48);
    const bytes=ctx.getImageData(0,0,48,48).data;
    let dark=0,lit=0;
    for(let i=0;i<bytes.length;i+=4){
      if(bytes[i]+bytes[i+1]+bytes[i+2]<465)dark++;
      if(bytes[i]+bytes[i+1]+bytes[i+2]>36)lit++;
    }
    return {dark,lit};
  },png.toString('base64'));
}

test('离线棚拍显示真实几何，PMREM 两类失败均恢复干净渲染器',async t=>{
  if (process.env.STUDIO_SLOW_TESTS!=='1') return t.skip('需要 STUDIO_SLOW_TESTS=1 和真实浏览器');
  const fixture=newStarter(await tempDirectory(t));
  const {browser,detail}=await launchBrowser();
  assert.ok(browser,detail);
  try {
    const entry=pathToFileURL(fixture.entry).href;
    const stock=await fs.readFile(fixture.product,'utf8');
    let studioAudit;
    for (const failure of [null,'throw','shader','legacy','disabled','disabled-object']){
      const studio=failure==='legacy'?'':failure==='disabled'?'"studio": false,':
        failure==='disabled-object'?'"studio": {"enabled":false},':'"studio": true,';
      await fs.writeFile(fixture.product,stock.replace('"studio": true,',studio));
      const page=await browser.newPage({offline:true,viewport:{width:960,height:640}});
      try {
        const errors=[];
        page.on('pageerror',error=>errors.push(error.message));
        if(failure==='throw'||failure==='shader')await page.addInitScript(kind=>{
          Object.defineProperty(window,'THREE',{configurable:true,set(T){
            Object.defineProperty(window,'THREE',{value:T,writable:true,configurable:true});
            let generator;
            Object.defineProperty(T,'PMREMGenerator',{configurable:true,get:()=>generator,set(Original){
              generator=Original;
              const original=Original.prototype.fromScene;
              Original.prototype.fromScene=function(...args){
                const renderer=this._renderer, target=new T.WebGLRenderTarget(2,2);
                const cleanup=renderer.dispose;
                const saved=[renderer.toneMapping,renderer.toneMappingExposure,renderer.autoClear];
                renderer.dispose=function(){
                  window.restored=renderer.getRenderTarget()===null &&
                    renderer.getActiveCubeFace()===0 && renderer.getActiveMipmapLevel()===0 &&
                    [renderer.toneMapping,renderer.toneMappingExposure,renderer.autoClear].every((item,i)=>item===saved[i]);
                  target.dispose();
                  cleanup.call(this);
                };
                if(kind==='shader'){
                  renderer.debug.onShaderError();
                  return original.apply(this,args);
                }
                renderer.setRenderTarget(target);
                renderer.toneMapping=T.ACESFilmicToneMapping;
                renderer.toneMappingExposure=.1;
                renderer.autoClear=false;
                throw Error('synthetic PMREM failure');
              };
            }});
          }});
        },failure);
        await page.goto(entry);
        await page.waitForFunction(()=>window.productStudio?.inspect||window.productStudioError,null,{timeout:10000})
          .catch(error=>{throw Error(String(failure)+' '+errors.join(' · ')+' '+error.message);});
        const state=await page.evaluate(()=>{
          if(window.productStudioError)throw Error(window.productStudioError);
          const state=productStudio.inspect({audit:true});
          return {path:state.renderPath,audit:state.audit,restored:window.restored};
        });
        const expected=failure===null?'studio':['throw','shader'].includes(failure)?'fallback':'legacy';
        assert.equal(state.path,expected);
        if(expected==='fallback')assert.equal(state.restored,true);
        assert.equal(state.audit.boundedExemptionPairs,3);
        assert.deepEqual(state.audit.intersections,[]);
        assert.ok(!state.audit.geometryIssues.some(issue=>issue.type==='zeroVolume'||issue.severity==='error'));
        const {meshCount,partCount,geometryIssues}=state.audit;
        if(failure===null)studioAudit={meshCount,partCount,geometryIssues};
        else assert.deepEqual({meshCount,partCount,geometryIssues},studioAudit);
        assert.equal(await page.locator('#studioShell').isHidden(),true);
        const {dark,lit}=await modelPixels(page);
        assert.ok(dark>12 && lit>2100,JSON.stringify({failure,dark,lit}));
        assert.deepEqual(errors,[]);
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
});

test('棚拍短片完整编码和解码，非空 shots 通过真实模型边距并拦截越界',async t=>{
  if (process.env.STUDIO_SLOW_TESTS!=='1') return t.skip('需要 STUDIO_SLOW_TESTS=1、真实浏览器与完整版 FFmpeg');
  const temp=await tempDirectory(t), fixture=newStarter(temp);
  const delimiter=String.fromCharCode(96);
  const [head,declaration,build]= (await fs.readFile(fixture.product,'utf8')).split(delimiter);
  const product=JSON.parse(declaration);
  product.duration=1;
  product.chapters=product.chapters.slice(0,1);
  const shot={id:'hinge',from:0,to:1,parts:['fixed','moving','pin'],margin:8,checkpoints:[.5]};
  await fs.writeFile(fixture.product,[head,JSON.stringify(product),build].join(delimiter));
  await fs.appendFile(fixture.product,`
    {
      const build=PRODUCT.build;
      PRODUCT.build=function(T){
        const result=build.call(this,T);
        if(new URLSearchParams(location.search).has('outliers')){
          const empty=new T.Mesh(new T.BoxGeometry(100,100,100),new T.MeshStandardMaterial());
          empty.position.set(5000,-3000,4000);
          empty.geometry.setDrawRange(0,0);
          const otherLayer=new T.Mesh(new T.BoxGeometry(150,150,150),empty.material);
          otherLayer.position.set(-6000,-5000,-4000);
          otherLayer.layers.set(3);
          const zero=new T.Mesh(new T.BoxGeometry(2,2,2),empty.material);
          zero.position.set(8000,-9000,-5000);
          zero.scale.setScalar(0);
          const depth=new T.Mesh(zero.geometry,new T.MeshStandardMaterial({colorWrite:false}));
          const wire=new T.Mesh(zero.geometry,new T.MeshStandardMaterial({wireframe:true}));
          const discarded=new T.Mesh(zero.geometry,new T.MeshStandardMaterial({transparent:true,opacity:.25,alphaTest:.5}));
          depth.position.set(-5000,-6000,3000);
          wire.position.set(6000,-7000,-5000);
          discarded.position.set(7500,-8000,-4500);
          result.root.add(empty,otherLayer,zero,depth,wire,discarded);
        }
        return result;
      };
      if(new URLSearchParams(location.search).get('film')==='1'){
        const Renderer=THREE.WebGLRenderer;
        let rendered;
        THREE.WebGLRenderer=class extends Renderer {
          constructor(...options){
            super(...options);
            const draw=this.render;
            this.render=(scene,camera)=>{
              draw.call(this,scene,camera);
              if(this.domElement.isConnected)rendered={renderer:this,scene};
            };
          }
        };
        Object.defineProperty(window,'productStudio',{configurable:true,set(api){
          Object.defineProperty(window,'productStudio',{value:api,configurable:true,writable:true});
          const state=api.inspect();
          let shadow;
          rendered.scene.traverse(object=>{if(object.isDirectionalLight && object.castShadow)shadow=object.shadow;});
          if(state.renderPath!=='studio' || !rendered.renderer.shadowMap.enabled ||
            shadow?.map?.width!==1024 || shadow?.map?.height!==1024)throw Error('导片未使用预期的棚拍阴影');
        }});
      }
    }
  `);
  const manifestFile=path.join(fixture.directory,'delivery.json');
  const manifest={...JSON.parse(await fs.readFile(manifestFile,'utf8')),
    evidence:[{file:'index.html',goal:'验证合页部件入镜',source:'首镜',result:'登记三件合页部件的画幅检查'}]};
  await fs.writeFile(manifestFile,JSON.stringify({...manifest,shots:[shot]}));
  const movie=path.join(fixture.directory,'棚拍.mp4');
  const width=768,height=432,fps=4;
  const clip=JSON.parse(execFileSync(process.execPath,[path.join(root,'scripts/render.cjs'),fixture.entry,movie,
    '--width',String(width),'--height',String(height),'--fps',String(fps)],{timeout:70000}));
  assert.deepEqual([clip.frames,clip.width,clip.height,clip.duration],[4,width,height,1]);
  const ffmpeg=resolveFfmpeg(false);
  assert.ok(ffmpeg.ok,ffmpeg.detail);
  const frames=execFileSync(ffmpeg.executable,['-v','error','-i',movie,'-an','-vf','crop=350:432:330:0,scale=32:18',
    '-pix_fmt','gray','-f','rawvideo','-'],{timeout:20000});
  assert.equal(frames.length,32*18*clip.frames);
  for(let offset=0;offset<frames.length;offset+=32*18){
    const pixels=frames.subarray(offset,offset+32*18);
    assert.ok(pixels.some(value=>value>160) && pixels.some(value=>value<140));
  }
  const {browser,detail}=await launchBrowser();
  assert.ok(browser,detail);
  try {
    const page=await browser.newPage({offline:true,viewport:{width,height}});
    await page.addInitScript(()=>{
      Object.defineProperty(window,'THREE',{configurable:true,set(T){
        Object.defineProperty(window,'THREE',{value:T,writable:true,configurable:true});
        let Renderer;
        Object.defineProperty(T,'WebGLRenderer',{configurable:true,get:()=>Renderer,set(Original){
          Renderer=class extends Original {
            constructor(...options){
              super(...options);
              const draw=this.render;
              this.render=(scene,camera)=>{
                draw.call(this,scene,camera);
                if(this.domElement.isConnected)window.fixtureStage={renderer:this,scene};
              };
            }
          };
        }});
      }});
    });
    const filmUrl=pathToFileURL(fixture.entry).href+'?film=1';
    async function stageState(url){
      await page.goto(url);
      return page.evaluate(async()=>{
        await productStudio.renderAt(0);
        const {renderer,scene}=window.fixtureStage;
        const floor=scene.getObjectByName('studioFloor');
        let key;
        scene.traverse(object=>{if(object.isDirectionalLight && object.castShadow)key=object;});
        const camera=key.shadow.camera;
        return {path:productStudio.inspect().renderPath,enabled:renderer.shadowMap.enabled,
          resolution:key.shadow.mapSize.toArray(),map:[key.shadow.map.width,key.shadow.map.height],
          floor:floor.position.toArray(),footprint:floor.children.map(mesh=>mesh.scale.toArray()),
          bounds:[camera.left,camera.right,camera.top,camera.bottom,camera.near,camera.far]};
      });
    }
    const stage=await stageState(filmUrl);
    assert.equal(stage.path,'studio');
    assert.equal(stage.enabled,true);
    assert.deepEqual(stage.resolution,[1024,1024]);
    assert.deepEqual(stage.map,[1024,1024]);
    assert.deepEqual(await stageState(filmUrl+'&outliers=1'),stage);
    await page.close();
    const timing={...clip,frameCount:clip.frames};
    const checked=await checkShots(browser,fixture.entry,'single',product.chapters,timing,[shot]);
    assert.deepEqual(checked.issues,[]);
    assert.equal(checked.shots[0].frames,4);
    assert.ok(checked.shots[0].worst.margin>=shot.margin);
    assert.equal(checked.shots[0].checkpoints[0].frame,2);
    const bad=await checkShots(browser,fixture.entry,'single',product.chapters,timing,[{...shot,margin:width}]);
    assert.equal(bad.issues[0].code,'shot-outside-margin');
    assert.equal(bad.shots[0].violations,4);
  } finally { await browser.close(); }
  const viewer=path.join(fixture.directory,'viewer.js');
  await fs.appendFile(viewer,
    '\nif(new URLSearchParams(location.search).get("film")==="1")window.productStudio={duration:productStudio.duration,renderAt:productStudio.renderAt};\n'+
    'else delete window.productStudio;delete window.PRODUCT;\n');
  const verifier=path.join(root,'scripts/verify_delivery.cjs');
  const output=path.join(temp,'legacy-film');
  const legacy=JSON.parse(execFileSync(process.execPath,[verifier,fixture.entry,output],
    {timeout:45000,stdio:['ignore','pipe','pipe']}));
  assert.equal(legacy.layers.web.status,'unverified');
  assert.equal(legacy.layers.web.reason,'legacy-no-inspect');
  assert.equal(legacy.layers.film.status,'passed');
  assert.equal(legacy.clips[0].chapterCount,0);
  assert.equal(legacy.clips[0].checks.shots[0].frames,4);
  assert.deepEqual(legacy.clips[0].checks.issues,[]);
  const invalid=path.join(temp,'legacy-film-bad');
  await fs.writeFile(manifestFile,JSON.stringify({...manifest,shots:[{...shot,margin:width}]}));
  assert.throws(()=>execFileSync(process.execPath,[verifier,fixture.entry,invalid],{timeout:45000,stdio:['ignore','pipe','pipe']}),
    error=>{
      const report=JSON.parse(error.stdout);
      return error.status===2 && report.layers.web.status==='unverified' &&
        report.layers.visual.status==='failed' && report.clips[0].checks.issues[0].code==='shot-outside-margin';
    });
});

test('截图每镜恢复爱乐压动态观察中心，默认单品拒绝非空焦点',async t=>{
  if (process.env.STUDIO_SLOW_TESTS!=='1') return t.skip('需要 STUDIO_SLOW_TESTS=1 和真实浏览器');
  const temp=await tempDirectory(t);
  const aeropress=path.join(temp,'aeropress');
  execFileSync(python,[path.join(root,'scripts/new_project.py'),aeropress,'--example','aeropress','--keep-index'],{timeout:15000});
  const single=newStarter(temp);
  const snapshot=(entry,...args)=>JSON.parse(execFileSync(process.execPath,[
    path.join(root,'scripts/snapshot.cjs'),entry,...args,'--width','640','--height','480'
  ],{timeout:45000,stdio:['ignore','pipe','pipe']}));
  const entry=path.join(aeropress,'index.html');
  const explode=['--mode','explode','--progress','1'];
  const individual=snapshot(entry,path.join(temp,'single.png'),...explode);
  const presets=snapshot(entry,path.join(temp,'presets'),...explode,'--presets','front,iso');
  const spec=path.join(temp,'snapshot-spec.json');
  await fs.writeFile(spec,JSON.stringify([
    {name:'override',mode:'explode',progress:1,targetY:85},{name:'dynamic',mode:'explode',progress:1}
  ]));
  const batch=snapshot(entry,'--spec',spec,'--out-dir',path.join(temp,'batch'));
  assert.equal(batch.shots[0].state.targetY,85);
  for(const shot of [...individual.shots,...presets.shots,batch.shots[1]])
    assert.ok(Math.abs(shot.state.targetY-126.8)<1e-6,JSON.stringify(shot.state));
  assert.throws(()=>snapshot(single.entry,path.join(temp,'focus.png'),'--focus','pivot'),/View does not support: focus/);
  await fs.writeFile(spec,JSON.stringify([{name:'focus',focus:'pivot'}]));
  assert.throws(()=>snapshot(single.entry,'--spec',spec,'--out-dir',path.join(temp,'focus')),/View does not support: focus/);
});

test('隐藏外壳允许点到内件，保留旋转圆柱错绑点并拒绝镜头测量',async t=>{
  if (process.env.STUDIO_SLOW_TESTS!=='1') return t.skip('需要 STUDIO_SLOW_TESTS=1 和真实浏览器');
  const fixture=newStarter(await tempDirectory(t));
  const delimiter=String.fromCharCode(96);
  const [head,json]=(await fs.readFile(fixture.product,'utf8')).split(delimiter);
  const product=JSON.parse(json);
  product.studio={shadowSize:512};
  product.camera={target:[0,0,0],span:6,yaw:0,pitch:0};
  product.duration=1;
  product.chapters=[{...product.chapters[0],yaw:[0,0],shellMode:'hidden'}];
  await fs.writeFile(fixture.product,[head,JSON.stringify(product),`),
    build(T){
      const root=new T.Group();
      const outer=new T.Mesh(new T.CylinderGeometry(1,1,2,32),new T.MeshStandardMaterial());
      outer.rotation.y=Math.PI/4;
      outer.name='rotated-cylinder';
      outer.userData.part='pin';
      root.add(outer);
      const instances=new T.InstancedMesh(new T.BoxGeometry(1,1,1),outer.material,2);
      instances.setMatrixAt(0,new T.Matrix4().makeTranslation(-5,0,0));
      instances.setMatrixAt(1,new T.Matrix4().makeTranslation(5,0,0));
      instances.name='split-instances';
      instances.userData.part='pin';
      root.add(instances);
      const shell=StudioStage.createShellController(T,root,{initialMode:'hidden'});
      const rear=new T.Mesh(new T.BoxGeometry(1,1,1),new T.MeshStandardMaterial());
      rear.position.set(0,0,-2).applyAxisAngle(new T.Vector3(0,1,0),-Math.PI/4);
      rear.userData.part='fixed';
      outer.add(rear);
      const solid=new T.MeshStandardMaterial(), clear=new T.MeshStandardMaterial({transparent:true,opacity:0});
      const depth=new T.MeshStandardMaterial({colorWrite:false}),wire=new T.MeshStandardMaterial({wireframe:true});
      const discarded=new T.MeshStandardMaterial({transparent:true,opacity:.25,alphaTest:.5});
      const translucent=new T.MeshStandardMaterial({transparent:true,opacity:.44,alphaTest:0});
      const front=new T.Mesh(new T.BoxGeometry(1,1,1),solid);
      window.fixtureFront=front;
      front.userData.part='moving';
      front.position.z=2;
      root.add(front);
      const standard=front.geometry;
      const partial=standard.clone();
      const points=partial.getAttribute('position');
      for(let i=0;i<points.count;i++)if(i<16 || i>=20)points.setX(i,points.getX(i)+150);
      partial.setDrawRange(24,6);
      standard.groups[4].materialIndex=0;
      return {root,...shell,setShellMode(mode){shell.setShellMode(mode);shell.setShellOpacityScale(1);},
        pose(mode,progress){
          shell.setShellOpacityScale(mode==='explode' && progress===1 ? 0 : 1);
          const faces=window.fixtureFaces;
          front.visible=Boolean(faces);
          front.scale.setScalar(faces==='zero'?0:1);
          front.geometry=faces==='partial'?partial:standard;
          standard.setDrawRange(0,faces==='masked'?6:Infinity);
          front.material=faces==='masked'?[clear,solid]:faces==='sparse'?[solid,undefined]:
            faces==='null'?null:faces==='undefined'?undefined:
            ({depth,wire,discarded,translucent})[faces]??solid;
          return {pins:[['外壳内',[0,0,0],'pin',{mesh:'rotated-cylinder'}],
            ['旋转后外侧',[1.3,0,0],'pin',{mesh:'rotated-cylinder'}],
            ['内件',[0,0,-2],'fixed'],
            ...(window.fixtureInstancePin?[['实例间隙',[0,0,0],'pin',{mesh:'split-instances'}]]:[])]};
        }};
    }
  };`].join(delimiter));
  const {browser,detail}=await launchBrowser();
  assert.ok(browser,detail);
  try {
    const page=await browser.newPage({offline:true,viewport:{width:900,height:660}});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const url=pathToFileURL(fixture.entry).href;
    await page.goto(url);
    await page.waitForFunction(()=>window.productStudio?.inspect);
    const scene=page.locator('#scene');
    const box=await scene.boundingBox();
    const hit=()=>scene.click({position:{x:box.width/2,y:box.height/2}});
    const selected=()=>page.locator('#parts button.part[aria-pressed="true"]').getAttribute('data-id');
    const inspect=options=>page.evaluate(options=>productStudio.inspect(options),options);
    const helpers=await page.evaluate(()=>{
      const group=new THREE.Group();
      const positions=new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(),new THREE.Vector3(1,0,0)]);
      const line=new THREE.Line(positions,new THREE.LineBasicMaterial());
      const points=new THREE.Points(positions,new THREE.PointsMaterial());
      const sprite=new THREE.Sprite(new THREE.SpriteMaterial());
      [line,points,sprite].forEach((object,index)=>{object.userData.part='primitive-'+index;group.add(object);});
      const filter=studioPartFilter(group);
      const visible=Object.values(filter.summary().parts);
      group.scale.setScalar(0);
      const zero=Object.values(filter.summary().parts);
      const instanced=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshBasicMaterial(),2);
      instanced.setMatrixAt(0,new THREE.Matrix4().makeScale(0,0,0));
      instanced.setMatrixAt(1,new THREE.Matrix4().makeTranslation(5,0,0));
      const slots=new Set();
      let minX=Infinity;
      studioDrawing.visitTriangles(instanced,studioDrawing.description(instanced),(a,b,c,_mat,_ia,_ib,_ic,slot)=>{
        slots.add(slot);
        minX=Math.min(minX,a.x,b.x,c.x);
      });
      return {visible,zero,slots:[...slots],minX};
    });
    assert.deepEqual(helpers,{visible:[true,true,true],zero:[false,false,false],slots:[1],minX:4.5});
    assert.equal((await inspect({shellMode:'solid'})).parts.pin,true);
    await hit();
    assert.equal(await selected(),'pin');
    const hidden=await inspect({shellMode:'hidden',audit:true});
    assert.equal(hidden.parts.pin,false);
    assert.equal(hidden.parts.fixed,true);
    assert.deepEqual(hidden.pins.map(pin=>pin[0]),['旋转后外侧','内件']);
    assert.ok(hidden.audit.geometryIssues.some(issue=>issue.type==='pinDrift' && issue.label==='旋转后外侧'));
    const isolated=await inspect({shellMode:'solid',isolate:['fixed']});
    assert.equal(isolated.parts.pin,false);
    assert.equal(isolated.parts.fixed,true);
    assert.equal((await inspect({shellMode:'hidden'})).parts.fixed,true);
    await hit();
    assert.equal(await selected(),'fixed');
    await page.evaluate(()=>{window.fixtureInstancePin=true;});
    const instanced=await inspect({shellMode:'hidden',audit:true});
    assert.ok(instanced.pins.some(pin=>pin[0]==='实例间隙'));
    assert.ok(instanced.audit.geometryIssues.some(issue=>issue.label==='实例间隙' && issue.type==='pinDrift'));
    const zero=await inspect({mode:'explode',progress:1,shellMode:'solid'});
    assert.equal(zero.shellOpacityScale,0);
    assert.equal(zero.parts.pin,false);
    await assert.rejects(inspect({focus:'pivot'}),/模型未提供焦点控制/);
    const timing={width:768,height:432,fps:2,frameCount:2,duration:1};
    const shot={id:'inside',from:0,to:1,parts:['fixed'],margin:8};
    assert.deepEqual((await checkShots(browser,fixture.entry,'single',product.chapters,timing,[shot])).issues,[]);
    await assert.rejects(checkShots(browser,fixture.entry,'single',product.chapters,timing,[{...shot,parts:['pin']}]),
      /找到全部关键件/);
    const faces=mode=>page.evaluate(mode=>{window.fixtureFaces=mode;},mode);
    await faces('sparse');
    assert.equal((await inspect({mode:'whole',shellMode:'hidden'})).parts.moving,true);
    await hit();
    assert.equal(await selected(),'moving');
    for(const mode of ['masked','null','undefined','zero','depth','wire','discarded']){
      await faces('sparse');
      await inspect({});
      await hit();
      assert.equal(await selected(),'moving');
      await faces(mode);
      assert.equal((await inspect({})).parts.moving,false);
      await hit();
      assert.equal(await selected(),'fixed');
    }
    await faces('translucent');
    assert.equal((await inspect({})).parts.moving,true);
    await hit();
    assert.equal(await selected(),'moving');
    await faces('wire');
    assert.equal((await inspect({})).parts.moving,false);
    const frontVisible=()=>page.evaluate(()=>window.fixtureFront.visible);
    assert.equal(await frontVisible(),true);
    await inspect({hide:['moving']});
    assert.equal(await frontVisible(),false);
    await inspect({isolate:['fixed']});
    assert.equal(await frontVisible(),false);
    await inspect({});
    assert.equal(await frontVisible(),true);
    const wireParent=await page.evaluate(()=>{
      const parent=window.fixtureFront, wire=parent.material, child=new THREE.Object3D();
      parent.add(child);
      productStudio.inspect({hide:['moving']});
      const masked=parent.visible && parent.material.visible===false && wire.visible && wire.wireframe;
      productStudio.inspect({});
      child.removeFromParent();
      return {masked,restored:parent.material===wire};
    });
    assert.deepEqual(wireParent,{masked:true,restored:true});
    const original=await fs.readFile(fixture.product,'utf8');
    const frontShot={...shot,parts:['moving']};
    for(const mode of ['masked','zero','depth','wire','discarded']){
      await fs.writeFile(fixture.product,original+'\nwindow.fixtureFaces='+JSON.stringify(mode)+';\n');
      await assert.rejects(checkShots(browser,fixture.entry,'single',product.chapters,timing,[frontShot]),/找到全部关键件/);
    }
    await fs.writeFile(fixture.product,original+"\nwindow.fixtureFaces='partial';\n");
    const partial=await checkShots(browser,fixture.entry,'single',product.chapters,timing,[frontShot]);
    assert.deepEqual(partial.issues,[]);
    assert.ok(partial.shots[0].worst.margin>=frontShot.margin);
    await fs.writeFile(fixture.product,original+"\nwindow.fixtureFaces='translucent';\n");
    assert.deepEqual((await checkShots(browser,fixture.entry,'single',product.chapters,timing,[frontShot])).issues,[]);
    await fs.writeFile(fixture.product,original);
    const previous=await fs.readFile(fixture.entry,'utf8');
    const html=previous.replace(/<button id="studioShell"[^>]*>[^<]*<\/button>/,'');
    assert.notEqual(html,previous);
    await fs.writeFile(fixture.entry,html);
    await page.reload();
    await page.waitForFunction(()=>window.productStudio?.inspect);
    assert.equal(await page.locator('#studioShell').count(),0);
    assert.equal((await inspect({mode:'work'})).shellMode,'translucent');
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
});
