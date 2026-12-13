// Write a single, unfragmented AVC track. WebCodecs emits length-prefixed
// samples and the AVC decoder configuration when format is "avc".
const join = (...parts) => {
  const out = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
};
const ascii = value => Uint8Array.from(value, c => c.charCodeAt(0));
const words = (...values) => {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((value, i) => view.setUint32(i * 4, value));
  return out;
};
const zero = length => new Uint8Array(length);
const box = (name, ...parts) => join(words(8 + parts.reduce((length, part) => length + part.length, 0)), ascii(name), ...parts);
const full = (name, flags, ...parts) => box(name, words(flags), ...parts);
const matrix = words(65536,0,0,0,65536,0,0,0,1073741824);

function file(samples, decoder, width, height, fps) {
  const duration = samples.length * 1000;
  const timescale = fps * 1000;
  const type = box('ftyp', ascii('isom'), words(512), ascii('isomiso2avc1mp41'));
  const dataBytes = samples.reduce((size, sample) => size + sample.bytes.length, 0);
  const media = [words(dataBytes + 8), ascii('mdat'), ...samples.map(sample => sample.bytes)];
  const dimensions = new Uint8Array(78);
  const view = new DataView(dimensions.buffer);
  view.setUint16(6,1);
  view.setUint16(24,width);view.setUint16(26,height);
  view.setUint32(28,72*65536);view.setUint32(32,72*65536);
  view.setUint16(40,1);view.setUint16(74,24);view.setUint16(76,65535);
  const stsd = full('stsd',0,words(1),box('avc1',dimensions,box('avcC',decoder)));
  const stts = full('stts',0,words(1,samples.length,1000));
  const stsc = full('stsc',0,words(1,1,samples.length,1));
  const stsz = full('stsz',0,words(0,samples.length,...samples.map(sample=>sample.bytes.length)));
  const stco = full('stco',0,words(1,type.length+8));
  const keys = samples.flatMap((sample,i)=>sample.key?[i+1]:[]);
  const stss = full('stss',0,words(keys.length,...keys));
  const stbl = box('stbl',stsd,stts,stsc,stsz,stco,stss);
  const minf = box('minf',full('vmhd',1,zero(8)),box('dinf',full('dref',0,words(1),full('url ',1))),stbl);
  const mdia = box('mdia',full('mdhd',0,words(0,0,timescale,duration,0x55c40000)),
    full('hdlr',0,words(0),ascii('vide'),zero(12),ascii('Video\0')),minf);
  const track = box('trak',full('tkhd',7,words(0,0,1,0,duration),zero(16),matrix,words(width*65536,height*65536)),mdia);
  const movie = box('moov',full('mvhd',0,words(0,0,timescale,duration,65536,0x01000000),
    zero(8),matrix,zero(24),words(2)),track);
  return new Blob([type,...media,movie],{type:'video/mp4'});
}

export async function encodeMp4(canvas, draw, seconds, fps) {
  const width=canvas.width, height=canvas.height;
  const config={codec:'avc1.420033',width,height,framerate:fps,bitrate:5_000_000,
    latencyMode:'realtime',avc:{format:'avc'}};
  const support=await VideoEncoder.isConfigSupported(config);
  if(!support.supported)throw new Error('H.264 unavailable');
  const samples=[];
  let decoder, failure;
  const encoder=new VideoEncoder({
    output(chunk,meta){
      if(meta.decoderConfig?.description)decoder=new Uint8Array(meta.decoderConfig.description);
      const bytes=new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      samples.push({bytes,key:chunk.type==='key',timestamp:chunk.timestamp});
    },
    error(error){failure=error;}
  });
  try{
    encoder.configure(support.config);
    const count=Math.round(seconds*fps);
    for(let i=0;i<count;i++){
      if(failure)throw failure;
      draw(i/fps);
      const image=new VideoFrame(canvas,{timestamp:Math.round(i*1e6/fps),duration:Math.round(1e6/fps)});
      try{encoder.encode(image,{keyFrame:i%(fps*2)===0});}
      finally{image.close();}
      if(encoder.encodeQueueSize>8)await encoder.flush();
      if(i%8===0)await new Promise(resolve=>setTimeout(resolve,0));
    }
    await encoder.flush();
    if(failure)throw failure;
    if(!decoder||samples.length!==count||samples.some((sample,i)=>sample.timestamp!==Math.round(i*1e6/fps))) {
      throw new Error('Unexpected AVC output');
    }
    return file(samples,decoder,width,height,fps);
  }finally{if(encoder.state!=='closed')encoder.close();}
}
