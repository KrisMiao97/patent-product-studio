const path=require('node:path');
const fs=require('node:fs/promises');
const {parseRegistry,filmName}=require('./film-index.cjs');

const asset=/\.(?:html?|[cm]?js|css|json|jpe?g|png|gif|svg|webp|avif|mp4|webm|pdf|woff2?|txt|glb|gltf|bin|wasm|vtt)(?:[?#].*)?$/iu;
const literalFields=new Set(['entry','file','filename','page','shot','output','report']);
const pathKeys=new Set(['href','src','path','file','filename','url','page','shot','output','report','poster','reference']);


function attributeText(value) {
  const entities={amp:'&',quot:'"',apos:"'",lt:'<',gt:'>'};
  return value.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|quot|apos|lt|gt);/gi,(original,name)=>{
    if (name[0]!=='#') return entities[name.toLowerCase()];
    const number=name[1].toLowerCase()==='x'?parseInt(name.slice(2),16):Number(name.slice(1));
    return number>0 && number<=0x10ffff ? String.fromCodePoint(number) : original;
  });
}

function htmlReferences(html) {
  const tokens=/<!--[\s\S]*?-->|<(script|style)\b((?:"[^"]*"|'[^']*'|[^'">])*)>([\s\S]*?)<\/\1\s*>|<([a-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
  const refs=[];
  for (const match of html.matchAll(tokens)) {
    const [,rawTag,rawAttrs,body,tag,attrs]=match;
    if (!rawTag && !tag) continue;
    if (rawTag?.toLowerCase()==='style') refs.push(...cssReferences(body));
    for (const [,name,dq,sq,bare] of (rawAttrs??attrs).matchAll(/([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
      const key=name.toLowerCase(), value=attributeText(dq??sq??bare??'');
      if (key==='style') refs.push(...cssReferences(value));
      if (['href','src','poster','action'].includes(key) || key==='data' && tag?.toLowerCase()==='object') refs.push(value);
      if (key==='srcset' && !value.trim().startsWith('data:')) {
        refs.push(...value.split(',').map(item=>item.trim().split(/\s+/,1)[0]));
      }
    }
  }
  return refs;
}

function cssReferences(css) {
  const refs=[];
  for (const [,dq,sq,bare,imported] of css.replace(/\/\*[\s\S]*?\*\//g,'')
      .matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)|@import\s+["']([^"']+)["']/gi)) {
    refs.push((dq??sq??bare??imported).trim());
  }
  return refs;
}

async function checkReferences(directory,names,{strict=false,entry,modelRefs=[],sourceRefs=[],resourceRefs}={}) {
  const known=new Set(names), used=new Set(), issues=[], warnings=[];
  function check(owner,raw,{literal=false}={}) {
    if (typeof raw!=='string' || !raw.trim() || /^(?:#|data:|mailto:|tel:|https?:)/i.test(raw.trim())) return;
    const ref=literal ? raw : raw.trim().split(/[?#]/,1)[0];
    if (!ref) return;
    let decoded;
    try { decoded=literal ? ref : decodeURIComponent(ref); }
    catch { issues.push({file:owner,ref:raw,code:'invalid-encoding'}); return; }
    if (/^(?:[a-z][a-z0-9+.-]*:|[\\/])/i.test(decoded)) {
      issues.push({file:owner,ref:raw,code:'absolute-path'}); return;
    }
    const target=path.posix.normalize(path.posix.join(path.posix.dirname(owner),decoded.replace(/\\/g,'/')));
    if (target==='..' || target.startsWith('../')) issues.push({file:owner,ref:raw,code:'outside-package'});
    else if (!known.has(target)) issues.push({file:owner,ref:raw,code:'missing-file'});
    else used.add(target);
  }
  let manifest;
  const read=name=>fs.readFile(path.join(directory,name),'utf8');
  for (const name of names) {
    if (/\.html?$/i.test(name)) {
      for (const ref of htmlReferences(await read(name))) check(name,ref);
    } else if (/\.css$/i.test(name)) {
      for (const ref of cssReferences(await read(name))) check(name,ref);
    }
    if (/\.json$/i.test(name)) {
      let data;
      try { data=JSON.parse(await read(name)); }
      catch { issues.push({file:name,code:'invalid-json'}); continue; }
      if (name==='delivery.json') manifest=data;
      function walk(value,key) {
        if (typeof value==='string' && (asset.test(value) || pathKeys.has(key) || literalFields.has(key)))
          check(name,value,{literal:literalFields.has(key)});
        else if (Array.isArray(value)) value.forEach(item=>walk(item,key));
        else if (value && typeof value==='object') for (const [k,v] of Object.entries(value)) walk(v,k);
      }
      walk(name==='delivery.json' && data ? {...data,files:undefined,productName:undefined} : data);
    }
  }
  if (known.has('films.js')) {
    try {
      for (const [,url] of parseRegistry(await read('films.js'))) check('films.js',filmName(url),{literal:true});
    } catch { issues.push({file:'films.js',code:'invalid-film-registry'}); }
  }
  for (const ref of modelRefs) {
    if (/^https?:/i.test(ref)) issues.push({file:entry,ref,code:'offline-figure-required'});
    else check(entry,ref);
  }
  for (const ref of sourceRefs) check(entry,ref);
  if (resourceRefs!==undefined) {
    if (!Array.isArray(resourceRefs) || resourceRefs.some(ref=>typeof ref!=='string' || !ref.trim())) {
      issues.push({file:entry,code:'invalid-static-resources'});
    } else for (const ref of resourceRefs) check(entry,ref);
  }
  if (manifest) {
    const records=manifest.evidence;
    if (!Array.isArray(records) || !records.length || records.some(item=>
      !['goal','source','result'].every(key=>typeof item?.[key]==='string' && item[key].trim())))
      issues.push({file:'delivery.json',code:'incomplete-evidence'});
    if (manifest.entry!==entry || manifest.schema!==1) issues.push({file:'delivery.json',code:'invalid-entry'});
  }
  const distribution=manifest?.files;
  if (distribution!==undefined) {
    if (!Array.isArray(distribution) || distribution.some(file=>typeof file!=='string' || !known.has(file)) ||
        new Set(distribution).size!==names.length || distribution.length!==names.length) {
      issues.push({file:'delivery.json',code:'distribution-files-mismatch'});
    }
  }
  for (const name of names.filter(file=>/\.zip$|(?:^|\/)(?:制作过程记录|(?:最终)?验收输出|解压复验)(?:\/|$)/iu.test(file))) {
    (strict?issues:warnings).push({file:name,code:'work-archive-in-delivery'});
  }
  if (strict) {
    if (!manifest) issues.push({file:'delivery.json',code:'evidence-manifest-required'});
    let prefix=entry.match(/^(.+)-三维(?:对比)?图解\.html$/iu)?.[1];
    if (entry==='index.html' && manifest?.entry===entry && manifest.schema===1) {
      const stem=manifest.productName;
      if (typeof stem==='string' && stem.length && !/[<>:"/\\|?*\x00-\x1f]|^[ .-]|[ .-]$/u.test(stem))
        prefix=stem;
    }
    if (!prefix) issues.push({file:entry,code:'product-name-required'});
    else for (const name of names.filter(name=>!name.includes('/') && /\.(?:html|mp4|png|json)$/iu.test(name) && name!=='delivery.json')) {
      if (name!==entry && !name.startsWith(prefix+'-')) issues.push({file:name,code:'product-prefix-required'});
    }
  }
  for (const name of names.filter(name=>/(?:^|\/)audit-[^/]+\.png$/iu.test(name))) {
    if (!used.has(name)) warnings.push({file:name,code:'unreferenced-process-image'});
    else warnings.push({file:name,code:'referenced-image-legacy-name'});
  }
  return {issues,warnings,distribution:distribution===undefined?'unverified':'checked'};
}

module.exports={checkReferences};
