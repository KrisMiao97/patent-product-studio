const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const os = require('node:os');
const {spawnSync}=require('node:child_process');
const {checkWorkEvidence} = require('../scripts/verify_delivery.cjs');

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

function mockRuntime({platform='darwin',env={},installed=[],probe,now=()=>0}) {
  const calls=[];
  const module={};
  vm.runInNewContext(runtimeSource,{
    module,process:{platform,env},
    require(name) {
      if (name==='node:path') return platform==='win32'?path.win32:path.posix;
      if (name==='node:fs') return {statSync:file=>({isFile:()=>installed.includes(file)})};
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
  return {...module.exports,calls};
}

const listing=(stdout,stderr='')=>({status:0,stdout,stderr});
const spawnError=code=>({status:null,error:Object.assign(Error('probe '+code),{code})});

test('空白 FFMPEG 按未设处理，PATH 精简版不能遮蔽能力完整的标准位置',()=>{
  const runtime=mockRuntime({
    env:{FFMPEG:'  \t '},installed:[darwinFfmpeg],
    probe:(name,args)=>name==='ffmpeg'?listing(' V..... vp8 \n'):
      listing('',args.includes('-encoders')?' V....D libx264 H.264\n':' VFS..D h264 H.264\n')
  });
  assert.deepEqual(Array.from(runtime.ffmpegCandidates()),['ffmpeg',darwinFfmpeg]);
  assert.deepEqual({...runtime.resolveFfmpeg(true)},{ok:true,executable:darwinFfmpeg,explicit:false});
  assert.equal(runtime.ffmpegAvailable(),true);
  assert.deepEqual(runtime.calls.map(({executable,args})=>[executable,args]),[
    ['ffmpeg',['-hide_banner','-encoders']],
    [darwinFfmpeg,['-hide_banner','-encoders']],
    ['ffmpeg',['-hide_banner','-decoders']],
    [darwinFfmpeg,['-hide_banner','-decoders']]
  ]);
  assert.deepEqual(runtime.calls[0].options,{
    encoding:'utf8',windowsHide:true,shell:false,timeout:10000,maxBuffer:2*1024*1024,killSignal:'SIGKILL'
  });
});

test('Windows 只从已验证的绝对根构造标准位置且按安装顺序查找',()=>{
  const drive='T'+':';
  const app=path.win32.join(drive+path.win32.sep,'Users','Demo','AppData','Local');
  const data=path.win32.join(drive+path.win32.sep,'ProgramData');
  const winget=path.win32.join(app,'Microsoft','WinGet','Links','ffmpeg.exe');
  const choco=path.win32.join(data,'chocolatey','bin','ffmpeg.exe');
  const system=path.win32.join(drive+path.win32.sep,'ffmpeg','bin','ffmpeg.exe');
  const installed=[winget,choco,system];
  const valid=mockRuntime({platform:'win32',installed,env:{LOCALAPPDATA:app,ProgramData:data,SystemDrive:drive}});
  assert.deepEqual(Array.from(valid.ffmpegCandidates()),['ffmpeg',...installed]);
  const invalid=mockRuntime({platform:'win32',installed,env:{LOCALAPPDATA:'',ProgramData:'relative',SystemDrive:'/' }});
  assert.deepEqual(Array.from(invalid.ffmpegCandidates()),['ffmpeg']);
});

test('显式 FFMPEG 固定相对路径或使用命令名，失败时只检查显式项',()=>{
  for (const [value,expected,encode,response,reason] of [
    [' ./local/ffmpeg ',path.posix.resolve('./local/ffmpeg'),true,spawnError('ENOENT'),'missing-ffmpeg'],
    [' ffmpeg-custom ','ffmpeg-custom',true,listing(' V..... libx265 available\n'),'missing-libx264'],
    [' ffmpeg-custom ','ffmpeg-custom',false,listing(' V..... h264_videotoolbox available\n'),'missing-h264-decoder'],
    [' ffmpeg-custom ','ffmpeg-custom',false,spawnError('EACCES'),'probe-failed'],
    [' ffmpeg-custom ','ffmpeg-custom',false,spawnError('ENOBUFS'),'probe-failed'],
    [' ffmpeg-custom ','ffmpeg-custom',false,{status:17,stdout:'',stderr:'bad binary'},'probe-failed']
  ]) {
    const runtime=mockRuntime({env:{FFMPEG:value},installed:[darwinFfmpeg],probe:()=>response});
    assert.deepEqual(Array.from(runtime.ffmpegCandidates()),[expected]);
    const {ok,executable,explicit,reason:actual,detail}=runtime.resolveFfmpeg(encode);
    assert.deepEqual({ok,executable,explicit,reason:actual},{ok:false,executable:expected,explicit:true,reason});
    assert.ok(detail);
    assert.deepEqual(runtime.calls.map(call=>call.executable),[expected]);
  }
});

test('自动探测区分找不到、缺少编解码能力与探测错误，且总时限覆盖后续候选',()=>{
  const installed=[darwinFfmpeg,'/usr/local/bin/ffmpeg'];
  for (const [response,encode,reason] of [
    [spawnError('ENOENT'),false,'missing-ffmpeg'],
    [listing(' V..... vp8 \n'),false,'missing-h264-decoder'],
    [listing(' V..... vp8 \n'),true,'missing-libx264'],
    [spawnError('ETIMEDOUT'),true,'probe-failed']
  ]) {
    const runtime=mockRuntime({installed,
      probe:executable=>executable===darwinFfmpeg?response:spawnError('ENOENT')
    });
    const status=runtime.resolveFfmpeg(encode);
    assert.equal(status.ok,false);
    assert.equal(status.explicit,false);
    assert.equal(status.reason,reason);
    if (reason!=='missing-ffmpeg') assert.equal(status.executable,darwinFfmpeg);
  }
  let elapsed=0;
  const runtime=mockRuntime({installed,now:()=>elapsed,probe:()=>{
    elapsed+=12000;
    return spawnError('ETIMEDOUT');
  }});
  assert.equal(runtime.resolveFfmpeg().reason,'probe-failed');
  assert.deepEqual(runtime.calls.map(call=>call.options.timeout),[10000,8000]);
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
  if (mode==='probe-failed') return {status:7,stderr:'bad fixture binary'};
  if (args.includes('-encoders')) return {status:0,stdout:' V..... libx265 only',stderr:''};
  if (args.includes('-decoders')) return {status:0,stdout:mode==='bad-film'?' VFS..D h264 H.264':' V..... vp8 only',stderr:''};
  return {status:1,stderr:'corrupt fixture video'};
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
    for (const message of [...messages,/FFMPEG/]) assert.match(result.stderr,message);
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
    ['limited',2,'failed','不支持 H.264 解码'],
    ['bad-film',2,'failed','corrupt fixture video']
  ]) {
    const result=verify(mode,mode);
    assert.equal(result.code,code,result.stderr);
    const film=result.stats.layers.film;
    assert.equal(film.status,status);
    assert.ok((film.reason??film.issues[0].detail).includes(detail));
    const [probe,...decode]=mock.calls();
    assert.deepEqual(probe,{program:mock.executable,args:['-hide_banner','-decoders']});
    if (mode==='bad-film') {
      assert.equal(decode.length,1);
      assert.equal(decode[0].program,mock.executable);
      assert.ok(decode[0].args.includes(fs.realpathSync(movie)));
    } else assert.deepEqual(decode,[]);
  }
  assert.equal(fs.readFileSync(movie,'utf8'),'mock');
});
