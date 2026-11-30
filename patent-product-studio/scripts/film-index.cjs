const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {setTimeout: delay} = require('node:timers/promises');

const header = 'window.productFilms = Object.create(null);';
const quoted = '"(?:[^"\\\\]|\\\\.)*"';
const assignment = new RegExp('^window\\.productFilms\\[(' + quoted + ')\\]\\s*=\\s*(' + quoted + ');$');
const validKey = key => /^[a-z][\w-]*$/.test(key);

function parseRegistry(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines.shift() !== header) throw Error('films.js 缺少标准登记表头');
  return lines.map(line => {
    const match = assignment.exec(line);
    if (!match) throw Error('films.js 含无法识别的登记，原文件已保留：' + line);
    const [, key, value] = match.map((token, i) => i ? JSON.parse(token) : token);
    if (!validKey(key)) throw Error('films.js 含无效的影片键：' + key);
    filmName(value);
    return [key, value];
  });
}

function filmName(encoded) {
  const name = decodeURIComponent(encoded);
  if (!/^[^\\/:*?"<>|\u0000-\u001f]+\.mp4$/i.test(name) || name === '.mp4')
    throw Error('影片必须是页面同目录的 MP4：' + encoded);
  return name;
}

async function isFile(file) {
  try { return (await fs.stat(file)).isFile(); }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}

async function updateRegistry(directory, key, filename) {
  const url = encodeURIComponent(filename);
  if (!validKey(key)) throw Error('无效的影片键：' + key);
  filmName(url);
  const registry = path.join(directory, 'films.js');
  const lock = registry + '.lock';
  for (let attempt = 0; ; attempt++) {
    try { await fs.mkdir(lock); break; }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (attempt === 79) throw Error('影片登记被占用。确认其他渲染已结束后，移除残留锁：' + lock);
      await delay(100);
    }
  }
  const temporary = path.join(directory, '.films-' + randomUUID() + '.tmp');
  try {
    const entries = new Map();
    let previous;
    try { previous = await fs.readFile(registry, 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    for (const [oldKey, value] of previous === undefined ? [] : parseRegistry(previous)) {
      if (await isFile(path.join(directory, filmName(value)))) entries.set(oldKey, value);
    }
    if (!await isFile(path.join(directory, filename))) throw Error('登记前影片已不存在：' + filename);
    entries.set(key, url);
    const lines = Array.from(entries).sort(([a], [b]) => a.localeCompare(b, 'en'))
      .map(([id, value]) => 'window.productFilms[' + JSON.stringify(id) + '] = ' + JSON.stringify(value) + ';');
    await fs.writeFile(temporary, [header, ...lines, ''].join('\n'), {flag:'wx'});
    for (let attempt = 0; ; attempt++) {
      try { await fs.rename(temporary, registry); break; }
      catch (error) {
        if (attempt === 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
        await delay(50 * (attempt + 1));
      }
    }
  } finally {
    try { await fs.rm(temporary, {force:true}); }
    finally { await fs.rmdir(lock); }
  }
}

module.exports = {parseRegistry, filmName, updateRegistry};
