const assert=require('node:assert/strict');
const test=require('node:test');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');

const {launchBrowser}=require('../scripts/runtime-tools.cjs');
const {assemblySpecs,validVisualReview,validSourceReview}=require('../scripts/assembly-delivery.cjs');

const root=path.join(__dirname,'..');
const python=process.env.STUDIO_PYTHON||'python3';

function run(program,params) {
  const result=spawnSync(program,params,{encoding:'utf8',timeout:45000,killSignal:'SIGKILL',windowsHide:true,
    env:{...process.env,PYTHONUTF8:'1'}});
  if (result.error) throw result.error;
  return result;
}

function contactProduct() {
  return {
    title:'回归夹具', category:'测试', precision:'测试模型和证据只用于验证放行规则。',
    sources:[{id:'fixture',label:'测试图',url:'https://example.com/test-fixture'}],
    parts:[{id:'plate',name:'压板',notes:[{status:'教学示意',text:'测试用'}]},
      {id:'slider',name:'滑块',notes:[{status:'教学示意',text:'测试用'}]}],
    modes:{whole:['夹具安装','观察'],explode:['提起滑块','观察'],work:['滑块接触压板','观察']},
    duration:4,camera:{target:[0,0,0],span:50,yaw:.43,pitch:.3},
    chapters:[{at:0,mode:'whole',title:'组装状态',editorial:true,text:'观察构件。',from:0,to:0,yaw:[.43,.43]},
      {at:2,mode:'work',title:'压板接触滑块',editorial:true,text:'滑块接触压板。',from:0,to:1,yaw:[.43,.43],
        relations:['touch']}],
    assemblyRelations:[{id:'touch',type:'end-face-contact',mode:'work',objects:['plate','slider'],
      axis:'y',direction:1,from:0,to:1,tolerance:.01}]
  };
}

function visualReview(artifactSha256,chapters) {
  return {
    artifactSha256, reviewer:'测试协议输入', reviewerType:'human',
    status:'passed',evidence:'自动化测试的模拟复核记录',
    blindGeometryCheck:{clean:true,orthographic:true,sameDirection:true,independent:true,view:'top',
      reference:'测试对照图',file:'compare.png',verdict:'passed',
      observed:{groupCount:1,centerCount:0,orientation:'平行',relief:'滑块高于压板端面'}},
    titleFrameCheck:chapters.map(chapter=>({clip:'single',title:chapter.title,time:chapter.at+1,
      file:'raw.png',coreParts:['压板','滑块'],visible:true,foreground:true,
      verdict:'passed',observation:'用于测试逐章字段'})),
    evidenceFiles:['compare.png','raw.png']
  };
}

function sourceReview() {
  return {status:'passed',findings:[{reference:'测试对照图',observation:'压板与滑块接触',verdict:'passed'}]};
}

test('纯复核协议核对包指纹、独立视图、逐章前景及原图结论',()=>{
  const review=visualReview('fixture',contactProduct().chapters);
  assert.equal(validVisualReview(review,'fixture'),true);
  assert.equal(validVisualReview(review,'changed'),false);
  assert.equal(validVisualReview({...review,blindGeometryCheck:{...review.blindGeometryCheck,independent:false}},'fixture'),false);
  review.titleFrameCheck[1].foreground=false;
  assert.equal(validVisualReview(review,'fixture'),false);
  const source=sourceReview();
  assert.equal(validSourceReview(source),true);
  source.findings[0].verdict='failed';
  assert.equal(validSourceReview(source),false);
});

test('压板接触滑块分镜缺少 end-face-contact 声明时拦截',()=>{
  const product=contactProduct();
  assert.deepEqual(assemblySpecs(product,{final:true}).issues,[]);
  product.assemblyRelations=[];
  assert.ok(assemblySpecs(product,{final:true}).issues.some(issue=>/end-face-contact.*压板接触滑块/.test(issue)));
});

test('最终验收需要原图与盲审，逐章证据齐全才可打包',async t=>{
  if (process.env.STUDIO_SLOW_TESTS!=='1') return t.skip('需要 STUDIO_SLOW_TESTS=1 和真实浏览器及 Python 3.9+');
  const probe=run(python,['-c','import sys; sys.exit(sys.version_info < (3, 9))']);
  assert.equal(probe.status,0,'需要 Python 3.9+：'+probe.stderr);
  const {browser,detail}=await launchBrowser();
  assert.ok(browser,detail);
  await browser.close();
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'studio-release-'));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const directory=path.join(temp,'product');
  const setup=run(python,[path.join(root,'scripts/new_project.py'),directory,'--product','回归夹具']);
  assert.equal(setup.status,0,setup.stderr);
  const entry=path.join(directory,'回归夹具-三维图解.html');
  fs.writeFileSync(path.join(directory,'delivery.json'),JSON.stringify({schema:1,entry:path.basename(entry),
    evidence:[{goal:'测试接触',source:'合成夹具',result:'等待自动核验'}]}));
  const product=contactProduct();
  const delimiter=String.fromCharCode(96);
  const body=`
  build(T) {
    const root=new T.Group(), plate=new T.Group(), slider=new T.Group();
    plate.userData.part='plate'; slider.userData.part='slider'; root.add(plate,slider);
    const box=(Parent,size,pos)=>{const mesh=new T.Mesh(new T.BoxGeometry(...size)); mesh.position.set(...pos); Parent.add(mesh);};
    box(plate,[12,2,8],[0,0,0]);
    box(plate,[4,1,2],[-3,1.5,0]);
    box(plate,[4,1,2],[3,1.5,0]);
    box(slider,[10,1,4],[0,2.5,0]);
    return {root,pose(mode,progress) {
      slider.position.set(mode==='work'?progress:0,mode==='explode'?8*progress:0,0);
      return {pins:[['滑块',slider.localToWorld(new T.Vector3(0,2.5,0)).toArray(),'slider']]};
    }};
  }
  `;
  function writeProject(code) {
    fs.writeFileSync(path.join(directory,'product.js'),
      'window.PRODUCT = {\n  ...JSON.parse(String.raw'+delimiter+JSON.stringify(product)+delimiter+'),\n'+code+'};\n');
  }
  writeProject(body);
  const verifier=path.join(root,'scripts/verify_delivery.cjs');
  const pack=path.join(root,'scripts/package_offline.py');
  const zip=path.join(temp,'release.zip');
  const evidenceDir=path.join(temp,'evidence');
  fs.mkdirSync(evidenceDir);
  function readReport(dir) { return JSON.parse(fs.readFileSync(path.join(dir,'delivery-stats.json'),'utf8')); }
  function verify(dir,review,{final=true}={}) {
    const target=path.join(temp,dir);
    const result=run(process.execPath,[verifier,entry,target,'--web-only',...(final?['--final']:[]),
      ...(review?['--visual-review',review]:[])]);
    const stats=readReport(target);
    return {...result,stats,statsFile:path.join(target,'delivery-stats.json')};
  }

  const first=verify('unreviewed');
  assert.equal(first.status,4,first.stderr);
  assert.equal(first.stats.releaseStatus,'pending-review');
  assert.equal(first.stats.layers.web.status,'passed',first.stderr);
  assert.equal(first.stats.sourceReview,'pending');
  assert.equal(first.stats.visualReview,'pending');
  assert.deepEqual(first.stats.geometryAudit.samples.filter(sample=>sample.mode==='work').map(sample=>sample.progress),
    [0,.25,.5,.75,1]);
  assert.equal(first.stats.layers.geometry.status,'passed');
  assert.equal(run(python,[pack,directory,first.statsFile,zip]).status,2);
  assert.equal(fs.existsSync(zip),false);

  const snapshot=path.join(root,'scripts/snapshot.cjs');
  const raw=path.join(evidenceDir,'raw.png');
  const compare=path.join(evidenceDir,'compare.png');
  const top=['--clean','--yaw','0','--pitch',String(Math.PI/2)];
  let image=run(process.execPath,[snapshot,entry,raw,...top]);
  assert.equal(image.status,0,image.stderr);
  image=run(process.execPath,[snapshot,entry,compare,...top,'--compare-ref',raw]);
  assert.equal(image.status,0,image.stderr);
  const reviewPath=path.join(evidenceDir,'review.json');
  const review=visualReview(first.stats.artifactSha256,product.chapters);
  function record(value) {
    fs.writeFileSync(reviewPath,JSON.stringify(value));
    return reviewPath;
  }
  const bad=verify('missing-evidence',record({...review,evidenceFiles:[...review.evidenceFiles,'missing.png']}));
  assert.equal(bad.status,4);
  assert.equal(bad.stats.visualReview,'pending');
  const sourcePending=verify('source-pending',record(review));
  assert.equal(sourcePending.status,4);
  assert.equal(sourcePending.stats.releaseStatus,'pending-review');
  assert.equal(sourcePending.stats.visualReview,'passed');
  const ready=verify('ready',record({...review,sourceReview:sourceReview()}));
  assert.equal(ready.status,0,ready.stderr+'\n'+JSON.stringify(ready.stats.unverified));
  assert.equal(ready.stats.releaseStatus,'ready');
  const packed=run(python,[pack,directory,ready.statsFile,zip]);
  assert.equal(packed.status,0,packed.stderr);
  assert.ok(fs.statSync(zip).size>0);
  fs.appendFileSync(path.join(directory,'product.js'),'\n');
  const stale=run(python,[pack,directory,ready.statsFile,path.join(temp,'stale.zip')]);
  assert.equal(stale.status,2);
  assert.equal(fs.existsSync(path.join(temp,'stale.zip')),false);

  const unbound=body.replace(",'slider']]};",
    ",...(mode==='work'&&progress===.5?[]:['slider'])]]};");
  assert.notEqual(unbound,body);
  writeProject(unbound);
  await t.test('普通诊断只提示一条工作态 pinUnbound',()=>{
    const result=verify('unbound-ordinary',null,{final:false});
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stats.layers.web.status,'passed');
    assert.match(result.stderr,/pinUnbound/);
    assert.deepEqual(result.stats.pinIssues.map(({type,severity,label,mode,progress})=>({type,severity,label,mode,progress})),
      [{type:'pinUnbound',severity:'warning',label:'滑块',mode:'work',progress:.5}]);
  });
  await t.test('最终验收将工作态 pinUnbound 作为硬失败并保留复核待定',()=>{
    const result=verify('unbound-final');
    assert.equal(result.status,2,result.stderr);
    assert.equal(result.stats.deliveryStatus,'failed');
    assert.equal(result.stats.releaseStatus,'changes-required');
    assert.equal(result.stats.sourceReview,'pending');
    assert.equal(result.stats.visualReview,'pending');
    assert.equal(result.stats.layers.geometry.status,'failed');
    assert.equal(result.stats.pinIssues[0].severity,'error');
    assert.match(result.stderr,/pinUnbound/);
  });
});
