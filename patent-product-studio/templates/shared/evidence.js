/* Resolve project facts before building a view. No network requests are needed. */
const readStudioEvidence = function (product, baseUrl) {
  const sources = new Map();
  for (const source of product.sources || []) {
    if (!source.id || sources.has(source.id) || !source.label || !source.url ||
        !['file:', 'https:', 'http:'].includes(new URL(source.url, baseUrl).protocol)) {
      throw Error('来源缺少名称、有效链接或唯一编号');
    }
    sources.set(source.id, source);
  }

  const facts = new Map();
  const supported = ['型号已确认', '原厂资料', '专利实施例', '条件推断', '细节未知', '教学示意'];
  for (const fact of product.facts || []) {
    if (!/^fact\.[a-z][a-z0-9.-]*$/.test(fact.id) || facts.has(fact.id) ||
        !Number.isInteger(fact.revision) || fact.revision < 1 || !fact.text || !supported.includes(fact.status)) {
      throw Error('技术结论的编号、修订号、类别或正文无效：' + fact.id);
    }
    if (Object.hasOwn(fact, 'assumed') && (!Array.isArray(fact.assumed) ||
        !fact.assumed.every(detail => typeof detail === 'string' && detail.trim()))) {
      throw Error(fact.id + ' 的 assumed 须为核心假设说明数组');
    }
    const refs = fact.refs || [];
    if (supported.slice(0, 3).includes(fact.status) && !refs.length) throw Error(fact.id + ' 缺少原始依据');
    if (['专利实施例', '条件推断'].includes(fact.status) && !fact.scope) throw Error(fact.id + ' 缺少型号范围或成立条件');
    for (const ref of refs) {
      if (!sources.has(ref.id) || !ref.where || !ref.kind) throw Error(fact.id + ' 的来源或定位无效');
      if (ref.kind === '附图' && !ref.view) throw Error(fact.id + ' 的附图缺少观察方向');
    }
    if (fact.purpose && !['装配示意', '实机操作'].includes(fact.purpose)) throw Error(fact.id + ' 的镜头用途无效');
    if (fact.purpose === '实机操作' && (!refs.some(r => r.kind === '型号手册') || !fact.conditions)) {
      throw Error(fact.id + ' 的实操镜头缺少型号手册或开始条件');
    }
    if (fact.purpose === '装配示意' && !fact.limit) throw Error(fact.id + ' 缺少装配演示范围');
    const links = refs.map(r => {
      const src = sources.get(r.id);
      return [[src.label, r.kind, r.where, r.view].filter(Boolean).join(' · '), src.url];
    });
    const limit = [fact.scope, fact.conditions, fact.limit].filter(Boolean).join(' · ');
    facts.set(fact.id, {...fact, refs, links, limit,
      source: [fact.status, fact.purpose, ...links.map(link => link[0])].filter(Boolean).join(' · ')});
  }

  function resolve(item) {
    if (!Object.hasOwn(item, 'fact')) return item;
    const fact = facts.get(item.fact);
    if (!fact) throw Error('未登记的技术结论：' + item.fact);
    for (const field of ['text', 'status', 'refs', 'source', 'links', 'limit', 'scope', 'conditions', 'purpose', 'assumed']) {
      if (Object.hasOwn(item, field)) throw Error(item.fact + ' 同时含有单独填写的 ' + field + '，请回到结论记录修改');
    }
    const assumption = fact.assumed?.length ? '影响答案的演示假设 · ' + fact.assumed.join('、') : '';
    return {...item, status: fact.status, text: fact.text, refs: fact.refs, links: fact.links,
      source: fact.source, limit: [fact.limit, assumption].filter(Boolean).join(' · '), purpose: fact.purpose};
  }

  const depths = ['初筛', '定向核读', '全文通读'];
  const readings = product.readings || [];
  const numbers = new Set();
  if (readings.length && (typeof product.searchScope !== 'string' || !product.searchScope.trim())) {
    throw Error('阅读清单缺少本次检索范围');
  }
  for (const row of readings) {
    const number = String(row.number || '').replace(/[\s,.-]/g, '').toUpperCase();
    if (!number || numbers.has(number) || !depths.includes(row.depth) || !sources.has(row.source) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !row.match || !row.use || typeof row.used !== 'boolean') {
      throw Error('文献号重复或阅读记录不完整：' + row.number);
    }
    numbers.add(number);
  }
  function resolveCard(card) {
    const direct = Object.hasOwn(card, 'fact');
    if (direct && Object.hasOwn(card, 'facts')) throw Error('资料卡需选择单条结论或结论列表');
    const entries = direct ? [card] : card.facts;
    return {...card, facts: entries?.map(entry => {
      const resolved = resolve(entry);
      if (resolved === entry) return entry;
      return {...resolved, kind: resolved.status, revision: facts.get(entry.fact).revision};
    })};
  }

  function resolvePlate(plate) {
    if (!plate || !Object.hasOwn(plate, 'fact')) return plate;
    const resolved = resolve(plate);
    if (Object.hasOwn(plate, 'note')) throw Error(plate.fact + ' 的镜头标注应来自结论记录');
    return {...resolved, note: [resolved.text, resolved.limit].filter(Boolean).join(' · ')};
  }

  function resolveChapter(chapter) {
    if (product.requireChapterFacts === true && !Object.hasOwn(chapter,'fact') && chapter.editorial !== true) {
      throw Error('镜头 ' + chapter.at + ' 秒需要用 fact 关联共用结论。纯串场可声明 editorial: true。');
    }
    if (chapter.editorial === true && (chapter.fact || chapter.figure || chapter.source || chapter.limit)) {
      throw Error('纯串场镜头不能登记技术结论、附图或出处：' + chapter.at);
    }
    return resolve(chapter);
  }

  return {facts, sources, readings, depths, resolve, resolveCard, resolvePlate, resolveChapter};
};
if (typeof module === 'object' && module.exports) module.exports = {readStudioEvidence};
if (typeof window === 'object') window.readStudioEvidence = product => readStudioEvidence(product, location.href);
