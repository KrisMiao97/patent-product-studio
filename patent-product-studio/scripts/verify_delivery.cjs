/* Verify a trusted final offline project and retain observed delivery statistics. */
const fs = require('node:fs/promises');
const {existsSync}=require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {isDeepStrictEqual}=require('node:util');
const {pathToFileURL,fileURLToPath} = require('node:url');
const {checkReferences}=require('./delivery-refs.cjs');
const {checkShots}=require('./shot-checks.cjs');
const {parseRegistry,filmName} = require('./film-index.cjs');
const {launchBrowser,resolveFfmpeg}=require('./runtime-tools.cjs');
const {assemblySpecs,checkAssembly,artifactHash,deliveryDecision,validVisualReview,validSourceReview,
  checkVisualFiles,auditKeyframes}=require('./assembly-delivery.cjs');
const {readDeclaration,validateEvidence,evidenceImages}=require('./delivery-data.cjs');
const {isDrive,driveSpecs,checkDrive}=require('./drive-checks.cjs');
const nativeAudit=path.join(__dirname,'../templates/shared/audit.js');
const {pinOwnerIssue}=require(existsSync(nativeAudit)?nativeAudit:'../templates/shared--audit.js');

const promotion = /app-u\.jingsocial\.com\/surl\/dcbC6k7e|open\.zhihuiya\.com\/devportal\/guides\/mcp-installation|申请智慧芽\s*MCP\s*积分|智慧芽\s*MCP\s*官方配置教程/iu;

async function files(directory) {
  const names=[];
  for (const entry of await fs.readdir(directory,{withFileTypes:true})) {
    const file=path.join(directory,entry.name);
    if (entry.isSymbolicLink()) throw Error('最终包包含符号链接：'+file);
    if (entry.isDirectory()) names.push(...await files(file));
    else if (entry.isFile()) names.push(file);
  }
  return names.sort();
}

function ffmpeg(executable,args) {
  const result=spawnSync(executable,['-nostdin','-hide_banner',...args],
    {encoding:'utf8',maxBuffer:8*1024*1024,windowsHide:true,timeout:120000});
  if (result.error) throw Error('无法运行 FFmpeg，可设置 FFMPEG：'+result.error.message);
  if (result.status!==0) throw Error(result.stderr.trim()||'FFmpeg 解码失败');
  return result.stderr;
}

function extractFrames(executable,file,chapters,duration) {
  const metadata=ffmpeg(executable,['-v','info','-xerror','-nostats','-progress','pipe:2',
    '-i',file,'-map','0:v:0','-f','null','-']);
  const stream=metadata.split(/\r?\n/).find(line=>/Stream .*Video:/.test(line));
  const measured=metadata.match(/Duration: (\d+):(\d+):([\d.]+)/);
  const fps=Number(stream?.match(/([\d.]+) fps\b/)?.[1]);
  if (!fps || !measured) throw Error('无法确定成片的帧率和时长：'+file);
  const actualDuration=Number(measured[1])*3600+Number(measured[2])*60+Number(measured[3]);
  if (Number.isFinite(duration) && Math.abs(actualDuration-duration)>1/fps+.011) throw Error('影片时长与网页完整分镜不同：'+file);
  const decoded=[...metadata.matchAll(/^frame=(\d+)\s*$/gm)].at(-1);
  const frameCount=Number(decoded?.[1]);
  if (!(frameCount>0) || Math.abs(frameCount/fps-actualDuration)>.5/fps+.011)
    throw Error('整片解码后的帧数与容器时长不一致：'+file);
  const dimensions=stream?.match(/\b(\d{2,5})x(\d{2,5})\b/);
  if (!dimensions) throw Error('无法读取成片尺寸：'+file);
  const width=Number(dimensions[1]),height=Number(dimensions[2]);
  const last=frameCount-1;
  const firstAt=time=>Math.ceil(time*fps-1e-7);
  const boundaries=chapters.flatMap(chapter=>Number.isFinite(chapter.detailUntil) ?
    [chapter,{at:chapter.detailUntil,title:chapter.title+' · 章内视图切换'}] : [chapter]).sort((a,b)=>a.at-b.at);
  const cuts=boundaries.slice(1).map((chapter,i)=>{
    const frame=firstAt(chapter.at);
    const next=firstAt(boundaries[i+2]?.at??actualDuration);
    const stable=Math.min(next-1,firstAt(chapter.at+.36));
    const frames=[...new Set([frame-1,frame,frame+1,stable]
      .map(index=>Math.min(last,Math.max(0,index))))];
    return {at:chapter.at,title:chapter.title,frames};
  });
  return {fps,width,height,frameCount,duration:actualDuration,cuts};
}

async function extractEvidence(executable,file,clip,dir,checks) {
  const {fps,cuts}=clip;
  const selected=checks.shots.flatMap(shot=>[shot.worst.frame,...shot.checkpoints.map(item=>item.frame)]);
  const wanted=[...new Set([...cuts.flatMap(cut=>cut.frames),...selected])].sort((a,b)=>a-b);
  if (wanted.length) {
    const select=wanted.map(frame=>'eq(n\\,'+frame+')').join('+');
    ffmpeg(executable,['-v','error','-xerror','-i',file,'-map','0:v:0','-vf',
      'select='+select+',scale=560:-2','-fps_mode','passthrough','-start_number','0',
      path.join(dir,'frame-%04d.png')]);
    const images=(await fs.readdir(dir)).filter(name=>/^frame-\d{4,}\.png$/.test(name));
    if (images.length!==wanted.length) throw Error('FFmpeg 抽帧数量不符，应有 '+wanted.length+' 张，实际 '+images.length+' 张');
  }
  return {cuts,wanted,selected};
}

async function renderContactSheet(browser, dir, result) {
  if (!result.cuts.length && !result.selected.length) return null;
  const rows=[];
  const groups=[...result.cuts];
  if (result.selected.length) groups.push({at:'构图回归',title:'最小边距与指定时间',frames:[...new Set(result.selected)]});
  for (const cut of groups) {
    const images=[];
    for (const frame of cut.frames) {
      const index=result.wanted.indexOf(frame);
      const data=await fs.readFile(path.join(dir,'frame-'+String(index).padStart(4,'0')+'.png'));
      images.push({src:'data:image/png;base64,'+data.toString('base64'),label:(frame/result.fps).toFixed(3)+' s'});
    }
    rows.push({title:cut.at+' s · '+cut.title,images});
  }
  const page=await browser.newPage({viewport:{width:1160,height:800},offline:true});
  try {
    await page.setContent('<meta charset="utf-8"><style>body{margin:16px;background:#fff;color:#182322;font:16px sans-serif}'+
      'section{margin-bottom:16px}h2{font-size:16px;margin:0 0 6px}article{display:flex;gap:8px}figure{margin:0}img{width:550px;display:block}</style>');
    await page.evaluate(async entries=>{
      for (const row of entries) {
        const section=document.createElement('section'), title=document.createElement('h2'), pair=document.createElement('article');
        title.textContent=row.title;
        section.append(title,pair);
        document.body.append(section);
        for (const item of row.images) {
          const figure=document.createElement('figure'), img=document.createElement('img'), caption=document.createElement('figcaption');
          img.src=item.src;
          caption.textContent=item.label;
          figure.append(img,caption);
          pair.append(figure);
          await img.decode();
        }
      }
    },rows);
    await page.screenshot({path:path.join(dir,'切点对比.png'),fullPage:true});
    for (const [i] of result.wanted.entries()) await fs.unlink(path.join(dir,'frame-'+String(i).padStart(4,'0')+'.png'));
    return '切点对比.png';
  } finally { await page.close(); }
}

async function checkLink(page, selector, directory, name) {
  const entry=page.locator(selector + ':visible');
  if (await entry.count()!==1) throw Error('应显示一个影片播放入口：'+name);
  const href=await entry.evaluate(link=>link.href);
  if (path.resolve(fileURLToPath(href))!==path.join(directory,name)) throw Error('播放入口指向错误文件：'+href);
  // Chromium can hand MP4 off as a download. Observe the click's local media request;
  // first-frame decode is verified separately with FFmpeg.
  const hit=page.waitForRequest(request=>request.url()===href,{timeout:8000});
  await Promise.all([hit,entry.click({noWaitAfter:true})]);
}

function checkWorkEvidence(product, {requireWorkEvidence=false, strict=false}={}) {
  const issues=[], warnings=[];
  const findings=strict ? issues : warnings;
  const text=value=>typeof value==='string' && Boolean(value.trim());
  const modes=['whole','explode','work'];
  const items=[
    ...(product?.chapters??[]).map((chapter,index)=>[chapter,'分镜 '+(Number.isFinite(chapter.at) ? chapter.at+' 秒' : '#'+(index+1))]),
    ...(product?.studies??[]).map((study,index)=>[study,'观察点 #'+(index+1)])
  ];
  const facts=new Map((product?.facts??[]).map(fact=>[fact.id,fact]));
  const configured=new Set(Array.isArray(product?.driveConnections) ? product.driveConnections.map(spec=>spec?.fact) : []);
  const driving=item=>isDrive(item,facts) || Boolean(item.fact && configured.has(item.fact));
  const workItems=items.filter(([item])=>item.mode==='work' || driving(item));
  if (requireWorkEvidence) {
    if (!product) findings.push('主动作证据检查需要单产品 PRODUCT 数据。');
    for (const [item,label] of items) {
      if (!modes.includes(item.mode)) findings.push(label+'的 mode 无效，请填写 whole、explode 或 work。');
    }
    if (Object.hasOwn(product?.modes??{},'work') && !items.some(([item])=>item.mode==='work'))
      findings.push('项目开放了原理模式，请登记至少一个原理分镜或观察点的证据。');
  }
  const sources=new Set((product?.sources??[]).map(source=>source.id));
  let checkedItems=0;
  for (const [item,kind] of workItems) {
    const fact=facts.get(item.fact);
    if (!requireWorkEvidence && !driving(item) && (!fact || !Object.hasOwn(fact,'assumed'))) continue;
    checkedItems++;
    const label='原理'+kind+'「'+(item.title||item.label||'未命名')+'」';
    if (!fact) {
      findings.push(label+'缺少有效的 fact 绑定：'+(item.fact||'未填写'));
      continue;
    }
    if (!Array.isArray(fact.refs) || !fact.refs.length ||
        !fact.refs.every(ref=>ref && sources.has(ref.id) && text(ref.kind) && text(ref.where)))
      findings.push(label+'缺少可定位的原始依据，请填写来源编号、材料类型和具体图号或段落等位置。');
    if (['教学示意','细节未知'].includes(fact.status))
      findings.push(label+'的结论为「'+fact.status+'」，请补查、缩题或换候选。');
    if (!Array.isArray(fact.assumed) || !fact.assumed.every(text)) {
      findings.push(label+'缺少有效的 assumed 声明。完成换设定测试后填写影响答案的假设，无此类假设时填空数组。');
    } else if (fact.assumed.length) {
      findings.push(label+'含有会改变观众答案的核心假设：'+fact.assumed.join('、')+'。请补查、缩题或换候选。');
    }
  }
  if (!checkedItems && !requireWorkEvidence) return null;
  return {issues,warnings,checkedItems,basis:'author-declared',
    sourceReview:checkedItems ? 'pending' : 'not-applicable',
    note:'引用的附图是否真实画出关键铰点或动作，仍须对照原图原文复核。'};
}


function unverified(reason,note) {
  return {status:'unverified',reason,...(note?{note}:{})};
}

function evidenceCheck(product,entryPage,options) {
  try {
    const declarations=driveSpecs(product);
    const workEvidence=checkWorkEvidence(product,options);
    const issues=[...declarations.issues,...(workEvidence?.issues??[])];
    if (product) {
      try { validateEvidence(product,entryPage); }
      catch (error) { issues.push(error.message); }
    }
    return {issues,workEvidence,declarations};
  } catch (error) {
    return {issues:[error.message],declarations:{issues:[error.message],specs:[]}};
  }
}

function checkTimeline(chapters,duration) {
  if (!chapters.length || chapters[0].at!==0 || chapters.some((chapter,index)=>
    !Number.isFinite(chapter.at) || chapter.at>=duration || (index && chapter.at<=chapters[index-1].at))) {
    throw Error('影片需公开从零开始且严格递增的分镜时间点');
  }
}

function shotsFor(specs,key) {
  return Array.isArray(specs) ? (key==='single'?specs:undefined) : specs?.[key];
}

function hasShots(spec) {
  return spec!==undefined && (!Array.isArray(spec) || spec.length>0);
}

async function inspectPage(browser,entryPage,members,entries,legacyShotKeys) {
  const errors=[], requests=[];
  async function newObservedPage() {
    const page=await browser.newPage({offline:true,viewport:{width:1600,height:900}});
    page.on('pageerror',error=>errors.push(error.message));
    page.on('request',request=>{if (/^https?:/.test(request.url())) requests.push(request.url());});
    return page;
  }
  const page=await newObservedPage();
  const url=pathToFileURL(entryPage).href, directory=path.dirname(entryPage);
  function checkErrors() {
    if (errors.length || requests.length) throw Error('离线页面错误或外部请求：'+[...errors,...requests].join('\n'));
  }
  let legacyFilm;
  async function probeFilmOnly() {
    for (const key of legacyShotKeys) {
      const probe=await newObservedPage();
      const filmURL=new URL(url);
      filmURL.searchParams.set('film','1');
      if (key!=='single') filmURL.searchParams.set('comparison',key);
      try {
        await probe.goto(filmURL.href);
        checkErrors();
        try {
          await probe.waitForFunction(()=>window.productStudioError ||
            typeof window.productStudio?.renderAt==='function',null,{timeout:10000});
        } catch (error) {
          checkErrors();
          if (error.name!=='TimeoutError') throw error;
          continue;
        }
        const film=await probe.evaluate(()=>({error:window.productStudioError,duration:window.productStudio?.duration}));
        checkErrors();
        if (film.error) throw Error(film.error);
        return {duration:film.duration};
      } finally { await probe.close(); }
    }
    return null;
  }
  const open=async(target=page)=>{
    await target.goto(url);
    checkErrors();
    if (!legacyFilm) {
      try {
        await target.waitForFunction(()=>window.productStudioError || typeof window.productStudio?.inspect==='function' ||
          (typeof window.productStudio?.renderAt==='function' && Number.isFinite(window.productStudio.duration)),
        null,{timeout:10000});
      } catch (error) {
        checkErrors();
        if (error.name!=='TimeoutError' || !legacyShotKeys.length) throw error;
        legacyFilm=await probeFilmOnly();
        if (!legacyFilm) throw error;
      }
    }
    const error=await target.evaluate(()=>window.productStudioError);
    if (error) throw Error(error);
    checkErrors();
  };
  try {
    await open();
    const evidence=page.locator('#evidenceLink:visible');
    if (await evidence.count()) {
      const expectedEvidence=await evidence.evaluate(link=>link.href);
      await Promise.all([page.waitForURL(expectedEvidence,{waitUntil:'load'}),evidence.click()]);
      const evidencePath=fileURLToPath(page.url());
      const errorBox=page.locator('#error');
      if (await errorBox.count()===1 && await errorBox.innerText()) throw Error(await errorBox.innerText());
      if (path.dirname(await fs.realpath(evidencePath))!==directory || await errorBox.count()!==1 ||
          !await page.locator('#facts article, #reading article, #scope:not(:empty)').count())
        throw Error('图解依据页缺失或加载失败');
      const back=page.getByRole('link',{name:'返回三维图解'});
      const expectedReturn=await back.evaluate(link=>link.href);
      await Promise.all([page.waitForURL(expectedReturn,{waitUntil:'load'}),back.click()]);
      if (await fs.realpath(fileURLToPath(page.url()))!==entryPage)
        throw Error('图解依据页未返回指定的三维图解入口');
      await open();
    }
    const project=await page.evaluate(legacyFilm=>{
      const product=window.PRODUCT, compare=window.PRODUCT_COMPARISON, api=window.productStudio;
      const canInspect=typeof api?.inspect==='function';
      return {duration:api?.duration??legacyFilm?.duration, canInspect,
        canRender:typeof api?.renderAt==='function' || Boolean(legacyFilm),
        studies:!canInspect ? null : product ? (product.studies?.length??0) : (window.pressStudies?.length??null),
        chapters:product?.chapters??api?.chapters??[], comparison:compare?.experiments?.map(item=>({id:item.id,chapters:item.phases})),
        registered:Object.entries(window.productFilms??{}),
        workProduct:product ? JSON.parse(JSON.stringify(product)) : null};
    },legacyFilm);
    const imageRefs=await page.evaluate(()=>{
      const product=window.PRODUCT;
      const phases=(window.PRODUCT_COMPARISON?.experiments??[]).flatMap(item=>item.phases??[]);
      return [
        ...(product?.studies??window.pressStudies??[]).map(item=>item.figure),
        ...(product?.chapters??[]).map(item=>item.figure),
        ...phases.flatMap(item=>item.plates??[])
      ].filter(figure=>figure?.src).map(figure=>figure.src);
    });
    const knownFiles=new Set(members);
    for (const ref of new Set(imageRefs)) {
      const href=new URL(ref,url).href;
      if (!href.startsWith('file:') || !knownFiles.has(fileURLToPath(href)))
        throw Error('观察点或影片引用的本地图缺失：'+href);
      await page.evaluate(async source=>{
        const image=new Image(); image.src=source; await image.decode();
      },href);
    }
    const pins={},pinIssues=[];
    if (project.studies!==null) {
      const buttons=page.locator('#study .studyNav button');
      if (await buttons.count()!==project.studies) throw Error('观察点按钮与 PRODUCT.studies 数量不一致');
      for (let i=0;i<project.studies;i++) {
        const btn=buttons.nth(i);
        await btn.click();
        const matched=await page.evaluate(index=>{
          const expected=(window.PRODUCT?.studies??window.pressStudies)[index];
          const api=window.productStudio;
          const state=api.captureState?.()??api.viewState();
          return state.mode===expected.mode && Math.abs(state.progress-expected.at)<1e-8 &&
            document.querySelector('#study article h4')?.textContent===expected.title &&
            document.querySelector('#parts [aria-pressed="true"]')?.dataset.id===expected.part &&
            (expected.view?.length!==5 || state.targetZ===expected.view[4]) &&
            (expected.focus===undefined || state.focus===expected.focus) &&
            (expected.section===undefined || state.section===expected.section) &&
            (expected.shellMode===undefined || state.shellMode===expected.shellMode);
        },i);
        if (!matched || await btn.getAttribute('aria-pressed')!=='true') throw Error('观察点定位失败：'+i);
      }
    }
    if (project.studies!==null) {
      for (const mode of ['whole','explode','work']) {
        let count=0;
        for (const progress of [0,.25,.5,.75,1]) {
          const sample=await page.evaluate(({mode,progress})=>{
            const {yaw,pitch}=window.PRODUCT?.camera??{};
            const api=window.productStudio;
            const view={mode,progress,yaw,pitch,zoom:1,targetY:null};
            const sampled=api.sampleAudit?.({...view,targetZ:null},false);
            const state=sampled??api.inspect(view);
            if (window.PRODUCT && (!Array.isArray(state.pins) || state.pins.some(([label,point])=>!label ||
                point?.length!==3 || !point.every(Number.isFinite)))) throw Error('标注需要标签和有限三维坐标');
            const labels=[...document.querySelectorAll('#studioPins .marker, #annotations .pin')];
            const count=sampled?.visiblePinCount??labels.filter(label=>getComputedStyle(label).visibility==='visible' &&
              getComputedStyle(label).display!=='none').length;
            return {count,pins:window.PRODUCT?state.pins:[]};
          },{mode,progress});
          count=Math.max(count,sample.count);
          for (const pin of sample.pins) {
            const issue=pinOwnerIssue(pin);
            if (issue) pinIssues.push({mode,progress,...issue});
          }
        }
        if (!count) throw Error(mode+' 模式在全部采样姿态中缺少可见 3D 标注');
        pins[mode]=count;
      }
    }


    if (JSON.stringify(entries)!==JSON.stringify(project.registered))
      throw Error('网页与 films.js 的影片登记不相同');
    for (const [key,value] of entries) {
      const name=filmName(value);
      const comparison=project.comparison?.find(item=>item.id===key);
      if (project.comparison ? !comparison : key!=='single') throw Error('无对应影片入口：'+key);
      // An MP4 can take over its tab. Keep the inspected model available for geometry checks.
      const playback=await newObservedPage();
      try {
        await open(playback);
        if (comparison) await playback.locator('#presets button[data-id="'+key+'"]').click();
        await checkLink(playback,comparison?'#filmLink':'[data-single-film]',directory,name);
      } finally {
        await playback.close();
      }
    }
    checkErrors();
    return {project,imageRefs,pins,pinIssues,page,checkErrors};
  } catch (error) {
    checkErrors();
    throw error;
  }
}

function expectedTitleFrames(runtime,stats,product) {
  const project=runtime?.project;
  const clips=stats.clips.length?stats.clips:[{key:'single',duration:project?.duration??product?.duration}];
  return clips.flatMap(clip=>{
    const chapters=project?.comparison?.find(item=>item.id===clip.key)?.chapters??
      project?.chapters??product?.chapters??[];
    return chapters.map((chapter,index)=>({clip:clip.key??'single',title:chapter.title,from:chapter.at,
      to:chapters[index+1]?.at??clip.duration}));
  });
}

function applyPinIssues(stats,pinIssues,final) {
  stats.pinIssues=pinIssues.map(issue=>({...issue,severity:final?'error':'warning'}));
  if (!stats.pinIssues.length) return;
  const detail='pinUnbound：'+stats.pinIssues.length+' 条采样标注缺少部件 ID，详见 pinIssues';
  if (!final) return detail;
  const geometry=stats.layers.geometry;
  geometry.status='failed';
  geometry.issues=[...(geometry.issues??[]),detail];
}

async function verify(entryPage, output, options) {
  const {webOnly,strict,checksPath,requireWorkEvidence,staticOnly,final,visualReviewPath}=options;
  try {
    if ((await fs.lstat(entryPage)).isSymbolicLink()) throw Error('图解入口不能是符号链接');
    entryPage=await fs.realpath(entryPage);
  }
  catch (error) {
    if (error.code==='ENOENT') throw Error('找不到指定的三维图解入口：'+entryPage);
    throw error;
  }
  const directory=path.dirname(entryPage);
  output=path.resolve(output);
  if (output===directory || directory.startsWith(output+path.sep) || output.startsWith(directory+path.sep)) throw Error('验收输出须另选目录');
  const members=await files(directory);
  const startingHash=final?await artifactHash(directory,members):null;
  const names=members.map(file=>path.relative(directory,file).split(path.sep).join('/'));
  const namedEntry=/^[^/]+-三维(?:对比)?图解\.html$/iu;
  if (names.includes('index.html') && names.some(name=>namedEntry.test(name)))
    throw Error('同一交付目录同时包含旧版 index.html 和产品命名的主页面，请核对打包目录');
  if (path.basename(entryPage)!=='index.html' && !namedEntry.test(path.basename(entryPage)))
    throw Error('请传入产品名称-三维图解.html、产品名称-三维对比图解.html 或旧版 index.html');
  const figures=names.filter(file=>file.startsWith('figures/'));
  const mp4Files=names.filter(file=>/\.mp4$/i.test(file));

  const entry=path.basename(entryPage);
  const declaration=await readDeclaration(directory,names);
  const stats={schemaVersion:2,inspection:'browser',staticReason:null,delivery:webOnly?'web-only':'web-and-mp4',
    observations:null,pinSamples:{},figures,mp4Files,chapterCount:null,clips:[],visualReview:'pending',
    ...(final?{final:true,sourceReview:'pending'}:{}),
    declaration:{status:declaration.status,...(declaration.detail?{detail:declaration.detail}:{})},
    unverified:[],layers:{}};
  const {layers}=stats;
  layers.references={status:'unverified'};
  layers.web=unverified('not-run');
  layers.geometry=unverified('not-run','驱动连接未验证');
  layers.film=unverified('not-run');
  layers.visual=unverified('manual-review');
  const fileIssues=[];
  const contractIssues=[];
  for (const file of members.filter(file=>/\.(html?|css|[cm]?js|md|txt|json|srt|vtt|svg)$/i.test(file))) {
    if (promotion.test(await fs.readFile(file,'utf8'))) {
      fileIssues.push({file:path.relative(directory,file),code:'chat-only-promotion'});
    }
  }
  async function readJson(file) {
    try { return JSON.parse(await fs.readFile(file,'utf8')); }
    catch(error) {
      if (error.code!=='ENOENT' || file===checksPath) fileIssues.push({file:path.basename(file),code:'invalid-json',detail:error.message});
      return null;
    }
  }
  const manifest=await readJson(path.join(directory,'delivery.json'));
  const specs=checksPath ? (await readJson(checksPath))?.shots : manifest?.shots;
  let entries=[];
  try {
    if (names.includes('films.js')) entries=parseRegistry(await fs.readFile(path.join(directory,'films.js'),'utf8'));
    if (entries.length!==new Map(entries).size) throw Error('films.js 有重复登记');
  } catch (error) { contractIssues.push(error.message); }
  const registered=new Set(entries.map(([,value])=>filmName(value)));
  const legacyShotKeys=entries.filter(([key,value])=>mp4Files.includes(filmName(value)) &&
    hasShots(shotsFor(specs,key))).map(([key])=>key);
  if (webOnly && (entries.length || mp4Files.length)) contractIssues.push('仅网页交付仍含影片文件或登记');
  if (mp4Files.some(name=>!registered.has(name))) contractIssues.push('包内有未在 films.js 登记的 MP4');
  let browser, stage;
  try {
    await fs.mkdir(path.dirname(output),{recursive:true});
    stage=await fs.mkdtemp(path.join(path.dirname(output),'.studio-verification-'));
    let runtime, environment;
    if (!staticOnly) {
      try {
        environment=await launchBrowser();
        browser=environment.browser;
      } catch (error) {
        layers.web={status:'failed',detail:error.message};
      }
    }
    if (staticOnly || environment?.reason) {
      stats.inspection='static';
      stats.staticReason=staticOnly?'explicit':environment.reason;
      if (environment?.detail) stats.environmentDetail=environment.detail;
      layers.web=unverified(stats.staticReason,'WebGL 与网页交互未执行');
      layers.geometry=unverified(stats.staticReason,'驱动连接未验证');
      layers.visual=unverified(stats.staticReason,'动作画面与视觉复核未执行');
      stats.unverified.push('浏览器动态生成的引用与实际页面行为');
    }
    if (browser) {
      try {
        runtime=await inspectPage(browser,entryPage,members,entries,legacyShotKeys);
        layers.web=runtime.project.canInspect ? {status:'passed'} :
          unverified('legacy-no-inspect','旧网页提供影片渲染，观察点、标注与网页交互未核验');
        if (!runtime.project.canInspect) stats.unverified.push(layers.web.note);
        stats.observations=runtime.project.studies;
        stats.pinSamples=runtime.pins;
      } catch (error) {
        layers.web={status:'failed',detail:error.message};
        layers.geometry=unverified('web-runtime-failed','驱动连接未验证');
      }
    }
    const product=runtime?.project.workProduct??declaration.value;
    const images=[...new Set([...(runtime?.imageRefs??[]),...evidenceImages(product)])];
    const evidence=evidenceCheck(product,entryPage,{strict,requireWorkEvidence:requireWorkEvidence && Boolean(product)});
    if (declaration.status==='invalid') evidence.issues.push('静态声明无效：'+declaration.detail);
    if (!product && requireWorkEvidence) evidence.issues.push('所请求的主动作证据缺少可读取的单产品声明');
    if (runtime?.project.workProduct && declaration.value &&
        !isDeepStrictEqual(runtime.project.workProduct,declaration.value)) {
      evidence.issues.push('运行时 PRODUCT 数据与静态声明有差异');
    }
    stats.chapterCount=runtime?.project.comparison ? null : (runtime?.project.chapters??product?.chapters)?.length??null;
    stats.references=await checkReferences(directory,names,{strict,entry,modelRefs:images,
      sourceRefs:Array.isArray(product?.sources) ? product.sources.map(source=>source?.url) : [],
      resourceRefs:product?.resources});
    stats.references.issues.push(...fileIssues);
    if (stats.references.distribution==='unverified') stats.unverified.push('缺少分发文件清单，包内额外文件未全面核对');
    if (evidence.workEvidence) {
      stats.workEvidence=evidence.workEvidence;
      for (const warning of evidence.workEvidence.warnings) console.error(warning);
    }
    if (!product && !runtime) stats.unverified.push('本包没有可静态读取的 PRODUCT 声明，技术结论与动态附图未核');
    layers.references={status:stats.references.issues.length?'failed':'passed',coverage:runtime?'declared-and-observed':'declared-only'};
    const assembly=assemblySpecs(product,{final,strict});
    if (assembly.issues.length) layers.geometry={status:'failed',issues:assembly.issues};
    if (runtime) {
      const {page,checkErrors}=runtime;
      try {
        const declarationIssues=[...evidence.declarations.issues,...assembly.issues];
        if (strict && product && !runtime.project.comparison) {
          try {
            stats.geometryAudit=await auditKeyframes(page,product,{final});
          } catch (error) {
            stats.geometryAudit={samples:[],issues:[],coverage:'unverified',detail:error.message};
          }
        }
        if (declarationIssues.length) layers.geometry={status:'failed',issues:declarationIssues};
        else {
          const drive=await checkDrive(page,evidence.declarations.specs);
          const relations=await checkAssembly(page,assembly.specs);
          layers.geometry=drive;
          if (assembly.specs.length) {
            const issues=[...(drive.issues??[]),...relations.issues];
            if (!relations.issues.length && relations.samples.length!==assembly.specs.length)
              issues.push('声明的装配关系缺少实测样本');
            layers.geometry={...drive,status:drive.status==='failed' || relations.status!=='passed' || issues.length?'failed':'passed',
              issues,relations:relations.samples};
            if (drive.status==='unverified') {
              delete layers.geometry.reason;
              layers.geometry.note=issues.length?'装配关系验收失败':'已测声明的装配关系';
            }
          }
        }
        const audit=stats.geometryAudit;
        if (audit?.issues.length) {
          layers.geometry.status='failed';
          layers.geometry.issues=[...(layers.geometry.issues??[]),...audit.issues.map(item=>
            item.mode+' '+item.progress+' '+item.type+' '+(item.label??item.mesh??item.parts?.join('/')??'')+
            (item.detail?' · '+item.detail:''))];
        } else if (final && audit?.coverage==='unverified' && layers.geometry.status!=='failed') {
          layers.geometry={...layers.geometry,status:'unverified',reason:'keyframe-coverage'};
          stats.unverified.push('关键帧审计缺少 v1.6.6 运行时或有效的部件网格');
        }
        checkErrors();
        if (runtime.project.workProduct && declaration.value) {
          const current=await page.evaluate(()=>JSON.parse(JSON.stringify(window.PRODUCT??null)));
          if (!isDeepStrictEqual(current,declaration.value))
            evidence.issues.push('执行观察点与采样后，运行时 PRODUCT 数据与静态声明有差异');
        }
      } catch (error) {
        layers.web={status:'failed',detail:error.message};
        layers.geometry=unverified('web-runtime-failed','驱动连接未验证');
      }
    }
    layers.evidence={status:evidence.issues.length?'failed':product?'passed':'unverified',issues:evidence.issues};
    if (runtime?.project.workProduct && !runtime.project.comparison) {
      const warning=applyPinIssues(stats,runtime.pinIssues,final);
      if (warning) console.error(warning);
    }
    const filmIssues=[];
    const omitted=!webOnly && entries.length===0 && mp4Files.length===0;
    const ff=mp4Files.length?resolveFfmpeg(false):null;
    if (omitted) layers.film=unverified('missing-deliverable','约定含 MP4，影片未生成，属于部分交付');
    else if (!mp4Files.length && !entries.length) layers.film={status:'not-applicable'};
    else if (ff && !ff.ok && !(ff.explicit && ff.spawned))
      layers.film=unverified('ffmpeg-unavailable','影片已保留，本次未解码');
    else {
      const assets=[...entries,...mp4Files.filter(name=>!registered.has(name)).map(name=>[null,encodeURIComponent(name)])];
      for (const [key,value] of assets) {
        const name=filmName(value);
        try {
          if (!mp4Files.includes(name)) throw Error('影片登记缺少对应文件：'+name);
          const comparison=runtime?.project.comparison?.find(item=>item.id===key);
          const chapters=comparison?.chapters??runtime?.project.chapters??product?.chapters??[];
          const duration=runtime?.project.duration??product?.duration;
          if (runtime?.project.canInspect || chapters.length) checkTimeline(chapters,duration);
          const result=extractFrames(ff.executable,path.join(directory,name),chapters,duration);
          if (!ff.ok) throw Error('显式 FFmpeg（'+ff.executable+'）未通过 H.264 解码能力检查：'+ff.detail);
          stats.clips.push({key,filename:name,fps:result.fps,duration:result.duration,frames:result.frameCount,
            chapterCount:chapters.length,width:result.width,height:result.height,cuts:result.cuts});
        } catch(error) { filmIssues.push({file:name,detail:error.message}); }
      }
      layers.film={status:filmIssues.length?'failed':'passed',issues:filmIssues};
    }
    const legacyFilm=layers.web.reason==='legacy-no-inspect' && runtime?.project.canRender;
    if (runtime && (layers.web.status==='passed' || legacyFilm)) {
      const shotIssues=[];
      for (const clip of stats.clips) {
        try {
          const {project}=runtime;
          const chapters=project.comparison?.find(item=>item.id===clip.key)?.chapters??project.chapters;
          const selected=shotsFor(specs,clip.key);
          if (legacyFilm && !hasShots(selected)) continue;
          const clipDir=path.join(stage,clip.key??'unregistered');
          await fs.mkdir(clipDir);
          const timing={...clip,frameCount:clip.frames};
          clip.checks=(strict || checksPath || manifest) ? await checkShots(browser,entryPage,clip.key,chapters,timing,selected) :
            {shots:[],transitions:[],issues:[]};
          shotIssues.push(...clip.checks.issues);
          let frames;
          try {
            frames=await extractEvidence(ff.executable,path.join(directory,clip.filename),timing,clipDir,clip.checks);
          } catch (error) {
            filmIssues.push({file:clip.filename,detail:error.message});
            layers.film.status='failed';
            throw error;
          }
          const sheet=await renderContactSheet(browser,clipDir,{...timing,...frames});
          clip.contactSheet=sheet ? (clip.key??'unregistered')+'/'+sheet : null;
        } catch (error) { shotIssues.push(clip.filename+'：'+error.message); }
      }
      if (shotIssues.length) layers.visual={status:'failed',issues:shotIssues,reason:'shot-check-failed'};
    }
    if (layers.web.status==='failed' && layers.visual.status==='unverified') {
      layers.visual=unverified('web-runtime-failed','动作画面与视觉复核未执行');
    }
    if (!final && layers.visual.status==='unverified' && !stats.clips.some(clip=>clip.contactSheet)) {
      stats.visualReview='unverified';
    } else if (layers.visual.status==='failed') stats.visualReview='failed';
    if (final) {
      stats.artifactSha256=await artifactHash(directory,await files(directory));
      if (stats.artifactSha256!==startingHash) contractIssues.push('验收期间交付目录发生变化，须对最终副本重新运行');
      if (visualReviewPath && layers.web.status==='passed' && ['passed','not-applicable'].includes(layers.film.status) &&
          layers.visual.status!=='failed') {
        try {
          const review=JSON.parse(await fs.readFile(visualReviewPath,'utf8'));
          if (!validVisualReview(review,stats.artifactSha256)) throw Error('缺少有效的无标签对照、逐章标题复核或包指纹');
          const evidenceFiles=await checkVisualFiles(review,visualReviewPath,expectedTitleFrames(runtime,stats,product));
          stats.visualEvidence={reviewerType:review.reviewerType,reviewer:review.reviewer,evidence:review.evidence,
            status:review.status,blindGeometryCheck:review.blindGeometryCheck,titleFrameCheck:review.titleFrameCheck,
            evidenceFiles};
          if (validSourceReview(review.sourceReview) &&
              (review.reviewerType==='human' || review.sourceReview.status==='failed')) {
            stats.sourceReview=review.sourceReview.status;
            stats.sourceEvidence=review.sourceReview.findings;
          }
          if (review.status==='failed' || review.reviewerType==='human') {
            stats.visualReview=review.status;
            layers.visual={status:review.status,reviewer:review.reviewer,evidence:review.evidence};
          } else {
            stats.unverified.push('已有代理抽帧检查，仍须人工复核成片或交互画面');
          }
        } catch (error) {
          stats.unverified.push(error.message);
        }
      }
    }
    if (final) {
      if (stats.sourceReview==='pending' && product?.sources?.length===0 &&
          product.facts?.length && product.facts.every(fact=>fact.status==='教学示意')) stats.sourceReview='not-applicable';
      if (stats.workEvidence) stats.workEvidence.sourceReview=stats.sourceReview;
      layers.source={status:stats.sourceReview};
    }
    const failed=contractIssues.length || Object.values(layers).some(layer=>layer.status==='failed');
    stats.deliveryStatus=failed?'failed':omitted?'partial':'present';
    stats.releaseStatus=deliveryDecision(layers,failed,omitted,final?stats:undefined);
    stats.deliveryIssues=contractIssues;
    await fs.writeFile(path.join(stage,'delivery-stats.json'),JSON.stringify(stats,null,2)+'\n');
    try { await fs.access(output); throw Error('请选择新的验收输出目录：'+output); }
    catch (error) { if (error.code!=='ENOENT') throw error; }
    await fs.rename(stage,output);
    stage=null;
    console.log(JSON.stringify(stats));
    if (failed) {
      for (const value of [...contractIssues,...evidence.issues,
        ...(layers.web.detail?[layers.web.detail]:[]),...(layers.geometry.issues??[]),
        ...filmIssues.map(issue=>issue.detail),...(layers.visual.issues??[]).map(issue=>typeof issue==='string'?issue:JSON.stringify(issue)),
        ...stats.references.issues.map(issue=>[issue.code,issue.file,issue.ref].filter(Boolean).join(' '))]) console.error(value);
      console.error('交付验收发现问题，详见 '+path.join(output,'delivery-stats.json'));
    }
    return failed?2:omitted?3:final && stats.releaseStatus!=='ready'?4:0;
  } finally {
    try { if (stage) await fs.rm(stage,{force:true,recursive:true}); }
    catch (error) { console.warn('清理验收临时目录失败：'+error.message); }
    try { if (browser) await browser.close(); }
    catch (error) { console.warn('关闭浏览器失败：'+error.message); }
  }
}

module.exports={checkWorkEvidence,applyPinIssues};

if (require.main===module) {
  const [page,out,...flags]=process.argv.slice(2);
  const options={};
  for (let i=0;i<flags.length;i++) {
    const flag=flags[i];
    if (flag==='--web-only') options.webOnly=true;
    else if (flag==='--static-only') options.staticOnly=true;
    else if (flag==='--strict') options.strict=true;
    else if (flag==='--final') options.final=options.strict=true;
    else if (flag==='--require-work-evidence') options.requireWorkEvidence=true;
    else if (flag==='--visual-review' && flags[i+1] && !flags[i+1].startsWith('--')) options.visualReviewPath=flags[++i];
    else if (flag==='--checks' && flags[i+1] && !flags[i+1].startsWith('--')) options.checksPath=flags[++i];
    else {console.error('无效的验收参数：'+flag);process.exitCode=1;break;}
  }
  if (options.visualReviewPath && !options.final || options.final && options.checksPath) {
    console.error('--visual-review 仅用于 --final；最终验收使用交付包内的镜头配置。');
    process.exitCode=1;
  }
  if (!page || !out || path.extname(page).toLowerCase()!=='.html') {
    console.error('node scripts/verify_delivery.cjs PAGE.html OUT_DIR [--web-only] [--static-only] [--strict] [--require-work-evidence] [--final [--visual-review REVIEW.json] | --checks SPEC.json]');
    process.exitCode=1;
  }
  if (!process.exitCode) verify(page,out,options)
    .then(code=>{process.exitCode=code;})
    .catch(error=>{console.error(error.message);process.exitCode=1;});
}
