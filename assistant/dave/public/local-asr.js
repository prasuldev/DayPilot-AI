// No external network access. The only files visible here are the verified English pack.
let transcribe;
async function load(parts){
  const urls=[];
  function objectURL(name,type='text/javascript'){
    const url=URL.createObjectURL(new Blob([parts[name]],{type}));
    urls.push(url);
    return url;
  }
  const nativeFetch=self.fetch.bind(self);
  const prefix='/models/onnx-community/whisper-tiny.en/';
  self.fetch=async resource=>{
    const url=new URL(resource.url||resource,self.location.href);
    if(url.protocol==='blob:')return nativeFetch(resource);
    const file=url.pathname.slice(prefix.length);
    if(!url.pathname.startsWith(prefix)||!Object.hasOwn(parts,file))return new Response(null,{status:404});
    const bytes=parts[file];
    return new Response(bytes,{headers:{'Content-Length':String(bytes.byteLength)}});
  };
  try{
    const {pipeline,env}=await import(objectURL('transformers.min.js'));
    env.allowRemoteModels=false;
    env.allowLocalModels=true;
    env.localModelPath='/models/';
    env.useBrowserCache=false;
    const wasm=env.backends.onnx.wasm;
    wasm.numThreads=1;
    wasm.proxy=false;
    wasm.wasmPaths={
      mjs:objectURL('ort-wasm-simd-threaded.jsep.mjs'),
      wasm:objectURL('ort-wasm-simd-threaded.jsep.wasm','application/wasm')
    };
    transcribe=await pipeline('automatic-speech-recognition','onnx-community/whisper-tiny.en',{
      device:'wasm',dtype:'q8'
    });
  }finally{
    for(const url of urls)URL.revokeObjectURL(url);
    for(const file of Object.keys(parts))delete parts[file];
  }
}
self.onmessage=async({data})=>{
  const {id,parts,samples}=data;
  try{
    if(parts){
      await load(parts);
      self.postMessage({ready:true});
      return;
    }
    if(!(samples instanceof Float32Array)||samples.length>16000*20)throw Error();
    const result=await transcribe(samples,{max_new_tokens:88,do_sample:false});
    self.postMessage({id,text:result.text.trim()});
  }catch(error){
    self.postMessage({id,error:parts?'English speech couldn’t start on this device.':'Couldn’t understand that recording. Try a shorter phrase.'});
  }finally{samples?.fill(0);}
};
