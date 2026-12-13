(() => {
  const $=id=>document.getElementById(id),renderer=window.knitDemo.renderer;
  const grid=$('chart-grid'),sample=$('knit-sample'),scroll=grid.closest('.chart-scroll');
  const storage='vibe-fiber-chart-1',past=[],future=[];
  let chart=StitchChart.sample(),ink=1,zoom=0,frame=0,step=1,drag=null,focus=null,pan=false;
  try{
    const saved=JSON.parse(localStorage.getItem(storage));
    if(StitchChart.valid(saved))chart={...saved,cells:Uint8Array.from(saved.cells)};
  }catch{}
  const save=()=>{
    try{localStorage.setItem(storage,JSON.stringify({...chart,cells:[...chart.cells]}));}catch{}
  };
  const snapshot=()=>({...chart,cells:chart.cells.slice(),colors:chart.colors.slice()});
  function remember(state){
    past.push(state);
    if(past.length>40)past.shift();
    future.length=0;
  }
  function change(next){
    remember(snapshot());
    chart=next;
    resetView();
  }
  function resetView(){
    focus=null;zoom=0;setPan(false);ink=Math.min(ink,chart.colors.length-1);
    palette();save();schedule();
  }
  function history(from,to){
    if(!from.length||drag)return;
    const previous=chart;
    to.push(chart);chart=from.pop();
    if(chart.cols!==previous.cols||chart.rows!==previous.rows||chart.colors.length!==previous.colors.length)resetView();
    else {save();schedule();}
  }
  $('chart-undo').onclick=()=>history(past,future);
  $('chart-redo').onclick=()=>history(future,past);
  $('chart-clear').onclick=()=>change({...chart,cells:new Uint8Array(chart.cells.length)});
  $('chart-source').onclick=()=>{
    const copy=StitchChart.fromArtwork(chart,renderer.cells.values(),KnitRenderer.fabrics[renderer.settings.fabric],renderer.colors());
    if(copy){ink=1;change(copy);}
  };
  const sizeText=c=>c.cols+' 针 × '+c.rows+' 行';
  const cm=n=>Number(n.toFixed(2));
  const dimensions=m=>m.total.toLocaleString()+' 针目 · '+cm(m.cmX)+' × '+cm(m.cmY)+' cm';
  const dialog=$('chart-dialog'),form=$('chart-form');
  const fields=['cols','rows','stitches','lines','across','down'];
  function values(){return Object.fromEntries(fields.map(key=>[key,form.elements[key].valueAsNumber]));}
  function estimate(){
    const c=values();
    $('chart-estimate').textContent=form.checkValidity()?dimensions({total:c.cols*c.rows*c.across*c.down,cmX:c.cols*c.across*10/c.stitches,cmY:c.rows*c.down*10/c.lines}):'';
  }
  $('chart-size').onclick=()=>{
    for(const key of fields)form.elements[key].value=chart[key];
    estimate();dialog.showModal();
  };
  form.oninput=estimate;
  $('chart-cancel').onclick=()=>dialog.close();
  form.onsubmit=e=>{
    e.preventDefault();
    const settings=values();
    change({...chart,...settings,cells:StitchChart.resize(chart,settings.cols,settings.rows)});
    dialog.close();
  };
  function palette(){
    const bar=$('chart-yarns');
    bar.replaceChildren();
    chart.colors.forEach((color,id)=>{
      const b=document.createElement('button');
      b.innerHTML='<i></i><span></span>';
      b.title=id?'纱线 '+(id+1):'底色 / 擦除';
      b.firstChild.textContent=id+1;
      b.onclick=()=>{ink=id;setPan(false);updateTools();};
      bar.append(b);
    });
    updateTools();
  }
  function updateTools(){
    const m=StitchChart.measure(chart);
    const total=dimensions(m);
    if($('chart-total').textContent!==total)$('chart-total').textContent=total;
    $('chart-size').textContent=sizeText(chart)+(chart.across*chart.down>1?' · 重复 '+chart.across+'×'+chart.down:'');
    $('chart-ink').value=chart.colors[ink];
    [...$('chart-yarns').children].forEach((b,id)=>{
      b.style.setProperty('--ink',chart.colors[id]);
      b.firstChild.style.color=contrast(chart.colors[id]);
      b.setAttribute('aria-pressed',String(ink===id));
      b.setAttribute('aria-label',b.title+'，'+m.counts[id]+' 针');
      b.lastChild.textContent=m.counts[id];
    });
    $('chart-undo').disabled=!past.length;
    $('chart-redo').disabled=!future.length;
    $('chart-clear').disabled=m.counts[0]===m.total;
  }
  $('chart-ink').onchange=e=>{
    const colors=chart.colors.slice();colors[ink]=e.target.value;
    remember(snapshot());chart={...chart,colors};save();schedule();
  };
  function showChart(open){
    $('workspace').classList.toggle('chart-away',open);
    $('workspace').inert=open;
    if(location.protocol.startsWith('http'))window.history.replaceState(null,'',location.pathname+location.search+(open?'#chart':''));
    $('chart').hidden=!open;
    $('view-fiber').setAttribute('aria-pressed',String(!open));
    $('view-chart').setAttribute('aria-pressed',String(open));
    if(open){
      $('chart-source').disabled=!renderer.cells.size;
      schedule();
    }
  }
  $('view-chart').onclick=()=>showChart(true);
  $('view-fiber').onclick=()=>showChart(false);
  function canvasContext(canvas,w,h,dpr){
    canvas.style.width=w+'px';canvas.style.height=h+'px';
    const width=Math.ceil(w*dpr),height=Math.ceil(h*dpr);
    if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
    const g=canvas.getContext('2d');
    g.setTransform(width/w,0,0,height/h,0,0);g.clearRect(0,0,w,h);
    return g;
  }
  // Render one repeat, including the next row's loop shoulders, then tile it.
  const tile=document.createElement('canvas');
  function preview(){
    const m=StitchChart.measure(chart),box=sample.parentElement;
    const ratio=m.cmX/m.cmY;
    const width=Math.max(1,Math.min(box.clientWidth-28,(box.clientHeight-24)*ratio));
    const height=Math.max(1,width/ratio);
    const dpr=Math.min(2,devicePixelRatio||1);
    const g=canvasContext(sample,width,height,dpr);
    const tw=Math.ceil(sample.width/chart.across),th=Math.ceil(sample.height/chart.down);
    tile.width=tw;tile.height=th;
    const t=tile.getContext('2d'),dx=tw/chart.cols,dy=th/chart.rows;
    const sprites=chart.colors.map(color=>[0,1,2].map(v=>renderer.sprite(color,v,0,'knit')));
    const shades=chart.colors.map(color=>renderer.tint(color,-.22));
    for(let i=0;i<chart.cells.length;i++){
      t.fillStyle=shades[chart.cells[i]];
      t.fillRect(i%chart.cols*dx,Math.floor(i/chart.cols)*dy,dx+1,dy+1);
    }
    for(let y=chart.rows-1;y>=(chart.down>1?-1:0);y--){
      for(let x=0;x<chart.cols;x++){
        const i=((y+chart.rows)%chart.rows)*chart.cols+x;
        t.drawImage(sprites[chart.cells[i]][Math.floor(renderer.hash(i+1)*3)],(x-.25)*dx,(y-.13)*dy,1.5*dx,1.9*dy);
      }
    }
    g.setTransform(1,0,0,1,0,0);
    for(let y=0;y<chart.down;y++)for(let x=0;x<chart.across;x++){
      const a=Math.round(x*sample.width/chart.across),b=Math.round(y*sample.height/chart.down);
      g.drawImage(tile,a,b,Math.round((x+1)*sample.width/chart.across)-a,Math.round((y+1)*sample.height/chart.down)-b);
    }
  }
  const margin=23;
  function contrast(hex){
    const [r,v,b]=hex.slice(1).match(/../g).map(n=>parseInt(n,16));
    return r*.299+v*.587+b*.114>144?'#252720':'#fff';
  }
  function drawGrid(g,s){
    const {cols,rows,colors,cells}=chart;
    g.save();g.translate(margin,margin);
    const luminance=colors.map(contrast);
    g.textAlign='center';g.textBaseline='middle';
    g.font=Math.min(12,Math.floor(s*.55))+'px ui-monospace,monospace';
    for(let i=0;i<cells.length;i++){
      const x=i%cols*s,y=Math.floor(i/cols)*s,id=cells[i];
      g.fillStyle=colors[id];
      g.fillRect(x,y,s-1,s-1);
      if(s>=16){
        g.fillStyle=luminance[id];g.fillText(id+1,x+s/2,y+s/2);
      }
    }
    g.font='10px ui-monospace,monospace';g.fillStyle='#616357';
    const every=s>=26?1:s>=6?5:10;
    for(let x=0;x<cols;x++)if((cols-x)%every===0||x===cols-1)g.fillText(cols-x,(x+.5)*s,-11);
    for(let y=0;y<rows;y++)if((rows-y)%every===0||y===rows-1)g.fillText(rows-y,-13,(y+.5)*s);
    g.restore();
  }
  function draw(){
    frame=0;if($('chart').hidden)return;
    const style=getComputedStyle(scroll);
    const spaceX=scroll.clientWidth-parseFloat(style.paddingInlineStart)-parseFloat(style.paddingInlineEnd)-margin;
    const spaceY=scroll.clientHeight-parseFloat(style.paddingTop)-(innerWidth>850?18:54)-margin;
    const fit=Math.min(spaceX/chart.cols,spaceY/chart.rows,36);
    const wide=innerWidth>850&&chart.cols*Math.floor(fit)+margin>scroll.clientWidth-390;
    step=zoom||Math.max(2,Math.floor(Math.min(fit,(spaceY-(wide?36:0))/chart.rows)));
    const w=chart.cols*step+margin,h=chart.rows*step+margin;
    grid.parentElement.classList.toggle('wide',w>scroll.clientWidth-390);
    const ctx=canvasContext(grid,w,h,Math.min(devicePixelRatio||1,2,4000/Math.max(w,h),Math.sqrt(6000000/(w*h))));
    drawGrid(ctx,step);preview();updateTools();cursor(focus);
    $('chart-minus').disabled=step<=2;$('chart-plus').disabled=step>=40;
  }
  function schedule(){if(!frame)frame=requestAnimationFrame(draw);}
  function setPan(value){
    pan=value;
    $('chart-pan').setAttribute('aria-pressed',String(value));
    grid.classList.toggle('panning',value);
    cursor(null);
  }
  $('chart-pan').onclick=()=>setPan(!pan);
  function magnify(factor){
    const old=step;
    zoom=factor?Math.max(2,Math.min(40,Math.round(old*factor))):0;
    const centerX=(scroll.scrollLeft+scroll.clientWidth/2)/Math.max(scroll.scrollWidth,1);
    const centerY=(scroll.scrollTop+scroll.clientHeight/2)/Math.max(scroll.scrollHeight,1);
    if(frame)cancelAnimationFrame(frame);
    draw();
    scroll.scrollLeft=(factor?centerX:.5)*scroll.scrollWidth-scroll.clientWidth/2;
    scroll.scrollTop=(factor?centerY:.5)*scroll.scrollHeight-scroll.clientHeight/2;
    if(!factor)setPan(false);
  }
  $('chart-fit').onclick=()=>magnify(0);
  $('chart-minus').onclick=()=>magnify(1/1.5);
  $('chart-plus').onclick=()=>magnify(1.5);
  function cursor(point){
    focus=point;
    const el=$('chart-cursor');el.hidden=!point;
    $('chart-position').textContent=point?'第 '+(chart.rows-point.y)+' 行 · 第 '+(chart.cols-point.x)+' 针':'';
    if(!point)return;
    Object.assign(el.style,{left:margin+point.x*step+'px',top:margin+point.y*step+'px',width:step-1+'px',height:step-1+'px'});
  }
  function pointAt(e){
    const rect=grid.getBoundingClientRect();
    const x=Math.floor((e.clientX-rect.left-margin)/step),y=Math.floor((e.clientY-rect.top-margin)/step);
    if(x<0||x>=chart.cols||y<0||y>=chart.rows)return null;
    return {x,y};
  }
  function paint(e){
    if(pan){
      if(drag?.pointer===e.pointerId){
        scroll.scrollLeft=drag.left+drag.x-e.clientX;
        scroll.scrollTop=drag.top+drag.y-e.clientY;
      }
      return;
    }
    if(drag&&drag.pointer!==e.pointerId)return;
    const p=pointAt(e);cursor(p);
    if(!p||!drag||drag.pointer!==e.pointerId)return;
    StitchChart.stroke(chart,drag.last,p,drag.id);drag.last=p;schedule();
  }
  function release(e){
    if(!drag||drag.pointer!==e.pointerId)return;
    if(!drag.before){drag=null;return;}
    if(e.type==='pointerup')paint(e);
    if(drag.before.cells.some((v,i)=>v!==chart.cells[i])){remember(drag.before);save();}
    drag=null;schedule();
  }
  grid.oncontextmenu=e=>e.preventDefault();
  grid.onpointerdown=e=>{
    const p=pointAt(e);
    if(!p||drag||!e.isPrimary)return;
    grid.setPointerCapture(e.pointerId);
    if(pan){
      drag={pointer:e.pointerId,left:scroll.scrollLeft,top:scroll.scrollTop,x:e.clientX,y:e.clientY};
      return;
    }
    drag={pointer:e.pointerId,last:p,before:snapshot(),id:e.button===2?0:ink};
    paint(e);
  };
  grid.onpointermove=paint;
  grid.onpointerup=grid.onpointercancel=grid.onlostpointercapture=release;
  grid.onpointerleave=()=>{if(!drag)cursor(null);};
  grid.onblur=()=>cursor(null);
  grid.onkeydown=e=>{
    if(drag)return;
    const p=focus||{x:chart.cols-1,y:chart.rows-1};
    if(e.key==='ArrowLeft')p.x=Math.max(0,p.x-1);
    else if(e.key==='ArrowRight')p.x=Math.min(chart.cols-1,p.x+1);
    else if(e.key==='ArrowUp')p.y=Math.max(0,p.y-1);
    else if(e.key==='ArrowDown')p.y=Math.min(chart.rows-1,p.y+1);
    else if([' ','Delete','Backspace'].includes(e.key)){
      remember(snapshot());StitchChart.stroke(chart,p,p,e.key===' '?ink:0);save();schedule();
    }else return;
    e.preventDefault();cursor(p);$('chart-cursor').scrollIntoView({block:'nearest',inline:'nearest'});
  };
  window.addEventListener('keydown',e=>{
    if($('chart').hidden||dialog.open||drag)return;
    if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'){
      e.preventDefault();$(e.shiftKey?'chart-redo':'chart-undo').click();
    }
  });
  $('chart-download').onclick=()=>{
    const c=document.createElement('canvas'),s=18,m=StitchChart.measure(chart);
    c.width=Math.max(520,chart.cols*s+60);c.height=chart.rows*s+108+Math.ceil(chart.colors.length/3)*28;
    const g=c.getContext('2d');
    g.fillStyle='#ffffff';g.fillRect(0,0,c.width,c.height);
    g.fillStyle='#302e28';g.font='14px sans-serif';
    g.fillText(sizeText(chart)+'      '+dimensions(m),17,24);
    g.fillText('每 10 cm  '+chart.stitches+' 针 × '+chart.lines+' 行     横向 '+chart.across+' 次   纵向 '+chart.down+' 次',17,46);
    g.save();g.translate(12,54);drawGrid(g,s);g.restore();
    g.font='13px monospace';
    chart.colors.forEach((color,i)=>{
      const x=16+134*(i%3),y=chart.rows*s+92+Math.floor(i/3)*28;
      g.fillStyle=color;g.fillRect(x,y,18,18);
      g.fillStyle='#302e28';g.fillText((i+1)+'  '+m.counts[i]+' 针',x+25,y+14);
    });
    c.toBlob(blob=>{
      if(!blob)return;
      const a=document.createElement('a');a.href=URL.createObjectURL(blob);
      a.download='vibe-fiber-'+chart.cols+'x'+chart.rows+'.png';a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    });
  };
  new ResizeObserver(schedule).observe(scroll);
  new ResizeObserver(schedule).observe(sample.parentElement);
  palette();
  if(location.hash==='#chart')showChart(true);
})();
