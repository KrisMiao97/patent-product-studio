const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const os = require('node:os');
const {spawnSync}=require('node:child_process');
const {checkWorkEvidence} = require('../scripts/verify_delivery.cjs');
const {checkAssembly}=require('../scripts/assembly-delivery.cjs');
const {launchBrowser}=require('../scripts/runtime-tools.cjs');
const {pathToFileURL}=require('node:url');

const strict = {requireWorkEvidence: true, strict: true};
const file = name => fs.readFileSync(path.join(__dirname,'..','templates',name),'utf8');

function project() {
  const fact = {
    id: 'fact.drive', revision: 1, text: '两处啮合传递载荷。', status: '专利实施例',
    scope: '示例实施例', refs: [{id:'pat',kind:'附图',where:'图 2',view:'侧视'}], assumed: []
  };
  return {
    sources: [{id:'pat', label:'测试文献', url:'https://example.com/patent'}],
    modes: {work: ['两处啮合', '观察传动']},
    facts: [fact],
    chapters: [{at:0,mode:'work',title:'两处啮合',fact:fact.id}],
    studies: [{mode:'work',label:'载荷传到哪里？',fact:fact.id}]
  };
}

test('有可定位证据且无核心假设的分镜和观察点通过', () => {
  const result = checkWorkEvidence(project(), strict);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.checkedItems, 2);
  assert.equal(result.sourceReview, 'pending');
  assert.match(result.note, /仍须对照原图原文复核/);
});

test('引用存在且状态为专利实施例时仍检查核心假设', () => {
  const product = project();
  product.facts[0].assumed = ['自行设定决定抬升轨迹的铰点和杆长'];
  const result = checkWorkEvidence(product, strict);
  assert.equal(result.issues.length, 2);
  assert.match(result.issues[0], /分镜 0 秒.*核心假设.*铰点/);
  assert.match(result.issues[1], /观察点.*核心假设/);
  const legacyCommand = checkWorkEvidence(product);
  assert.deepEqual(legacyCommand.issues, []);
  assert.deepEqual(legacyCommand.warnings, result.issues);
});

test('缺少假设声明、事实断链及无效来源均被发现', () => {
  const product = project();
  delete product.facts[0].assumed;
  product.facts[0].refs.push({id:'missing',kind:'说明书',where:'第 2 段'});
  product.chapters[0].fact = 'fact.missing';
  const result = checkWorkEvidence(product, strict);
  assert.equal(result.issues.length, 3);
  assert.match(result.issues[0], /缺少有效的 fact 绑定/);
  assert.match(result.issues[1], /缺少可定位的原始依据/);
  assert.match(result.issues[2], /缺少有效的 assumed/);
});

test('静态工作镜头仍须绑定结论，整机串场可以独立', () => {
  const product = project();
  product.chapters = [{at:1,mode:'work',editorial:true,from:0,to:0}];
  assert.match(checkWorkEvidence(product, strict).issues[0], /缺少有效的 fact 绑定/);
  product.chapters[0].mode = 'whole';
  assert.deepEqual(checkWorkEvidence(product, strict).issues, []);
});

test('误写原理模式与启用了原理但没有证据项均能发现', () => {
  const product = project();
  product.chapters[0].mode = 'Work';
  product.studies = [];
  const result = checkWorkEvidence(product, strict);
  assert.equal(result.checkedItems, 0);
  assert.match(result.issues[0], /mode 无效/);
  assert.match(result.issues[1], /开放了原理模式/);
  delete product.modes.work;
  product.chapters[0].mode = 'whole';
  assert.deepEqual(checkWorkEvidence(product, strict).issues, []);
});

test('未知和教学状态不能通过真实项目主动作检查', () => {
  for (const status of ['教学示意','细节未知']) {
    const product = project();
    product.facts[0].status = status;
    assert.match(checkWorkEvidence(product, strict).issues[0], new RegExp(status));
  }
});

test('历史项目与教学、双栏样例继续支持原验收命令', () => {
  const legacy = project();
  delete legacy.facts[0].assumed;
  assert.equal(checkWorkEvidence(legacy, {strict:true}), null);
  assert.equal(checkWorkEvidence(null, {strict:true}), null);
  const context = vm.createContext({window:{}});
  vm.runInContext(file('starter/product.js'), context);
  assert.equal(checkWorkEvidence(context.window.PRODUCT, {strict:true}), null);
  assert.match(checkWorkEvidence(null, strict).issues[0], /单产品 PRODUCT 数据/);
});

test('证据解析保留演示假设并拒绝空白项和分镜重复声明', () => {
  const context = vm.createContext({window:{},URL,location:{href:'https://example.invalid/project/index.html'}});
  vm.runInContext(file('shared/evidence.js'), context);
  const product = project();
  product.facts[0].assumed = ['铰点位置为演示设定'];
  const evidence = context.window.readStudioEvidence(product);
  assert.match(evidence.resolveChapter(product.chapters[0]).limit, /影响答案的演示假设.*铰点/);
  assert.throws(() => evidence.resolveChapter({...product.chapters[0],assumed:[]}), /同时含有/);
  product.facts[0].assumed = ['  '];
  assert.throws(() => context.window.readStudioEvidence(product), /核心假设说明数组/);
});

test('拆解与整机中已声明的驱动结论同样执行证据门禁',()=>{
  const value=project();
  value.facts[0].drive=true;
  value.facts[0].assumed=['自设传动连接'];
  value.chapters[0].mode='explode';
  value.studies[0].mode='whole';
  delete value.modes.work;
  const result=checkWorkEvidence(value,strict);
  assert.equal(result.checkedItems,2);
  assert.equal(result.issues.length,2);
  assert.ok(result.issues.every(issue=>issue.includes('自设传动连接')));
});

function deliveryFixture(t,{detach=false,missingFigure=false,unsafeDeclaration=false}={}) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'studio-delivery-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const directory=path.join(root,'project');
  fs.cpSync(path.join(__dirname,'../templates/starter'),directory,{recursive:true});
  fs.cpSync(path.join(__dirname,'../templates/shared'),directory,{recursive:true});
  const entry='夹具-三维图解.html', evidence='夹具-图解依据.html';
  for (const [from,to] of [['index.html',entry],['evidence.html',evidence]]) {
    fs.writeFileSync(path.join(directory,to),fs.readFileSync(path.join(directory,from),'utf8')
      .replace('href="evidence.html"','href="'+evidence+'"').replace('href="index.html"','href="'+entry+'"'));
    fs.unlinkSync(path.join(directory,from));
  }
  fs.writeFileSync(path.join(directory,'films.js'),'window.productFilms = Object.create(null);\n');
  fs.mkdirSync(path.join(directory,'figures'));
  if (!missingFigure) fs.writeFileSync(path.join(directory,'figures/fig7.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>');
  fs.writeFileSync(path.join(directory,'delivery.json'),JSON.stringify({
    schema:1,entry,evidence:[{goal:'看连接',file:entry,source:'图7',result:'核对双端'}]
  }));
  const productPath=path.join(directory,'product.js');
  const source=fs.readFileSync(productPath,'utf8');
  const delimiter=String.fromCharCode(96);
  const [before,data,after]=source.split(delimiter);
  const product=JSON.parse(data);
  product.sources=[{id:'pat',label:'样例专利',url:'https://example.com/patent'}];
  for (const fact of product.facts) Object.assign(fact,{status:'专利实施例',scope:'测试用实施例',assumed:[],
    refs:[{id:'pat',kind:'附图',where:'图7',view:'侧视'}]});
  for (const chapter of product.chapters.filter(chapter=>chapter.from!==chapter.to)) {
    chapter.geometryReview='合成夹具的运动区间供验收测试';
  }
  const step=product.chapters[1];
  step.drive=true;
  step.figure={src:'figures/fig7.svg',caption:'图7'};
  product.driveConnections=[{
    fact:step.fact,mode:'work',from:0,to:1,tolerance:.05,
    ends:[
      {driver:{object:'test-rod',point:[0,0,0]},joint:{object:'test-bracket',point:[0,0,0]}},
      {driver:{object:'test-rod',point:[0,10,0]},joint:{object:'test-flap',point:[0,0,0]}}
    ]
  }];
  const build=after.replace('    const clamp=x=>',[
    '    const rod=new T.Mesh(new T.BoxGeometry(1,10,1).translate(0,5,0),pinMat);',
    '    rod.name="test-rod";root.add(rod);',
    '    const bracket=new T.Object3D(), flap=new T.Object3D();',
    '    bracket.name="test-bracket";groups.fixed.add(bracket);',
    '    flap.name="test-flap";groups.moving.add(flap);flap.position.y=10;',
    '    const clamp=x=>'
  ].join('\n')).replace('      root.updateMatrixWorld(true);',
    '      if(mode==="work")rod.position.z='+ (detach?'Math.sin(Math.PI*progress)*59':'0')+';\n'+
    '      root.updateMatrixWorld(true);');
  fs.writeFileSync(productPath,before+delimiter+JSON.stringify(product)+
    (unsafeDeclaration?'$'+'{globalThis.process.exit(91)}':'')+delimiter+build);
  return {root,directory,entry};
}

function verifyFixture(fixture,name,flags,override={},nodeArgs=[]) {
  const output=path.join(fixture.root,name);
  const script=path.resolve(__dirname,'../scripts/verify_delivery.cjs');
  const result=spawnSync(process.execPath,[...nodeArgs,script,path.join(fixture.directory,fixture.entry),output,
    '--strict','--require-work-evidence',...flags],{encoding:'utf8',timeout:45000,
    env:{...process.env,...override}});
  assert.equal(result.error,undefined);
  const report=path.join(output,'delivery-stats.json');
  assert.ok(fs.existsSync(report),result.stderr);
  const stats=JSON.parse(fs.readFileSync(report,'utf8'));
  assert.equal(stats.schemaVersion,2);
  assert.deepEqual(JSON.parse(result.stdout),stats);
  return {code:result.status,stats,stderr:result.stderr};
}

test('反例一：无浏览器时静态严格拦截断链并保留分层结果',t=>{
  const fixture=deliveryFixture(t,{missingFigure:true});
  const result=verifyFixture(fixture,'missing',['--static-only','--web-only'],
    {PLAYWRIGHT_MODULE:path.join(fixture.root,'not-installed')});
  assert.equal(result.code,2);
  assert.equal(result.stats.staticReason,'explicit');
  assert.equal(result.stats.layers.references.status,'failed');
  assert.ok(result.stats.references.issues.some(issue=>issue.code==='missing-file' && issue.ref.includes('fig7')));
  assert.equal(result.stats.layers.geometry.status,'unverified');
});

test('静态区分两类环境降级和用户主动选择',t=>{
  const fixture=deliveryFixture(t);
  const launchFailure=path.join(fixture.root,'launch-failure.cjs');
  fs.writeFileSync(launchFailure,'module.exports.chromium={launch:async()=>{throw Error("browser startup failed")}};');
  for (const [reason,module] of [['missing-module',path.join(fixture.root,'missing')],
    ['browser-launch-failed',launchFailure],['explicit',launchFailure]]) {
    const result=verifyFixture(fixture,reason,['--web-only',...(reason==='explicit'?['--static-only']:[])],
      {PLAYWRIGHT_MODULE:module});
    assert.equal(result.code,0,result.stderr);
    assert.equal(result.stats.staticReason,reason);
    assert.equal(result.stats.layers.web.status,'unverified');
    assert.equal(result.stats.layers.evidence.status,'passed');
    assert.equal(result.stats.layers.geometry.note,'驱动连接未验证');
    assert.ok(result.stats.unverified.some(note=>note.includes('分发文件清单')));
  }
});

test('静态校验不会执行插值，且严格模式拒绝缺少可读证据',t=>{
  const fixture=deliveryFixture(t,{unsafeDeclaration:true});
  const result=verifyFixture(fixture,'unsafe',['--web-only','--static-only']);
  assert.equal(result.code,2);
  assert.equal(result.stats.declaration.status,'unreadable-unsupported');
  assert.equal(result.stats.layers.evidence.status,'failed');
});

test('静态深度与网页交付范围可独立组合，已有影片保留',t=>{
  const fixture=deliveryFixture(t);
  const partial=verifyFixture(fixture,'partial',['--static-only']);
  assert.equal(partial.code,3);
  assert.equal(partial.stats.deliveryStatus,'partial');
  const finalPartial=verifyFixture(fixture,'final-partial',['--static-only','--final']);
  assert.equal(finalPartial.code,3,finalPartial.stderr);
  assert.equal(finalPartial.stats.layers.film.reason,'missing-deliverable');
  assert.equal(finalPartial.stats.layers.geometry.status,'unverified');
  const broken=deliveryFixture(t,{missingFigure:true});
  const hardError=verifyFixture(broken,'invalid-final',['--static-only','--final']);
  assert.equal(hardError.code,2);
  assert.equal(hardError.stats.layers.film.reason,'missing-deliverable');
  assert.equal(hardError.stats.layers.references.status,'failed');
  fs.writeFileSync(path.join(fixture.directory,'夹具-工作原理.mp4'),'mock');
  fs.writeFileSync(path.join(fixture.directory,'films.js'),
    'window.productFilms = Object.create(null);\nwindow.productFilms["single"] = "夹具-工作原理.mp4";\n');
  const env={FFMPEG:path.join(fixture.root,'no-ffmpeg')};
  const invalid=verifyFixture(fixture,'invalid',['--web-only','--static-only'],env);
  assert.equal(invalid.code,2);
  assert.match(invalid.stderr,/仅网页交付仍含影片/);
  const retained=verifyFixture(fixture,'retained',['--static-only'],env);
  assert.equal(retained.code,0);
  assert.equal(retained.stats.layers.film.reason,'ffmpeg-unavailable');
  const finalRetained=verifyFixture(fixture,'final-retained',['--static-only','--final'],env);
  assert.equal(finalRetained.code,4,finalRetained.stderr);
  assert.deepEqual(finalRetained.stats.layers.film,{
    status:'unverified',reason:'ffmpeg-unavailable',note:'影片已保留，本次未解码'
  });
  assert.equal(finalRetained.stats.releaseStatus,'pending-review');
  assert.equal(fs.readFileSync(path.join(fixture.directory,'夹具-工作原理.mp4'),'utf8'),'mock');
});

test('驱动连接声明须覆盖工作镜头的实际运动区间',t=>{
  const fixture=deliveryFixture(t);
  const product=path.join(fixture.directory,'product.js');
  const delimiter=String.fromCharCode(96);
  const [before,data,after]=fs.readFileSync(product,'utf8').split(delimiter);
  const value=JSON.parse(data);
  value.chapters.at(-1).fact=value.driveConnections[0].fact;
  value.driveConnections[0].to=0;
  fs.writeFileSync(product,before+delimiter+JSON.stringify(value)+delimiter+after);
  const result=verifyFixture(fixture,'short-interval',['--web-only','--static-only']);
  assert.equal(result.code,2);
  assert.match(result.stderr,/未覆盖.*实际行程/);
});

test('静态复用越界路径和聊天专用配置链接拦截',t=>{
  const fixture=deliveryFixture(t);
  fs.appendFileSync(path.join(fixture.directory,fixture.entry),
    '\n<img src="%2e%2e/outside.png">\n<a href="https://open.zhihuiya.com/devportal/guides/mcp-installation">配置</a>');
  const result=verifyFixture(fixture,'blocked',['--web-only','--static-only']);
  assert.equal(result.code,2);
  const codes=result.stats.references.issues.map(issue=>issue.code);
  assert.ok(codes.includes('outside-package'));
  assert.ok(codes.includes('chat-only-promotion'));
});

const slowTests=process.env.STUDIO_SLOW_TESTS==='1';
function shellFixture(t) {
  const fixture=deliveryFixture(t);
  const productPath=path.join(fixture.directory,'product.js'), delimiter=String.fromCharCode(96);
  const [head,json,build]=fs.readFileSync(productPath,'utf8').split(delimiter);
  const value=JSON.parse(json);
  value.studio={shadowSize:512};
  value.shellLabels={solid:'外壳：完整',hidden:'外壳：隐藏（用于核对内部组件、轴套结构与装配关系）'};
  value.parts.forEach((part,index)=>{part.group=['结构','机构','结构'][index];});
  const study=value.studies[0];
  value.studies=[
    {...study,tier:'结构',view:[.6,.24,1.22,14,3],focus:'joint'},
    {...study,tier:'装配',mode:'work',at:.35,title:'检查装配动作',shellMode:'solid'},
    {...study,tier:'结构',title:'隐藏外壳复查',mode:'work',at:.5,shellMode:'hidden'}
  ];
  value.chapters[0]={...value.chapters[0],targetZ:9,focus:'shell',shellMode:'solid'};
  value.chapters[1]={...value.chapters[1],targetZ:15,focus:'joint',shellMode:'translucent'};
  const source=build.replace('    return {root,pose',`
    const shell=StudioStage.createShellController(T,groups.pin,{initialMode:'hidden'});
    const unbound=['无归属',[0,9,0]], wrong=['错归属',[0,9,0],'no-such-part'];
    const drift=['偏离外壳',[80,9,0],'pin'];
    const clearRod=rod.material.clone();clearRod.transparent=true;clearRod.opacity=0;
    const translucentRod=pinMat.clone();translucentRod.transparent=true;translucentRod.opacity=.44;
    const discardedRod=translucentRod.clone();discardedRod.opacity=.25;discardedRod.alphaTest=.5;
    const depthRod=rod.material.clone();depthRod.colorWrite=false;
    const wireRod=rod.material.clone();wireRod.wireframe=true;
    const glass=StudioStage.materialPreset(T,'glass');
    const rodGeometry=rod.geometry, degenerateRod=rodGeometry.clone().setIndex([0,0,0]);
    const pinHead=groups.pin.getObjectByName('pin-head'), pinHeadMaterial=pinHead.material;
    const customSection=StudioParts.createSectionPlane(T,{normal:[1,0,0]});
    window.fixturePinGroup=groups.pin;
    return {root,...shell,setFocus(id){window.fixtureFocus=id;
      if(id==='throw-focus' || window.fixtureFailFilmFocus && id==='shell')throw Error('focus hook');},
    setShellMode(id){shell.setShellMode(id);if(window.fixtureCustomShell)groups.pin.visible=id!=='hidden';
      if(window.fixtureFailShell && id==='solid')throw Error('shell hook');},
    setSection(on){customSection.setEnabled(on).applyTo(root);if(window.fixtureFailSection && on)throw Error('section hook');},
    filmView(frame,t){return window.fixtureIndependentPlate && frame.chapter.figure ? {...frame,chapter:{
      ...frame.chapter,figure:{...frame.chapter.figure,src:frame.chapter.figure.src+'?case='+t}}} : frame;},pose`)
    .replace('      root.updateMatrixWorld(true);',`
      shell.setShellOpacityScale(mode==='explode' && progress>.7 ? 0 : 1);
      groups.pin.visible=!(window.fixtureHideShell && mode==='whole');
      groups.moving.visible=!(window.fixtureHideJoint && mode==='work' && Math.abs(progress-.37)<1e-10);
      rod.material=window.fixtureZeroDriver ? clearRod : window.fixtureNoGroup ? [clearRod,pinMat] :
        window.fixtureDepthDriver ? depthRod : window.fixtureWireDriver ? wireRod :
        window.fixtureDiscardedDriver ? discardedRod : window.fixtureTranslucentDriver ? translucentRod :
        window.fixtureGlassDriver ? glass : pinMat;
      rod.geometry=window.fixtureDegenerateRod ? degenerateRod : rodGeometry;
      rod.geometry.setDrawRange(window.fixtureBadRange?9999:0,
        window.fixtureNoGroup?6:window.fixtureFirstTriangleDriver?3:Infinity);
      pinHead.geometry.setDrawRange(0,window.fixtureFirstTriangleShell && mode==='whole'?3:Infinity);
      pinHead.material=window.fixtureGlassShell?glass:pinHeadMaterial;
      rod.geometry.getIndex().setX(0,window.fixtureBadIndex?9999:0);
      if(window.fixtureFailPose && mode==='explode' && progress===.61)throw Error('pose hook');
      if(window.fixtureFailFilmPose && mode==='whole')throw Error('pose hook');
      root.updateMatrixWorld(true);`)
    .replace('return {pins:[markers[mode]()]};',`return {pins:[markers[mode==='whole'?'explode':mode](),
      ...(window.fixtureBadPins?[unbound,wrong,drift]:[])]};`);
  fs.writeFileSync(productPath,[head,JSON.stringify(value),source].join(delimiter));
  return {...fixture,productPath,value,source,head,delimiter};
}

test('三态外壳、分层观察、异步导片和防漏测共享同一视图契约',async t=>{
  if (!slowTests) return t.skip('需要 STUDIO_SLOW_TESTS=1 和真实浏览器');
  const fixture=shellFixture(t);
  const {browser,detail}=await launchBrowser();
  assert.ok(browser,detail);
  try {
    const page=await browser.newPage({offline:true,viewport:{width:390,height:844}});
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.goto(pathToFileURL(path.join(fixture.directory,fixture.entry)).href);
    await page.waitForFunction(()=>window.productStudio?.inspect||window.productStudioError);
    const state=()=>page.evaluate(()=>productStudio.captureState());
    const shell=page.locator('#studioShell');
    assert.equal(await shell.isVisible(),true);
    assert.equal((await state()).shellMode,'hidden');
    const mode=name=>page.locator('[data-mode="'+name+'"]').click();
    await shell.click();await shell.click();
    assert.equal(await shell.innerText(),'外壳：完整');
    await mode('work');
    assert.equal((await state()).shellMode,'translucent');
    await shell.click();await shell.click();
    assert.equal((await state()).shellMode,'hidden');
    await mode('work');
    assert.equal((await state()).preWorkShellMode,'solid');
    await mode('explode');
    assert.equal((await state()).shellMode,'solid');
    assert.equal((await state()).shellOpacityScale,1);
    const study=page.locator('#study .studyNav button');
    await study.nth(0).click();
    assert.deepEqual([(await state()).targetZ,(await state()).focus],[3,'joint']);
    assert.equal(await page.locator('#parts button.part[aria-pressed="true"]').getAttribute('data-id'),'pin');
    assert.deepEqual(await page.locator('.studyTierLabel').allTextContents(),['结构','装配','结构']);
    assert.deepEqual(await page.locator('.partTierLabel').allTextContents(),['结构','机构','结构']);
    const overlaps=()=>page.evaluate(()=>{
      const box=id=>document.getElementById(id).getBoundingClientRect();
      const overlaps=(a,b)=>a.left<b.right && a.right>b.left && a.top<b.bottom && a.bottom>b.top;
      return ['studioShell','studioSection'].some(id=>overlaps(box(id),box('evidenceLink')) ||
        overlaps(box(id),document.querySelector('.readStudy').getBoundingClientRect()));
    });
    assert.equal(await overlaps(),false);
    await study.nth(2).click();
    assert.equal((await state()).shellMode,'hidden');
    await page.setViewportSize({width:667,height:430});
    assert.equal(await overlaps(),false);
    const narrow=await page.evaluate(()=>{
      const panel=document.querySelector('.viewport').getBoundingClientRect();
      const tools=document.querySelector('.viewtools').getBoundingClientRect();
      return tools.left>=panel.left && tools.right<=panel.right && document.getElementById('studioShell').scrollWidth>
        document.getElementById('studioShell').clientWidth;
    });
    assert.equal(narrow,true);
    const transitions=await page.evaluate(()=>{
      const api=productStudio;
      api.inspect({mode:'whole',shellMode:'solid'});
      const work=api.inspect({mode:'work'});
      api.sampleAudit({mode:'whole',progress:0});
      const remembered=api.captureState().preWorkShellMode;
      api.inspect({shellMode:'hidden',isolate:['moving'],hide:['fixed'],clean:true});
      const whole=api.inspect({mode:'whole'});
      const explicit=api.inspect({mode:'work',shellMode:'hidden'});
      const restored=api.inspect({mode:'explode'}).shellMode;
      window.fixtureCustomShell=true;
      api.inspect({mode:'whole',shellMode:'hidden'});
      const reapplied=window.fixturePinGroup.visible;
      window.fixtureCustomShell=false;
      return {work:work.shellMode,remembered,whole:whole.shellMode,explicit:explicit.shellMode,restored,reapplied,
        isolate:whole.isolate,hide:whole.hide,clean:whole.clean};
    });
    assert.deepEqual(transitions,{work:'translucent',remembered:'solid',whole:'solid',explicit:'hidden',
      restored:'solid',reapplied:false,isolate:[],hide:[],clean:false});
    const rollbacks=await page.evaluate(()=>{
      const api=productStudio;
      function tryAction(action){
        const before=api.captureState();
        try{action();}
        catch(error){return {message:error.message,before,after:api.captureState()};}
        return {message:null};
      }
      const tryInspect=opts=>tryAction(()=>api.inspect(opts));
      api.inspect({mode:'whole',shellMode:'solid'});
      api.inspect({mode:'work',targetZ:17,focus:'saved',section:false});
      const invalid=tryInspect({mode:'whole',shellMode:'bad'});
      const invalidFields=Object.entries({progress:NaN,shellOpacityScale:-1,focus:7,section:'on',
        targetY:NaN,targetZ:Infinity,yaw:Infinity,pitch:NaN,zoom:0}).map(([key,value])=>
        tryInspect({mode:'whole',[key]:value}));
      window.fixtureFailShell=true;
      const shell=tryInspect({mode:'whole',targetZ:80});
      const modeButton=tryAction(()=>document.querySelector('[data-mode="whole"]').onclick());
      const shellButton=tryAction(()=>document.getElementById('studioShell').onclick());
      const studyButton=document.querySelectorAll('#study .studyNav button')[1];
      const observation=tryAction(()=>studyButton.onclick());
      const pressedAfterFailure=studyButton.getAttribute('aria-pressed');
      window.fixtureFailShell=false;
      window.fixtureFailSection=true;
      const section=tryInspect({section:true,targetZ:71});
      window.fixtureFailSection=false;
      const focus=tryInspect({mode:'explode',focus:'throw-focus'});
      window.fixtureFailPose=true;
      const pose=tryInspect({mode:'explode',progress:.61});
      window.fixtureFailPose=false;
      const restoration=api.inspect({mode:'whole'}).shellMode;
      return {invalid,invalidFields,shell,section,focus,pose,modeButton,shellButton,observation,pressedAfterFailure,restoration};
    });
    assert.match(rollbacks.invalid.message,/外壳状态/);
    for(const hook of ['shell','section','focus','pose'])assert.match(rollbacks[hook].message,new RegExp(hook+' hook'));
    for(const hook of ['invalid','shell','section','focus','pose'])assert.deepEqual(rollbacks[hook].after,rollbacks[hook].before);
    for(const control of ['modeButton','shellButton','observation']){
      assert.match(rollbacks[control].message,/shell hook/);
      assert.deepEqual(rollbacks[control].after,rollbacks[control].before);
      assert.equal(rollbacks[control].after.preWorkShellMode,'solid');
    }
    assert.equal(rollbacks.pressedAfterFailure,'false');
    for(const rejected of rollbacks.invalidFields){
      assert.ok(rejected.message);
      assert.deepEqual(rejected.after,rejected.before);
    }
    assert.equal(rollbacks.restoration,'solid');
    const filmFailures=await page.evaluate(async()=>{
      const api=productStudio;
      api.inspect({mode:'work',shellMode:'translucent',focus:'saved',section:false,targetZ:27});
      const before=api.captureState();
      const title=document.getElementById('filmTitle');
      const beforeTitle=title.textContent;
      const failures=[];
      for(const [flag,at] of [['fixtureFailShell',0],['fixtureFailFilmFocus',0],
        ['fixtureFailSection',3.2],['fixtureFailFilmPose',0]]){
        window[flag]=true;
        try{await api.renderAt(at);failures.push({message:null});}
        catch(error){failures.push({message:error.message,after:api.captureState(),title:title.textContent});}
        finally{window[flag]=false;}
      }
      const play=document.getElementById('play');
      play.onclick();
      window.fixtureFailFilmPose=true;
      let playbackError;
      try{await api.renderAt(0);}catch(error){playbackError=error.message;}
      finally{window.fixtureFailFilmPose=false;}
      const resumed=play.textContent==='暂停';
      if(resumed)play.onclick();
      return {before,beforeTitle,failures,playbackError,resumed};
    });
    filmFailures.failures.forEach((failure,index)=>{
      assert.match(failure.message,new RegExp(['shell','focus','section','pose'][index]+' hook'));
      assert.deepEqual(failure.after,filmFailures.before);
      assert.equal(failure.title,filmFailures.beforeTitle);
    });
    assert.match(filmFailures.playbackError,/pose hook/);
    assert.equal(filmFailures.resumed,true);
    const overlappingPlayback=await page.evaluate(async()=>{
      const api=productStudio;
      const play=document.getElementById('play');
      const decode=Image.prototype.decode;
      let release;
      window.fixtureIndependentPlate=true;
      Image.prototype.decode=function(){
        return new Promise((resolve,reject)=>{release=()=>decode.call(this).then(resolve,reject);});
      };
      play.onclick();
      const wasPlaying=play.textContent==='暂停';
      const pending=api.renderAt(3.47);
      const suspended=play.textContent==='播放';
      try{
        if(!release)throw Error('预期首个导片请求等待附图解码');
        window.fixtureFailFilmPose=true;
        const failure=await api.renderAt(0).then(()=>null,error=>error.message);
        const resumed=play.textContent==='暂停';
        release();
        const superseded=await pending===undefined;
        return {wasPlaying,suspended,failure,resumed,superseded,stillPlaying:play.textContent==='暂停'};
      }finally{
        window.fixtureIndependentPlate=false;
        window.fixtureFailFilmPose=false;
        Image.prototype.decode=decode;
        if(play.textContent==='暂停')play.onclick();
      }
    });
    assert.deepEqual(overlappingPlayback,{wasPlaying:true,suspended:true,failure:'pose hook',
      resumed:true,superseded:true,stillPlaying:true});
    const sampled=await page.evaluate(drive=>{
      const api=productStudio;
      window.fixtureBadPins=true;
      const hidden=api.inspect({mode:'whole',shellMode:'hidden',audit:true});
      window.fixtureBadPins=false;
      api.inspect({mode:'explode',progress:.9,yaw:.4,pitch:.3,zoom:2,targetY:5,targetZ:12,
        section:true,clean:true,isolate:['pin'],hide:['moving'],focus:'anchor',shellMode:'translucent'});
      const before=api.captureState();
      const solid=api.sampleAudit({mode:'explode',progress:.92});
      const driveResult=api.inspectDriveConnection(drive);
      function trySample(run){
        try{run();return null;}catch(error){return error.message;}
      }
      window.fixtureHideShell=true;
      const noShell=trySample(()=>api.sampleAudit({mode:'whole',progress:0}));
      window.fixtureHideShell=false;
      window.fixtureFirstTriangleShell=true;
      const partialShell=trySample(()=>api.sampleAudit({mode:'whole',progress:0}));
      window.fixtureFirstTriangleShell=false;
      window.fixtureGlassShell=window.fixtureCustomShell=true;
      const glassShell=trySample(()=>api.sampleAudit({mode:'whole',progress:0}));
      window.fixtureGlassShell=window.fixtureCustomShell=false;
      window.fixtureZeroDriver=true;
      const noDrive=trySample(()=>api.inspectDriveConnection(drive));
      const noAssembly=trySample(()=>api.inspectAssemblyRelation({
        type:'end-face-contact',objects:['test-rod','pin-head'],mode:'work',from:0,to:0,axis:'y',direction:1,tolerance:.1
      }));
      window.fixtureZeroDriver=false;
      const blanket=trySample(()=>api.sampleAudit({mode:'whole',progress:0},{allowedContacts:[['pin','moving']]}));
      const invalid={};
      for(const flag of ['fixtureBadRange','fixtureNoGroup','fixtureBadIndex','fixtureDegenerateRod',
        'fixtureDepthDriver','fixtureWireDriver','fixtureDiscardedDriver','fixtureTranslucentDriver',
        'fixtureFirstTriangleDriver','fixtureGlassDriver','fixtureHideJoint']){
        window[flag]=true;
        invalid[flag]=trySample(()=>api.inspectDriveConnection(drive));
        window[flag]=false;
      }
      return {hidden,sample:{shell:solid.shellMode,opacity:solid.shellOpacityScale,visible:solid.parts.pin},
        before,after:api.captureState(),driveResult,noShell,partialShell,glassShell,noDrive,noAssembly,blanket,invalid,focus:window.fixtureFocus};
    },fixture.value.driveConnections[0]);
    assert.deepEqual(sampled.hidden.pins.map(pin=>pin[0]),['无归属','错归属','偏离外壳']);
    assert.ok(sampled.hidden.audit.geometryIssues.some(issue=>issue.type==='pinUnbound'));
    assert.ok(sampled.hidden.audit.geometryIssues.some(issue=>issue.type==='pinDrift'));
    assert.equal(sampled.before.shellOpacityScale,0);
    assert.deepEqual(sampled.sample,{shell:'solid',opacity:1,visible:true});
    assert.equal(sampled.driveResult.sampleCount,101);
    assert.match(sampled.noShell,/外壳部件/);
    assert.match(sampled.partialShell,/外壳部件未以实体网格参与采样.*pin/);
    assert.match(sampled.glassShell,/外壳部件未以实体网格参与采样.*pin/);
    assert.match(sampled.noDrive,/驱动件不可见或不透明网格缺失/);
    assert.match(sampled.noAssembly,/装配目标未以不透明网格/);
    assert.match(sampled.blanket,/须限定最大重叠深度/);
    for(const flag of ['fixtureBadRange','fixtureNoGroup','fixtureBadIndex','fixtureDegenerateRod',
      'fixtureDepthDriver','fixtureWireDriver','fixtureDiscardedDriver','fixtureTranslucentDriver',
      'fixtureFirstTriangleDriver','fixtureGlassDriver'])
      assert.match(sampled.invalid[flag],/驱动件不可见或不透明网格缺失/);
    assert.match(sampled.invalid.fixtureHideJoint,/铰点或所属对象不可见.*test-flap/);
    assert.deepEqual(sampled.before,sampled.after);
    assert.equal(sampled.focus,'anchor');
    const filmed=await page.evaluate(async()=>{
      const api=productStudio;
      const decode=Image.prototype.decode;
      async function race(at,change){
        let release;
        Image.prototype.decode=function(){
          return new Promise((resolve,reject)=>{release=()=>decode.call(this).then(resolve,reject);});
        };
        const pending=api.renderAt(at);
        if(!release)throw Error('预期新的附图解码请求');
        change();
        release();
        try{return await pending;}finally{Image.prototype.decode=decode;}
      }
      window.fixtureIndependentPlate=true;
      const overriddenByInspect=await race(3.5,()=>api.inspect({mode:'whole',shellMode:'solid',targetZ:23}));
      const afterInspect=api.captureState().targetZ;
      const overriddenByButton=await race(3.6,()=>document.getElementById('studioShell').click());
      const afterButton=api.captureState().shellMode;
      const restore={...api.captureState(),targetZ:24,shellMode:'translucent'};
      const overriddenByRestore=await race(3.7,()=>api.restoreState(restore));
      const outdated=[overriddenByInspect,overriddenByButton,overriddenByRestore];
      window.fixtureIndependentPlate=false;
      const restored=api.captureState();
      const pending=api.renderAt(3.5);
      await api.renderAt(.5);
      await pending;
      const latest=api.captureState();
      await api.renderAt(3.5);
      return {latest,plate:api.captureState(),outdated,afterInspect,afterButton,restored};
    });
    assert.deepEqual(filmed.outdated,[undefined,undefined,undefined]);
    assert.equal(filmed.afterInspect,23);
    assert.equal(filmed.afterButton,'hidden');
    assert.deepEqual([filmed.restored.targetZ,filmed.restored.shellMode],[24,'translucent']);
    assert.deepEqual([filmed.latest.shellMode,filmed.latest.shellOpacityScale,filmed.latest.targetZ,filmed.latest.focus],
      ['solid',1,9,'shell']);
    assert.deepEqual([filmed.plate.shellMode,filmed.plate.shellOpacityScale,filmed.plate.focus],['translucent',1,'joint']);
    assert.ok(filmed.plate.targetZ>9 && filmed.plate.targetZ<=15);
    assert.deepEqual(errors,[]);
  } finally {await browser.close();}
  const result=verifyFixture(fixture,'tiered',['--web-only']);
  assert.equal(result.code,0,result.stderr);
  assert.equal(result.stats.observations,3);
  assert.equal(result.stats.layers.evidence.status,'passed');
  assert.equal(result.stats.layers.geometry.status,'passed');
  const snapshot=spawnSync(process.execPath,[path.resolve(__dirname,'../scripts/snapshot.cjs'),
    path.join(fixture.directory,fixture.entry),path.join(fixture.root,'shell.png'),
    '--shell-mode','hidden','--target-z','12','--focus','joint','--audit'],
  {encoding:'utf8',timeout:45000});
  assert.ifError(snapshot.error);
  assert.equal(snapshot.status,0,snapshot.stderr);
  const [image]=JSON.parse(snapshot.stdout).shots;
  assert.deepEqual([image.state.targetZ,image.state.focus,image.audit.auditScope,image.audit.restrictedBy.hiddenShell],
    [12,'joint','view-subset',true]);
});

test('严格验收拦截默认隐藏外壳的穿模和交互产生的配置变化',t=>{
  if (!slowTests) return t.skip('需要 STUDIO_SLOW_TESTS=1 和真实浏览器');
  const fixture=shellFixture(t);
  const {head,value,source,delimiter,productPath}=fixture;
  fs.writeFileSync(productPath,[head,JSON.stringify(value),source.replace(
    '    const shell=StudioStage',`    groups.pin.add(new T.Mesh(new T.BoxGeometry(22,12,24),pinMat));
    const shell=StudioStage`)
    .replace('setFocus(id){window.fixtureFocus=id;',
      'setFocus(id){if(id==="joint")window.PRODUCT.shellLabels.solid="被写入";window.fixtureFocus=id;')].join(delimiter));
  const result=verifyFixture(fixture,'defects',['--strict','--web-only']);
  assert.equal(result.code,2,result.stderr);
  assert.equal(result.stats.layers.web.status,'passed',result.stderr);
  assert.ok(result.stats.geometryAudit.issues.some(issue=>issue.type==='intersection' && issue.parts.includes('pin')));
  assert.match(result.stats.layers.evidence.issues.join('\n'),/执行观察点与采样后/);
});

test('复用标注数组在回滚前保存，最终验收仍能定位原理中点缺失归属',t=>{
  if (!slowTests) return t.skip('需要 STUDIO_SLOW_TESTS=1 和真实浏览器');
  const fixture=shellFixture(t);
  fs.appendFileSync(fixture.productPath,`
    {
      const build=PRODUCT.build;
      PRODUCT.build=function(T){
        const result=build.call(this,T), reusable=[['',[0,0,0],null,{}]];
        return {...result,pose(mode,progress,camera){
          const [[label,point,id,options]]=result.pose(mode,progress,camera).pins;
          const pin=reusable[0];
          pin[0]=label;
          for(let axis=0;axis<3;axis++)pin[1][axis]=point[axis];
          pin[2]=mode==='work' && progress===.5 ? undefined : id;
          pin[3].mesh=options?.mesh;
          return {pins:reusable};
        }};
      };
    }
  `);
  const ordinary=verifyFixture(fixture,'pin-warning',['--web-only']);
  assert.equal(ordinary.code,0,ordinary.stderr);
  assert.equal(ordinary.stats.layers.geometry.status,'passed');
  assert.deepEqual(ordinary.stats.pinIssues.map(({type,mode,progress,severity})=>[type,mode,progress,severity]),
    [['pinUnbound','work',.5,'warning']]);
  const final=verifyFixture(fixture,'pin-final',['--final','--web-only']);
  assert.equal(final.code,2,final.stderr);
  assert.equal(final.stats.layers.geometry.status,'failed');
  assert.deepEqual(final.stats.pinIssues.map(({type,mode,progress,severity})=>[type,mode,progress,severity]),
    [['pinUnbound','work',.5,'error']]);
  assert.ok(final.stats.geometryAudit.issues.some(issue=>issue.type==='pinUnbound' && issue.progress===.5));
});

test('浏览器驱动接口返回缺测结构时几何层失败',t=>{
  if (!slowTests) return t.skip('需要 STUDIO_SLOW_TESTS=1 和真实浏览器');
  const fixture=deliveryFixture(t);
  fs.appendFileSync(path.join(fixture.directory,'viewer.js'),'\nproductStudio.inspectDriveConnection=()=>({worst:{}});\n');
  const result=verifyFixture(fixture,'drive-missing',['--web-only']);
  assert.equal(result.code,2,result.stderr);
  assert.equal(result.stats.layers.web.status,'passed');
  assert.equal(result.stats.layers.geometry.status,'failed');
  assert.match(result.stats.layers.geometry.issues[0],/驱动测量缺少/);
});

test('真实装配只接受完整实体，索引和非索引的局部端面均拒测',async t=>{
  if (!slowTests) return t.skip('需要 STUDIO_SLOW_TESTS=1 和真实浏览器');
  const fixture=deliveryFixture(t);
  const source=path.join(fixture.directory,'product.js');
  fs.appendFileSync(source,`
    PRODUCT.build=function(T){
      const root=new T.Group(), material=new T.MeshStandardMaterial();
      const indexed=new T.BoxGeometry(1,1,1);
      const variants={indexed,unindexed:indexed.toNonIndexed(),bridge:new T.BoxGeometry(1,1,2),
        degenerate:new T.BoxGeometry(1,1,1).setIndex([0,0,0])};
      const driver=new T.Mesh(new T.BoxGeometry(1,1,1),material);
      const target=new T.Mesh(indexed,material);
      const sourceFull=driver.geometry;
      const sourceFace=sourceFull.clone().setIndex([4,6,5,6,7,5]);
      const hanging=sourceFull.clone(), positions=hanging.getAttribute('position');
      hanging.setAttribute('position',new T.Float32BufferAttribute([...positions.array,3,0,0],3));
      hanging.setIndex([...hanging.getIndex().array,24,24,24]);
      const upper=sourceFull.clone().translate(0,2,0);
      const lower=sourceFull.clone().translate(0,-2,0);
      const bridge=new T.BufferGeometry();
      bridge.setAttribute('position',new T.Float32BufferAttribute([
        ...lower.getAttribute('position').array,...upper.getAttribute('position').array
      ],3));
      bridge.setIndex([...lower.index.array,...upper.index.array.map(i=>i+24),0,24,0]);
      const ring=profile=>new T.LatheGeometry(profile.map(p=>new T.Vector2(...p)),64);
      const shaft=new T.Mesh(ring([[0,0],[2,0],[2,4],[2,8],[0,8]]),material);
      const socket=new T.Mesh(ring([[2.3,4],[4,4],[4,10],[2.3,10],[2.3,4]]),material);
      shaft.name='standard-shaft';socket.name='standard-socket';
      shaft.rotation.z=socket.rotation.z=-Math.PI/2;
      const depth=material.clone();depth.colorWrite=false;
      const wire=material.clone();wire.wireframe=true;
      const translucent=material.clone();translucent.transparent=true;translucent.opacity=.44;
      const discarded=translucent.clone();discarded.opacity=.25;discarded.alphaTest=.5;
      const glass=StudioStage.materialPreset(T,'glass');
      driver.name='cube-a';driver.userData.part='fixed';
      target.name='cube-b';target.userData.part='moving';target.position.x=1;
      const group=new T.Group();group.userData.part='pin';
      group.position.set(30,5,10);group.rotation.y=.6;group.scale.set(2,1,1.5);
      const rib=new T.Mesh(new T.BoxGeometry(4,1,1),material);rib.position.x=3;group.add(rib);
      root.add(driver,target,group,shaft,socket);
      const result={root,shaft,pose(mode,progress){
        driver.geometry=window.fixtureVertexCase==='unused'?sourceFace:
          window.fixtureVertexCase==='hanging'?hanging:window.fixtureVertexCase==='bridge'?bridge:sourceFull;
        target.geometry=window.fixtureVertexCase==='bridge'?variants.bridge:variants[window.fixtureGeometry]??indexed;
        target.material=({depth,wire,translucent,discarded,glass})[window.fixtureMaterial]??material;
        target.geometry.setDrawRange(0,window.fixtureDrawCount??Infinity);
        rib.geometry.setDrawRange(0,window.fixtureRibPartial?6:Infinity);
        socket.position.x=mode==='explode'?10*progress:0;
        return {pins:[]};
      }};
      window.fixtureAssembly=result;
      return result;
    };
  `);
  const {browser,detail}=await launchBrowser();
  assert.ok(browser,detail);
  try{
    const page=await browser.newPage({offline:true});
    await page.goto(pathToFileURL(path.join(fixture.directory,fixture.entry)).href);
    const spec={id:'contact',type:'end-face-contact',axis:'x',direction:1,
      objects:['cube-a','cube-b'],mode:'work',from:0,to:0,tolerance:.02};
    const set=(geometry,count)=>page.evaluate(({geometry,count})=>{
      window.fixtureGeometry=geometry;
      window.fixtureDrawCount=count;
    },{geometry,count});
    for(const geometry of ['indexed','unindexed']){
      await set(geometry,null);
      const good=await checkAssembly(page,[spec]);
      assert.deepEqual(good.issues,[]);
      assert.deepEqual(good.samples[0].last,{ok:true,projectedContact:true,gap:0});
      await set(geometry,6);
      const partial=await checkAssembly(page,[spec]);
      assert.deepEqual(partial.samples,[]);
      assert.match(partial.issues[0],/装配目标未以不透明网格参与采样.*cube-b/);
    }
    await set('degenerate',null);
    const invalid=await checkAssembly(page,[spec]);
    assert.deepEqual(invalid.samples,[]);
    assert.match(invalid.issues[0],/装配目标未以不透明网格参与采样.*cube-b/);
    await set('indexed',null);
    for(const variant of ['unused','hanging']){
      await page.evaluate(variant=>{window.fixtureVertexCase=variant;},variant);
      if(variant==='unused'){
        const oldResult=await page.evaluate(spec=>{
          const {root,pose}=window.fixtureAssembly;
          return StudioAssembly.measure(THREE,root,pose,spec);
        },spec);
        assert.deepEqual(oldResult.last,{ok:true,projectedContact:true,gap:0});
      }
      const rejected=await checkAssembly(page,[spec]);
      assert.deepEqual(rejected.samples,[]);
      assert.match(rejected.issues[0],/装配目标未以不透明网格参与采样.*cube-a/);
    }
    await page.evaluate(()=>{window.fixtureVertexCase=null;});
    for(const material of ['depth','wire','discarded','translucent','glass']){
      await page.evaluate(material=>{window.fixtureMaterial=material;},material);
      const denied=await checkAssembly(page,[spec]);
      assert.match(denied.issues[0],/装配目标未以不透明网格参与采样.*cube-b/);
    }
    await page.evaluate(()=>{window.fixtureMaterial=null;window.fixtureVertexCase='bridge';});
    const bridge=await page.evaluate(spec=>{
      const {root,pose}=window.fixtureAssembly;
      return StudioAssembly.measure(THREE,root,pose,spec);
    },spec);
    assert.deepEqual(bridge.last,{ok:true,projectedContact:true,gap:0});
    const noBridge=await checkAssembly(page,[spec]);
    assert.equal(noBridge.samples[0].last.projectedContact,false);
    assert.match(noBridge.issues[0],/端面投影未接触/);
    const latheDetails=await page.evaluate(()=>{
      window.fixtureVertexCase=null;
      const shaft=window.fixtureAssembly.shaft.geometry;
      const measured=StudioAssembly.measure;
      const totals=window.fixtureAllocations={geometry:0,disposed:0,material:0,materialDisposed:0};
      const materials=new Set();
      StudioAssembly.measure=(T,root,pose,spec)=>measured(T,root,(mode,at)=>{
        pose(mode,at);
        root.traverse(mesh=>{
          if(!mesh.isMesh)return;
          totals.geometry++;
          mesh.geometry.addEventListener('dispose',()=>totals.disposed++);
          if(!materials.has(mesh.material)){
            materials.add(mesh.material);
            totals.material++;
            mesh.material.addEventListener('dispose',()=>totals.materialDisposed++);
          }
        });
      },spec);
      return {first:[...shaft.index.array.slice(0,3)],useOfZero:shaft.index.array.filter(i=>i===0).length};
    });
    assert.deepEqual(latheDetails,{first:[0,5,1],useOfZero:1});
    const axial={...spec,id:'lathe-exit',type:'axial-exit',objects:['standard-shaft','standard-socket'],
      mode:'explode',to:1};
    const exit=await checkAssembly(page,[axial]);
    assert.deepEqual(exit.issues,[]);
    assert.equal(exit.samples[0].sampleCount,101);
    assert.equal(exit.samples[0].last.ok,true);
    assert.ok(exit.samples[0].last.remaining<0);
    assert.ok(exit.samples[0].minClearance>.25);
    assert.deepEqual(await page.evaluate(()=>window.fixtureAllocations),{geometry:202,disposed:202,material:1,materialDisposed:1});
    const radial={id:'rib',type:'radial-ribs',mode:'whole',from:0,to:0,part:'pin',
      centers:[[0,0]],minRibsPerCenter:1,angleTolerance:5};
    assert.deepEqual((await checkAssembly(page,[radial])).issues,[]);
    const direct={...radial,objects:[]};
    assert.deepEqual((await checkAssembly(page,[direct])).issues,[]);
    await page.evaluate(()=>{window.fixtureRibPartial=true;});
    for(const rule of [radial,direct]){
      const partialRib=await checkAssembly(page,[rule]);
      assert.match(partialRib.issues[0],/装配目标未以不透明网格参与采样.*pin/);
    }
    await page.evaluate(()=>{
      const measure=productStudio.inspectAssemblyRelation;
      productStudio.inspectAssemblyRelation=spec=>({...measure(spec),worstGap:1});
    });
    const contradicted=await checkAssembly(page,[spec]);
    assert.deepEqual(contradicted.samples,[]);
    assert.match(contradicted.issues[0],/装配测量缺少/);
  }finally{await browser.close();}
});

test('外壳缺少倍率 setter 时拒绝虚报零倍率',async t=>{
  if (!slowTests) return t.skip('需要 STUDIO_SLOW_TESTS=1 和真实浏览器');
  const fixture=shellFixture(t);
  fs.appendFileSync(fixture.productPath,`
    const buildWithoutScale=PRODUCT.build;
    PRODUCT.build=function(T){
      const {setShellOpacityScale,...model}=buildWithoutScale.call(this,T);
      return {...model,getShellOpacityScale(){return window.fixtureClaimZero?0:1;}};
    };
  `);
  const {browser,detail}=await launchBrowser();
  assert.ok(browser,detail);
  try{
    const page=await browser.newPage({offline:true});
    await page.goto(pathToFileURL(path.join(fixture.directory,fixture.entry)).href);
    await page.waitForFunction(()=>window.productStudio?.inspect);
    const result=await page.evaluate(()=>{
      const api=productStudio;
      const reject=fn=>{try{fn();return null;}catch(error){return error.message;}};
      const before=api.captureState();
      const inspect=reject(()=>api.inspect({shellOpacityScale:0}));
      const restore=reject(()=>api.restoreState({...before,shellOpacityScale:0}));
      const after=api.captureState();
      window.fixtureClaimZero=true;
      const sample=reject(()=>api.sampleAudit({mode:'whole',progress:0}));
      window.fixtureClaimZero=false;
      return {before,after,inspect,restore,sample};
    });
    assert.deepEqual(result.after,result.before);
    assert.match(result.inspect,/shellOpacityScale/);
    assert.match(result.restore,/shellOpacityScale/);
    assert.match(result.sample,/透明倍率控制/);
  }finally{await browser.close();}
});

test('旧页面只有 renderAt 接口时仍能给出兼容诊断',t=>{
  if (!slowTests) return t.skip('需要 STUDIO_SLOW_TESTS=1 和真实浏览器');
  const fixture=deliveryFixture(t);
  const productPath=path.join(fixture.directory,'product.js');
  const delimiter=String.fromCharCode(96);
  const [head,json,build]=fs.readFileSync(productPath,'utf8').split(delimiter);
  const value=JSON.parse(json);
  delete value.studio;
  delete value.driveConnections;
  delete value.chapters[1].drive;
  fs.writeFileSync(productPath,[head,JSON.stringify(value),build].join(delimiter));
  const viewer=path.join(fixture.directory,'viewer.js');
  fs.appendFileSync(viewer,'\nwindow.productStudio={duration:productStudio.duration,renderAt:productStudio.renderAt};\n');
  const result=verifyFixture(fixture,'legacy-render-only',['--web-only']);
  assert.equal(result.code,0,result.stderr);
  assert.equal(result.stats.layers.web.reason,'legacy-no-inspect');
  assert.equal(result.stats.layers.geometry.status,'unverified');
  const snapshot=spawnSync(process.execPath,[path.resolve(__dirname,'../scripts/snapshot.cjs'),
    path.join(fixture.directory,fixture.entry),path.join(fixture.root,'legacy.png')],
  {encoding:'utf8',timeout:45000});
  assert.ifError(snapshot.error);
  assert.equal(snapshot.status,1,snapshot.stderr);
  assert.match(snapshot.stderr,/does not expose window.productStudio.inspect/);
});

test('反例二：静态证据合格，浏览器几何拦截仅在中段脱接的杆端',t=>{
  if (!slowTests) return t.skip('需要 STUDIO_SLOW_TESTS=1 和真实浏览器');
  const fixture=deliveryFixture(t,{detach:true});
  const staticResult=verifyFixture(fixture,'static',['--web-only','--static-only']);
  assert.equal(staticResult.code,0);
  assert.equal(staticResult.stats.layers.geometry.note,'驱动连接未验证');
  const result=verifyFixture(fixture,'browser',['--web-only']);
  assert.equal(result.code,2,result.stderr);
  assert.equal(result.stats.layers.web.status,'passed',result.stderr);
  assert.equal(result.stats.layers.geometry.status,'failed');
  assert.equal(result.stats.layers.geometry.samples[0].worst.distance,59);
  assert.equal(result.stats.layers.geometry.samples[0].worst.progress,0.5);
});

test('两端一致的独立锚点通过行程检查',t=>{
  if (!slowTests) return t.skip('需要 STUDIO_SLOW_TESTS=1 和真实浏览器');
  const fixture=deliveryFixture(t);
  const result=verifyFixture(fixture,'joined',['--web-only']);
  assert.equal(result.code,0,result.stderr);
  assert.equal(result.stats.layers.geometry.status,'passed');
  assert.equal(result.stats.layers.geometry.samples[0].sampleCount,101);
});

test('反例三：浏览器已启动时保留网页运行错误，无静态回退',t=>{
  if (!slowTests) return t.skip('需要 STUDIO_SLOW_TESTS=1 和真实浏览器');
  const fixture=deliveryFixture(t);
  fs.appendFileSync(path.join(fixture.directory,'viewer.js'),'\nthrow Error("test-project-JS-failed");\n');
  const result=verifyFixture(fixture,'web-fault',['--web-only']);
  assert.equal(result.code,2);
  assert.equal(result.stats.staticReason,null);
  assert.equal(result.stats.layers.web.status,'failed');
  assert.match(result.stats.layers.web.detail,/test-project-JS-failed/);
  assert.equal(result.stats.layers.references.status,'passed');
  assert.equal(result.stats.layers.geometry.status,'unverified');
});

test('点击已登记影片后仍可测驱动行程并核对已导出分镜',t=>{
  if (!slowTests) return t.skip('需要 STUDIO_SLOW_TESTS=1、真实浏览器与完整版 FFmpeg');
  const fixture=deliveryFixture(t);
  const product=path.join(fixture.directory,'product.js');
  const delimiter=String.fromCharCode(96);
  const [before,data,after]=fs.readFileSync(product,'utf8').split(delimiter);
  const value=JSON.parse(data);
  value.chapters.at(-1).fact=value.driveConnections[0].fact;
  fs.writeFileSync(product,before+delimiter+JSON.stringify(value)+delimiter+after);
  const movie=path.join(fixture.directory,'夹具-工作原理.mp4');
  const render=spawnSync(process.execPath,[path.resolve(__dirname,'../scripts/render.cjs'),
    path.join(fixture.directory,fixture.entry),movie,'--width','960','--height','540','--fps','6'],
  {encoding:'utf8',timeout:70000});
  assert.ifError(render.error);
  assert.equal(render.status,0,render.stderr);
  assert.equal(render.stdout.trim().split('\n').length,1);
  assert.equal(JSON.parse(render.stdout).frames,72);
  const result=verifyFixture(fixture,'drive-film',[]);
  assert.equal(result.code,0,result.stderr);
  assert.equal(result.stats.layers.geometry.status,'passed');
  assert.equal(result.stats.layers.geometry.samples[0].sampleCount,101);
  assert.equal(result.stats.layers.web.status,'passed',result.stderr);
  assert.equal(result.stats.layers.film.status,'passed');
  const [clip]=result.stats.clips;
  assert.deepEqual([clip.frames,clip.fps,clip.duration],[72,6,12]);
  assert.deepEqual(clip.cuts.map(cut=>cut.at),[3,6,9]);
  const mock=mockFFmpeg(fixture);
  const pngFailure=verifyFixture(fixture,'png-failure',[],{
    ...mock.env('png-fail'),FFMPEG:process.env.FFMPEG??''
  },mock.nodeArgs);
  assert.equal(pngFailure.code,2,pngFailure.stderr);
  assert.equal(pngFailure.stats.layers.web.status,'passed',pngFailure.stderr);
  assert.equal(pngFailure.stats.layers.film.status,'failed');
  assert.match(pngFailure.stats.layers.film.issues[0].detail,/抽帧数量不符/);
  const calls=mock.calls();
  const selectedExecutable=calls.find(call=>call.args.includes('-progress')).program;
  assert.ok(calls.some(call=>call.args.includes('-decoders') && call.program===selectedExecutable));
  assert.ok(calls.some(call=>call.args.includes('-vf') && call.program===selectedExecutable));
});

const runtimeSource=fs.readFileSync(require.resolve('../scripts/runtime-tools.cjs'),'utf8');
const darwinFfmpeg='/opt/homebrew/bin/ffmpeg';
const darwinStandard=[darwinFfmpeg,'/usr/local/bin/ffmpeg'];

function mockRuntime({platform='darwin',env={},installed=[],aliases={},statErrors={},probe,now=()=>0}) {
  const calls=[];
  const checked=[];
  const module={};
  vm.runInNewContext(runtimeSource,{
    module,process:{platform,env},
    require(name) {
      if (name==='node:path') return platform==='win32'?path.win32:path.posix;
      if (name==='node:fs') return {
        realpathSync(file) {
          if (!installed.includes(file) || statErrors[file]) throw spawnError(statErrors[file]??'ENOENT').error;
          return aliases[file]??file;
        },
        statSync(file) {
          checked.push(file);
          if (!installed.includes(file) || statErrors[file]) throw spawnError(statErrors[file]??'ENOENT').error;
          return {isFile:()=>true};
        }
      };
      if (name==='node:perf_hooks') return {performance:{now}};
      if (name==='node:child_process') return {
        spawnSync(executable,args,options) {
          calls.push({executable,args:Array.from(args),options:{...options}});
          return probe(executable,args);
        }
      };
      return require(name);
    }
  });
  return {...module.exports,calls,checked};
}

const listing=(stdout,stderr='')=>({status:0,stdout,stderr});
const table=rows=>'Codecs:\n V..... = Video\n ------\n'+rows+'\n';
const spawnError=code=>({status:null,error:Object.assign(Error('probe '+code),{code})});
const fullProbe=(_name,args)=>listing('',table(args.includes('-encoders')?' V....D libx264 H.264':' VFS..D h264 H.264'));

test('空白 FFMPEG 按未设处理，PATH 精简版不能遮蔽能力完整的标准位置',()=>{
  const limited='/first/bin/ffmpeg';
  const runtime=mockRuntime({
    env:{FFMPEG:'  \t ',PATH:'/first/bin'},installed:[limited,darwinFfmpeg],
    probe:(name,args)=>name===limited?listing(table(' V..... vp8')):fullProbe(name,args)
  });
  assert.deepEqual(Array.from(runtime.ffmpegCandidates()),[limited,...darwinStandard]);
  assert.deepEqual({...runtime.resolveFfmpeg(true)},{
    ok:true,executable:darwinFfmpeg,explicit:false,spawned:true,reason:null,detail:null
  });
  assert.equal(runtime.ffmpegAvailable(),true);
  assert.deepEqual(runtime.calls.map(({executable,args})=>[executable,args]),[
    [limited,['-hide_banner','-encoders']],
    [darwinFfmpeg,['-hide_banner','-encoders']],
    [limited,['-hide_banner','-decoders']],
    [darwinFfmpeg,['-hide_banner','-decoders']]
  ]);
  assert.deepEqual(runtime.calls[0].options,{
    encoding:'utf8',windowsHide:true,shell:false,timeout:10000,maxBuffer:2*1024*1024,killSignal:'SIGKILL'
  });
});

test('忽略 PATH 相对项与空项，越过精简版与同一文件的软链，命中后续非标准完整版本',()=>{
  const limited='/first/bin/ffmpeg', alias='/alias/bin/ffmpeg', full='/another/bin/ffmpeg';
  const runtime=mockRuntime({
    env:{PATH:':.:relative:/first/bin:/alias/bin:/another/bin::/opt/homebrew/bin'},
    installed:['ffmpeg','relative/ffmpeg',limited,alias,full],aliases:{[alias]:limited},
    probe:(name,args)=>name===limited?listing(table(' V..... vp8')):fullProbe(name,args)
  });
  assert.deepEqual(Array.from(runtime.ffmpegCandidates()),[limited,alias,full,...darwinStandard]);
  assert.equal(runtime.resolveFfmpeg(false).executable,full);
  assert.deepEqual(runtime.calls.map(call=>call.executable),[limited,full]);
  assert.deepEqual(runtime.checked,[limited,full]);
});

test('只有相对或空 PATH 时不会探测当前目录，惰性检查保留权限失败',()=>{
  const ignored=mockRuntime({env:{PATH:':.:relative:'},installed:['ffmpeg','relative/ffmpeg']});
  assert.equal(ignored.resolveFfmpeg().reason,'missing-ffmpeg');
  assert.deepEqual(ignored.calls,[]);
  const denied='/denied/bin/ffmpeg';
  const runtime=mockRuntime({env:{PATH:'/denied/bin'},statErrors:{[denied]:'EACCES'}});
  assert.deepEqual({...runtime.resolveFfmpeg()},{
    ok:false,executable:denied,explicit:false,spawned:false,reason:'probe-failed',detail:'probe EACCES'
  });
  assert.deepEqual(runtime.calls,[]);
});

test('Windows 只从绝对 PATH 和有效的标准安装根查找 ffmpeg.exe',()=>{
  const drive='T'+':';
  const root=drive+path.win32.sep;
  const app=path.win32.join(root,'Users','Demo','AppData','Local');
  const data=path.win32.join(root,'ProgramData');
  const pathDir=path.win32.join(root,'Tools');
  const winget=path.win32.join(app,'Microsoft','WinGet','Links','ffmpeg.exe');
  const choco=path.win32.join(data,'chocolatey','bin','ffmpeg.exe');
  const system=path.win32.join(root,'ffmpeg','bin','ffmpeg.exe');
  const valid=mockRuntime({platform:'win32',env:{
    LOCALAPPDATA:app,ProgramData:data,SystemDrive:drive,
    PATH:[pathDir,'','relative',path.win32.sep+'rooted-without-drive'].join(path.win32.delimiter)
  }});
  assert.deepEqual(Array.from(valid.ffmpegCandidates()),[path.win32.join(pathDir,'ffmpeg.exe'),winget,choco,system]);
  const invalid=mockRuntime({platform:'win32',env:{LOCALAPPDATA:'',ProgramData:'relative',SystemDrive:'/'}});
  assert.deepEqual(Array.from(invalid.ffmpegCandidates()),[]);
  assert.equal(invalid.resolveFfmpeg().reason,'missing-ffmpeg');
});

test('显式 FFMPEG 固定相对路径或使用命令名，失败时只检查显式项',()=>{
  for (const [value,expected,encode,response,reason] of [
    [' ./local/ffmpeg ',path.posix.resolve('./local/ffmpeg'),true,spawnError('ENOENT'),'missing-ffmpeg'],
    [' ffmpeg-custom ','ffmpeg-custom',true,listing(table(' V..... libx265 available')),'missing-libx264'],
    [' ffmpeg-custom ','ffmpeg-custom',false,listing(table(' V..... h264_videotoolbox available')),'missing-h264-decoder'],
    [' ffmpeg-custom ','ffmpeg-custom',false,spawnError('EACCES'),'probe-failed'],
    [' ffmpeg-custom ','ffmpeg-custom',false,spawnError('ENOBUFS'),'probe-failed'],
    [' ffmpeg-custom ','ffmpeg-custom',false,{status:17,stdout:'',stderr:'bad binary'},'probe-failed']
  ]) {
    const runtime=mockRuntime({env:{FFMPEG:value},installed:[darwinFfmpeg],probe:()=>response});
    assert.deepEqual(Array.from(runtime.ffmpegCandidates()),[expected]);
    const {ok,executable,explicit,spawned,reason:actual,detail}=runtime.resolveFfmpeg(encode);
    assert.deepEqual({ok,executable,explicit,spawned,reason:actual},{
      ok:false,executable:expected,explicit:true,spawned:!response.error,reason
    });
    assert.ok(detail);
    assert.deepEqual(runtime.calls.map(call=>call.executable),[expected]);
  }
});

test('严格读取名称列，描述里的 libx264 与空编解码器输出均不能通过',()=>{
  for (const [output,reason] of [
    [table(' V....D libx264rgb    RGB encoder (libx264 wrapper)'),'missing-libx264'],
    ['', 'probe-failed'],
    [' V....D libx264 H.264 without table header', 'probe-failed'],
    [table(''), 'probe-failed']
  ]) {
    const runtime=mockRuntime({env:{FFMPEG:'explicit'},probe:()=>listing(output)});
    const result=runtime.resolveFfmpeg(true);
    assert.equal(result.ok,false);
    assert.equal(result.spawned,true);
    assert.equal(result.reason,reason);
  }
});

test('自动探测有总时限，首项开始前耗尽也返回超时结果',()=>{
  let elapsed=0;
  const runtime=mockRuntime({installed:darwinStandard,now:()=>elapsed,probe:()=>{
    elapsed+=12000;
    return spawnError('ETIMEDOUT');
  }});
  assert.deepEqual({...runtime.resolveFfmpeg()},{
    ok:false,executable:darwinStandard[1],explicit:false,spawned:false,reason:'probe-failed',detail:'FFmpeg 探测超时'
  });
  assert.deepEqual(runtime.calls.map(call=>call.options.timeout),[10000,8000]);
  let clockReads=0;
  const expired=mockRuntime({installed:darwinStandard,now:()=>clockReads++===0?0:20000});
  assert.deepEqual({...expired.resolveFfmpeg()},{
    ok:false,executable:darwinFfmpeg,explicit:false,spawned:false,reason:'probe-failed',detail:'FFmpeg 探测超时'
  });
  assert.deepEqual(expired.calls,[]);
  assert.deepEqual(expired.checked,[]);
});

test('有效编解码列表在探测到点、逾时或解析跨限时均被拒绝',()=>{
  for (const [returnedAt,parsedAt] of [[20000,20000],[20001,20001],[19999,20001]]) {
    let elapsed=19800;
    let clockReads=0;
    const runtime=mockRuntime({
      installed:[darwinFfmpeg],
      now:()=>clockReads++===0?0:elapsed,
      probe(executable,args) {
        assert.equal(elapsed,19800);
        elapsed=returnedAt;
        const result=fullProbe(executable,args);
        return {...result,stderr:{split(separator) {
          const lines=result.stderr.split(separator);
          elapsed=parsedAt;
          return lines;
        }}};
      }
    });
    assert.deepEqual({...runtime.resolveFfmpeg()},{
      ok:false,executable:darwinFfmpeg,explicit:false,spawned:false,reason:'probe-failed',detail:'FFmpeg 探测超时'
    },'进程返回 '+returnedAt+'ms，解析跨至 '+parsedAt+'ms');
    assert.deepEqual(runtime.calls.map(call=>call.options.timeout),[200]);
  }
});

function mockFFmpeg(fixture) {
  const preload=path.join(fixture.root,'mock-ffmpeg.cjs');
  const log=path.join(fixture.root,'ffmpeg-calls.jsonl');
  const executable=path.join(fixture.root,'ffmpeg custom');
  fs.writeFileSync(preload,`
const fs=require('node:fs');
const child=require('node:child_process');
const original=child.spawnSync;
child.spawnSync=(program,args,options)=>{
  fs.appendFileSync(process.env.STUDIO_TEST_FFMPEG_LOG,JSON.stringify({program,args})+'\\n');
  const mode=process.env.STUDIO_TEST_FFMPEG_MODE;
  if (mode==='png-fail') {
    if (args.includes('-vf')) return {status:0,stderr:''};
    return original(program,args,options);
  }
  if (program!==process.env.FFMPEG) throw Error('Unexpected fallback to '+program);
  if (mode==='missing') return {status:null,error:Object.assign(Error('missing fixture executable'),{code:'ENOENT'})};
  if (mode==='denied') return {status:null,error:Object.assign(Error('permission denied'),{code:'EACCES'})};
  if (mode==='probe-failed') return {status:7,stderr:'bad fixture binary'};
  if (mode==='decode-exits-183') {
    if (args.includes('-version')) return {status:0,stdout:'ffmpeg version fixture',stderr:''};
    return {status:183,stderr:args.includes('-decoders')?'decoder probe exited 183':'film decode exited 183'};
  }
  if (args.includes('-encoders')) return {status:0,stdout:'Encoders:\\n ------\\n V..... libx265 only\\n',stderr:''};
  if (args.includes('-decoders')) return {status:0,stdout:'Decoders:\\n ------\\n'+
    (mode==='bad-film'?' VFS..D h264 H.264':' V..... vp8 only'),stderr:''};
  return {status:1,stderr:mode==='bad-film'?'corrupt fixture video':'H.264 decoder unavailable'};
};
`);
  return {
    executable,nodeArgs:['--require',preload],
    env:mode=>({FFMPEG:executable,STUDIO_TEST_FFMPEG_LOG:log,STUDIO_TEST_FFMPEG_MODE:mode}),
    calls() {
      if (!fs.existsSync(log)) return [];
      const calls=fs.readFileSync(log,'utf8').trim().split('\n').map(line=>JSON.parse(line));
      fs.unlinkSync(log);
      return calls;
    }
  };
}

test('导片先校验输入输出，探测失败输出中文提示且不启动浏览器',t=>{
  const fixture=deliveryFixture(t);
  const mock=mockFFmpeg(fixture);
  const entry=path.join(fixture.directory,fixture.entry);
  const movie=path.join(fixture.root,'new.mp4');
  const render=(mode,page=entry,out=movie)=>spawnSync(process.execPath,
    [...mock.nodeArgs,path.resolve(__dirname,'../scripts/render.cjs'),page,out],
    {encoding:'utf8',timeout:15000,env:{...process.env,...mock.env(mode),
      PLAYWRIGHT_MODULE:path.join(fixture.root,'no-browser')}});
  const existing=path.join(fixture.root,'existing.mp4');
  fs.writeFileSync(existing,'keep');
  for (const result of [render('missing',entry,existing),render('missing',movie)]) {
    assert.ifError(result.error);
    assert.equal(result.status,1,result.stderr);
    assert.doesNotMatch(result.stderr,/未找到可用的 FFmpeg/);
  }
  assert.deepEqual(mock.calls(),[]);
  assert.equal(fs.readFileSync(existing,'utf8'),'keep');
  for (const [mode,messages] of [
    ['missing',[/未找到可用的 FFmpeg/,/brew install ffmpeg/,/winget install Gyan\.FFmpeg/,/系统录屏/,/snapshot\.cjs/]],
    ['limited',[/不支持 libx264/,/Playwright/,/离线交互网页/,/snapshot\.cjs/]],
    ['probe-failed',[/检测 FFmpeg.*失败/,/退出码 7/,/bad fixture binary/]]
  ]) {
    const result=render(mode);
    assert.ifError(result.error);
    assert.equal(result.status,1,result.stderr);
    assert.equal(result.stdout,'');
    for (const message of [...messages,/FFMPEG/,/浏览器可用时.*snapshot\.cjs/,/录屏.*不抵正式成片/]) assert.match(result.stderr,message);
    assert.ok(result.stderr.includes(mock.executable));
    assert.equal(fs.existsSync(movie),false);
    assert.deepEqual(mock.calls(),[{program:mock.executable,args:['-hide_banner','-encoders']}]);
  }
});

test('验收仅在已有影片时探测，显式精简解码器与坏片属于硬失败',t=>{
  const fixture=deliveryFixture(t);
  const mock=mockFFmpeg(fixture);
  const verify=(name,mode,flags=[])=>verifyFixture(fixture,name,['--static-only',...flags],mock.env(mode),mock.nodeArgs);
  assert.equal(verify('omitted','missing').code,3);
  const webOnly=verify('web-only','missing',['--web-only']);
  assert.equal(webOnly.code,0,webOnly.stderr);
  assert.equal(webOnly.stats.layers.film.status,'not-applicable');
  assert.deepEqual(mock.calls(),[]);

  const filename='夹具-工作原理.mp4';
  const movie=path.join(fixture.directory,filename);
  fs.writeFileSync(movie,'mock');
  fs.writeFileSync(path.join(fixture.directory,'films.js'),
    'window.productFilms = Object.create(null);\nwindow.productFilms["single"] = '+JSON.stringify(encodeURIComponent(filename))+';\n');
  for (const [mode,code,status,detail] of [
    ['missing',0,'unverified','ffmpeg-unavailable'],
    ['denied',0,'unverified','ffmpeg-unavailable'],
    ['limited',2,'failed','H.264 decoder unavailable'],
    ['bad-film',2,'failed','corrupt fixture video']
  ]) {
    const result=verify(mode,mode);
    assert.equal(result.code,code,result.stderr);
    const film=result.stats.layers.film;
    assert.equal(film.status,status);
    assert.ok((film.reason??film.issues[0].detail).includes(detail));
    const [probe,...decode]=mock.calls();
    assert.deepEqual(probe,{program:mock.executable,args:['-hide_banner','-decoders']});
    if (status==='failed') {
      assert.equal(decode.length,1);
      assert.equal(decode[0].program,mock.executable);
      assert.ok(decode[0].args.includes(fs.realpathSync(movie)));
    } else assert.deepEqual(decode,[]);
  }
  assert.equal(fs.readFileSync(movie,'utf8'),'mock');
});

test('显式 FFmpeg 可运行但 -decoders 与实际解码退出 183 时，普通和最终验收均失败',t=>{
  const fixture=deliveryFixture(t);
  const mock=mockFFmpeg(fixture);
  const mode='decode-exits-183';
  const version=spawnSync(process.execPath,[...mock.nodeArgs,'-e',
    'const result=require("node:child_process").spawnSync(process.env.FFMPEG,["-version"]);'+
    'console.log(result.stdout);process.exitCode=result.status;'
  ],{encoding:'utf8',timeout:15000,env:{...process.env,...mock.env(mode)}});
  assert.ifError(version.error);
  assert.equal(version.status,0,version.stderr);
  assert.match(version.stdout,/ffmpeg version fixture/);
  assert.deepEqual(mock.calls(),[{program:mock.executable,args:['-version']}]);

  const filename='夹具-工作原理.mp4';
  const movie=path.join(fixture.directory,filename);
  fs.writeFileSync(movie,'mock');
  fs.writeFileSync(path.join(fixture.directory,'films.js'),
    'window.productFilms = Object.create(null);\nwindow.productFilms["single"] = '+JSON.stringify(encodeURIComponent(filename))+';\n');

  for (const [name,flags] of [['ordinary',[]],['final',['--final']]]) {
    const report=verifyFixture(fixture,name,['--static-only',...flags],mock.env(mode),mock.nodeArgs);
    assert.equal(report.code,2,report.stderr);
    assert.equal(report.stats.layers.film.status,'failed');
    assert.match(report.stats.layers.film.issues[0].detail,/film decode exited 183/);
    assert.equal(report.stats.releaseStatus,'changes-required');
    const [probe,decode,...extra]=mock.calls();
    assert.deepEqual(probe,{program:mock.executable,args:['-hide_banner','-decoders']});
    assert.equal(decode.program,mock.executable);
    assert.ok(decode.args.includes(fs.realpathSync(movie)));
    assert.deepEqual(extra,[]);
  }
});

test('导片与验收清理失败时仍分别清理浏览器和临时文件，并保留主错误',t=>{
  const fixture=deliveryFixture(t);
  const preload=path.join(fixture.root,'cleanup-fixture.cjs');
  const log=path.join(fixture.root,'cleanup.jsonl');
  fs.writeFileSync(preload,`
const fs=require('node:fs');
const files=require('node:fs/promises');
const runtime=require(${JSON.stringify(require.resolve('../scripts/runtime-tools.cjs'))});
const note=action=>fs.appendFileSync(process.env.STUDIO_TEST_CLEANUP_LOG,action+'\\n');
runtime.resolveFfmpeg=()=>({ok:true,executable:'ffmpeg'});
runtime.launchBrowser=async()=>({browser:{
  newPage:async()=>{throw Error('primary render error')},
  close:async()=>{note('close');throw Error('fixture close error')}
}});
files.rm=async()=>{note('rm');throw Error('fixture rm error')};
files.rename=async()=>{throw Error('primary publish error')};
`);
  const entry=path.join(fixture.directory,fixture.entry);
  for (const [script,target,primary,order] of [
    ['render.cjs','new.mp4','primary render error',['close','rm']],
    ['verify_delivery.cjs','verified','primary publish error',['rm','close']]
  ]) {
    const output=path.join(fixture.root,target);
    const result=spawnSync(process.execPath,
      ['--require',preload,path.resolve(__dirname,'../scripts',script),entry,output],{
        encoding:'utf8',timeout:15000,env:{...process.env,STUDIO_TEST_CLEANUP_LOG:log}
      });
    assert.ifError(result.error);
    assert.equal(result.status,1,result.stderr);
    assert.equal(result.stdout,'');
    assert.match(result.stderr,/fixture close error/);
    assert.match(result.stderr,/fixture rm error/);
    assert.equal(result.stderr.trim().split('\n').at(-1),primary);
    assert.deepEqual(fs.readFileSync(log,'utf8').trim().split('\n'),order);
    fs.unlinkSync(log);
  }
});
