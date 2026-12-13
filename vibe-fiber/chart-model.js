// One color index per stitch, stored in display order (top left first).
const StitchChart = (() => {
  function create(cols,rows,colors){
    return {cols,rows,colors,stitches:20,lines:24,across:1,down:1,cells:new Uint8Array(cols*rows)};
  }
  function sample(){
    const chart=create(34,18,['#285844','#f4e7c9','#262b2a','#ec8872','#d8b359']);
    function stamp(x,y,pattern,mirror=false){
      pattern.forEach((row,j)=>[...row].forEach((v,i)=>{
        if(v!=='0')chart.cells[(y+j)*chart.cols+x+(mirror?row.length-1-i:i)]=Number(v);
      }));
    }
    const sheep=['00111110000','01111111020','11111111222','11111112222','11111111222','11111111000','01111110000','00200200000','00200200000'];
    stamp(3,5,sheep);
    stamp(20,5,sheep,true);
    stamp(15,2,['03030','33333','03330','00300']);
    for(const x of [1,9,24,32])stamp(x-1,1+(x%3),['040','414','040']);
    for(let x=0;x<34;x+=2)stamp(x,15,['1','0','4']);
    return chart;
  }
  function valid(c){
    const within=(n,max)=>Number.isInteger(n)&&n>=1&&n<=max;
    return c&&within(c.cols,200)&&within(c.rows,200)&&within(c.across,8)&&within(c.down,8)
      &&within(c.stitches,100)&&within(c.lines,100)&&Array.isArray(c.colors)
      &&c.colors.length>=2&&c.colors.length<=9&&c.colors.every(hex=>typeof hex==='string'&&/^#[\da-f]{6}$/i.test(hex))
      &&(Array.isArray(c.cells)||c.cells instanceof Uint8Array)&&c.cells.length===c.cols*c.rows
      &&c.cells.every(id=>Number.isInteger(id)&&id>=0&&id<c.colors.length);
  }
  function measure(c){
    const width=c.cols*c.across,height=c.rows*c.down,counts=c.colors.map(()=>0);
    for(const id of c.cells)counts[id]+=c.across*c.down;
    return {width,height,total:width*height,cmX:width*10/c.stitches,cmY:height*10/c.lines,counts};
  }
  // Anchor the first stitch at the bottom right when adding/removing rows.
  function resize(c,cols,rows){
    if(cols===c.cols&&rows===c.rows)return c.cells;
    const cells=new Uint8Array(cols*rows),n=Math.min(c.cols,cols);
    for(let i=1;i<=Math.min(c.rows,rows);i++){
      const end=c.cells.length-(i-1)*c.cols;
      cells.set(c.cells.subarray(end-n,end),cells.length-(i-1)*cols-n);
    }
    return cells;
  }
  function fromArtwork(c,source,background,palette){
    const points=Array.from(source);
    if(!points.length)return null;
    let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity;
    for(const p of points){
      left=Math.min(left,p.col);right=Math.max(right,p.col);
      top=Math.min(top,p.row);bottom=Math.max(bottom,p.row);
    }
    const scale=Math.min(1,196/(right-left+1),196/(bottom-top+1));
    const copy=create(Math.ceil((right-left+1)*scale)+4,Math.ceil((bottom-top+1)*scale)+4,[background,...palette]);
    copy.stitches=c.stitches;copy.lines=c.lines;
    for(const p of points){
      const x=2+Math.floor((p.col-left)*scale),y=2+Math.floor((p.row-top)*scale);
      copy.cells[y*copy.cols+x]=Math.max(1,1+palette.indexOf(p.color));
    }
    return copy;
  }
  function stroke(c,a,b,id){
    const dx=b.x-a.x,dy=b.y-a.y,n=Math.max(1,Math.abs(dx),Math.abs(dy));
    for(let i=0;i<=n;i++){
      const x=Math.round(a.x+i*dx/n),y=Math.round(a.y+i*dy/n);
      c.cells[y*c.cols+x]=id;
    }
  }
  return {sample,valid,measure,resize,fromArtwork,stroke};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=StitchChart;
