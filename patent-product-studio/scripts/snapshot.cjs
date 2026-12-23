const {launchBrowser}=require('./runtime-tools.cjs');
/* Capture deterministic views of a trusted local product studio page. */
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {pathToFileURL} = require('node:url');
const {publishFile, requireNewOutput} = require('./publish.cjs');
const canvas = require('./snapshot-canvas.cjs');

const help = `node scripts/snapshot.cjs PAGE.html OUT.png [view options]
node scripts/snapshot.cjs PAGE.html OUT_DIR --presets front,back,left,right,top,iso [view options]
node scripts/snapshot.cjs PAGE.html --spec shots.json --out-dir OUT_DIR [--width 1200] [--height 900] [--overwrite]
node scripts/snapshot.cjs PAGE.html --mode work --audit-keyframes 0,0.25,0.5,0.75,1 [--report audit.json]
View options: --mode whole|explode|work --progress 0..1 --yaw rad --pitch rad --zoom n
  --target-y n --target-z n --focus ID --shell-mode translucent|solid|hidden
  --isolate id1,id2 --hide id1,id2 --comparison ID --time seconds
  --closeup true|false|0..1 --section true|false --layout both|left|right --clean
Output options: --compare-ref IMAGE --ref-label TEXT --ref-crop x,y,w,h --contact-sheet OUT.png
Audit options: --audit --audit-keyframes 0,0.5,1 --report OUT.json [--portable-report] --fail-on-error
Set PLAYWRIGHT_MODULE or CHROMIUM to use existing tools.`;

const presets = {
  front: [0, 0], back: [Math.PI, 0],
  left: [-Math.PI / 2, 0], right: [Math.PI / 2, 0],
  top: [0, Math.PI / 2], iso: [Math.PI / 4, Math.asin(1 / Math.sqrt(3))]
};
const capabilities = ['shellMode', 'targetZ', 'focus'];
const singleKeys = ['mode', 'progress', 'targetY', 'isolate', 'hide', ...capabilities];
const pairedKeys = ['comparison', 'time', 'closeup', 'layout'];
const inRange = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const idList = value => Array.isArray(value) && value.every(id => typeof id === 'string' && id.trim() === id && id.length);
const validators = {
  mode: value => ['whole', 'explode', 'work'].includes(value),
  progress: value => inRange(value, 0, 1),
  yaw: Number.isFinite,
  pitch: value => inRange(value, -Math.PI / 2, Math.PI / 2),
  zoom: value => Number.isFinite(value) && value > 0,
  targetY: Number.isFinite,
  targetZ: Number.isFinite,
  focus: value => idList([value]),
  shellMode: value => ['translucent','solid','hidden'].includes(value),
  isolate: idList,
  hide: idList,
  comparison: value => typeof value === 'string' && /^[a-z][\w-]*$/.test(value),
  time: value => Number.isFinite(value) && value >= 0,
  closeup: value => typeof value === 'boolean' || inRange(value, 0, 1),
  section: value => typeof value === 'boolean',
  layout: value => ['both', 'left', 'right'].includes(value),
  clean: value => typeof value === 'boolean'
};
const numbers = new Set(['progress', 'yaw', 'pitch', 'zoom', 'targetY', 'targetZ', 'time', 'width', 'height']);

function cliValue(key, value) {
  if (key === 'isolate' || key === 'hide') return value ? value.split(',') : [];
  if (key === 'section' || key === 'closeup') {
    if (value === 'true' || value === 'false') return value === 'true';
    if (key === 'closeup') return Number(value);
  }
  return numbers.has(key) && value.trim() ? Number(value) : value;
}

function validateOptions(options) {
  for (const [key, value] of Object.entries(options)) {
    if (!Object.hasOwn(validators, key)) throw Error('Unknown view option: ' + key);
    if (!validators[key](value)) throw Error('Invalid value for ' + key + ': ' + JSON.stringify(value));
  }
  return options;
}

function pngName(name) {
  if (typeof name !== 'string' || !name || name !== name.trim() ||
      /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name) ||
      /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)) {
    throw Error('Invalid PNG name: ' + JSON.stringify(name));
  }
  const file = /\.png$/i.test(name) ? name : name + '.png';
  if (file.toLowerCase() === '.png') throw Error('PNG name must have a basename');
  return file;
}

function numberList(value, name) {
  const items = value.split(',').map(item => item.trim() ? Number(item) : NaN);
  if (!items.every(item => inRange(item, 0, 1))) throw Error(name + ' needs comma-separated numbers in 0..1');
  return items;
}

function reference(ref, directory) {
  if (!ref || typeof ref !== 'object' || Array.isArray(ref) ||
      Object.keys(ref).some(key => !['src','label','crop'].includes(key)) ||
      typeof ref.src !== 'string' || !ref.src.trim() ||
      (ref.label !== undefined && (typeof ref.label !== 'string' || !ref.label.trim()))) {
    throw Error('Reference needs {src, label?, crop?} with a local image path');
  }
  if (ref.crop !== undefined) {
    const data = ref.crop;
    if (!Array.isArray(data) || data.length !== 4 || !data.every(value => inRange(value, 0, 1)) ||
        data[2] <= 0 || data[3] <= 0 || data[0]+data[2] > 1+1e-12 || data[1]+data[3] > 1+1e-12) {
      throw Error('Reference crop must be x,y,width,height within the original image (0..1)');
    }
  }
  return {src: path.resolve(directory, ref.src), label: ref.label ?? path.basename(ref.src), crop: ref.crop};
}

async function parse(args) {
  const positional = [], options = {}, settings = {};
  const aliases = {'portable-report':'portableReport', 'target-y':'targetY', 'target-z':'targetZ', 'shell-mode':'shellMode',
    'out-dir':'outDir', 'compare-ref':'compareRef',
    'ref-label':'refLabel', 'ref-crop':'refCrop', 'contact-sheet':'contactSheet',
    'audit-keyframes':'auditKeyframes', 'fail-on-error':'failOnError'};
  const controls = ['portableReport','width','height','outDir','presets','spec','overwrite','compareRef','refLabel','refCrop',
    'contactSheet','audit','auditKeyframes','report','failOnError'];
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (!token.startsWith('--')) {
      positional.push(token);
      continue;
    }
    const flag = token.slice(2), key = Object.hasOwn(aliases, flag) ? aliases[flag] : flag;
    const dest = controls.includes(key) ? settings : options;
    if (Object.hasOwn(dest, key)) throw Error('Repeated option: ' + token);
    if (['clean','overwrite','audit','failOnError','portableReport'].includes(key)) dest[key] = true;
    else {
      const value = args[++i];
      if (value === undefined || value.startsWith('--')) throw Error('Missing value for ' + token);
      if (!controls.includes(key) && !Object.hasOwn(validators, key)) throw Error('Unknown option: ' + token);
      dest[key] = cliValue(key, value);
    }
  }
  validateOptions(options);
  const [page, output] = positional;
  const {width = 1200, height = 900, overwrite = false, outDir, spec} = settings;
  const keyframes = settings.auditKeyframes === undefined ? [] : numberList(settings.auditKeyframes,'--audit-keyframes');
  if (new Set(keyframes).size !== keyframes.length) throw Error('Audit keyframes must be distinct');
  if (settings.compareRef === undefined && (settings.refLabel !== undefined || settings.refCrop !== undefined)) {
    throw Error('--ref-label and --ref-crop require --compare-ref');
  }
  const defaultRef = settings.compareRef === undefined ? undefined : reference({
    src:settings.compareRef, label:settings.refLabel,
    crop:settings.refCrop === undefined ? undefined : numberList(settings.refCrop,'--ref-crop')
  }, process.cwd());
  if (![width, height].every(value => Number.isInteger(value) && value > 0)) {
    throw Error('Width and height must be positive integers');
  }
  if (!page || !/\.html?$/i.test(page) || positional.length > 2) throw Error(help);
  let shots;
  if (spec !== undefined) {
    if (!spec || !outDir || output || settings.presets !== undefined || Object.keys(options).length || defaultRef) throw Error(help);
    const entries = JSON.parse((await fs.readFile(spec, 'utf8')).replace(/^\uFEFF/, ''));
    if (!Array.isArray(entries) || !entries.length) throw Error('Shot spec must be a non-empty JSON array');
    shots = entries.map((entry, i) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw Error('Invalid shot at index ' + i);
      const {name, ref, ...view} = entry;
      return {output: path.resolve(outDir, pngName(name)), options: validateOptions(view),
        ref: ref === undefined ? undefined : reference(ref, path.dirname(path.resolve(spec)))};
    });
  } else if (!output && keyframes.length && outDir === undefined && settings.presets === undefined && !defaultRef) {
    shots = [];
  } else if (!output || outDir !== undefined) {
    throw Error(help);
  } else if (settings.presets !== undefined) {
    shots = settings.presets.split(',').map(preset => {
      if (!Object.hasOwn(presets, preset)) throw Error('Unknown preset: ' + preset);
      const [yaw, pitch] = presets[preset];
      return {output: path.resolve(output, preset + '.png'), preset, options: {...options, yaw, pitch}};
    });
  } else {
    if (!/\.png$/i.test(output)) throw Error('Single output must end in .png');
    pngName(path.basename(output));
    shots = [{output: path.resolve(output), options}];
  }
  for (const shot of shots) {
    shot.ref ??= defaultRef;
    if (shot.ref && shot.options.clean === undefined) shot.options = {...shot.options,clean:true};
  }
  let sheet, report;
  if (settings.contactSheet !== undefined) {
    if (!shots.length || !/\.png$/i.test(settings.contactSheet)) throw Error('--contact-sheet needs screenshots and a .png path');
    pngName(path.basename(settings.contactSheet));
    sheet = {output:path.resolve(settings.contactSheet)};
  }
  if (settings.report !== undefined) {
    if (!/\.json$/i.test(settings.report)) throw Error('--report needs a .json path');
    report = {output:path.resolve(settings.report)};
  }
  if (settings.portableReport && !report) throw Error('--portable-report requires --report');
  const targets = [...shots, ...[sheet,report].filter(Boolean)];
  const normalize = file => path.resolve(file).normalize('NFC').toLowerCase();
  const inputs = new Set([page,spec,...shots.map(shot=>shot.ref?.src)].filter(Boolean).map(normalize));
  const outputs = new Set();
  for (const target of targets) {
    const key = normalize(target.output);
    if (outputs.has(key)) throw Error('Duplicate output: ' + target.output);
    if (inputs.has(key)) throw Error('Output would replace an input file: ' + target.output);
    outputs.add(key);
  }
  return {page:path.resolve(page),width,height,portableReport:settings.portableReport,overwrite,shots,targets,sheet,report,options,keyframes,
    audit:!!(settings.audit || keyframes.length || report || settings.failOnError),failOnError:!!settings.failOnError};
}

async function checkPage(page, errors) {
  const error = await page.evaluate(() => window.productStudioError);
  if (error || errors.length) throw Error([error, ...errors].filter(Boolean).join('\n'));
}

function checkCapabilities(options,initial) {
  const paired = Object.hasOwn(initial,'comparison');
  const unsupported = (paired ? singleKeys : pairedKeys).filter(key => Object.hasOwn(options, key));
  for (const key of paired ? ['section'] : ['section',...capabilities]) {
    if (!Object.hasOwn(initial,key) && Object.hasOwn(options,key)) unsupported.push(key);
  }
  if (unsupported.length) throw Error('View does not support: ' + unsupported.join(', '));
}

async function inspect(page, options, initial, snapshot, audit) {
  checkCapabilities(options,initial);
  const paired = Object.hasOwn(initial, 'comparison');
  const result = await page.evaluate(({initial, snapshot, options, paired, audit}) => {
    if (paired) {
      const {comparison, time, yaw, pitch, zoom, section, closeup, layout} = initial;
      window.productStudio.inspect({comparison, time, yaw, pitch, zoom, section, closeup, layout});
    } else if (snapshot) window.productStudio.restoreState(snapshot);
    else {
      const {mode, progress, yaw, pitch, zoom, section} = initial;
      const supported = Object.fromEntries(['shellMode','targetZ','focus'].filter(key=>Object.hasOwn(initial,key))
        .map(key=>[key,initial[key]]));
      window.productStudio.inspect({mode, progress, yaw, pitch, zoom, section, targetY:null,
        isolate:initial.isolate??[],hide:initial.hide??[],clean:initial.clean??false,...supported});
    }
    const state = window.productStudio.inspect(paired?options:{targetY:null,...options});
    if (!audit) return {state};
    try {
      const audited=window.productStudio.audit();
      const restricted={hiddenShell:state.shellMode==='hidden' || state.shellOpacityScale===0,
        section:state.section===true,isolate:Boolean(state.isolate?.length),hide:Boolean(state.hide?.length)};
      if (Object.values(restricted).some(Boolean)) {
        audited.auditScope='view-subset';
        audited.restrictedBy=Object.fromEntries(Object.entries(restricted).filter(([,active])=>active));
      }
      return {state,audit:audited};
    } catch (error) {
      if (error.name === 'StudioAuditConfigurationError') return {configurationError:error.message};
      throw error;
    }
  }, {initial,snapshot,options,paired,audit});
  if (result.configurationError) throw Object.assign(Error(result.configurationError),{code:'AUDIT_CONFIGURATION'});
  return result;
}

async function stage(target, data) {
  const temporary = path.join(path.dirname(target.output),'.studio-'+randomUUID()+path.extname(target.output));
  const file = await fs.open(temporary,'wx');
  target.temporary = temporary;
  try {
    await file.writeFile(data);
  } finally {
    await file.close();
  }
}

function serializeReport(report,config) {
  if (!config.portableReport) return JSON.stringify(report,null,2);
  const fields=new Set(['page','output','shot','report','src']);
  const base=path.dirname(config.report.output);
  return JSON.stringify(report,(name,value)=>{
    if (!fields.has(name) || typeof value!=='string' || !path.isAbsolute(value)) return value;
    const relative=path.relative(base,value);
    if (!relative || path.isAbsolute(relative) || relative==='..' || relative.startsWith('..'+path.sep))
      throw Error('Portable audit references must be within the report directory: '+value);
    return relative.split(path.sep).join('/');
  },2);
}

async function capture(page, cdp, errors, shot, initial, snapshot, runAudit, composition) {
  const result = await inspect(page, shot.options, initial, snapshot, runAudit);
  // Wait for Chromium to composite the WebGL canvas after the synchronous draw.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await checkPage(page, errors);
  const {data} = await cdp.send('Page.captureScreenshot', {format: 'png', fromSurface: true});
  await checkPage(page, errors);
  const output = {output:shot.output,preset:shot.preset,options:shot.options,...result};
  if (shot.ref) {
    const combined = await canvas.comparison(composition,data,shot.ref,result.state,shot.preset??path.basename(shot.output));
    const {width,height,cropPixels,referenceSize} = combined;
    output.reference = {...shot.ref,cropPixels,size:referenceSize};
    output.image = {width,height};
    await stage(shot,Buffer.from(combined.data,'base64'));
  } else await stage(shot,Buffer.from(data,'base64'));
  return output;
}

async function scan(page, config, initial, snapshot, errors) {
  if (!config.keyframes.length) return [];
  const paired = Object.hasOwn(initial,'comparison');
  const duration = paired ? await page.evaluate(() => window.productStudio.duration) : null;
  if (paired && (!Number.isFinite(duration) || duration <= 0)) throw Error('Invalid comparison duration for keyframes');
  const frames = [];
  const seeds = config.shots.length ? config.shots : [{options:config.options}];
  for (const shot of seeds) {
    for (const progress of config.keyframes) {
      const options = {...shot.options,...(paired ? {time:duration*progress} : {progress})};
      const result = await inspect(page,options,initial,snapshot,true);
      await checkPage(page,errors);
      frames.push({shot:shot.output,progress,...result});
    }
  }
  return frames;
}

function auditSummary(shots, keyframes) {
  const frames = [...shots,...keyframes].map(frame=>frame.audit);
  const coverageIncomplete = frames.filter(frame=>frame.coverage!=='tagged-parts').length;
  const subsets=frames.filter(frame=>frame.auditScope==='view-subset');
  return {auditedFrames:frames.length,coverageIncomplete,coverage:coverageIncomplete?'incomplete':'tagged-parts',
    ...(subsets.length?{auditScope:'view-subset',subsetFrames:subsets.length,
      restrictedBy:Object.assign({},...subsets.map(frame=>frame.restrictedBy))}:{}),
    intersections:frames.reduce((sum,frame)=>sum+frame.intersections.length,0),
    geometryIssues:frames.reduce((sum,frame)=>sum+frame.geometryIssues.length,0),
    hiddenPins:frames.reduce((sum,frame)=>sum+frame.hiddenCount,0),
    overlappingPins:frames.reduce((sum,frame)=>sum+frame.overlappingPins.length,0),
    hasErrors:frames.some(frame=>frame.hasErrors)};
}

async function main(config) {
  await fs.access(config.page);
  const directories = new Set(config.targets.map(target => path.dirname(target.output)));
  if (!config.overwrite) {
    for (const target of config.targets) await requireNewOutput(target.output);
  }
  for (const dir of directories) await fs.mkdir(dir, {recursive: true});
  const {browser,detail}=await launchBrowser(['--enable-unsafe-swiftshader','--disable-background-timer-throttling']);
  if (!browser) throw Error(detail);
  const published = [];
  let jobError;
  try {
    const context = await browser.newContext({viewport:{width:config.width,height:config.height},deviceScaleFactor:1,offline:true});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(config.page).href);
    await checkPage(page, errors);
    if (!await page.evaluate(() => typeof window.productStudio?.inspect === 'function')) {
      throw Error('Page does not expose window.productStudio.inspect(). Regenerate it from a compatible template.');
    }
    if (config.audit && !await page.evaluate(() => typeof window.productStudio.audit === 'function')) {
      throw Error('This page does not expose window.productStudio.audit().');
    }
    await page.evaluate(() => document.fonts.ready);
    const initial = await page.evaluate(() => window.productStudio.inspect());
    const snapshot = await page.evaluate(() => {
      const api=window.productStudio;
      return typeof api.restoreState==='function' ? api.captureState?.()??null : null;
    });
    for (const shot of config.shots) checkCapabilities(shot.options,initial);
    if (!config.shots.length) checkCapabilities(config.options,initial);
    const cdp = await page.context().newCDPSession(page);
    const composition = config.sheet || config.shots.some(shot=>shot.ref) ? await context.newPage() : null;
    const shots = [];
    for (const shot of config.shots) {
      shots.push(await capture(page,cdp,errors,shot,initial,snapshot,config.audit,composition));
    }
    const result = {page:config.page,width:config.width,height:config.height,shots};
    if (config.audit) {
      result.keyframes = await scan(page,config,initial,snapshot,errors);
      result.auditSummary = auditSummary(shots,result.keyframes);
    }
    if (config.sheet) {
      const {data,width,height} = await canvas.contactSheet(composition,shots,config.shots);
      await stage(config.sheet,Buffer.from(data,'base64'));
      result.contactSheet = {output:config.sheet.output,width,height};
    }
    if (config.report) {
      result.report = config.report.output;
      await stage(config.report,serializeReport(result,config)+'\n');
    }
    for (const target of config.targets) {
      await publishFile(target.temporary,target.output,config.overwrite);
      published.push(target.output);
    }
    if (config.failOnError && result.auditSummary.hasErrors) process.exitCode = 2;
    return result;
  } catch (error) {
    jobError = error;
    if (error.code==='AUDIT_CONFIGURATION' && config.report) {
      const diagnostic = {page:config.page,status:'invalid-configuration',error:error.message};
      try {
        await stage(config.report,serializeReport(diagnostic,config)+'\n');
        await publishFile(config.report.temporary,config.report.output,config.overwrite);
        published.push(config.report.output);
      } catch (reportError) {
        error.message += '\nReport: ' + reportError.message;
      }
    }
    if (published.length) error.message += '\nAlready published: ' + published.join(', ');
    throw error;
  } finally {
    const cleanup = await Promise.allSettled([browser.close(),...config.targets.filter(target=>target.temporary)
      .map(target=>fs.rm(target.temporary,{force:true}))]);
    const failures = cleanup.filter(result=>result.status==='rejected').map(result=>result.reason.message);
    if (failures.length && jobError) jobError.message += '\nCleanup: ' + failures.join('; ');
    else if (failures.length) throw Error('Cleanup: ' + failures.join('; '));
  }
}

module.exports={parse,checkCapabilities};
if (require.main===module) {
  if (process.argv.includes('--help')) console.log(help);
  else parse(process.argv.slice(2)).then(main).then(result => console.log(JSON.stringify(result))).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
