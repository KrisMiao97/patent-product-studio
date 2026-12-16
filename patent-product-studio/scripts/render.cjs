const {launchBrowser,resolveFfmpeg}=require('./runtime-tools.cjs');
/* Render a trusted local studio page using its own deterministic model timeline. */
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const {updateRegistry} = require('./film-index.cjs');
const {publishFile, requireNewOutput} = require('./publish.cjs');

const help = 'node render.cjs PAGE.html NEW.mp4 [--width 1600 --height 900 --fps 25 --start 0 --end seconds --comparison ID]\nSet PLAYWRIGHT_MODULE, CHROMIUM or FFMPEG to use existing tools.';
function parse(args) {
  if (args.length < 2 || (args.length - 2) % 2) throw Error(help);
  const [page, output, ...rest] = args;
  const opts = {width:1600, height:900, fps:25, start:0, end:undefined, comparison:undefined};
  for (let i=0; i<rest.length; i+=2) {
    const key=rest[i].slice(2), value=rest[i+1];
    if (!rest[i].startsWith('--') || !Object.hasOwn(opts,key)) throw Error(help);
    if(key==='comparison'){
      if(!/^[a-z][\w-]*$/.test(value))throw Error('Comparison ID must begin with a lowercase letter.');
      opts.comparison=value;
    } else {
      const n=Number(value);
      if(!Number.isFinite(n))throw Error(help);
      opts[key]=n;
    }
  }
  for (const k of ['width','height','fps']) if (!Number.isInteger(opts[k]) || opts[k]<=0) throw Error('Positive integer required: '+k);
  if(opts.width%2 || opts.height%2 || opts.start<0 || (opts.end!==undefined && opts.end<=opts.start)) throw Error('Use even dimensions and an increasing non-negative time range.');
  if(path.extname(output).toLowerCase()!=='.mp4') throw Error('Output must end in .mp4');
  return {...opts, page:path.resolve(page),out:path.resolve(output)};
}

function ffmpeg(executable,args,input=false) {
  const child=spawn(executable,args,{stdio:[input?'pipe':'ignore','ignore','pipe'],windowsHide:true});
  let log='';
  child.stderr.on('data',s=>log=(log+s).slice(-3500));
  if(input) child.stdin.on('error',()=>{});
  const exit=new Promise(resolve=>{
    child.once('error',error=>resolve({error}));
    child.once('close',code=>resolve({code,log}));
  });
  return {child,exit};
}
async function confirmExit(proc) {
  const status=await proc.exit;
  if(status.error) throw status.error;
  if(status.code!==0) throw Error('FFmpeg exited '+status.code+' '+status.log);
}

async function main(o) {
  await fs.access(o.page);
  await requireNewOutput(o.out);
  const ff=resolveFfmpeg(true);
  if (!ff.ok) {
    const location=ff.executable?'（'+ff.executable+'）':'';
    const fallback='可先交付支持页面内播放的离线交互网页。浏览器可用时，可用 snapshot.cjs 导出关键帧 PNG。系统录屏可留样，不抵正式成片。';
    if (ff.reason==='missing-libx264')
      throw Error('FFmpeg'+location+'不支持 libx264 编码，常见于精简版或 Playwright 内置版。请安装完整版，或用 FFMPEG 指定完整版路径。'+fallback);
    if (ff.reason==='missing-ffmpeg')
      throw Error('未找到可用的 FFmpeg'+location+'。可安装完整版（macOS：brew install ffmpeg；Windows：winget install Gyan.FFmpeg），或设置 FFMPEG 路径。'+fallback);
    throw Error('检测 FFmpeg'+location+'失败：'+ff.detail+'。可通过 FFMPEG 指定可用的完整版路径。'+fallback);
  }
  const {browser,detail}=await launchBrowser(['--enable-unsafe-swiftshader','--disable-background-timer-throttling']);
  if (!browser) throw Error(detail);
  const tmp=path.join(path.dirname(o.out),'.studio-'+randomUUID()+'.mp4');
  let enc;
  try {
    const page=await browser.newPage({viewport:{width:o.width,height:o.height},deviceScaleFactor:1});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const url=pathToFileURL(o.page);url.searchParams.set('film','1');
    if(o.comparison)url.searchParams.set('comparison',o.comparison);
    await page.goto(url.href);
    await page.waitForFunction(()=>window.productStudioError||typeof window.productStudio?.renderAt==='function',null,{timeout:15000});
    const status=await page.evaluate(()=>({error:window.productStudioError,comparison:window.productStudio?.comparison}));
    if(status.error)throw Error(status.error);
    if(o.comparison&&status.comparison!==o.comparison)throw Error('Page did not select comparison '+o.comparison);
    await page.evaluate(()=>document.fonts.ready);
    const duration=await page.evaluate(()=>window.productStudio.duration), end=o.end??duration;
    if(!Number.isFinite(duration)||end>duration||end<=o.start) throw Error('Invalid interval for page duration '+duration);
    const frames=Math.ceil((end-o.start)*o.fps-1e-9);
    if(frames<1) throw Error('Interval has no frames');
    const cdp=await page.context().newCDPSession(page);
    enc=ffmpeg(ff.executable,['-hide_banner','-loglevel','error','-n','-f','image2pipe','-framerate',String(o.fps),'-vcodec','mjpeg','-i','pipe:0',
      '-an','-vf','scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p','-c:v','libx264','-crf','17','-preset','fast',
      '-color_range','tv','-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709','-movflags','+faststart',tmp],true);
    for(let i=0;i<frames;i++){
      await page.evaluate(t=>window.productStudio.renderAt(t),o.start+i/o.fps);
      if(errors.length)throw Error(errors.join('\n'));
      const {data}=await cdp.send('Page.captureScreenshot',{format:'jpeg',quality:94,fromSurface:true});
      await new Promise((ok,fail)=>enc.child.stdin.write(Buffer.from(data,'base64'),err=>err?fail(err):ok()));
    }
    enc.child.stdin.end();await confirmExit(enc);
    await confirmExit(ffmpeg(ff.executable,['-v','error','-xerror','-i',tmp,'-map','0:v:0','-f','null','-']));
    await publishFile(tmp,o.out);
    if (o.start === 0 && end === duration &&
        await fs.realpath(path.dirname(o.out)) === await fs.realpath(path.dirname(o.page))) {
      try {
        await updateRegistry(path.dirname(o.page), status.comparison || 'single', path.basename(o.out));
      } catch (error) {
        throw Error('MP4 已保存，播放入口登记失败：' + error.message, {cause:error});
      }
    }
    console.log(JSON.stringify({output:o.out,frames,fps:o.fps,width:o.width,height:o.height,duration:frames/o.fps}));
  } finally {
    try {
      if (enc) {
        if (enc.child.exitCode===null && !enc.child.killed) enc.child.kill();
        await enc.exit;
      }
    } catch (error) { console.warn('清理 FFmpeg 进程失败：'+error.message); }
    try { await browser.close(); }
    catch (error) { console.warn('关闭浏览器失败：'+error.message); }
    try { await fs.rm(tmp,{force:true}); }
    catch (error) { console.warn('清理成片临时文件失败：'+error.message); }
  }
}
if(process.argv.includes('--help')) console.log(help);
else Promise.resolve().then(()=>main(parse(process.argv.slice(2)))).catch(err=>{console.error(err.message);process.exitCode=1;});
