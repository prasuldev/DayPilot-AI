import { KokoroTTS } from 'https://esm.sh/kokoro-js@1.2.1';
let model;
self.onmessage=async ({data:{id,text,speed=0.94}})=>{
  try{
    model ||= KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX',{dtype:'q8',device:'wasm'});
    const tts=await model;
    const result=await tts.generate(text,{voice:'am_fenrir',speed});
    self.postMessage({id,samples:result.audio,rate:result.sampling_rate});
  }catch(error){
    model=null;
    self.postMessage({id,error:String(error).slice(0,180)});
  }
};
