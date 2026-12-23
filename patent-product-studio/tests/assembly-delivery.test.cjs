const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const test=require('node:test');
const T=require('../templates/shared/lib/three.min.js');
const {assemblySpecs,auditKeyframes,checkAssembly,deliveryDecision,validVisualReview}=require('../scripts/assembly-delivery.cjs');
const {checkDrive}=require('../scripts/drive-checks.cjs');

const context={window:{}};
vm.runInNewContext(fs.readFileSync(require.resolve('../templates/shared/assembly-checks.js'),'utf8'),context);
const {measure}=context.window.StudioAssembly;
const {pinOwnerIssue}=require('../templates/shared/audit.js');
const {applyPinIssues}=require('../scripts/verify_delivery.cjs');

function rotary(root,name,profile) {
  const geometry=new T.LatheGeometry(profile.map(([r,x])=>new T.Vector2(r,x)),64);
  const mesh=new T.Mesh(geometry);
  mesh.name=name;
  mesh.rotation.z=-Math.PI/2;
  root.add(mesh);
  return mesh;
}

function sleeve(root,name,inner,outer,low,high) {
  return rotary(root,name,[[inner,low],[outer,low],[outer,high],[inner,high],[inner,low]]);
}

const spec={id:'demo-contact',type:'end-face-contact',axis:'x',direction:1,
  objects:['driver','seat'],mode:'work',from:0,to:1,tolerance:.02};

test('实测端面接触，沿用声明和动作缩径后判失败',()=>{
  const root=new T.Group();
  const driver=sleeve(root,'driver',3,4,0,2);
  const seat=sleeve(root,'seat',2,4.5,2,4);
  const pose=(_,p)=>{
    driver.position.x=p;
    seat.position.x=p;
  };
  const good=measure(T,root,pose,spec);
  assert.equal(good.sampleCount,101);
  assert.equal(good.firstFailure,null);
  seat.scale.set(.5,1,.5);
  const bad=measure(T,root,pose,spec);
  assert.equal(bad.firstFailure.projectedContact,false);
  assert.ok(Math.abs(bad.firstFailure.gap)<1e-6);
});

test('接触端面可见重叠，但行程中出现轴向脱接时判失败',()=>{
  const root=new T.Group();
  sleeve(root,'driver',3,4,0,2);
  const seat=sleeve(root,'seat',2,4.5,2,4);
  const result=measure(T,root,(_,p)=>{seat.position.x=.4*Math.sin(p*Math.PI);},spec);
  assert.equal(result.firstFailure.projectedContact,true);
  assert.ok(result.firstFailure.progress>0 && result.firstFailure.progress<1);
});

test('轴向脱开后可以抬升，提前横移和实心插接分别失败',async ()=>{
  const root=new T.Group();
  sleeve(root,'shaft',0,2,0,8);
  const bore=sleeve(root,'socket',2.3,4,4,10);
  const rule={...spec,type:'axial-exit',objects:['shaft','socket'],mode:'explode'};
  const pose=(start)=>(_,p)=>{
    bore.position.x=10*p;
    bore.position.y=Math.max(0,p-start)*4;
  };
  const good=measure(T,root,pose(.5),rule);
  assert.equal(good.firstFailure,null);
  const received=await checkAssembly({evaluate:async()=>good},[rule]);
  assert.deepEqual(received.issues,[]);
  assert.deepEqual(received.samples[0].last,good.last);
  assert.ok(received.samples[0].last.remaining<=rule.tolerance);
  assert.equal(received.samples[0].last.clearance,null);
  assert.match(measure(T,root,pose(.1),rule).firstFailure.issue,/横移/);
  bore.geometry.dispose();
  bore.geometry=new T.LatheGeometry([[0,4],[4,4],[4,10],[0,10],[0,4]]
    .map(([r,x])=>new T.Vector2(r,x)),64);
  assert.match(measure(T,root,pose(.5),rule).firstFailure.issue,/径向间隙不足/);
});

test('分镜必须绑定有效关系，截短测量行程或删去声明会拦截',()=>{
  const chapters=[{title:'压板接触滑块',mode:'work',from:0,to:1,relations:[spec.id]}];
  assert.deepEqual(assemblySpecs({chapters,assemblyRelations:[spec]},{final:true}).issues,[]);
  assert.match(assemblySpecs({chapters,assemblyRelations:[{...spec,to:.5}]},{final:true}).issues[0],/区间/);
  assert.ok(assemblySpecs({chapters},{final:true}).issues.some(issue=>/缺失/.test(issue)));
  const unbound=[{...chapters[0],relations:undefined}];
  assert.match(assemblySpecs({chapters:unbound},{strict:true}).issues[0],/end-face-contact.*压板接触滑块/);
  assert.ok(assemblySpecs({chapters:unbound},{final:true}).issues.some(issue=>/缺少运动检查/.test(issue)));
});

test('缺复核为待定，明确失败优先，画面复核仅适用于相同包指纹',()=>{
  const layers={geometry:{status:'passed'},visual:{status:'unverified'}};
  assert.equal(deliveryDecision(layers,false,false),'pending-review');
  assert.equal(deliveryDecision(layers,true,false),'changes-required');
  const reviews={sourceReview:'pending',visualReview:'pending'};
  assert.equal(deliveryDecision(layers,true,false,reviews),'changes-required');
  assert.deepEqual(reviews,{sourceReview:'pending',visualReview:'pending'});
  assert.equal(deliveryDecision(layers,false,false,reviews),'pending-review');
  layers.visual.status='passed';
  assert.equal(deliveryDecision(layers,false,false),'ready');
  const review={artifactSha256:'artifact',reviewer:'画面复核人',reviewerType:'human',
    evidence:'已看成片时间点',status:'passed',
    blindGeometryCheck:{clean:true,orthographic:true,sameDirection:true,independent:true,view:'top',
      reference:'图 3',file:'top.png',verdict:'passed',observed:{groupCount:2,centerCount:2,orientation:'平行',relief:'压板高于滑块'}},
    titleFrameCheck:[{clip:'single',title:'压板接触滑块',time:1,file:'chapter.png',verdict:'passed',
      coreParts:['压板','滑块'],visible:true,foreground:true,observation:'滑块沿压板端面移动'}],
    evidenceFiles:['top.png','chapter.png']};
  assert.ok(validVisualReview(review,'artifact'));
  assert.equal(validVisualReview(review,'other'),false);
  assert.equal(validVisualReview({...review,evidence:' '},'artifact'),false);
  assert.equal(validVisualReview({...review,reviewerType:undefined},'artifact'),false);
});

test('滑块标注按部件 ID 归属',()=>{
  const pin=['滑块',[0,2.5,0],'slider'];
  assert.equal(pinOwnerIssue(pin),null);
  assert.deepEqual(pinOwnerIssue(pin.slice(0,2)),{
    type:'pinUnbound',label:'滑块',severity:'warning',detail:'标注缺少部件 ID，未检查锚点漂移'
  });
});

test('几何分镜沿用旧页面诊断，新入口的缺测和外壳穿模严格失败',async ()=>{
  const evaluate=productStudio=>({evaluate:(fn,arg)=>Promise.resolve(
    vm.runInNewContext('('+fn.toString()+')(arg)',{window:{productStudio},arg}))});
  const missing=evaluate({duration:1,renderAt(){}});
  assert.equal((await auditKeyframes(missing,{})).coverage,'unverified');
  assert.match((await checkAssembly(missing,[spec])).issues[0],/缺少装配测量接口/);
  const inspected=[];
  const result={coverage:'tagged-parts',boundedExemptionRatio:0,geometryIssues:[],intersections:[]};
  const previous={mode:'work',progress:.7};
  const legacy=evaluate({viewState:()=>previous,inspect(view){inspected.push(view);return {pins:[]};},audit:()=>result});
  assert.equal((await auditKeyframes(legacy,{})).coverage,'passed');
  assert.equal(inspected[0].section,false);
  assert.equal(inspected.at(-1),previous);
  const shell=evaluate({inspect(){throw Error('逆向走到旧接口');},audit(){},sampleAudit({mode}){
    if (mode==='work') throw Error('外壳没有实体');
    return {shellParts:['skin'],audit:{...result,intersections:[{parts:['skin','drive']}]}};
  }});
  const tested=await auditKeyframes(shell,{modes:{work:true}});
  assert.equal(tested.issues[0].type,'intersection');
  assert.equal(tested.issues[1].type,'samplingFailed');
  assert.equal(tested.coverage,'unverified');
});

test('装配与驱动验收要求规定样本数和完整的有限度量',async ()=>{
  const response=result=>({evaluate:async()=>result});
  const last={ok:true,gap:0,projectedContact:true};
  const contact={sampleCount:101,firstFailure:null,last,worstGap:0};
  for(const invalid of [{},{last,firstFailure:null,worstGap:0},{...contact,sampleCount:1},{...contact,worstGap:NaN},
    {...contact,last:{...last,gap:NaN}},{...contact,firstFailure:{}},{...contact,firstFailure:undefined},
    {...contact,last:{ok:false,gap:2,projectedContact:true}}]){
    const result=await checkAssembly(response(invalid),[spec]);
    assert.equal(result.samples.length,0);
    assert.match(result.issues[0],/装配测量缺少/);
  }
  assert.equal((await checkAssembly(response(contact),[spec])).issues.length,0);
  const axial={...spec,type:'axial-exit'};
  const exit={sampleCount:101,firstFailure:null,minClearance:.1,
    last:{ok:true,overlap:-1,remaining:-1,clearance:null,movedSideways:0}};
  const received=await checkAssembly(response(exit),[axial]);
  assert.deepEqual(received.issues,[]);
  assert.deepEqual(received.samples[0].last,exit.last);
  const ribs={...spec,to:0,type:'radial-ribs',centers:[[0,0]],minRibsPerCenter:1};
  const ribResult={sampleCount:1,firstFailure:null,last:{ok:true,centerCounts:[1]}};
  assert.equal((await checkAssembly(response(ribResult),[ribs])).issues.length,0);
  assert.match((await checkAssembly(response({...ribResult,last:{ok:true,centerCounts:[NaN]}}),[ribs])).issues[0],/缺少/);
  for(const [rule,invalid] of [
    [spec,{...contact,worstGap:1}],
    [spec,{...contact,last:{ok:true,gap:-1,projectedContact:true}}],
    [spec,{...contact,last:{...last,projectedContact:false}}],
    [axial,{...exit,minClearance:-1}],
    [axial,{...exit,minClearance:null}],
    [axial,{...exit,minClearance:NaN}],
    [axial,{...exit,last:{...exit.last,remaining:1}}],
    [axial,{...exit,last:{...exit.last,overlap:NaN}}],
    [axial,{...exit,last:{...exit.last,movedSideways:-1}}],
    [axial,{...exit,last:{...exit.last,exited:false}}],
    [axial,{...exit,last:{...exit.last,exited:'true'}}],
    [axial,{...exit,firstFailure:{ok:false,progress:.5}}],
    [axial,{...exit,firstFailure:{ok:true,progress:.5,issue:'失败'}}],
    [ribs,{...ribResult,last:{ok:true,centerCounts:[0]}}],
    [ribs,{...ribResult,last:{ok:true,centerCounts:Array(1)}}],
    [ribs,{...ribResult,last:{ok:false,centerCounts:[0],code:'ribCount',issue:'不足'}}]
  ]){
    assert.match((await checkAssembly(response(invalid),[rule])).issues[0],/缺少/,JSON.stringify(invalid));
  }
  const signedExit=await checkAssembly(response({...exit,last:{...exit.last,exited:true}}),[axial]);
  assert.deepEqual(signedExit.samples[0].last,{...exit.last,exited:true});
  const axialFailure={...exit,minClearance:null,firstFailure:{ok:false,progress:.5,issue:'尚未退出指定端便发生横移'}};
  const failedExit=await checkAssembly(response(axialFailure),[axial]);
  assert.match(failedExit.issues[0],/尚未退出指定端便发生横移/);
  assert.equal(failedExit.samples[0].minClearance,null);
  const historicalEnd=.1+(.3-.1)*100/100;
  const roundingContact={...contact,last:{...last,progress:historicalEnd},worstProgress:historicalEnd};
  assert.equal((await checkAssembly(response(roundingContact),[{...spec,from:.1,to:.3}])).issues.length,0);
  const epsilonEnd=.3000000000000001;
  const rounded=await checkAssembly(response({...roundingContact,last:{...last,progress:epsilonEnd},
    worstProgress:.0999999999999999}),[{...spec,from:.1,to:.3}]);
  assert.deepEqual(rounded.issues,[]);
  assert.deepEqual([rounded.samples[0].last.progress,rounded.samples[0].worstProgress],[.3,.1]);
  const boundaryFailure={...contact,worstGap:.03,firstFailure:{
    ok:false,progress:epsilonEnd,gap:.03,projectedContact:true,issue:'端面轴向间隙超容差'}};
  const rejected=await checkAssembly(response(boundaryFailure),[{...spec,from:.1,to:.3}]);
  assert.match(rejected.issues[0],/端面轴向间隙超容差/);
  assert.equal(rejected.samples[0].firstFailure.progress,.3);
  assert.match((await checkAssembly(response({...boundaryFailure,firstFailure:{
    ...boundaryFailure.firstFailure,issue:undefined
  }}),[{...spec,from:.1,to:.3}])).issues[0],/装配测量缺少/);
  const drive={fact:'fact.drive',mode:'work',from:0,to:1,tolerance:.01,ends:[{},{}]};
  const worst={distance:0,progress:.5,end:2};
  for(const invalid of [{},{worst:{}},{worst},{sampleCount:1,worst},
    ...[{distance:NaN},{distance:-1},{progress:1.1},{progress:Infinity},{end:3},{end:1.5}]
      .map(override=>({sampleCount:101,worst:{...worst,...override}}))]){
    const result=await checkDrive(response(invalid),[drive]);
    assert.equal(result.status,'failed');
    assert.equal(result.samples.length,0);
    assert.match(result.issues[0],/驱动测量缺少/);
  }
  assert.equal((await checkDrive(response({sampleCount:101,worst}),[drive])).status,'passed');
  const correct={...worst,distance:1,driver:[0,0,0],joint:[1,0,0]};
  assert.equal((await checkDrive(response({sampleCount:101,worst:correct}),[drive])).samples.length,1);
  for (const malformed of [{...correct,distance:0},{...correct,joint:undefined},
    {...correct,driver:[0,,0]},{...correct,joint:[Infinity,0,0]}]) {
    const result=await checkDrive(response({sampleCount:101,worst:malformed}),[drive]);
    assert.equal(result.status,'failed');
    assert.match(result.issues[0],/端点坐标与距离不一致|缺少有效的双端世界坐标/);
  }
  const actualOutsideTolerance={...correct,distance:.01,joint:[.0100005,0,0]};
  const outside=await checkDrive(response({sampleCount:101,worst:actualOutsideTolerance}),[drive]);
  assert.equal(outside.status,'failed');
  assert.match(outside.issues[0],/端脱节，距离 0\.0100005/);
  const reportedOutside=await checkDrive(response({sampleCount:101,
    worst:{...actualOutsideTolerance,distance:.0100005,joint:[.01,0,0]}}),[drive]);
  assert.equal(reportedOutside.status,'failed');
  assert.match(reportedOutside.issues[0],/端脱节，距离 0\.0100005/);
  assert.equal((await checkDrive(response({sampleCount:1,worst:{...worst,progress:.5}}),[
    {...drive,from:.5,to:.5}
  ])).status,'passed');
  const interval={...drive,from:.1,to:.3};
  // Some legacy runtimes report the next representable value above the interval end.
  for(const progress of [historicalEnd,.30000000000000004]){
    const result=await checkDrive(response({sampleCount:101,worst:{...worst,progress}}),[interval]);
    assert.equal(result.status,'passed');
    assert.equal(result.samples[0].worst.progress,.3);
  }
  for(const progress of [.31,.3+1e-6])
    assert.equal((await checkDrive(response({sampleCount:101,worst:{...worst,progress}}),[interval])).status,'failed');
});

test('径向肋声明按部件登记，不接受 objects',()=>{
  const radial={id:'ribs',type:'radial-ribs',mode:'whole',from:0,to:0,
    part:'ribs',centers:[[0,0]],minRibsPerCenter:1,angleTolerance:5};
  assert.deepEqual(assemblySpecs({assemblyRelations:[radial]}).issues,[]);
  assert.match(assemblySpecs({assemblyRelations:[{...radial,objects:[]}]}).issues[0],/装配关系声明无效/);
});

test('滑块在工作进度 0.5 丢失部件归属时，普通诊断警告、最终验收失败',()=>{
  const unbound=pinOwnerIssue(['滑块',[0,2.5,0]]);
  assert.ok(unbound);
  const sample={...unbound,mode:'work',progress:.5};
  const provideStats=()=>({layers:{geometry:{status:'passed',issues:[]}}});
  const ordinary=provideStats(), final=provideStats();
  assert.match(applyPinIssues(ordinary,[sample],false),/pinUnbound.*1/);
  assert.deepEqual(ordinary.pinIssues,[{...sample,severity:'warning'}]);
  assert.deepEqual(ordinary.layers.geometry,{status:'passed',issues:[]});
  assert.equal(applyPinIssues(final,[sample],true),undefined);
  assert.deepEqual(final.pinIssues,[{...sample,severity:'error'}]);
  assert.equal(final.layers.geometry.status,'failed');
  assert.match(final.layers.geometry.issues[0],/pinUnbound.*1/);
});
