const fs = require('node:fs/promises');
const path = require('node:path');

const formats = {'.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp',
  '.gif':'image/gif', '.bmp':'image/bmp', '.svg':'image/svg+xml'};

async function readReference(source) {
  const type = formats[path.extname(source).toLowerCase()];
  if (!type) throw Error('Unsupported reference image: ' + source);
  return 'data:' + type + ';base64,' + (await fs.readFile(source)).toString('base64');
}

const pngURL = data => 'data:image/png;base64,' + data;

async function paint(page, command, data = {}) {
  return page.evaluate(async ({command, data}) => {
    function create(width, height) {
      if (width > 16384 || height > 16384 || width * height > 64000000) {
        throw Error('Composite image exceeds canvas limits; use a smaller viewport or fewer shots');
      }
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw Error('Cannot create a 2D canvas');
      ctx.fillStyle = '#f3f1e8';
      ctx.fillRect(0, 0, width, height);
      return {canvas, ctx};
    }
    async function load(src) {
      const image = new Image();
      image.src = src;
      await image.decode();
      if (!image.naturalWidth || !image.naturalHeight) throw Error('Image has no pixels');
      return image;
    }
    function exportPNG(canvas) {
      const source = canvas.toDataURL('image/png');
      if (!source.startsWith('data:image/png;base64,') || source.length <= 22) throw Error('PNG encoding failed');
      return {data: source.slice(22), width: canvas.width, height: canvas.height};
    }
    function text(ctx, value, x, y, width, size = 16, weight = 400, color = '#2d3a32') {
      ctx.font = weight + ' ' + size + 'px "Microsoft YaHei", "PingFang SC", sans-serif';
      ctx.fillStyle = color;
      let label = String(value).replace(/[\r\n]/g, ' ');
      if (ctx.measureText(label).width > width) {
        const letters = [...label];
        while (letters.length && ctx.measureText(letters.join('') + '…').width > width) letters.pop();
        label = letters.join('') + '…';
      }
      ctx.fillText(label, x, y);
    }
    function fit(ctx, image, rect, crop = [0,0,image.naturalWidth,image.naturalHeight]) {
      const [x,y,w,h] = rect, [, ,cw,ch] = crop;
      const scale = Math.min(w/cw,h/ch), dw = cw*scale, dh = ch*scale;
      ctx.drawImage(image, ...crop, x+(w-dw)/2, y+(h-dh)/2, dw, dh);
    }
    function imageRect(image, crop) {
      const w = image.naturalWidth, h = image.naturalHeight;
      const [x,y,cw,ch] = crop;
      const left = Math.min(w-1,Math.floor(w*x)), top = Math.min(h-1,Math.floor(h*y));
      const right = Math.min(w,Math.ceil(w*(x+cw))), bottom = Math.min(h,Math.ceil(h*(y+ch)));
      if (right <= left || bottom <= top) throw Error('Reference crop contains no pixels');
      return [left,top,right-left,bottom-top];
    }
    function caption(state) {
      const format = number => Number(number.toFixed(2));
      const deg = number => format(number * 180 / Math.PI) + '°';
      const angle = '方位 ' + deg(state.yaw) + ' · 仰角 ' + deg(state.pitch) + ' · ×' + format(state.zoom);
      const phase = state.comparison
        ? state.comparison + ' · ' + format(state.time) + ' s · ' + state.layout
        : state.mode + ' · 进度 ' + format(state.progress * 100) + '%';
      const parts = ['隔离 ' + (state.isolate?.join('、') || '无'), ...(state.hide?.length ? ['隐藏 ' + state.hide.join('、')] : [])];
      if (typeof state.section === 'boolean') parts.push(state.section ? '剖视' : '完整');
      const shell=state.shellOpacityScale===0?'hidden':state.shellMode;
      if (shell) parts.push('外壳 '+({translucent:'透视',solid:'实体',hidden:'隐藏'}[shell]??shell));
      if (Number.isFinite(state.targetZ)) parts.push('中心 Z '+format(state.targetZ));
      if (state.focus) parts.push('焦点 '+state.focus);
      return [angle, phase, parts.join(' · ')];
    }
    function axes(ctx, state, x, y) {
      const {yaw, pitch} = state;
      const vector = state.axes ?? [[Math.cos(yaw), Math.sin(yaw)*Math.sin(pitch)], [0,-Math.cos(pitch)],
        [-Math.sin(yaw), Math.cos(yaw)*Math.sin(pitch)]];
      const colors = ['#9d4234','#31724f','#35678d'];
      vector.forEach(([dx,dy], i) => {
        const color = colors[i], title = 'XYZ'[i];
        const length = Math.hypot(dx,dy);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        if (length < .07) {
          ctx.arc(x,y,3.2+i,0,Math.PI*2);
          ctx.stroke();
          text(ctx,title,x+5+i*8,y+13,14,10,700,color);
          return;
        }
        const px=x+22*dx, py=y+22*dy, theta=Math.atan2(dy,dx);
        ctx.moveTo(x,y); ctx.lineTo(px,py);
        ctx.lineTo(px-4*Math.cos(theta-.48),py-4*Math.sin(theta-.48));
        ctx.moveTo(px,py);
        ctx.lineTo(px-4*Math.cos(theta+.48),py-4*Math.sin(theta+.48));
        ctx.stroke();
        text(ctx,title,px+6*dx/length-3,py+6*dy/length+3,14,10,700,color);
      });
    }

    if (command === 'comparison') {
      const [model, reference] = await Promise.all([load(data.model),load(data.reference)]);
      const w = Math.max(320,model.naturalWidth), h = Math.max(120,model.naturalHeight);
      const {canvas, ctx} = create(w*2+16,h+130);
      const left = imageRect(reference,data.crop ?? [0,0,1,1]);
      const right = w+16;
      ctx.fillStyle='#fff';ctx.fillRect(0,48,w,h);ctx.fillRect(right,48,w,h);
      fit(ctx,reference,[0,48,w,h],left);
      fit(ctx,model,[right,48,w,h]);
      text(ctx,'原图 · '+data.label,16,31,w-32,18,700);
      text(ctx,'模型 · '+data.title,right+16,31,w-32,18,700);
      const [angle,phase,parts] = caption(data.state);
      for (const [i,line] of [angle,phase,parts].entries()) text(ctx,line,right+16,h+71+i*19,w-116);
      axes(ctx,data.state,canvas.width-49,h+87);
      return {...exportPNG(canvas), cropPixels:left, referenceSize:[reference.naturalWidth,reference.naturalHeight]};
    }
    if (command === 'startSheet') {
      const columns = Math.min(data.count,3), rows = Math.ceil(data.count/columns);
      window.studioSheet = {...create(columns*456+16,rows*378+62),columns};
      text(window.studioSheet.ctx,'粗模视角总览',16,34,columns*456-16,21,700);
      return;
    }
    const {ctx,canvas,columns} = window.studioSheet;
    if (command === 'tile') {
      const x = 16 + data.index%columns*456, y = 48 + Math.floor(data.index/columns)*378;
      const image = await load(data.model);
      ctx.fillStyle='#fff';ctx.fillRect(x,y,440,362);
      text(ctx,data.title,x+12,y+23,416,16,700);
      fit(ctx,image,[x+8,y+34,424,277]);
      const [angle,phase] = caption(data.state);
      text(ctx,angle,x+12,y+332,416,14);
      text(ctx,phase,x+12,y+352,416,14);
      return;
    }
    return exportPNG(canvas);
  }, {command, data});
}

async function comparison(page, data, ref, state, title) {
  return paint(page, 'comparison', {model: pngURL(data), reference: await readReference(ref.src),
    label: ref.label, crop: ref.crop, state, title});
}

async function contactSheet(page, shots, outputs) {
  await paint(page, 'startSheet', {count: shots.length});
  for (const [index, shot] of shots.entries()) {
    const data = await fs.readFile(outputs[index].temporary);
    await paint(page, 'tile', {index, model: pngURL(data.toString('base64')),
      title: shot.preset ?? path.basename(shot.output), state: shot.state});
  }
  return paint(page, 'sheet');
}

module.exports = {comparison, contactSheet};
