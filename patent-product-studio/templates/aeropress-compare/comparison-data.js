(() => {
  const pdf='https://patentimages.storage.googleapis.com/06/5a/81/8aef2c67ffac51/US12053114.pdf#page=';
  const original='https://patentimages.storage.googleapis.com/c7/1e/c9/e52dae9c12fc81/US7849784.pdf#page=2';
  const faq='https://help.aeropress.com/en-US/why-are-there-holes-in-the-sides-of-the-aeropress-filter-cap-doesn%E2%80%99t-the-coffee-coming-out-of-them-miss-being-paper-filtered-959144';
  const maker='https://aeropress.com/products/aeropress-flow-control-filter-cap';
  const side=(variant,condition)=>({variant,condition});
  const jump=(at,label,close=false)=>({at,label,close});
  const phase=(at,title,text,plates)=>({at,title,text,plates});
  const standardPlate = {
    src:'figures/original-fig1.png', source:'US7849784B2 · 图 1 局部',
    note:'滤纸 8，周边排液孔 15。厂家说明：少量咖啡液穿过滤纸后由侧孔排出。'
  };
  const valvePlate = {
    src:'figures/flow-fig6.png', crop:'inset(53% 20% 3% 22%)',
    source:'US12053114B1 · 图 6 局部',
    note:'阀件 40 位于中央出口 39 上方。厂家说明：按压建立足够压力后出液。'
  };
  const membranePlate = {
    src:'figures/flow-fig11c.png', crop:'inset(26% 7% 2% 12%)', source:'US12053114B1 · 图 11C 局部',
    note:'43 指向带开缝的阀膜。左栏演示静置闭阀，膜的姿态与颜色为示意。'
  };
  const legend='橙色为流向。阀膜形变、滴量、压差与播放时序为示意';
  window.PRODUCT_COMPARISON = {
    title:'同一只爱乐压，怎么看流路？',product:'AEROPRESS ORIGINAL',
    duration:30,detailLabel:'滤盖特写',build:makeComparisonPress,
    allowedContacts:[['chamber','plunger'],['chamber','seal'],['chamber','paper'],
      {parts:['chamber','cap'],maxDepth:17}, {parts:['plunger','seal'],maxDepth:16},
      {parts:['paper','cap'],maxDepth:2}],
    variants:{standard:{title:'标准滤盖'},control:{title:'Flow Control'}},
    conditions:{
      cycle:{label:'同为正置，使用标准纸滤'},
      rest:{label:'静置 · 柱塞未插入'},
      press:{label:'按压中 · 柱塞已就位'}
    },
    experiments:[
      {
        id:'accessories',label:'同工况换滤盖',filmTitle:'同一只爱乐压，两种滤盖',
        description:'同一台 Original 正置，两边用同规格纸滤。先看插入柱塞前是否滴液，再看按压后的出液位置。',
        sides:[side('standard','cycle'),side('control','cycle')], start:4,
        legend,
        phases:[
          phase(0,'静置 · 柱塞尚未插入','标准盖可能出现少量预滴。Flow Control 中央阀此时关闭。'),
          phase(8,'柱塞就位','密封件贴住筒壁。就位本身不会打开中央阀。'),
          phase(11.5,'开始按压 · 压力上升','标准盖底孔连通杯子。Flow Control 在压力达到开启条件前保持关闭。'),
          phase(14.3,'持续按压 · 出口不同','标准盖从多个底孔出液。Flow Control 阀开启后，从中央出口出液。'),
          phase(24,'滤盖特写','标准盖另有少量咖啡液经侧孔排出。Flow Control 的纸下空间将液体引向中央阀。',[standardPlate,valvePlate]),
          phase(28.4,'按压结束','压力下降后，Flow Control 中央阀回闭。')
        ],
        jumps:[jump(4,'静置'),jump(11,'柱塞就位'),jump(13.6,'开始按压'),jump(20,'阀开出液'),jump(26,'局部流路',true)],
        film(t,ease){
          const close=ease(t,1,3)*(1-ease(t,6.8,8.2))*.77+ease(t,23,24.4);
          return {closeup:close,yaw:.13+.09*close,pitch:.12+.10*close};
        }
      },
      {
        id:'conditions',label:'同滤盖换工况',filmTitle:'同一只 Flow Control，两种工况',
        description:'两边都用 Flow Control Filter Cap – Standard 和同规格纸滤。左边固定在插入柱塞前的静置状态，右边从按压初期推进到开阀。两边共用演示进度。',
        sides:[side('control','rest'),side('control','press')],start:0,
        legend,
        phases:[
          phase(0,'同盖对照 · 静置与按压','左边没有插入柱塞。右边已就位并开始下压，上游压力逐步上升。'),
          phase(6,'达到开启条件','左侧仍在静置。右侧开阀后，咖啡液从中央出口流出。'),
          phase(23,'滤盖特写','观察左侧闭阀与右侧出液。两边示范各自工况，时间轴用于讲解。',[membranePlate,valvePlate])
        ],
        jumps:[jump(0,'轻按起始'),jump(12,'中央阀开启'),jump(26,'对比阀膜',true)],
        film(t,ease){const close=ease(t,2,5)*.26+ease(t,20,24)*.74; return {closeup:close,yaw:.15,pitch:.13+close*.09};}
      }
    ],
    sample(model,side,view){
      // Each condition explicitly samples its own segment of the same qualitative model.
      const times={cycle:view.time,rest:4,press:11.8+14.6*view.time/30};
      const t=times[side.condition];
      const targetY=side.condition==='cycle'?undefined:53;
      const f=model.draw({...view,time:t,targetY});
      const control=side.variant==='control';
      let pins=[];
      if(view.section && view.closeup>.75){
        pins=control
          ? [['纸滤 8',[23,-1.2,8]],['阀膜 43 · 形变示意',[1,-12.7,10]],['中央出口 39',[0,-18.4,1]]]
          : [['纸滤 8',[22,-1.2,10]],['底部滤孔',[-13,-4.5,7]],['侧孔 · 厂家说明',[33,-1,8]]];
      }else if(view.section){
        if(t<8)pins=[['纸滤',[26,-1.5,5]],[control?'中央出口':'底部滤孔',control?[0,-18.4,0]:[-16,-4.5,6]]];
        if(t>=11.5&&t<24)pins=[['柱塞密封件',[19,f.sealY+.5,14]],['纸滤',[-21,-1.5,8]]];
      }
      const status=control
        ? f.activeOutlets?'中央出口出液':f.opening>.15?'中央阀开始开启':'中央阀关闭'
        : t<8?'少量预滴 · 示意':f.activeOutlets?'多孔出液':t>=25?'按压收尾':'底孔连通';
      return {state:f,status,pins};
    },
    evidence:[
      {
        title:'标准滤盖',
        figure:{src:'figures/original-fig1.png',caption:'US7849784B2 图 1 局部。滤纸 8，周边排液孔 15。',link:original},
        facts:[
          {kind:'厂家操作说明',text:'正置注水后、插入柱塞前可能少量滴液。手册另有插入后轻提柱塞来抑制滴滤的操作。',links:[['使用说明，步骤 5–6','https://aeropress.com/pages/how-to-use']]},
          {kind:'厂家说明的侧孔用途',text:'按压时，主要液流穿过纸滤并从底部孔排出。少量咖啡液横向穿过滤纸，经侧孔排入杯中。',links:[['侧孔问答',faq]]},
          {kind:'专利披露',text:'图 1 标出滤纸和周边排液孔。原图及现售侧孔未做逐孔对应。',links:[['US7849784B2 权利要求 8','https://patents.google.com/patent/US7849784B2/en#CLM-00008']]}
        ],
        illustration:'模型孔数、纸滤厚度、滴量、液位与出流时刻均为示意。'
      },
      {
        title:'Flow Control Filter Cap – Standard',
        figure:{src:'figures/flow-fig6.png',caption:'US12053114B1 图 6。纸滤 8，阀件 40，中央出口 39。',link:pdf+'8'},
        detail:{src:'figures/flow-fig11c.png',caption:'图 11C 局部。标号 43 指向带十字开缝的阀膜。',link:pdf+'13',label:'查看专利实施例的开缝膜'},
        facts:[
          {kind:'厂家确认的功能',text:'Standard 适配 Original 和标准尺寸纸滤。压力驱动阀抑制提前滴滤，按压建立足够压力后开启。',links:[['厂家产品页',maker]]},
          {kind:'专利披露',text:'图 6 示出纸滤下方的阀及中央出口。图 8 的凸点和图 11C 的开缝膜是实施例。',links:[['US12053114B1 权利要求 1','https://patents.google.com/patent/US12053114#CLM-00001'],['权利要求 27','https://patents.google.com/patent/US12053114#CLM-00027'],['厂家专利标示表','https://aeropress.com/pages/patents']]}
        ],
        illustration:'青绿色膜、分瓣形变、凸点形状、内腔间隙、橙色汇流线、开启时刻与滴量属于示意。'
      }
    ]
  };
})();
