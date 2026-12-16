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

function windowsFfmpegPaths() {
  const {LOCALAPPDATA,ProgramData,SystemDrive}=process.env;
  const absoluteRoot=root=>/^(?:[a-z]:[\\/]|[\\/]{2}[^\\/]+[\\/][^\\/]+)/i.test(root??'');
  const locations=[];
  if (absoluteRoot(LOCALAPPDATA))
    locations.push(path.win32.join(LOCALAPPDATA,'Microsoft','WinGet','Links','ffmpeg.exe'));
  if (absoluteRoot(ProgramData))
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
  const seen=new Set();
  const installed=(locations[process.platform]??[]).filter(file=>{
    const key=process.platform==='win32'?file.toLowerCase():file;
    if (seen.has(key) || !path.isAbsolute(file)) return false;
    seen.add(key);
    try { return fs.statSync(file).isFile(); }
    catch { return false; }
  });
  return ['ffmpeg',...installed];
}

function resolveFfmpeg(encode=false) {
  const selected=explicitFfmpeg();
  const explicit=Boolean(selected);
  const deadline=performance.now()+20000;
  let unavailable, missingCodec, probeFailure;
  for (const executable of ffmpegCandidates(selected)) {
    const timeout=Math.min(10000,Math.floor(deadline-performance.now()));
    if (timeout<=0) break;
    const result=spawnSync(executable,['-hide_banner',encode?'-encoders':'-decoders'],
      {encoding:'utf8',windowsHide:true,shell:false,timeout,maxBuffer:2*1024*1024,killSignal:'SIGKILL'});
    const failure={ok:false,executable,explicit};
    if (result.error?.code==='ENOENT') {
      unavailable??={...failure,reason:'missing-ffmpeg',detail:result.error.message};
    } else if (result.error || result.status!==0) {
      probeFailure??={...failure,reason:'probe-failed',detail:result.error?.message ||
        (result.signal?'终止信号 '+result.signal:'退出码 '+result.status)+
        (result.stderr?.trim()?'：'+result.stderr.trim().slice(-1000):'')};
    } else {
      const listing=result.stdout+'\n'+result.stderr;
      const codecPattern=encode ? /\blibx264\s/m : /\bh264\s/m;
      if (codecPattern.test(listing)) return {ok:true,executable,explicit};
      const codec=encode?'libx264':'h264';
      missingCodec??={...failure,reason:encode?'missing-libx264':'missing-h264-decoder',
        detail:'未列出 '+codec+(encode?' 编码器':' 解码器')};
    }
  }
  return missingCodec??probeFailure??unavailable;
}

function ffmpegAvailable(encode=false) {
  return resolveFfmpeg(encode).ok;
}

module.exports={launchBrowser,ffmpegAvailable,resolveFfmpeg,ffmpegCandidates};
