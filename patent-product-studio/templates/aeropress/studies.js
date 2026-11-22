/* Patent figure crops are from the published grant. Poses use the same progress as the film. */
(() => {
  const pdf = 'https://patentimages.storage.googleapis.com/c7/1e/c9/e52dae9c12fc81/US7849784.pdf#page=';
  const claim = n => 'https://patents.google.com/patent/US7849784B2/en#CLM-' + String(n).padStart(5, '0');
  const faq = 'https://help.aeropress.com/en-US/why-are-there-holes-in-the-sides-of-the-aeropress-filter-cap-doesn%E2%80%99t-the-coffee-coming-out-of-them-miss-being-paper-filtered-959144';
  const pics = {
    air:{src:'figures/air.png',caption:'图 2 局部　12 密封件　20 空气层　5 液体'},
    filter:{src:'figures/filter.png',caption:'图 1 局部　8 滤纸　15 周边排液孔　16 旋锁'},
    thread:{src:'figures/thread.png',caption:'图 3 局部　17 螺纹　3A 替代滤盖　6A 支撑部'}
  };
  window.pressStudies = [
    {feature:'air',label:'空气怎样传力？',title:'柱塞先压缩液面上方的空气',mode:'work',at:.34,part:'seal',view:[.12,.08,1.66,45],figure:pics.air,
      text:'正置冲煮且液面上方留有空气时，密封件 12 贴住筒壁。图 2 中，柱塞下移使空气层 20 受压，推动下方液体 5 向滤纸流动。青绿色箭头随空气层移动。',
      limit:'空气层厚度和箭头用于说明动作方向。公开资料没有给出这次按压的实测压力。',links:[['图 2 原页',pdf+'3'],['独立权利要求 1 · 气密柱塞与滤盖',claim(1)]]},
    {feature:'ports',label:'滤盖侧孔排什么？',title:'滤纸夹在筒缘与滤盖之间',mode:'explode',at:.82,part:'paper',view:[.45,.34,2.15,-15],figure:pics.filter,
      text:'专利图 1 中，滤纸 8 平放在滤盖内，排液孔 15 位于筒底外圆周附近。厂家问答解释标准滤盖的实际流路：少量咖啡液横向穿过滤纸，从筒壁外侧的滤盖空间经侧孔滴进杯里。',
      limit:'权利要求 8 描述周边排液孔的位置。图中的孔与现售滤盖的每一个侧孔无法逐孔对应，模型孔位为示意。',links:[['图 1 原页',pdf+'2'],['从属权利要求 8',claim(8)],['厂家解释侧孔与滤纸',faq]]},
    {feature:'lock',label:'旋锁和螺纹是一回事吗？',title:'同一件专利画了两种连接',mode:'explode',at:.60,part:'cap',view:[.45,.32,2,-12],figure:pics.thread,
      text:'三维模型演示 Original 标准滤盖旋转锁合。图 1 的标号 16 是旋锁，图 3 的标号 17 是另一实施例的螺纹。权利要求 14、15 分别写出这两种连接。',
      limit:'图 3 只作方案对照。锁爪轮廓与转角是示意值。',links:[['图 1 · 旋锁',pdf+'2'],['图 3 · 螺纹',pdf+'4'],['权利要求 14 · 旋锁',claim(14)],['权利要求 15 · 螺纹',claim(15)],['厂家安装动作','https://aeropress.com/pages/welcome']]},
    {feature:'eject',label:'粉饼怎样推出？',title:'卸下滤盖后，密封端越过筒底',mode:'work',at:.986,part:'seal',view:[.14,.12,1.82,4],figure:null,
      text:'先移杯，再旋开滤盖。继续推柱塞，密封端走到筒底之外，粉饼从敞开的筒底落出。权利要求 12 写明密封端最大直径处能越过筒底并擦过内壁。',
      limit:'专利文字支持这段行程。粉饼形状、掉落距离和清理速度为动作示意。',links:[['独立权利要求 12 · 越过筒底',claim(12)],['厂家清理步骤','https://aeropress.com/pages/welcome']]}
  ];
})();
