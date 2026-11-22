/* Optional observation cards. The host applies each saved pose to its own model. */
window.mountStudies = function (host, studies, applyPose) {
  if (!host || !studies?.length) return;
  const el = (tag, text) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  };
  host.hidden = false;
  host.className = 'study';
  const nav = el('div');
  nav.className = 'studyNav';
  nav.setAttribute('role', 'group');
  nav.setAttribute('aria-label', '选择观察问题');
  const card = el('article');
  card.setAttribute('aria-live', 'polite');
  const prompt = el('h3', '选一个问题，定位到模型');
  host.append(prompt, nav, card);
  const buttons = [];
  let current = -1;
  const revisit = el('button', '回到这个观察角度');
  revisit.type = 'button'; revisit.className = 'studyReturn'; revisit.hidden = true;
  host.append(revisit);
  revisit.onclick = () => show(current, true);
  const stage = document.querySelector('.viewport');
  const read = el('button', '查看这处的依据 ↓');
  read.type = 'button'; read.className = 'readStudy'; read.hidden = true;
  read.onclick = () => {host.scrollIntoView({block:'start'}); buttons[current]?.focus({preventScroll:true});};
  stage?.append(read);
  function release() {
    if (current < 0) return;
    buttons.forEach(button => button.setAttribute('aria-pressed', 'false'));
    revisit.hidden = false;
  }
  function show(index, move) {
    const item = studies[index];
    current = index; read.hidden = false;
    if (move) applyPose(item);
    revisit.hidden = true;
    buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(index === i)));
    card.replaceChildren();
    if (item.figure) {
      const figure = el('figure'), image = el('img');
      image.src = item.figure.src;
      image.alt = item.figure.caption;
      figure.append(image, el('figcaption', item.figure.caption));
      card.append(figure);
    }
    if (item.fact) card.append(el('small', [item.status, item.purpose].filter(Boolean).join(' · ')));
    card.append(el('h4', item.title), el('p', item.text));
    if (item.limit) { const note = el('p', item.limit); note.className = 'studyLimit'; card.append(note); }
    for (const [name, url] of item.links || []) {
      const a = el('a', name + ' ↗'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; card.append(a);
    }
    if (move && matchMedia('(max-width:760px)').matches) stage?.scrollIntoView({block:'start'});
  }
  studies.forEach((item, i) => {
    const b = el('button', item.label); b.type = 'button'; b.setAttribute('aria-pressed','false');
    b.onclick = () => show(i, true); buttons.push(b); nav.append(b);
  });
  return {show,release};
};
