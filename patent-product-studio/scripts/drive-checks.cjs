const modes=['whole','explode','work'];
const PROGRESS_EPSILON=1e-12;

function progressInRange(progress,{from,to}) {
  return Number.isFinite(progress) && progress>=from-PROGRESS_EPSILON && progress<=to+PROGRESS_EPSILON;
}

function isDrive(item,facts) {
  return item.drive===true || facts.get(item.fact)?.drive===true;
}

function driveSpecs(product) {
  const facts=new Map((product?.facts??[]).map(fact=>[fact.id,fact]));
  const specs=product?.driveConnections??[];
  const issues=[];
  const validPoint=anchor=>typeof anchor?.object==='string' && anchor.object.trim() &&
    Array.isArray(anchor.point) && anchor.point.length===3 && anchor.point.every(Number.isFinite);
  const array=Array.isArray(specs) ? specs : [];
  if (!Array.isArray(specs)) issues.push('driveConnections 须为数组');
  for (const spec of array) {
    const valid=spec && facts.has(spec.fact) && modes.includes(spec.mode) &&
      [spec.from,spec.to].every(value=>Number.isFinite(value) && value>=0 && value<=1) &&
      spec.to>=spec.from && Number.isFinite(spec.tolerance) && spec.tolerance>0 &&
      Array.isArray(spec.ends) && spec.ends.length===2 &&
      spec.ends.every(end=>validPoint(end?.driver) && validPoint(end?.joint) && end.driver.object!==end.joint.object) &&
      !spec.ends.some(end=>spec.ends.some(other=>end.driver.object===other.joint.object)) &&
      new Set(spec.ends.map(end=>JSON.stringify(end.driver))).size===2 &&
      new Set(spec.ends.map(end=>JSON.stringify(end.joint))).size===2;
    if (!valid) issues.push('驱动连接声明无效：'+(spec?.fact??'缺少 fact'));
  }
  for (const item of [...(product?.chapters??[]),...(product?.studies??[])]) {
    const related=item.fact ? array.filter(spec=>spec?.fact===item.fact) : [];
    if (!isDrive(item,facts) && !related.length) continue;
    const label=item.title??item.label??item.fact??'未命名';
    if (!related.length) issues.push('驱动分镜或观察点缺少双端连接声明：'+label);
    // Work chapters declare the pose interval directly. A disassembly can refer to
    // the corresponding assembled pose in another mode.
    if (item.mode==='work' && related.length) {
      const from=item.from??item.at, to=item.to??from;
      if ([from,to].every(Number.isFinite) && !related.some(spec=>spec.mode==='work' &&
          spec.from<=Math.min(from,to) && spec.to>=Math.max(from,to))) {
        issues.push('驱动连接声明未覆盖该原理镜头或观察点的实际行程：'+label);
      }
    }
  }
  return {issues:[...new Set(issues)],specs:array};
}

async function checkDrive(page,specs) {
  if (!specs.length) {
    return {status:'unverified',reason:'no-drive-declarations',note:'驱动连接未验证'};
  }
  const samples=[];
  const issues=[];
  for (const spec of specs) {
    try {
      const result=await page.evaluate(spec=>{
        const inspect=window.productStudio.inspectDriveConnection;
        if (typeof inspect!=='function') throw Error('页面缺少驱动连接测量入口');
        return inspect(spec);
      },spec);
      const worst=result?.worst;
      if (result?.sampleCount!==(spec.from===spec.to?1:101) || !worst || typeof worst!=='object' || Array.isArray(worst) ||
          !Number.isFinite(worst.distance) || worst.distance<0 ||
          !progressInRange(worst.progress,spec) ||
          !Number.isInteger(worst.end) || worst.end<1 || worst.end>spec.ends.length) {
        throw Error('驱动测量缺少规定样本或有效的最差端点数据');
      }
      let distance=worst.distance;
      if (worst.driver!==undefined || worst.joint!==undefined) {
        const validPoint=point=>Array.isArray(point) && point.length===3 &&
          [point[0],point[1],point[2]].every(Number.isFinite);
        if (!validPoint(worst.driver) || !validPoint(worst.joint)) throw Error('驱动测量缺少有效的双端世界坐标');
        const actualDistance=Math.hypot(...worst.driver.map((value,i)=>value-worst.joint[i]));
        if (!Number.isFinite(actualDistance) || Math.abs(actualDistance-worst.distance)>Math.max(1e-6,worst.distance*1e-6))
          throw Error('驱动测量的端点坐标与距离不一致');
        distance=Math.max(actualDistance,distance);
      }
      const progress=Math.min(spec.to,Math.max(spec.from,worst.progress));
      const record={fact:spec.fact,mode:spec.mode,from:spec.from,to:spec.to,tolerance:spec.tolerance,
        ...result,worst:{...worst,progress}};
      samples.push(record);
      if (distance>spec.tolerance) {
        issues.push(spec.fact+' 在 '+spec.mode+' '+progress+' 的第 '+worst.end+
          ' 端脱节，距离 '+distance+'（模型单位），容差 '+spec.tolerance);
      }
    } catch (error) {
      issues.push(spec.fact+' 无法测量：'+error.message);
    }
  }
  return {status:issues.length?'failed':'passed',samples,issues,
    note:'几何层测量已声明驱动的两个端点，仍须目视核对装配与动作画面。'};
}

module.exports={isDrive,driveSpecs,checkDrive,progressInRange,PROGRESS_EPSILON};
