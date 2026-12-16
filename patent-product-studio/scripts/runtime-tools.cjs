const fs = require('node:fs');
const path = require('node:path');
const {globalPaths} = require('node:module');
const {spawnSync} = require('node:child_process');
const {performance} = require('node:perf_hooks');

function browserPaths() {
  const roots = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const windows = roots.flatMap(root => ['Google/Chrome/Application/chrome.exe',
    'Microsoft/Edge/Application/msedge.exe', 'Chromium/Application/chrome.exe'].map(file => path.join(root,file)));
  const system = process.platform === 'darwin' ? ['Google Chrome','Microsoft Edge','Chromium']
    .map(app => '/Applications/'+app+'.app/Contents/MacOS/'+app) :
    ['/usr/bin/chromium','/usr/bin/chromium-browser','/usr/bin/google-chrome','/usr/bin/microsoft-edge'];
  return [...windows,...system].filter(file => fs.existsSync(file));
}

async function launchBrowser(args=['--enable-unsafe-swiftshader']) {
  const explicit=process.env.PLAYWRIGHT_MODULE;
  const search=[process.cwd(),__dirname,...globalPaths];
  for (const root of [process.env.APPDATA,process.env.HOME,process.env.USERPROFILE].filter(Boolean)) {
    search.push(path.join(root,'npm'),path.join(root,'.npm-global','lib'));
  }
  search.push(path.resolve(path.dirname(process.execPath),'..','lib'));
  let modulePath=explicit;
  if (!modulePath) {
    for (const candidate of ['playwright','playwright-core']) {
      try { modulePath=require.resolve(candidate,{paths:search}); break; }
      catch (error) { if (error.code!=='MODULE_NOT_FOUND') throw error; }
    }
  }
  if (!modulePath) return {reason:'missing-module',detail:'未找到 Playwright 或 playwright-core'};
  let chromium;
  try { ({chromium}=require(path.isAbsolute(modulePath)?modulePath:path.resolve(modulePath))); }
  catch (error) {
    if (explicit && !fs.existsSync(path.resolve(explicit))) {
      return {reason:'missing-module',detail:'PLAYWRIGHT_MODULE 无法加载：'+error.message};
    }
    throw error;
  }
  if (typeof chromium?.launch!=='function') throw Error('Playwright 模块未提供 chromium.launch');
  const custom=process.env.CHROMIUM;
  const candidates=custom ? [custom] : [...new Set([undefined,...browserPaths()])];
  const failures=[];
  for (const executablePath of candidates) {
    let browser;
    try {
      browser=await chromium.launch({headless:true,executablePath,args,timeout:10000});
      const page=await browser.newPage();
      await page.close();
      return {browser};
    } catch(error) {
      if (browser) await browser.close().catch(()=>{});
      failures.push(error.message);
    }
  }
  return {reason:'browser-launch-failed',detail:failures.join('\n')};
}

function explicitFfmpeg() {
  const raw=process.env.FFMPEG;
  return typeof raw==='string' ? raw.trim() : '';
}

function absoluteFfmpegDir(directory) {
  return path.isAbsolute(directory) && (process.platform!=='win32' || path.parse(directory).root.length>1);
}

function windowsFfmpegPaths() {
  const {LOCALAPPDATA,ProgramData,SystemDrive}=process.env;
  const locations=[];
  if (absoluteFfmpegDir(LOCALAPPDATA??''))
    locations.push(path.win32.join(LOCALAPPDATA,'Microsoft','WinGet','Links','ffmpeg.exe'));
  if (absoluteFfmpegDir(ProgramData??''))
    locations.push(path.win32.join(ProgramData,'chocolatey','bin','ffmpeg.exe'));
  if (/^[a-z]:[\\/]?$/i.test(SystemDrive??''))
    locations.push(path.win32.join(SystemDrive.slice(0,2)+path.win32.sep,'ffmpeg','bin','ffmpeg.exe'));
  return locations;
}

function ffmpegCandidates(explicit=explicitFfmpeg()) {
  if (explicit) {
    const isPath=explicit.includes('/') || explicit==='.' || explicit==='..' ||
      (process.platform==='win32' && (explicit.includes('\\') || /^[a-z]:/i.test(explicit)));
    return [isPath?path.resolve(explicit):explicit];
  }
  const locations={
    darwin:['/opt/homebrew/bin/ffmpeg','/usr/local/bin/ffmpeg'],
    linux:['/usr/bin/ffmpeg','/usr/local/bin/ffmpeg'],
    win32:process.platform==='win32'?windowsFfmpegPaths():[]
  };
  const command=process.platform==='win32'?'ffmpeg.exe':'ffmpeg';
  const search=(process.env.PATH??'').split(path.delimiter)
    .filter(absoluteFfmpegDir).map(directory=>path.join(directory,command));
  return [...new Set([...search,...(locations[process.platform]??[])])];
}

function codecNames(output) {
  const lines=(output??'').split(/\r?\n/);
  const divider=lines.findIndex(line=>/^\s*-{6,}\s*$/.test(line));
  if (divider===-1) return [];
  return lines.slice(divider+1).flatMap(line=>{
    const row=line.match(/^\s*[A-Z.]{6}\s+(\S+)(?:\s|$)/);
    return row && row[1]!=='='?[row[1]]:[];
  });
}

function resolveFfmpeg(encode=false) {
  const selected=explicitFfmpeg();
  const explicit=Boolean(selected);
  const deadline=performance.now()+20000;
  const candidates=ffmpegCandidates(selected);
  const seen=new Set();
  const failed=(executable,reason,detail,spawned=false)=>({ok:false,executable,explicit,spawned,reason,detail});
  const timedOut=executable=>failed(executable,'probe-failed','FFmpeg 探测超时');
  let unavailable, missingCodec, probeFailure;
  let lastCandidate=candidates[0]??null;
  for (const executable of candidates) {
    if (performance.now()>=deadline) return timedOut(executable);
    lastCandidate=executable;
    if (!explicit) {
      let canonical;
      try { canonical=fs.realpathSync(executable); }
      catch { canonical=path.resolve(executable); }
      const key=process.platform==='win32'?canonical.toLowerCase():canonical;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        if (!fs.statSync(executable).isFile()) continue;
      } catch (error) {
        if (error.code==='ENOENT' || error.code==='ENOTDIR')
          unavailable??=failed(executable,'missing-ffmpeg',error.message);
        else probeFailure??=failed(executable,'probe-failed',error.message);
        continue;
      }
    }
    const timeout=Math.min(10000,Math.floor(deadline-performance.now()));
    if (timeout<=0) return timedOut(executable);
    const result=spawnSync(executable,['-hide_banner',encode?'-encoders':'-decoders'],
      {encoding:'utf8',windowsHide:true,shell:false,timeout,maxBuffer:2*1024*1024,killSignal:'SIGKILL'});
    const spawned=!result.error;
    if (result.error?.code==='ENOENT') {
      unavailable??=failed(executable,'missing-ffmpeg',result.error.message);
    } else if (result.error || result.status!==0) {
      const detail=result.error?.message ||
        (result.signal?'终止信号 '+result.signal:'退出码 '+result.status)+
        (result.stderr?.trim()?'：'+result.stderr.trim().slice(-1000):'');
      probeFailure??=failed(executable,'probe-failed',detail,spawned);
    } else {
      const names=new Set([...codecNames(result.stdout),...codecNames(result.stderr)]);
      const codec=encode?'libx264':'h264';
      if (names.has(codec)) {
        if (performance.now()>=deadline) return timedOut(executable);
        return {ok:true,executable,explicit,spawned,reason:null,detail:null};
      }
      if (!names.size) probeFailure??=failed(executable,'probe-failed','未能读取 FFmpeg 编解码器列表',spawned);
      else missingCodec??=failed(executable,encode?'missing-libx264':'missing-h264-decoder',
        '未列出 '+codec+(encode?' 编码器':' 解码器'),spawned);
    }
  }
  if (performance.now()>=deadline) return timedOut(lastCandidate);
  return missingCodec??probeFailure??unavailable??failed(lastCandidate,'missing-ffmpeg','未找到 FFmpeg 可执行文件');
}

function ffmpegAvailable(encode=false) {
  return resolveFfmpeg(encode).ok;
}

module.exports={launchBrowser,ffmpegAvailable,resolveFfmpeg,ffmpegCandidates};
