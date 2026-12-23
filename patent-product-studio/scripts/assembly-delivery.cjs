const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {progressInRange,PROGRESS_EPSILON}=require('./drive-checks.cjs');

const workContact=/接触|刮除|刮污|压紧|贴合|刮擦/u;
const text=value=>typeof value==='string'&&Boolean(value.trim());

function radialSpec(item) {
  return !Object.hasOwn(item,'objects') && text(item.part) && Array.isArray(item.centers) && item.centers.length>0 &&
    item.centers.every(center=>Array.isArray(center) && center.length===2 && center.every(Number.isFinite)) &&
    new Set(item.centers.map(center=>JSON.stringify(center))).size===item.centers.length &&
    Number.isInteger(item.minRibsPerCenter) && item.minRibsPerCenter>0 &&
    Number.isFinite(item.angleTolerance) && item.angleTolerance>0 && item.angleTolerance<=30;
}

function assemblySpecs(product,{final=false,strict=final}={}) {
  const raw=product?.assemblyRelations??[];
  const issues=[];
  if (!Array.isArray(raw)) return {specs:[],issues:['assemblyRelations 须为数组']};
  const ids=new Set();
  const specs=[];
  for (const item of raw) {
    const valid=item && typeof item.id==='string' && item.id.trim() && !ids.has(item.id) &&
      ['whole','work','explode'].includes(item.mode) &&
      [item.from,item.to].every(t=>Number.isFinite(t)&&t>=0&&t<=1) && item.from<=item.to &&
      (item.type==='radial-ribs' ? radialSpec(item) :
        ['end-face-contact','axial-exit'].includes(item.type) &&
        ['x','y','z'].includes(item.axis) && [-1,1].includes(item.direction) &&
        Array.isArray(item.objects) && item.objects.length===2 && new Set(item.objects).size===2 &&
        item.objects.every(text) && (item.type!=='axial-exit'||item.from<item.to) &&
        Number.isFinite(item.tolerance) && item.tolerance>0);
    if (!valid) issues.push('装配关系声明无效或重复：'+(item?.id??'未命名'));
    else {ids.add(item.id);specs.push(item);}
  }
  for (const item of [...(product?.chapters??[]),...(product?.studies??[])]) {
    const label=item.title??item.label??'未命名';
    const from=item.from??item.at, to=item.to??from;
    const fact=product.facts?.find?.(fact=>fact.id===item.fact);
    const motionText=[label,item.text,item.description,fact?.text].filter(text).join(' ')
      .replace(/(?:非|无|不|未)接触/gu,'');
    const covers=spec=>spec.mode===item.mode && spec.from<=Math.min(from,to) && spec.to>=Math.max(from,to);
    if (strict && item.mode==='work' && workContact.test(motionText) &&
        (!Array.isArray(item.relations) || !specs.some(spec=>spec.type==='end-face-contact' &&
          item.relations.includes(spec.id) && covers(spec)))) {
      issues.push('工作接触镜头须绑定覆盖该区间的 end-face-contact：'+label);
    }
    if (strict && item.mode==='work' && /刮板/u.test(motionText) && /圆周阵列|放射|径向/u.test(motionText) &&
        (!Array.isArray(item.relations) || !specs.some(spec=>spec.type==='radial-ribs' &&
          item.relations.includes(spec.id) && covers(spec)))) {
      issues.push('径向刮板镜头须绑定覆盖该区间的 radial-ribs：'+label);
    }
    if (item.relations!==undefined) {
      if (!Array.isArray(item.relations) || !item.relations.length || item.relations.some(id=>!ids.has(id)))
        issues.push('镜头或观察点引用了缺失的装配关系：'+label);
      else if (Number.isFinite(from) && Number.isFinite(to) &&
          item.relations.some(id=>!specs.some(spec=>spec.id===id && spec.mode===item.mode &&
            spec.from<=Math.min(from,to) && spec.to>=Math.max(from,to))))
        issues.push('装配关系未覆盖镜头或观察点的姿态区间：'+label);
    } else if (final && ['work','explode'].includes(item.mode) &&
      Number.isFinite(item.from) && Number.isFinite(item.to) && item.from!==item.to &&
      !item.drive && !product.facts?.some(fact=>fact.id===item.fact&&fact.drive) &&
      !product.driveConnections?.some?.(spec=>spec.fact===item.fact) &&
      !(typeof item.geometryReview==='string'&&item.geometryReview.trim())) {
      issues.push('最终交付缺少运动检查项：'+label);
    }
  }
  return {specs,issues};
}

function normalizeAssemblyResult(spec,result) {
  const clamp=progress=>Math.min(spec.to,Math.max(spec.from,progress));
  function normalizePose(pose) {
    if (!pose || typeof pose!=='object' || Array.isArray(pose)) return pose;
    const normalized={...pose};
    if (pose.progress!==undefined && progressInRange(pose.progress,spec)) normalized.progress=clamp(pose.progress);
    if (spec.type!=='axial-exit') return normalized;
    // Historical measurers without exited return signed distance once the parts separate.
    if (pose.exited===undefined && Number.isFinite(pose.overlap) && Number.isFinite(pose.remaining) &&
        pose.overlap<=pose.remaining+1e-12) {
      normalized.overlap=Math.max(0,pose.overlap);
      normalized.remaining=Math.max(0,pose.remaining);
      normalized.exited=normalized.remaining<=spec.tolerance;
    }
    return normalized;
  }
  if (!result || typeof result!=='object' || Array.isArray(result)) return result;
  const normalized={...result,last:normalizePose(result.last),firstFailure:normalizePose(result.firstFailure)};
  if (result.worstProgress!==undefined && progressInRange(result.worstProgress,spec))
    normalized.worstProgress=clamp(result.worstProgress);
  return normalized;
}

function validAssemblyResult(spec,result) {
  if (result?.sampleCount!==(spec.from===spec.to?1:101)) return false;
  const tolerance=spec.tolerance;
  function validPose(pose) {
    if (typeof pose?.ok!=='boolean') return false;
    if (pose.ok ? pose.issue!==undefined || pose.code!==undefined : !text(pose.issue)) return false;
    if (spec.type==='end-face-contact') {
      return Number.isFinite(pose.gap) && typeof pose.projectedContact==='boolean' &&
        pose.ok===(pose.projectedContact && Math.abs(pose.gap)<=tolerance);
    }
    if (spec.type==='axial-exit') {
      if (![pose.overlap,pose.remaining,pose.movedSideways].every(Number.isFinite) || pose.movedSideways<0 ||
          pose.overlap<0 || pose.remaining<0 || pose.overlap>pose.remaining+1e-12 ||
          pose.exited!==(pose.remaining<=tolerance) ||
          pose.ok && pose.remaining>tolerance && pose.movedSideways>tolerance) return false;
      if (pose.overlap===0) return pose.clearance===null;
      return pose.ok ? Number.isFinite(pose.clearance) && pose.clearance>=-tolerance :
        pose.clearance===null || Number.isFinite(pose.clearance);
    }
    if (spec.type==='radial-ribs') {
      if (!Array.isArray(pose.centerCounts) || pose.centerCounts.length!==spec.centers.length ||
          !spec.centers.every((_,i)=>Number.isInteger(pose.centerCounts[i]) && pose.centerCounts[i]>=0)) return false;
      const covered=pose.centerCounts.every(count=>count>=spec.minRibsPerCenter);
      if (pose.ok) return covered;
      if (pose.code==='ribCount') return !covered;
      if (pose.code==='ribDirection') {
        return Number.isFinite(pose.angle) && pose.angle>spec.angleTolerance && pose.angle<=90 &&
          Number.isInteger(pose.center) && pose.center>=1 && pose.center<=spec.centers.length &&
          pose.centerCounts[pose.center-1]>0;
      }
      return ['ribAxisUnclear','ribCenterUnclear'].includes(pose.code);
    }
    return false;
  }
  const {firstFailure,last}=result;
  if (!validPose(last)) return false;
  if (last.progress!==undefined && (!progressInRange(last.progress,spec) ||
      Math.abs(last.progress-spec.to)>PROGRESS_EPSILON)) return false;
  if (result.worstProgress!==undefined && !progressInRange(result.worstProgress,spec)) return false;
  if (firstFailure===null) {
    if (!last.ok) return false;
  } else if (!validPose(firstFailure) || firstFailure.ok || !progressInRange(firstFailure.progress,spec)) return false;
  if (spec.type==='end-face-contact') {
    const measured=Math.max(Math.abs(last.gap),Math.abs(firstFailure?.gap??0));
    return Number.isFinite(result.worstGap) && result.worstGap>=0 &&
      result.worstGap+1e-12>=measured && (firstFailure!==null || result.worstGap<=tolerance);
  }
  if (spec.type==='axial-exit') {
    const {minClearance}=result;
    const measured=[last.clearance,firstFailure?.clearance].filter(Number.isFinite);
    if (last.ok && !last.exited) return false;
    if (minClearance===null) return firstFailure!==null && measured.length===0;
    if (!Number.isFinite(minClearance) || measured.some(value=>minClearance>value+1e-12)) return false;
    // With no actual overlap at exit, the tightest clearance observed during the motion remains the evidence.
    const lastClearance=last.clearance??minClearance;
    return firstFailure!==null || minClearance>=-tolerance && lastClearance>=-tolerance;
  }
  return true;
}

async function checkAssembly(page,specs) {
  const issues=[],samples=[];
  for (const spec of specs) {
    try {
      const measured=await page.evaluate(spec=>{
        const inspect=window.productStudio?.inspectAssemblyRelation;
        if (typeof inspect!=='function') throw Error('网页缺少装配测量接口');
        return inspect(spec);
      },spec);
      const result=normalizeAssemblyResult(spec,measured);
      if (!validAssemblyResult(spec,result)) throw Error('装配测量缺少规定样本或有效的末态、最差值及失败记录');
      samples.push({id:spec.id,type:spec.type,...result});
      if (result.firstFailure) issues.push(spec.id+' 在 '+result.firstFailure.progress+'：'+
        (result.firstFailure.issue??(result.firstFailure.projectedContact?'端面轴向间隙超容差':'端面投影未接触')));
    } catch (error) {
      issues.push(spec.id+' 无法测量：'+error.message);
    }
  }
  return {samples,issues,status:issues.length?'failed':specs.length?'passed':'not-applicable'};
}

async function artifactHash(directory, members) {
  const state=createHash('sha256');
  const sorted=members.map(file=>[path.relative(directory,file).split(path.sep).join('/'),file])
    .sort(([a],[b])=>a<b?-1:a>b?1:0);
  for (const [name,file] of sorted) {
    const digest=createHash('sha256').update(await fs.readFile(file)).digest('hex');
    state.update(JSON.stringify([name,digest])+'\n');
  }
  return state.digest('hex');
}

function deliveryDecision(layers, failed, omitted, reviews) {
  if (failed) return 'changes-required';
  if (reviews && [reviews.sourceReview,reviews.visualReview].some(value=>['pending','unverified',undefined].includes(value)))
    return 'pending-review';
  if (omitted) return 'pending-review';
  const complete=Object.values(layers).every(layer=>['passed','not-applicable'].includes(layer.status));
  return complete?'ready':'pending-review';
}

const verdict=value=>['passed','failed'].includes(value);

function validVisualReview(record,sha256) {
  if (typeof sha256!=='string' || record?.artifactSha256!==sha256 ||
      !['human','agent'].includes(record.reviewerType) || !text(record.reviewer) ||
      !text(record.evidence) || !verdict(record.status)) return false;
  const {blindGeometryCheck:blind,titleFrameCheck:frames,evidenceFiles:files}=record;
  if (!blind || blind.clean!==true || blind.orthographic!==true || blind.sameDirection!==true ||
      blind.independent!==true || !['top','section'].includes(blind.view) || !text(blind.reference) ||
      !verdict(blind.verdict) || !Array.isArray(files) || !files.length || !files.every(text) ||
      new Set(files).size!==files.length || !files.includes(blind.file)) return false;
  const observed=blind.observed;
  if (!observed || ![observed.groupCount,observed.centerCount].every(n=>Number.isInteger(n)&&n>=0) ||
      !text(observed.orientation) || !text(observed.relief)) return false;
  if (!Array.isArray(frames) || !frames.length || frames.some(frame=>!frame || !text(frame.title) ||
      !text(frame.clip) || !Number.isFinite(frame.time) || frame.time<0 || !text(frame.observation) ||
      !files.includes(frame.file) || !verdict(frame.verdict) || !Array.isArray(frame.coreParts) ||
      !frame.coreParts.length || !frame.coreParts.every(text) ||
      typeof frame.visible!=='boolean' || typeof frame.foreground!=='boolean' ||
      (frame.verdict==='passed' && !(frame.visible && frame.foreground)))) return false;
  const allPassed=blind.verdict==='passed' && frames.every(frame=>frame.verdict==='passed');
  return (record.status==='passed')===allPassed;
}

function validSourceReview(review) {
  return Boolean(review && verdict(review.status) && Array.isArray(review.findings) && review.findings.length &&
    review.findings.every(item=>item && text(item.reference) && text(item.observation) && verdict(item.verdict)) &&
    (review.status==='passed')===review.findings.every(item=>item.verdict==='passed'));
}

// Evidence is archived outside the product tree and relative to the review JSON.
async function checkVisualFiles(record, reviewPath, expectedFrames) {
  const root=await fs.realpath(path.dirname(reviewPath));
  const hashes={};
  for (const file of record.evidenceFiles) {
    const segments=file.split('/');
    if (segments.some(item=>!item || item==='.' || item==='..' || /[\\:\u0000]/u.test(item) || /[. ]$/u.test(item)) ||
        !/\.(png|jpe?g|webp)$/iu.test(file)) throw Error('复核证据路径无效：'+file);
    let target=root;
    for (const segment of segments) {
      target=path.join(target,segment);
      const entry=await fs.lstat(target);
      if (entry.isSymbolicLink()) throw Error('复核证据不能使用符号链接：'+file);
    }
    const stat=await fs.stat(target);
    if (!stat.isFile() || !stat.size) throw Error('复核证据不是非空图片：'+file);
    const image=await fs.readFile(target);
    const signature=/\.png$/iu.test(file)?image.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')):
      /\.jpe?g$/iu.test(file)?image.subarray(0,3).equals(Buffer.from('ffd8ff','hex')):
      image.toString('ascii',0,4)==='RIFF' && image.toString('ascii',8,12)==='WEBP';
    if (!signature) throw Error('复核证据图片格式无效：'+file);
    hashes[file]=createHash('sha256').update(image).digest('hex');
  }
  if (!expectedFrames.length || record.titleFrameCheck.length!==expectedFrames.length ||
      expectedFrames.some(expected=>record.titleFrameCheck.filter(frame=>frame.clip===expected.clip &&
        frame.title===expected.title && frame.time>=expected.from && frame.time<expected.to).length!==1))
    throw Error('标题复核须覆盖每个交付章节，并定位到章节内部的成片帧或网页视图');
  return hashes;
}

async function auditKeyframes(page,product,{final=false}={}) {
  const modes=['whole',...['explode','work'].filter(mode=>product?.modes?.[mode])];
  return page.evaluate(({modes,final})=>{
    const studio=window.productStudio;
    const samples=[],issues=[];
    if (typeof studio?.inspect!=='function' || typeof studio?.audit!=='function')
      return {samples,issues,coverage:'unverified'};
    const unified=typeof studio.sampleAudit==='function';
    const previous=unified ? null : studio.viewState?.();
    try {
      for (const mode of modes) for (const progress of mode==='whole'?[0]:[0,.25,.5,.75,1]) {
        const view={mode,progress,section:false,hide:[],isolate:[]};
        let state,result;
        if (unified) {
          try {
            state=studio.sampleAudit(view,{strict:true});
            result=state.audit;
          } catch (error) {
            issues.push({mode,progress,type:'samplingFailed',detail:error.message});
            samples.push({mode,progress,coverage:'unverified'});
            continue;
          }
        } else {
          state=studio.inspect(view);
          result=studio.audit({strict:true,pins:state.pins});
        }
        samples.push({mode,progress,coverage:result.coverage,geometryIssues:result.geometryIssues,
          intersections:result.intersections,boundedExemptionRatio:result.boundedExemptionRatio});
        for (const finding of result.geometryIssues??[]) {
          if (finding.severity==='error' || finding.type==='nonFinite' || finding.type==='falseCavity' ||
            final && finding.type==='pinUnbound')
            issues.push({mode,progress,...finding});
        }
        for (const hit of result.intersections??[]) {
          if (final || hit.parts?.some(id=>state.shellParts?.includes(id)))
            issues.push({mode,progress,type:'intersection',...hit});
        }
      }
    } finally {
      if (previous) studio.inspect(previous);
    }
    const coverage=samples.every(sample=>sample.coverage==='tagged-parts' &&
      typeof sample.boundedExemptionRatio==='number')?'passed':'unverified';
    return {samples,issues,coverage};
  },{modes,final});
}

module.exports={assemblySpecs,checkAssembly,artifactHash,deliveryDecision,validVisualReview,validSourceReview,
  checkVisualFiles,auditKeyframes};
