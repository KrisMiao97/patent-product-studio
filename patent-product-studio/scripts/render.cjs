/* Render a trusted local studio page using its own deterministic model timeline. */
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');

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

function ffmpeg(args,input=false) {
  const child=spawn(process.env.FFMPEG || 'ffmpeg',args,{stdio:[input?'pipe':'ignore','ignore','pipe'],windowsHide:true});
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
  try { await fs.lstat(o.out); throw Error('Output already exists: '+o.out); }
  catch(error){if(error.code!=='ENOENT') throw error;}
  const modulePath=process.env.PLAYWRIGHT_MODULE || require.resolve('playwright',{paths:[process.cwd(),__dirname]});
  const {chromium}=require(modulePath);
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM||undefined,
    args:['--enable-unsafe-swiftshader','--disable-background-timer-throttling']});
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
    enc=ffmpeg(['-hide_banner','-loglevel','error','-n','-f','image2pipe','-framerate',String(o.fps),'-vcodec','mjpeg','-i','pipe:0',
      '-an','-vf','scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p','-c:v','libx264','-crf','17','-preset','fast',
      '-color_range','tv','-colorspace','bt709','-color_trc','bt709','-color_primaries','bt709','-movflags','+faststart',tmp],true);
    for(let i=0;i<frames;i++){
      await page.evaluate(t=>window.productStudio.renderAt(t),o.start+i/o.fps);
      if(errors.length)throw Error(errors.join('\n'));
      const {data}=await cdp.send('Page.captureScreenshot',{format:'jpeg',quality:94,fromSurface:true});
      await new Promise((ok,fail)=>enc.child.stdin.write(Buffer.from(data,'base64'),err=>err?fail(err):ok()));
    }
    enc.child.stdin.end();await confirmExit(enc);
    await confirmExit(ffmpeg(['-v','error','-xerror','-i',tmp,'-map','0:v:0','-f','null','-']));
    // Same-directory hard link publishes the completed file without overwriting a concurrent export.
    await fs.link(tmp,o.out);
    if (o.start === 0 && end === duration &&
        await fs.realpath(path.dirname(o.out)) === await fs.realpath(path.dirname(o.page))) {
      const registry = path.join(path.dirname(o.page), 'films.js');
      const key = JSON.stringify(status.comparison || 'single');
      const url = JSON.stringify(encodeURIComponent(path.basename(o.out)));
      // New templates supply this index. Each short append registers only this cut.
      let index;
      try {
        index = await fs.open(registry, require('node:fs').constants.O_WRONLY | require('node:fs').constants.O_APPEND);
        await index.writeFile('window.productFilms[' + key + '] = ' + url + ';\n');
      } catch (error) {
        if (error.code !== 'ENOENT') throw Error('MP4 已保存，播放入口登记失败：' + error.message);
      } finally {
        if (index) await index.close();
      }
    }
    console.log(JSON.stringify({output:o.out,frames,fps:o.fps,width:o.width,height:o.height,duration:frames/o.fps}));
  } finally {
    if(enc){if(enc.child.exitCode===null && !enc.child.killed) enc.child.kill();await enc.exit;}
    await browser.close();await fs.rm(tmp,{force:true});
  }
}
if(process.argv.includes('--help')) console.log(help);
else Promise.resolve().then(()=>main(parse(process.argv.slice(2)))).catch(err=>{console.error(err.message);process.exitCode=1;});
