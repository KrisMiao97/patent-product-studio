const fs=require('node:fs/promises');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {existsSync}=require('node:fs');
const native=path.join(__dirname,'../templates/shared/evidence.js');
const {readStudioEvidence}=require(existsSync(native)?native:path.join(__dirname,'../templates/shared--evidence.js'));

async function readDeclaration(directory,names) {
  if (!names.includes('product.js')) return {status:'absent'};
  const source=await fs.readFile(path.join(directory,'product.js'),'utf8');
  const start=/^window\.PRODUCT = \{\r?\n *\.\.\.JSON\.parse\(String\.raw\x60([^\x60]*)\x60\),\r?\n *build\(T\)\s*\{/m.exec(source);
  if (!start || start[1].includes('$'+'{')) return {status:'unreadable-unsupported'};
  try {
    const value=JSON.parse(start[1]);
    if (!value || Array.isArray(value) || typeof value!=='object') throw Error('证据声明须为 JSON 对象');
    return {status:'parsed',value};
  } catch (error) { return {status:'invalid',detail:error.message}; }
}

function validateEvidence(product,entryPage) {
  const evidence=readStudioEvidence(product,pathToFileURL(entryPage).href);
  for (const chapter of product.chapters??[]) evidence.resolveChapter(chapter);
  for (const study of product.studies??[]) evidence.resolve(study);
  for (const part of product.parts??[]) (part.notes??[]).forEach(evidence.resolve);
}

function evidenceImages(product) {
  return [product?.chapters,product?.studies].filter(Array.isArray).flat()
    .map(item=>item?.figure?.src).filter(value=>typeof value==='string' && value);
}

module.exports={readDeclaration,validateEvidence,evidenceImages};
