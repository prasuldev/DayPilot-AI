// Download only pinned public model/runtime assets. This worker never receives audio.
const model = 'https://huggingface.co/onnx-community/whisper-tiny.en/resolve/794207fec2761281fe63a23a94b7e9f53a4efbc1/';
const runtime = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/';
const files = [
  [model, 'config.json', 2197, '251ea843b5901a99efa58c0b99b8052c6019aa3e7d2baf46693a1128ff606233'],
  [model, 'generation_config.json', 1646, '7b2e8451ed5f118e75fdd991409d72119d21d2fef1eba9723f68fb9c57fe5dc9'],
  [model, 'preprocessor_config.json', 339, 'a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d'],
  [model, 'tokenizer.json', 2405679, '5eb60cec1e77aeeb6869a2bb5a8e01a84c3fe5d072d75369343021fe6f5310d0'],
  [model, 'tokenizer_config.json', 282662, '93879c3dccdd4b976f709acd85b44778873f30c275e67026f30ca1e4c975230c'],
  [model, 'onnx/encoder_model_quantized.onnx', 10124993, 'e93ec822f16a8fd264e7de972ad17d615ea7334b75a52d54c50c2e18dd503a25'],
  [model, 'onnx/decoder_model_merged_quantized.onnx', 30718858, 'c0592d0749413c960569e1c7fb806b060d5d18f3ebad4a95cbf9a77dc6e9be52'],
  [runtime, 'transformers.min.js', 888173, 'aa5002b70e789798da263f5f99c62bd3e8fcd0c119258a493c40c180648365fa'],
  [runtime, 'ort-wasm-simd-threaded.jsep.mjs', 44484, '08fb86ec433c78bfb032c5d84a68b8e8e5a8d81268fa39e24314179a5767a5b9'],
  [runtime, 'ort-wasm-simd-threaded.jsep.wasm', 21596019, 'c46655e8a94afc45338d4cb2b840475f88e5012d524509916e505079c00bfa39'],
];
const total = files.reduce((n,entry)=>n+entry[2],0);
const name = 'dave-english-tiny-v1';
async function valid(bytes,size,sha) {
  if(bytes.byteLength !== size)return false;
  const digest = await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')===sha;
}
self.onmessage = async ({data})=>{
  if(data!=='download')return;
  try{
    let cache;
    try { cache = await caches.open(name); } catch { /* Private mode can disable storage. */ }
    const parts={};
    let complete=0;
    const queue=files.slice();
    async function download(){
      while(queue.length){
        const [base,file,size,sha]=queue.shift();
        const url=base+file;
        let bytes;
        try { bytes=await (await cache?.match(url))?.arrayBuffer(); } catch {}
        if(!bytes || !await valid(bytes,size,sha)){
          const response=await fetch(url,{credentials:'omit',referrerPolicy:'no-referrer'});
          if(!response.ok)throw Error();
          bytes=await response.arrayBuffer();
          if(!await valid(bytes,size,sha))throw Error();
          try { await cache?.put(url,new Response(bytes)); } catch {}
        }
        parts[file]=bytes;
        complete+=size;
        self.postMessage({percent:Math.floor(complete*100/total)});
      }
    }
    await Promise.all([download(),download(),download()]);
    self.postMessage({parts},Object.values(parts));
  }catch{ self.postMessage({error:'English download failed. Check your connection and try again.'}); }
};
