// Only reviewed text leaves the voice panel. The downloader has no input stream.
const seconds = 20;
export async function decodeQuestion(file, OfflineAudio) {
  if (!file?.size || file.size > 2_000_000) throw Error('Choose an audio clip under 2 MB.');
  const decoder = new OfflineAudio(1,1,16000);
  const decoded = await decoder.decodeAudioData(await file.arrayBuffer());
  if (decoded.duration > seconds || decoded.length > 16000*seconds) throw Error('Choose a clip up to 20 seconds.');
  const samples = decoded.getChannelData(0).slice();
  let audible=0;
  for (const sample of samples) if (Math.abs(sample) > 0.006) audible++;
  if (audible < 400) throw Error('No clear speech detected. Try a louder recording.');
  return samples;
}

export function setupDeviceVoice({el, signal, onAsk, browser=window}) {
  const panel=el('device-voice'), field=el('voice-words'), ask=el('ask-voice');
  const tools=el('local-voice-tools'), download=el('speech-pack'), record=el('speech-record');
  const choose=el('speech-choose'), picker=el('speech-file'), status=el('local-voice-status');
  const OfflineAudio=browser.OfflineAudioContext || browser.webkitOfflineAudioContext;
  const devices=browser.navigator?.mediaDevices;
  const canRecord=!!(devices?.getUserMedia && browser.MediaRecorder);
  let loader, engine, stream, recorder, timer, ticket=0, installed=false, replying=false;
  let mode='idle';
  const valid=id=>!signal.aborted && ticket===id;
  function render(){
    field.disabled=replying || mode!=='idle';
    ask.disabled=field.disabled || !field.value.trim();
    el('voice-repeat').disabled=field.disabled;
    download.hidden=installed;
    download.disabled=replying;
    download.textContent=mode==='loading'?'Cancel download':'Download English · 66 MB';
    record.hidden=!installed || !canRecord;
    record.disabled=replying || !['idle','recording'].includes(mode);
    record.textContent=mode==='recording'?'Finish recording':'Record';
    choose.hidden=!installed;
    choose.disabled=field.disabled;
  }
  function release(){
    clearTimeout(timer);
    if(recorder){
      recorder.ondataavailable=recorder.onerror=recorder.onstop=null;
      if(recorder.state!=='inactive'){try{recorder.stop();}catch{}}
      recorder=null;
    }
    stream?.getTracks().forEach(t=>t.stop());
    stream=null;
  }
  function resetEngine(){
    loader?.terminate();
    engine?.terminate();
    loader=engine=null;
    installed=false;
  }
  function idle(message){
    ticket++;
    release();
    mode='idle';
    status.textContent=message;
    render();
  }
  function failure(message){
    resetEngine();
    idle(message);
  }
  const unavailable='English speech couldn’t start. Use the keyboard mic or retry.';
  function worker(file){
    return new browser.Worker(new URL(file,import.meta.url),{type:'module'});
  }
  download.onclick=()=>{
    if(signal.aborted || replying)return;
    if(mode==='loading')return failure('Download cancelled.');
    if(installed || mode!=='idle')return;
    const id=++ticket;
    mode='loading';
    render();
    status.textContent='Checking the English speech files…';
    timer=setTimeout(()=>{if(valid(id))failure('The download timed out. Try again.');},180000);
    try{
      loader=worker('./voice-pack.js');
      loader.onerror=()=>{if(valid(id))failure(unavailable);};
      loader.onmessage=({data})=>{
        if(!valid(id))return;
        if(data.error)return failure(data.error);
        if(!data.parts){
          status.textContent='Preparing English · '+data.percent+'%';
          return;
        }
        loader.terminate();
        loader=null;
        status.textContent='Starting English speech on this device…';
        try {
          const active=engine=worker('./local-asr.js');
          engine.onerror=()=>{if(active===engine && !signal.aborted)failure(unavailable);};
          engine.onmessage=({data:result})=>{
            if(signal.aborted || active!==engine)return;
            if(mode==='loading' && valid(id)){
              if(!result.ready)return failure(result.error || unavailable);
              installed=true;
              return idle(canRecord?'Tap Record or choose a voice note up to 20 seconds.':'Choose a voice note up to 20 seconds. Direct mic access is unavailable.');
            }
            if(mode!=='reading' || !valid(result.id))return;
            if(result.error || !result.text)return idle(result.error || 'No words detected. Try again.');
            const text=(field.value.trim()+' '+result.text).trim();
            if(text.length>2000)return idle('Your question is too long. Shorten it and try again.');
            field.value=text;
            idle('Review the words, then tap Ask Dave.');
          };
          engine.postMessage({parts:data.parts},Object.values(data.parts));
        }catch{failure(unavailable);}
      };
      loader.postMessage('download');
    }catch{failure(unavailable);}
  };
  async function read(file){
    if(signal.aborted || !installed || replying)return;
    const id=++ticket;
    release();
    mode='reading';
    render();
    status.textContent='Recognizing speech on this device…';
    timer=setTimeout(()=>{if(valid(id))failure('Recognition timed out. Try a shorter clip.');},60000);
    try{
      const samples=await decodeQuestion(file,OfflineAudio);
      if(!valid(id)){samples.fill(0);return;}
      engine.postMessage({id,samples},[samples.buffer]);
    }catch(error){
      if(valid(id))idle(error.name==='Error'?error.message:'Cannot read this clip. Try a short WAV or M4A file.');
    }
  }
  choose.onclick=()=>{if(!choose.disabled && !signal.aborted)picker.click();};
  picker.onchange=()=>{
    const file=picker.files?.[0];
    picker.value='';
    if(file && mode==='idle')return read(file);
  };
  function finishRecording(){
    if(mode!=='recording')return;
    mode='finishing';
    render();
    clearTimeout(timer);
    timer=setTimeout(()=>idle('Recording ended without audio. Try again.'),3500);
    try{
      recorder.stop();
      stream?.getTracks().forEach(t=>t.stop());
      stream=null;
    }catch{idle('Recording stopped. Try again.');}
  }
  record.onclick=async()=>{
    if(signal.aborted || !canRecord || !installed || replying)return;
    if(mode==='recording')return finishRecording();
    if(mode!=='idle')return;
    const id=++ticket;
    mode='permission';
    render();
    status.textContent='Allow microphone access if prompted.';
    timer=setTimeout(()=>{if(valid(id))idle('Microphone permission timed out.');},20000);
    try{
      const input=await devices.getUserMedia({audio:true});
      if(!valid(id)){input.getTracks().forEach(t=>t.stop());return;}
      stream=input;
      const chunks=[];
      const session=recorder=new browser.MediaRecorder(input);
      session.ondataavailable=e=>{if(valid(id) && e.data.size)chunks.push(e.data);};
      session.onerror=()=>{if(valid(id))idle('Recording failed. Try a saved clip.');};
      session.onstop=()=>{
        if(valid(id))void read(new Blob(chunks,{type:session.mimeType}));
      };
      session.start();
      clearTimeout(timer);
      mode='recording';
      status.textContent='Recording on this device. Tap Finish recording when done.';
      timer=setTimeout(finishRecording,18000);
      render();
    }catch{
      if(valid(id))idle('Microphone unavailable. Check permissions or choose a saved voice note.');
    }
  };
  field.oninput=render;
  ask.onclick=()=>{
    const text=field.value.trim();
    if(signal.aborted || replying || mode!=='idle' || !text)return;
    replying=true;
    field.value='';
    field.blur();
    render();
    onAsk(text);
  };
  signal.addEventListener('abort',()=>{
    ticket++;
    release();
    resetEngine();
    field.value=picker.value=status.textContent='';
    field.oninput=ask.onclick=record.onclick=download.onclick=choose.onclick=picker.onchange=null;
    panel.hidden=true;
  },{once:true});
  panel.hidden=false;
  tools.hidden=!(OfflineAudio && browser.Worker && browser.WebAssembly && browser.crypto?.subtle);
  const hint=tools.hidden?'Use the microphone on your keyboard.':canRecord
    ?'Optional English pack for short recordings and voice notes. Audio stays on this device.'
    :'Optional English pack for saved voice notes. No direct recording here.';
  status.textContent=hint;
  field.value='';
  render();
  field.focus();
  return {replay(){
    if(signal.aborted || replying || mode!=='idle')return false;
    replying=true;
    render();
    return true;
  },ready(){
    replying=false;
    status.textContent=installed?(canRecord?'Record or choose a short voice note.':'Choose a saved voice note up to 20 seconds.'):hint;
    render();
  }};
}
