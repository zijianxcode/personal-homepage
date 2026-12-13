const {test}=require('node:test');
const assert=require('node:assert/strict');
const model=require('../../vibe-fiber/chart-model.js');
test('swatch includes every ground stitch and repeats in both axes',()=>{
 const c=model.sample();
 assert.ok(model.valid(c));
 const m=model.measure(c);
 assert.equal(m.total,612);
 assert.deepEqual([m.cmX,m.cmY],[17,7.5]);
 assert.deepEqual(m.counts,[419,119,30,11,33]);
 c.across=2;c.down=3;
 const repeated=model.measure(c);
 assert.deepEqual([repeated.total,repeated.cmX,repeated.cmY],[3672,34,22.5]);
 assert.equal(repeated.counts.reduce((a,b)=>a+b),3672);
});
test('a continuous brush interpolates skipped cells and one stitch can be restored',()=>{
 const c=model.sample();
 model.stroke(c,{x:0,y:0},{x:9,y:0},1);
 assert.equal(model.measure(c).counts[0],409);
 model.stroke(c,{x:1,y:0},{x:1,y:0},0);
 assert.equal(model.measure(c).counts[0],410);
});
test('resize retains the bottom right origin and fills new cells with ground',()=>{
 const c=model.sample();c.cells[c.cells.length-1]=3;
 const d={...c,cols:38,rows:23,cells:model.resize(c,38,23)};
 assert.equal(d.cells.at(-1),3);assert.equal(d.cells[0],0);
 assert.deepEqual(model.resize(d,34,18),c.cells);
});
test('import keeps the source orientation and colors with a margin',()=>{
 const c=model.fromArtwork(model.sample(),[{col:7,row:2,color:'#123456'},{col:8,row:4,color:'#456789'}],'#112233',['#123456','#456789']);
 assert.ok(model.valid(c));
 assert.deepEqual([c.cols,c.rows,c.cells[14],c.cells[27]],[6,7,1,2]);
 assert.deepEqual(model.measure(c).counts,[40,1,1]);
});
test('invalid drafts are rejected before restoring the grid',()=>{
 const c=model.sample();
 for(const bad of [{cols:0},{rows:1000000},{cells:[]},{stitches:0},{colors:['url(test)','#abcabc']},{down:-1}])assert.ok(!model.valid({...c,...bad}));
});
