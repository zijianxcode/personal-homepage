import { defaults, styles, choices, numeric, normalize, dimensions, paint, sceneSvg } from './pattern-v2.js';

const $ = id => document.getElementById(id);
const messages = {
  Design:'图案', Motion:'动画', Project:'项目', Preset:'预设', Motif:'元素', Text:'文字', Layout:'排列', Color:'配色',
  Ratio:'比例', Columns:'列数', Rows:'行数', Size:'大小', Stroke:'线宽', Rotation:'旋转', Stagger:'错行',
  Alternate:'交替方向', Background:'背景', Palette:'配色方式', 'Accent 1':'颜色一', 'Accent 2':'颜色二',
  Transparent:'透明背景', Variation:'变奏', Seed:'种子', Jitter:'大小差异', Gaps:'留空',
  Animation:'动画方式', Duration:'时长', Cycles:'循环次数', 'Motion portion':'运动占比', 'Phase spread':'时差范围',
  Order:'播放顺序', Undo:'撤销', Redo:'重做', Play:'播放', Pause:'暂停', Export:'导出', Download:'下载', Format:'格式',
  'Long edge':'最长边', Scope:'范围', Tile:'单个重复单元', 'Repeat preview':'3 × 3 平铺', 'Open project':'打开项目',
  'Save project':'保存项目', Reset:'重置', 'Load font':'载入字体', 'Use system font':'恢复系统字体',
  'Project opened':'项目已打开', 'Invalid project file':'无法读取此项目', 'Unsupported font':'无法载入字体',
  'Video unavailable in this browser':'此浏览器不支持视频导出', 'Encoding video… keep this tab open':'正在导出视频，请保持此标签页打开',
  'Export failed':'导出失败', contour:'环潮', lattice:'织格', type:'字阵', pebbles:'碎石', custom:'自定义', dot:'圆点',
  arc:'弧线', ring:'圆环', square:'方形', diamond:'菱形', triangle:'三角形', line:'斜线', cross:'十字',
  checker:'棋盘', semicircle:'半圆', text:'文字', solid:'单色', alternate:'交替', scatter:'散点',
  still:'静止', breathe:'呼吸', turn:'旋转', flip:'翻转', drift:'漂移', sequence:'字符轮换',
  together:'同步', rows:'按行', columns:'按列', diagonal:'对角', random:'随机'
};
const storage = {
  read(key){ try{return localStorage.getItem('zj-pattern-v1:'+key);}catch{return null;} },
  write(key,value){ try{localStorage.setItem('zj-pattern-v1:'+key,value);}catch{} }
};
let language=storage.read('language')==='zh'?'zh':'en';
const tr=key=>language==='zh'?(messages[key]??key):key[0]===key[0].toLowerCase()&&!key.includes(' ')?key[0].toUpperCase()+key.slice(1):key;
let state;
try { state=normalize(JSON.parse(storage.read('design'))); } catch { state={...defaults}; }
let tab='Design', undo=[], redo=[], playhead=0, playing=false, repeat=false, lastTime=0, frameId=0, beforeEdit=null, customFont=null, noticeTimer=0, exporting=false;
const canvas=$('art'), context=canvas.getContext('2d');
const font=()=>customFont?'StudioFont':'system-ui';
const fps=30;
const fallbackVideo=()=>globalThis.MediaRecorder&&HTMLCanvasElement.prototype.captureStream
  ? ['video/mp4','video/webm;codecs=vp9','video/webm'].find(m=>MediaRecorder.isTypeSupported(m)) : undefined;
const supportedVideo=()=>globalThis.VideoEncoder&&globalThis.VideoFrame?'video/mp4':fallbackVideo();

function element(tag,text,className){
  const node=document.createElement(tag);
  if(text)node.textContent=text;
  if(className)node.className=className;
  return node;
}
function action(label,fn,id){
  const button=element('button',tr(label));
  button.type='button';if(id)button.id=id;
  button.addEventListener('click',fn);
  return button;
}
function remember(old){
  if(JSON.stringify(old)===JSON.stringify(state))return;
  undo.push(old);
  if(undo.length>60)undo.shift();
  redo=[];
}
function save(){
  storage.write('design',JSON.stringify(state));
  updateTools();
}
function replace(next,history=true){
  const previous=state;
  state=normalize(next);
  if(history)remember(previous);
  playhead=Math.min(playhead,state.duration);
  save();
  renderControls();
  draw();
}
function change(key,value){
  if(key==='preset'&&value!=='custom'){
    replace({...defaults,...styles[value],preset:value});
    return;
  }
  const designChange = tab==='Design' && key!=='preset';
  state=normalize({...state,[key]:value,preset:designChange?'custom':key==='preset'?value:state.preset});
  const preset=$('field-preset');
  if(preset) preset.value=state.preset;
  playhead=Math.min(playhead,state.duration);
}
function field(key,label,kind,options){
  const wrapper=element('label',null,'field');
  wrapper.append(element('span',tr(label)));
  const control=element(options?'select':kind==='textarea'?'textarea':'input');
  control.id='field-'+key;
  if(options)for(const value of options){
    const option=element('option',tr(value));option.value=value;control.append(option);
  }
  if(!options&&kind!=='textarea')control.type=kind;
  if(kind==='checkbox')control.checked=state[key];else control.value=state[key];
  if(kind==='textarea')control.maxLength=90;
  if(numeric[key]){
    const [min,max,step]=numeric[key]; Object.assign(control,{min,max,step});
  }
  const output=kind==='range'?element('output',String(state[key])):null;
  if(output){
    const track=element('span',null,'range-control');
    track.append(control,output);wrapper.append(track);
  }else wrapper.append(control);
  const value=()=>kind==='checkbox'?control.checked:numeric[key]?Number(control.value):control.value;
  const update=()=>{
    if(!beforeEdit)beforeEdit={...state};
    change(key,value());
    if(output)output.value=state[key];
    draw();
  };
  if(key!=='preset')control.addEventListener('input', update);
  control.addEventListener('change',()=>{
    if(key==='preset'){change(key,value());return;}
    const old=beforeEdit??{...state};
    change(key,value());
    beforeEdit=null;
    remember(old);
    save();
    if(key==='shape'||key==='palette'||key==='motion')renderControls();
    draw();
  });
  return wrapper;
}
function group(title,children,buttons=[]){
  const block=element('section',null,'group');
  const grid=element('div',null,'fields');grid.append(...children);
  block.append(element('h2',tr(title),'group-title'),grid);
  if(buttons.length){const row=element('div',null,'tool-row');row.append(...buttons);block.append(row);}
  return block;
}
function renderControls(){
  $('tabs').replaceChildren(...['Design','Motion','Project'].map(label=>{
    const button=action(label,()=>{beforeEdit=null;tab=label;renderControls();});
    button.setAttribute('aria-selected',String(tab===label));
    button.setAttribute('role','tab');
    return button;
  }));
  $('tabs').setAttribute('role','tablist');
  $('controls').setAttribute('role','tabpanel');
  const select=(key,label)=>field(key,label,'select',choices[key]);
  const range=(key,label)=>field(key,label,'range');
  let content;
  if(tab==='Design'){
    const motif=[select('preset','Preset'),select('shape','Motif')];
    if(state.shape==='text')motif.push(field('text','Text','textarea'));
    motif.push(range('size','Size'));
    if(['arc','ring','line','cross'].includes(state.shape))motif.push(range('stroke','Stroke'));
    motif.push(range('rotate','Rotation'));
    content=[
      group('Motif',motif),
      group('Layout',[select('ratio','Ratio'),field('cols','Columns','number'),field('rows','Rows','number'),field('stagger','Stagger','checkbox'),field('alternate','Alternate','checkbox')]),
      group('Color',[select('palette','Palette'),field('color','Accent 1','color'),...(state.palette==='solid'?[]:[field('color2','Accent 2','color')]),field('background','Background','color'),field('transparent','Transparent','checkbox')]),
      group('Variation',[field('seed','Seed','number'),range('jitter','Jitter'),range('omit','Gaps')])
    ];
  }else if(tab==='Motion'){
    content=[group('Motion',[select('motion','Animation'),range('duration','Duration'),range('cycles','Cycles'),range('active','Motion portion'),select('order','Order'),range('phase','Phase spread')])];
  }else{
    content=[group('Project',[],[
      action('Open project',()=>$('open-file').click()),action('Save project',saveProject),action('Reset',()=>replace(defaults))
    ]),group('Text',[],[action('Load font',()=>$('font-file').click()),action('Use system font',()=>{customFont=null;draw();})])];
  }
  $('controls').replaceChildren(...content);
}
function updateTools(){
  $('undo').disabled=!undo.length;
  $('redo').disabled=!redo.length;
  $('repeat').setAttribute('aria-pressed',String(repeat));
  $('repeat').title=tr('Repeat preview');
  $('play').textContent=tr(playing?'Pause':'Play');
  $('time').max=state.duration;
  $('time').value=playhead;
  $('clock').value=playhead.toFixed(1)+' / '+state.duration.toFixed(1)+' s';
}
function draw(){
  const [w,h]=dimensions(state.ratio,900);
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
  canvas.style.background=state.transparent?'repeating-conic-gradient(#e5e5de 0% 25%, #c9c9c0 0% 50%) 50% / 16px 16px':'';
  paint(context,state,playhead,w,h,repeat?3:1,font());
  const out=dimensions(state.ratio);
  $('dimensions').textContent=out.join(' × ');
  updateTools();
}
function tick(time){
  if(!playing)return;
  if(lastTime)playhead=(playhead+Math.min(.1,(time-lastTime)/1000))%state.duration;
  lastTime=time;
  draw();
  frameId=requestAnimationFrame(tick);
}
function stop(){
  playing=false;
  cancelAnimationFrame(frameId);
  updateTools();
}
function toggle(){
  if(playing){stop();return;}
  if(playhead>=state.duration)playhead=0;
  playing=true;lastTime=0;updateTools();frameId=requestAnimationFrame(tick);
}
function travel(from,to){
  if(!from.length)return;
  to.push(state);state=from.pop();playhead=Math.min(playhead,state.duration);
  save();renderControls();draw();
}
function translate(){
  document.documentElement.lang=language;
  $('language').textContent=language==='en'?'中文':'EN';
  $('language').setAttribute('aria-label',language==='en'?'切换至简体中文':'Switch to English');
  $('undo').textContent=tr('Undo');$('redo').textContent=tr('Redo');
  $('open-export').textContent=tr('Export');$('export-title').textContent=tr('Export');$('download').textContent=tr('Download');
  renderControls();updateTools();
}
function notice(label){
  $('notice').textContent=tr(label);$('notice').hidden=false;
  clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>$('notice').hidden=true,3200);
}
function downloadBlob(blob,name){
  const url=URL.createObjectURL(blob), link=element('a');
  link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
function saveProject(){
  const project=JSON.stringify({kind:'zj-pattern-studio',version:1,design:state},null,2);
  downloadBlob(new Blob([project],{type:'application/json'}),'zj-pattern.json');
}
function exportSelect(id,label,options){
  const row=element('label',null,'field'), list=element('select');
  list.id=id;
  for(const [value,title] of options){const option=element('option',title);option.value=value;list.append(option);}
  row.append(element('span',tr(label)),list);
  return row;
}
function openExport(){
  const video=supportedVideo();
  const formats=[['svg','SVG'],['png','PNG']];
  if(video)formats.push(['video',video.startsWith('video/mp4')?'MP4':'WebM']);
  $('export-fields').replaceChildren(
    exportSelect('format','Format',formats),exportSelect('edge','Long edge',[['1080','1080 px'],['512','512 px'],['1920','1920 px'],['2560','2560 px']]),
    exportSelect('scope','Scope',[['1',tr('Tile')],['3',tr('Repeat preview')]])
  );
  $('export-status').textContent='';
  $('export-dialog').showModal();
}
function videoBlob(output,config,w,h,repeats,type){
  return new Promise((resolve,reject)=>{
    const stream=output.captureStream(fps);
    const track=stream.getVideoTracks()[0];
    let recorder;
    try{recorder=new MediaRecorder(stream,{mimeType:type,videoBitsPerSecond:5_000_000});}
    catch(error){track.stop();reject(error);return;}
    const chunks=[];
    let timer;
    recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
    recorder.onstop=()=>{
      clearInterval(timer);track.stop();
      if(chunks.length)resolve(new Blob(chunks,{type:recorder.mimeType}));
      else reject(new Error('No video data'));
    };
    recorder.onerror=event=>{clearInterval(timer);track.stop();reject(event.error);};
    const ctx=output.getContext('2d');
    const started=performance.now();
    recorder.start();
    timer=setInterval(()=>{
      const elapsed=(performance.now()-started)/1000;
      if(elapsed>=config.duration){recorder.stop();return;}
      paint(ctx,config,elapsed,w,h,repeats,font());
    },1000/fps);
  });
}
async function exportArtwork(event){
  event.preventDefault();if(exporting)return;
  const format=$('format').value,repeats=Number($('scope').value);
  const edge=Math.min(format==='video'?1920:2560,Number($('edge').value));
  const [w,h]=dimensions(state.ratio,edge);
  const config={...state};
  const filename='zj-pattern';
  exporting=true;$('download').disabled=true;$('close-export').disabled=true;
  try{
    if(format==='svg'){
      const svg=sceneSvg(config,playhead,w/repeats,h/repeats,repeats);
      downloadBlob(new Blob([svg],{type:'image/svg+xml'}),filename+'.svg');
    }else{
      const output=element('canvas');output.width=w;output.height=h;
      if(format==='video'){
        stop();config.transparent=false;
        const type=supportedVideo();if(!type)throw new Error('Video unavailable');
        $('export-status').textContent=tr('Encoding video… keep this tab open');
        paint(output.getContext('2d'),config,0,w,h,repeats,font());
        let blob;
        if(type==='video/mp4'&&globalThis.VideoEncoder&&globalThis.VideoFrame){
          try{
            const {encodeMp4}=await import('./video-v1.js');
            const ctx=output.getContext('2d');
            blob=await encodeMp4(output,time=>paint(ctx,config,time,w,h,repeats,font()),config.duration,fps);
          }catch(error){
            const fallback=fallbackVideo();
            if(!fallback)throw error;
            blob=await videoBlob(output,config,w,h,repeats,fallback);
          }
        }else blob=await videoBlob(output,config,w,h,repeats,type);
        downloadBlob(blob,filename+(blob.type.startsWith('video/mp4')?'.mp4':'.webm'));
      }else{
        paint(output.getContext('2d'),config,playhead,w,h,repeats,font());
        const blob=await new Promise(resolve=>output.toBlob(resolve,'image/png'));
        if(!blob)throw new Error('PNG failed');
        downloadBlob(blob,filename+'.png');
      }
    }
    $('export-dialog').close();
  }catch{ $('export-status').textContent=tr('Export failed'); }
  finally{exporting=false;$('download').disabled=false;$('close-export').disabled=false;}
}
$('language').onclick=()=>{language=language==='en'?'zh':'en';storage.write('language',language);translate();};
$('play').onclick=toggle;
$('repeat').onclick=()=>{repeat=!repeat;draw();};
$('time').oninput=event=>{const time=Number(event.target.value);stop();playhead=time;draw();};
$('undo').onclick=()=>travel(undo,redo);
$('redo').onclick=()=>travel(redo,undo);
$('open-export').onclick=openExport;
$('close-export').onclick=()=>$('export-dialog').close();
$('export-dialog').addEventListener('cancel',event=>{if(exporting)event.preventDefault();});
$('export-form').onsubmit=exportArtwork;
$('open-file').onchange=async event=>{
  const input=event.target,file=input.files[0];input.value='';if(!file)return;
  try{
    if(file.size>256000)throw new Error('Too large');
    const data=JSON.parse(await file.text());
    if(data.kind!=='zj-pattern-studio'||data.version!==1||!data.design||typeof data.design!=='object'||Array.isArray(data.design))throw new Error('Invalid project');
    replace(data.design);notice('Project opened');
  } catch{ notice('Invalid project file'); }
};
$('font-file').onchange=async event=>{
  const input=event.target,file=input.files[0];input.value='';if(!file)return;
  try{
    if(file.size>10*1024*1024)throw new Error('Too large');
    const face=await new FontFace('StudioFont',await file.arrayBuffer(),{weight:'800'}).load();
    if(customFont)document.fonts.delete(customFont);
    document.fonts.add(face);customFont=face;draw();
  }catch{notice('Unsupported font');}
};
document.addEventListener('keydown',event=>{
  if(event.code==='Space'&&event.target===document.body&&!$('export-dialog').open){
    event.preventDefault();toggle();
  }
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
translate();draw();
