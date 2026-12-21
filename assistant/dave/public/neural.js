// The generic module can route speaker files through Node fs in a browser worker.
import { relaxedPauses } from './speech-pauses.js';
async function loadModel(){
  // Start inside the worker so its dedicated policy governs the library download.
  const { KokoroTTS }=await import('https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js');
  return KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX',{
    dtype:'q8',device:'wasm',progress_callback:progress
  });
}
let model;
let currentId;
let lastPreview;
function progress(event){
  if(event.status==='progress' && event.file?.endsWith('.onnx') && Number.isFinite(event.progress)){
    const percent=Math.min(100,Math.floor(event.progress));
    if(percent!==progress.last)self.postMessage({id:currentId,percent});
    progress.last=percent;
  }
}
self.onmessage=async ({data:{id,text,voice='am_fenrir',speed=0.94,soft=false,preview=false}})=>{
  currentId=id;
  try{
    // Cache only the fixed speaker test in memory. Conversation audio is never cached.
    const sample=preview && text==='Hi, I’m Dave. Take your time. How can I help today?';
    if(sample && lastPreview?.speed===speed && lastPreview.soft===soft && lastPreview.voice===voice){
      self.postMessage({id,samples:lastPreview.samples,rate:lastPreview.rate});
      return;
    }
    model ||= loadModel();
    const tts=await model;
    if(id!==currentId)return;
    self.postMessage({id,generating:true});
    const result=await tts.generate(text,{voice,speed});
    if(!result.audio?.length)throw new Error('Empty audio');
    const rate=result.sampling_rate;
    const samples=soft ? relaxedPauses(result.audio,rate) : result.audio;
    if(sample)lastPreview={speed,soft,voice,samples:samples.slice(),rate};
    self.postMessage({id,samples,rate},[samples.buffer]);
  }catch{
    model=null;
    self.postMessage({id,error:'Soft neural could not generate speech. Retry or choose an installed voice.'});
  }
};
