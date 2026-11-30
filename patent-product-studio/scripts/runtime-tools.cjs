const fs = require('node:fs');
const path = require('node:path');
const {globalPaths} = require('node:module');
const {spawnSync} = require('node:child_process');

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

function ffmpegAvailable(encode=false) {
  const result=spawnSync(process.env.FFMPEG||'ffmpeg',['-hide_banner',encode?'-encoders':'-version'],
    {encoding:'utf8',windowsHide:true,timeout:10000,maxBuffer:1024*1024});
  return result.status===0 && (!encode || /\blibx264\s/m.test(result.stdout));
}

module.exports={launchBrowser,ffmpegAvailable};
