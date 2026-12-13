const TAU = Math.PI * 2;
export const defaults = Object.freeze({
  preset:'contour', shape:'arc', text:'ZJ', ratio:'1:1', cols:7, rows:7, size:70, stroke:7,
  rotate:0, stagger:false, alternate:true, color:'#111111', color2:'#555555', background:'#ffffff',
  palette:'checker', transparent:false, seed:28, jitter:0, omit:0, motion:'breathe',
  duration:6, cycles:1, active:85, phase:65, order:'diagonal',
});
export const styles = {
  contour:{},
  lattice:{shape:'cross',size:56,stroke:13,cols:9,rows:9,palette:'alternate',motion:'turn',color:'#242c23',color2:'#729467',background:'#f0efdd'},
  type:{shape:'text',text:'ZJ',size:73,cols:8,rows:10,alternate:false,palette:'checker',motion:'drift',color:'#e7f0a8',color2:'#8fb6a4',background:'#202f30'},
  pebbles:{shape:'dot',size:72,cols:12,rows:12,jitter:28,omit:11,palette:'scatter',motion:'breathe',color:'#ffcc8f',color2:'#ce886a',background:'#302621'},
};
export const choices = {
  shape:['dot','arc','ring','square','diamond','triangle','line','cross','checker','semicircle','text'],
  ratio:['1:1','4:5','9:16','16:9','3:2'], palette:['solid','alternate','checker','scatter'],
  motion:['still','breathe','turn','flip','drift','sequence'], order:['together','rows','columns','diagonal','random'],
  preset:['contour','lattice','type','pebbles','custom'],
};
export const numeric = {cols:[1,48,1],rows:[1,48,1],size:[5,100,1],stroke:[1,28,1],rotate:[0,360,1],seed:[0,999999,1],jitter:[0,50,1],omit:[0,90,1],duration:[1,32,.5],cycles:[1,8,1],active:[5,100,1],phase:[0,100,1]};
const isColor = x => typeof x==='string' && /^#[0-9a-f]{6}$/i.test(x);
export function normalize(data) {
  const out={...defaults};
  for(const [key,value] of Object.entries(defaults)){
    if (!Object.hasOwn(data ?? {},key)) continue;
    const next=data[key];
    if(Object.hasOwn(choices,key) && choices[key].includes(next)) out[key]=next;
    else if(Object.hasOwn(numeric,key) && typeof next==='number' && Number.isFinite(next)){
      const [lo,hi,step]=numeric[key]; out[key]=Math.round(Math.max(lo,Math.min(hi,next))/step)*step;
    } else if(typeof value==='boolean' && typeof next==='boolean') out[key]=next;
    else if(key==='text' && typeof next==='string') out[key]=Array.from(next).slice(0,90).join('');
    else if(['color','color2','background'].includes(key) && isColor(next)) out[key]=next;
  }
  return out;
}
function random(seed, x, y) {
  let n=Math.imul(seed + 1031, 1597334677)^Math.imul(x+41,3812015801)^Math.imul(y+73,95868911);
  n=Math.imul(n^(n>>>15),2246822519);
  return ((n^(n>>>13))>>>0)/4294967296;
}
const motifs = {
  dot:[['circle',0,0,.42]],
  ring:[['circle',0,0,.38,'stroke']],
  arc:[['path','M .316 .246 A .4 .4 0 1 1 .316 -.246','stroke']],
  square:[['rect',-.36,-.36,.72,.72,.09]],
  diamond:[['path','M 0 -.45 L .44 0 L 0 .45 L -.44 0 Z']],
  triangle:[['path','M 0 -.44 L .44 .35 L -.44 .35 Z']],
  line:[['path','M -.41 .32 L .41 -.32','stroke']],
  cross:[['path','M -.4 0 L .4 0 M 0 -.4 L 0 .4','stroke']],
  checker:[['rect',-.41,-.41,.41,.41,0],['rect',0,0,.41,.41,0]],
  semicircle:[['path','M -.44 0 A .44 .44 0 1 1 .44 0 Z']],
};
export function dimensions(ratio,edge=1080){
  const [a,b]=ratio.split(':').map(Number);
  return [a,b].map(v=>Math.max(2,Math.round(edge*v/Math.max(a,b)/2)*2));
}
export function buildScene(s,t){
  const elements=[];
  const letters=Array.from(s.text).filter(c=>c.trim());
  const phase=t/s.duration*s.cycles;
  for(let row=0;row<s.rows;row++) for(let col=0;col<s.cols;col++){
    const r=random(s.seed,col,row);
    if(r*100<s.omit) continue;
    // Facet offsets use a cell's position, so neighbouring motifs move in one wave.
    const ox=col/s.cols,oy=row/s.rows;
    const offset={together:0,rows:oy,columns:ox,diagonal:(ox+oy)/2,random:r}[s.order]*s.phase/100;
    const cycle=phase+offset;
    const time=Math.min(1,(cycle-Math.floor(cycle))/(s.active/100));
    const wave=(1-Math.cos(time*TAU))/2;
    const curve=time*time*(3-2*time);
    const alt=(row+col)%2===1;
    let x=col+.5+(s.stagger&&row%2?.5:0);
    let y=row+.5;
    let scale=s.size/100*(1-r*s.jitter/100);
    let angle=s.rotate+(s.alternate&&alt?90:0);
    let sx=1;
    if(s.motion==='breathe')scale*=1-.34*wave;
    if(s.motion==='turn')angle+=360*curve;
    if(s.motion==='flip')sx=Math.max(.025,Math.abs(Math.cos(Math.PI*time)));
    if(s.motion==='drift'){x+=.2*Math.sin(time*TAU);y+=.16*Math.sin(time*TAU);}
    let index=row*s.cols+col;
    if(s.motion==='sequence')index+=Math.floor((cycle-Math.floor(cycle))*letters.length);
    const ink=s.palette==='checker'?alt:s.palette==='alternate'?row%2:s.palette==='scatter'?r>.55:false;
    const char=letters.length?letters[index%letters.length]:'';
    elements.push({x,y,scale,angle,sx,color:ink?s.color2:s.color,char});
  }
  return elements;
}
const xml = value => String(value).replace(/[<>&"']/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&apos;'}[c]));
const tidy = n => Number(n.toFixed(4));
export function sceneSvg(s,t,width,height,repeats=1,font='system-ui'){
  const cellX=width/s.cols,cellY=height/s.rows,unit=Math.min(cellX,cellY);
  const items=buildScene(s,t).map(p=>{
    const scale=unit*p.scale;
    const transform=`translate(${tidy(p.x*cellX)} ${tidy(p.y*cellY)}) rotate(${tidy(p.angle)}) scale(${tidy(scale*p.sx)} ${tidy(scale)})`;
    const nodes=s.shape==='text'?`<text x="0" y=".33" text-anchor="middle" font-size="1" font-weight="800" font-family="${xml(font)}">${xml(p.char)}</text>`:motifs[s.shape].map(([tag,...a])=>{
      const paint=a.at(-1)==='stroke'?`fill="none" stroke="currentColor" stroke-width="${s.stroke/100}" stroke-linecap="round"`:'';
      if(tag==='path')return `<path d="${a[0]}" ${paint}/>`;
      if(tag==='circle')return `<circle cx="${a[0]}" cy="${a[1]}" r="${a[2]}" ${paint}/>`;
      return `<rect x="${a[0]}" y="${a[1]}" width="${a[2]}" height="${a[3]}" rx="${a[4]}"/>`;
    }).join('');
    return `<g fill="${p.color}" color="${p.color}" transform="${transform}">${nodes}</g>`;
  }).join('');
  const copies=[[-1,-1],[0,-1],[1,-1],[-1,0],[0,0],[1,0],[-1,1],[0,1],[1,1]].map(([x,y])=>`<use href="#motifs" x="${x*width}" y="${y*height}"/>`).join('');
  const background=s.transparent?'':`<rect width="100%" height="100%" fill="${s.background}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width*repeats}" height="${height*repeats}" viewBox="0 0 ${width*repeats} ${height*repeats}"><defs><g id="motifs">${items}</g><pattern id="tile" width="${width}" height="${height}" patternUnits="userSpaceOnUse"><svg width="${width}" height="${height}" overflow="hidden">${copies}</svg></pattern></defs>${background}<rect width="100%" height="100%" fill="url(#tile)"/></svg>`;
}
const paths = Object.fromEntries(Object.entries(motifs).map(([shape,parts])=>[shape,parts.map(([tag,...a])=>tag==='path'?{path:new Path2D(a[0]),stroke:a[1]==='stroke'}:{tag,a})]));
export function paint(ctx,s,t,width,height,repeats=1,font='system-ui'){
  ctx.clearRect(0,0,width,height);
  if(!s.transparent){ctx.fillStyle=s.background;ctx.fillRect(0,0,width,height);}
  const tileW=width/repeats,tileH=height/repeats;
  const dx=tileW/s.cols,dy=tileH/s.rows,unit=Math.min(dx,dy);
  const elements=buildScene(s,t);
  for(let tileY=0;tileY<repeats;tileY++) for(let tileX=0;tileX<repeats;tileX++){
    ctx.save();
    ctx.translate(tileX*tileW,tileY*tileH);
    ctx.beginPath();ctx.rect(0,0,tileW,tileH);ctx.clip();
    for(const p of elements){
      const x=p.x*dx,y=p.y*dy,radius=unit*p.scale;
      const xs=[x],ys=[y];
      if(x<radius)xs.push(x+tileW);
      if(x>tileW-radius)xs.push(x-tileW);
      if(y<radius)ys.push(y+tileH);
      if(y>tileH-radius)ys.push(y-tileH);
      for(const px of xs) for(const py of ys){
        ctx.save();ctx.translate(px,py);ctx.rotate(p.angle*Math.PI/180);
        ctx.scale(radius*p.sx,radius);
        ctx.fillStyle=p.color;ctx.strokeStyle=p.color;ctx.lineWidth=s.stroke/100;ctx.lineCap='round';
        if(s.shape==='text'){
          ctx.font=`800 1px ${font}`;ctx.textAlign='center';ctx.textBaseline='alphabetic';ctx.fillText(p.char,0,.33);
        }else for(const item of paths[s.shape]){
          if(item.path){if(item.stroke)ctx.stroke(item.path);else ctx.fill(item.path);continue;}
          const [a,b,c,d,e]=item.a;
          ctx.beginPath();
          if(item.tag==='circle')ctx.arc(a,b,c,0,TAU);
          else ctx.roundRect(a,b,c,d,e);
          if(d==='stroke')ctx.stroke();else ctx.fill();
        }
        ctx.restore();
      }
    }
    ctx.restore();
  }
}
