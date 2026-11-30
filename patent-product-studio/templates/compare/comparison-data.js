(() => {
  const side=(variant,condition)=>({variant,condition});
  const jumps=[{at:0,label:'关闭'},{at:4,label:'开启途中'},{at:9,label:'比较终点',close:true}];
  const phases=[
    {at:0,title:'从关闭位置开始',text:'双栏接收同一段开盖进度。'},
    {at:2,title:'打开盖板',text:'观察两栏的盖板姿态，比较配件或操作条件带来的变化。',
      plates:[null,{fact:'fact.lid-travel'}]},
    {at:7,title:'观察终点',text:'颜色、尺寸和动作进度均为教学示意。'}
  ];
  window.PRODUCT_COMPARISON={
    title:'翻盖配件与操作条件',product:'翻盖教学模型',duration:10,teaching:true,supportsSection:false,
    build:buildLid,initialView:{yaw:.53,pitch:.22},
    // The synthetic pivot block overlaps a 6 mm lid. The stop seats 2.5 mm inside the block at its edge.
    allowedContacts:[{parts:['base','lid'],maxDepth:6},{parts:['base','stop'],maxDepth:2.5}],
    variants:{open:{title:'基础铰链'},limited:{title:'带限位块'}},
    conditions:{full:{label:'开到目标位置'},partial:{label:'中途停止'}},
    facts:[{id:'fact.lid-travel',revision:1,status:'教学示意',
      text:'模型通过指定的角度终点演示限位与操作条件的区别。',
      limit:'角度由示意配置给定。'}],
    experiments:[
      {id:'accessories',label:'同动作换配件',description:'两边接收相同的开盖动作，比较限位配置对应的开盖终点。',
        sides:[side('open','full'),side('limited','full')],phases,jumps,legend:'教学示意 · 角度、尺寸及播放时间为演示值'},
      {id:'conditions',label:'同配件换工况',description:'两边使用同一种基础铰链，左边中途停止，右边继续打开。',
        sides:[side('open','partial'),side('open','full')],phases,jumps,legend:'教学示意 · 两个开盖条件共用一条演示时间轴'}
    ],
    sample(model,side,view){
      const demand=Math.min(1,view.time/7)*1.48;
      const cap=Math.min(side.condition==='partial'?.46:1.48,side.variant==='limited'?.76:1.48);
      const angle=Math.min(demand,cap); model.draw(view,angle);
      const status=demand===0?'关闭':demand>=cap?(side.condition==='partial'?'中途停止':side.variant==='limited'?'到达示意限位':'开到目标位置'):'开盖中';
      return {state:{angle,time:view.time},status,pins:[]};
    },
    evidence:[{title:'合页教学模型',facts:[{fact:'fact.lid-travel'}],
      illustration:'几何、限位件形状、角度和动作时序为教学示意。'}]
  };
})();
