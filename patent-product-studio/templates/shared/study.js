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
  const tierName = item => typeof item?.tier === 'string' ? item.tier.trim() : '';
  const tiered = studies.some(tierName);
  if (tiered) host.classList.add('studyTiered');
  const nav = el('div');
  nav.className = 'studyNav';
  nav.setAttribute('role', 'group');
  nav.setAttribute('aria-label', tiered ? '按层选择观察问题' : '选择观察问题');
  const card = el('article');
  card.setAttribute('aria-live', 'polite');
  const prompt = el('h3', tiered ? '分层观察' : '选一个问题，定位到模型');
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
    if (move) applyPose(item);
    current = index; read.hidden = false;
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
    if (tiered || item.fact) {
      const details = [tierName(item), item.status, item.purpose].filter(Boolean).join(' · ');
      if (details || !tiered) card.append(el('small', details));
    }
    card.append(el('h4', item.title), el('p', item.text));
    if (item.limit) { const note = el('p', item.limit); note.className = 'studyLimit'; card.append(note); }
    for (const [name, url] of item.links || []) {
      const a = el('a', name + ' ↗'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; card.append(a);
    }
    if (move && matchMedia('(max-width:760px)').matches) stage?.scrollIntoView({block:'start'});
  }
  let parent = nav, previousTier;
  studies.forEach((item, i) => {
    const tier = tierName(item);
    if (tiered && tier !== previousTier) {
      const heading = el('div', tier || '其他观察问题');
      heading.className = 'studyTierLabel';
      parent = el('div');
      parent.className = 'studyTierGroup';
      parent.setAttribute('role', 'group');
      parent.setAttribute('aria-label', heading.textContent);
      parent.append(heading);
      nav.append(parent);
      previousTier = tier;
    }
    const b = el('button', item.label); b.type = 'button'; b.setAttribute('aria-pressed','false');
    b.onclick = () => show(i, true); buttons.push(b); parent.append(b);
  });
  return {show,release};
};
