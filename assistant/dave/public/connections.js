export function setupConnections(api, run, submit) {
  const el = (id) => document.getElementById(id);
  let peer, stream, timeout, audioContext;
  const alarmed = new Set();
  let pendingAction, pendingCancel;
  function review(title, text, action, cancel) {
    if (pendingAction) { if(cancel) cancel(); return; }
    pendingCancel = cancel;
    el('action-heading').textContent = title;
    el('action-content').textContent = text;
    pendingAction = action;
    el('action-review').showModal();
  }
  el('action-cancel').onclick = () => { pendingCancel?.(); pendingAction = null; pendingCancel = null; el('action-review').close(); };
  el('action-review').addEventListener('cancel', () => { pendingCancel?.(); pendingAction = null; pendingCancel = null; });
  el('action-confirm').onclick = run(async () => {
    const action = pendingAction;
    pendingAction = null; pendingCancel = null;
    el('action-review').close();
    if (action) await action();
  });
  let useBrowser=false, aiReady=false, style='male';
  const assistantName=()=>style==='female'?'Andria':'Dave';
  function updateVoiceButton(){
    if(!call)el('voice-call').textContent='Talk to '+assistantName();
  }
  const voiceKey=()=> 'dave.voice.'+el('account').textContent;
  let tone='aman',toneSelect;
  function matchingVoices(){
    const order=style==='male'
      ? [tone,'aman','eddy','reed','daniel','aaron','rishi','ryan','oliver','arthur','alex','andrew','brian','guy','male','david','tom','james','lee','evan','nathan']
      : ['samantha','ava','emma','aria','jenny','zoe','female','sonia','kate','karen','moira','zira','victoria','susan','fiona'];
    const voices=(window.speechSynthesis?.getVoices?.()||[]).filter(v=>/^en/i.test(v.lang) && v.localService!==false);
    const matches=[];
    for(const name of order){
      for(const voice of voices){
        if(voice.name.toLowerCase().split(/[^a-z]+/).includes(name) && !matches.includes(voice))matches.push(voice);
      }
    }
    return [...new Set([...matches,...voices.filter(v=>v.default),...voices])];
  }
  document.addEventListener?.('dave-voice',event=>{
    if(!event.cancelable)return;
    event.preventDefault();
    if(call)stopVoice();
    const status=el('call-status');
    speak(event.detail.text,name=>{status.textContent='Read aloud · '+name;},()=>{status.textContent='No matching voice could play. Check Settings → Browser voice.';});
  });
  async function load() {
    const s = await api('/integrations/status');
    aiReady=!!s.available.ai;
    try{style=localStorage.getItem(voiceKey())==='female'?'female':'male';}catch{}
    if(voiceSelect){
      voiceSelect.value=style;
      tone='aman';
      try{tone=localStorage.getItem(voiceKey()+'.tone')||'aman';}catch{}
      if(!['neural','aman','eddy','reed'].includes(tone))tone='aman';
      toneSelect.value=tone;
      toneSelect.parentElement && (toneSelect.parentElement.hidden=style!=='male');
    }
    updateVoiceButton();
    useBrowser=!s.available.voice || !s.email_verified;
    el('voice-call').title=useBrowser?'Hands-free voice chat · Say “Stop listening” to end':'Up to 500 output tokens per spoken reply';
    if(!call && useBrowser && !el('call-status').textContent) el('call-status').textContent='Browser voice · Dave listens again after each reply. Your browser provider may process speech. Try “Read my tasks”.';
    el('connection-status').textContent = `Email ${s.email_verified ? 'verified' : 'not verified'} · Mobile ${s.phone_verified ? 'verified' : 'not verified'} · Google ${s.google_connected ? 'connected' : 'not connected'}. Available: ${Object.entries(s.available).filter(([,v]) => v).map(([k]) => k).join(', ') || 'No external providers connected yet'}.`;
    el('google-tools').hidden = !s.google_connected;
    el('connect-google').hidden = s.google_connected || !s.email_verified || !s.available.google;
    feedback.hidden = el('email-code').hidden = el('email-verify').hidden = s.email_verified || !s.available.email;
    el('google-status').textContent = s.google_connected
      ? 'Connected. Load your inbox and calendar when you are ready.'
      : !s.available.google ? 'Google sign-in for Gmail and Calendar has not been configured on this server.'
      : !s.email_verified ? 'Verify your account email before connecting Google.'
      : 'Allow Dave to read Gmail, send messages you approve and manage calendar events.';
    if (!s.available.email) el('connection-status').textContent += ' Email delivery is unavailable until the sender is connected.';
    el('phone-status').textContent = s.phone_verified ? 'Verified · ' + s.phone :
      !s.available.otp ? 'SMS verification needs a Twilio Verify connection.' :
      !s.email_verified ? 'Verify your email first.' : 'Enter your mobile number to receive a verification code.';
    el('phone-start').hidden = el('phone-verify').hidden = !s.email_verified || !s.available.otp;
    const line = s.reception;
    el('line-status').textContent = line.ready ? 'Assigned line · ' + line.number :
      !s.phone_verified ? 'Connect and verify your phone first.' :
      'An assigned Twilio line and AI provider are required.';
    for (const key of ['calls','whatsapp']) {
      const field = el('answering').elements[key];
      field.checked = line[key];
      field.disabled = !line.ready && !line[key];
    }
    el('answering').querySelector('button').disabled = !line.ready && !line.calls && !line.whatsapp;
    const form = el('preferences');
    form.elements.reminder_channel.value = s.reminder_channel;
    form.elements.email_marketing.checked = s.email_marketing;
    form.elements.sms_marketing.checked = s.sms_marketing;
  }
  submit('answering',async data=>{
    await api('/reception','PUT',{calls:data.has('calls'),whatsapp:data.has('whatsapp')});
    await load();
    el('notice').textContent='Answering preferences saved.';
  });
  let inboxVersion=0;
  async function refreshReception() {
    const version=++inboxVersion;
    const items=await api('/reception');
    if(version!==inboxVersion) return;
    list('reception-inbox',items,m=>new Date(m.created*1000).toLocaleString()+' · '+(m.channel==='calls'?'Call':'WhatsApp')+' · '+m.sender+' — '+m.body);
    if(!items.length) el('reception-inbox').textContent='No messages yet.';
  }
  el('refresh-reception').onclick=run(refreshReception);
  el('answering').closest('details').addEventListener('toggle',run(async event=>{
    if(event.target.open) await refreshReception();
  }));
  const emailForm = el('email-verify');

  const feedback = document.createElement?.('small') ?? el('notice');
  feedback.setAttribute('role','status');
  feedback.textContent = 'Use the latest 8-digit code within 10 minutes. A new code replaces the previous one.';
  feedback.hidden = true;
  emailForm.before?.(feedback);
  const sendCode = el('email-code');
  sendCode.onclick = run(async () => {
    sendCode.disabled = true;
    try {
      await api('/verify/email/start','POST');
      emailForm.reset();
      feedback.textContent = 'Code sent. Check Gmail Updates or Spam. Only the newest code works for 10 minutes.';
      emailForm.elements.namedItem('code').focus();
    } catch(error) {
      if(error.status!==429) throw error;
      feedback.textContent='Hourly email limit reached. Request one new code after '+new Date((Math.floor(Date.now()/3600000)+1)*3600000).toLocaleTimeString()+'.';
    } finally { setTimeout(()=>{sendCode.disabled=false;},30000); }
  });
  submit('email-verify', async data => {
    const code = String(data.get('code') ?? '').replace(/[\s\u200b-\u200f\ufeff-]/g,'');
    if (!/^[0-9]{8}$/.test(code)) {
      feedback.textContent = 'Enter all 8 digits from the newest email, including any leading zeros.';
      emailForm.elements.namedItem('code').focus();
      return;
    }
    try {
      await api('/verify/email/check','POST',{code});
    } catch (error) {
      feedback.textContent = error.status === 422 ? 'Dave could not validate the code. Refresh the page and try again.' : error.message;
      return;
    }
    emailForm.reset();
    el('notice').textContent = 'Email verified.';
    await load();
  });
  submit('phone-start', async (data) => { await api('/verify/phone/start','POST',Object.fromEntries(data)); el('notice').textContent = 'SMS verification code sent.'; });
  submit('phone-verify', async (data) => { await api('/verify/phone/check','POST',Object.fromEntries(data)); el('phone-verify').reset(); await load(); });
  submit('preferences', async (data) => { await api('/preferences','PUT',{reminder_channel:data.get('reminder_channel'),email_marketing:data.has('email_marketing'),sms_marketing:data.has('sms_marketing')}); el('notice').textContent = 'Notification preferences saved.'; });
  el('connect-google').onclick = run(async () => { const result = await api('/integrations/google/connect','POST'); window.location.assign(result.url); });
  el('disconnect-google').onclick = run(async () => { await api('/integrations/google','DELETE'); el('inbox').replaceChildren(); el('calendar-events').replaceChildren(); await load(); });
  function list(id, values, describe) {
    el(id).replaceChildren(...values.map(value => { const li = document.createElement('li'); li.textContent = describe(value); return li; }));
  }
  async function refreshGoogle() {
    const [mail, events] = await Promise.all([api('/integrations/gmail'),api('/integrations/calendar')]);
    list('inbox', mail, m => `${m.from} — ${m.subject}: ${m.snippet}`);
    list('calendar-events', events, e => `${e.title} · ${e.start.dateTime || e.start.date}`);
  }
  el('refresh-google').onclick = run(refreshGoogle);
  submit('send-mail', async data => {
    const body = Object.fromEntries(data);
    review('Send this email?', `To: ${body.to}\nSubject: ${body.subject}\n\n${body.body}`, async () => {
      await api('/integrations/gmail/send','POST',body);
      el('send-mail').reset(); el('notice').textContent = 'Email sent by Gmail.';
    });
  });
  submit('calendar-create', async data => {
    await api('/integrations/calendar','POST',{title:data.get('title'),start:new Date(data.get('start')).toISOString(),end:new Date(data.get('end')).toISOString()});
    el('calendar-create').reset(); await refreshGoogle();
  });
  async function campaigns() {
    const [records, deliveries] = await Promise.all([api('/admin/campaigns'),api('/admin/deliveries')]);
    el('campaign-list').replaceChildren(...records.map(c => {
      const li=document.createElement('li'); li.textContent=`${c.subject} · ${c.channel} · ${c.status} `;
      if(c.status==='draft') {
        const button=document.createElement('button'); button.textContent='Review & send';
        button.onclick=run(async () => {
          const p=await api(`/admin/campaigns/${c.id}/preview`);
          review('Queue this campaign?',`${p.eligible_recipients} opted-in recipients via ${p.channel}\n${p.subject}\n\n${p.body}`,async()=>{
            await api(`/admin/campaigns/${c.id}/send`,'POST'); await campaigns();
          });
        }); li.append(button);
      } return li;
    }));
    list('delivery-list',deliveries,d=>`${d.key} · ${d.channel} · ${d.status}`);
  }
  el('load-campaigns').onclick=run(campaigns);
  submit('campaign',async data=>{await api('/admin/campaigns','POST',Object.fromEntries(data));el('campaign').reset();await campaigns();});
  function command(text) {
    const q=text.trim().replace(/[.!?]+$/, '').replace(/^(?:hey )?(?:dave|andria|andrea)[, ]+/i,'');
    const task=q.match(/^(?:add|create) (?:a )?task(?: called)?[ :]+(.+)$/i);
    if(task) return {path:'/tasks',body:{title:task[1],minutes:30,priority:'medium'},label:task[1]+' · 30 minutes · medium priority'};
    const reminder=q.match(/^remind me (?:to )?(.+) in (\d+) (minutes?|hours?)$/i);
    if(reminder){
      const minutes=Number(reminder[2])*(/^hour/i.test(reminder[3])?60:1);
      if(minutes<1||minutes>525600) return null;
      const due=new Date(Date.now()+minutes*60000);
      return {path:'/reminders',body:{title:reminder[1],due_at:due.toISOString()},label:reminder[1]+' · '+due.toLocaleString()};
    }
    if(/\b(tasks?|reminders?|plan|schedule)\b/i.test(q) && /^(read|show|list|what|tell|my )/i.test(q))
      return {list:/\btask/i.test(q)?'tasks':/\breminder/i.test(q)?'reminders':'plan'};
    return null;
  }
  let playback=0;
  let engine,context,source,watch;
  function silence(){
    clearTimeout(watch);
    if(source){source.onended=null;source.stop();source=null;}
  }
  async function neural(text,id,done,failed){
    const chunks=text.trim().match(/.{1,185}(?:\s+|$)|.{1,185}/gs)||[];
    function fail(reason){
      if(id!==playback)return;
      clearTimeout(watch);
      engine?.terminate();engine=null;
      failed(reason);
    }
    try{
      context ||= new AudioContext();
      await context.resume();
      if(id!==playback)return;
      engine ||= new Worker(new URL('./neural.js',import.meta.url),{type:'module'});
      engine.onerror=()=>fail('Voice engine could not load.');
      function next(){
        if(id!==playback)return;
        if(!chunks.length){done('Soft neural');return;}
        watch=setTimeout(()=>fail('Voice download timed out.'),150000);
        engine.postMessage({id,text:chunks.shift()});
      }
      engine.onmessage=({data})=>{
        if(data.id!==id||id!==playback)return;
        clearTimeout(watch);
        if(data.error)return fail(data.error);
        try{
          const buffer=context.createBuffer(1,data.samples.length,data.rate||24000);
          buffer.copyToChannel(data.samples,0);
          source=context.createBufferSource();
          source.buffer=buffer;
          const gain=context.createGain();
          gain.gain.value=0.76;
          source.connect(gain).connect(context.destination);
          source.onended=()=>{source=null;next();};
          source.start();
        }catch{fail('Audio playback failed.');}
      };
      next();
    }catch{fail('Local voice unavailable.');}
  }
  function speak(text,done,failed) {
    silence();
    if(tone==='neural'&&style==='male'){
      window.speechSynthesis?.cancel();
      return neural(text,++playback,done,reason=>deviceSpeech(text,done,()=>failed(reason)));
    }
    deviceSpeech(text,done,failed);
  }
  function deviceSpeech(text,done,failed){
    const synth=window.speechSynthesis;
    if(!synth || !window.SpeechSynthesisUtterance){failed();return;}
    const id=++playback, preset=style;
    synth.cancel();
    synth.resume();
    const start=()=>{
      if(playback!==id||preset!==style)return;
      const voices=matchingVoices();
      function play(index){
        if(playback!==id||preset!==style)return;
        if(index>=voices.length){failed();return;}
        const voice=voices[index];
        const reply=new window.SpeechSynthesisUtterance(text);
        reply.lang=voice?.lang||'en-US';
        if(voice){
          reply.voice=voice;
          reply.voiceURI=voice.voiceURI;
          reply.pitch=preset==='male'?0.91:1.04;
          reply.rate=preset==='male'?0.92:0.94;
          reply.volume=preset==='male'?0.65:0.80;
        }
        reply.onend=()=>{
          reply.onend=reply.onerror=null;
          if(playback===id)done(voice.name);
        };
        reply.onerror=event=>{
          reply.onend=reply.onerror=null;
          if(playback!==id)return;
          if(['canceled','interrupted'].includes(event?.error))failed();
          else play(index+1);
        };
        try{synth.speak(reply);}catch{play(index+1);}
      }
      play(0);
    };
    if(!matchingVoices().length)setTimeout(start,1200);
    else start();
  }
  let voiceSelect;
  if(document.createElement){
    const test=document.createElement('button');
    test.type='button';
    test.className='subtle';
    test.textContent='Test speaker';
    const settings=el('logout');
    const label=document.createElement('label');
    label.textContent='Browser voice';
    voiceSelect=document.createElement('select');
    voiceSelect.id='dave-voice';
    for(const [value,title] of [['male','Dave · Male'],['female','Andria · Female']]){
      const option=document.createElement('option');
      option.value=value;option.textContent=title;voiceSelect.append(option);
    }
    label.append(voiceSelect);
    const info=document.createElement('small');
    info.textContent='Uses another installed English voice if your choice is unavailable.';
    info.setAttribute('role','status');
    test.textContent='Preview voice';
    const toneLabel=document.createElement('label');
    toneLabel.textContent='Dave’s preferred voice';
    toneSelect=document.createElement('select');
    for(const value of ['neural','aman','eddy','reed']){
      const option=document.createElement('option');
      option.value=value;
      option.textContent=value==='neural'?'Soft neural · local download (~120 MB)':value[0].toUpperCase()+value.slice(1);
      toneSelect.append(option);
    }
    toneLabel.append(toneSelect);
    settings.before(label,toneLabel,test,info);
    toneSelect.onchange=()=>{
      tone=toneSelect.value;
      try{localStorage.setItem(voiceKey()+'.tone',tone);}catch{}
      test.click();
    };
    voiceSelect.onchange=()=>{
      if(call)stopVoice();
      playback++;silence();
      window.speechSynthesis?.cancel();
      style=voiceSelect.value;
      toneLabel.hidden=style!=='male';
      updateVoiceButton();
      try{localStorage.setItem(voiceKey(),style);info.textContent=assistantName()+' · '+(matchingVoices()[0]?.name||'Preview to check availability');}
      catch{info.textContent='Voice preference applies to this session.';}
    };
    test.onclick=()=>{
      if(call)stopVoice();

      const name=matchingVoices()[0]?.name||'Loading voices';
      info.textContent=tone==='neural'&&style==='male'?'Preparing local neural voice. First download may take a minute…':'Playing '+name+'…';
      const failed=reason=>{if(!call)info.textContent=reason||'No matching voice could play. Check site sound permissions and installed English voices.';};
      speak('Hi, I’m '+assistantName()+'. Take your time. How can I help today?',fallback=>{if(!call)info.textContent='Preview finished · '+(typeof fallback==='string'?fallback:name);},failed);
    };
  }
  let setBrowserMuted;
  function browserVoice(signal) {
    const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
    const status=el('call-status'), button=el('voice-call');
    if(!Recognition) throw new Error('Browser speech recognition unavailable. Open Dave in Chrome or Safari and allow microphone access.');
    button.textContent='End voice chat';
    button.setAttribute('aria-pressed','true');
    mute.hidden=false;
    let mic, retryTimer, deadline, retries=0, networkErrors=0;
    let muted=false, replying=false, local=false, lastReply='';
    // Each attempt owns its callbacks. Late end/error events must not revive it.
    function releaseMic(){
      clearTimeout(retryTimer);
      if(!mic)return;
      const previous=mic;
      mic=null;
      previous.onstart=previous.onresult=previous.onerror=previous.onend=null;
      try{previous.abort();}catch{}
    }
    function finish(message){
      if(signal.aborted)return;
      stopVoice();
      status.textContent=message;
    }
    const limit=setTimeout(()=>finish('Voice chat ended after 10 minutes.'),600000);
    signal.addEventListener('abort',()=>{
      clearTimeout(limit);
      clearTimeout(deadline);
      releaseMic();
      setBrowserMuted=null;
      window.speechSynthesis?.cancel();
    },{once:true});
    function beginTurn(delay=0){
      if(signal.aborted || replying || muted)return;
      retries=networkErrors=0;
      deadline=setTimeout(()=>finish('No speech for 30 seconds. Start voice chat to try again.'),30000);
      if(delay)retryTimer=setTimeout(listen,delay);
      else listen();
    }
    setBrowserMuted=value=>{
      muted=value;
      if(replying)return;
      if(muted){
        clearTimeout(deadline);
        releaseMic();
        status.textContent='Microphone muted. Unmute to continue.';
      }else beginTurn();
    };
    function retry(message){
      releaseMic();
      status.textContent=message;
      retryTimer=setTimeout(listen,Math.min(3000,500*++retries));
    }
    function listen(){
      if(signal.aborted || muted || replying)return;
      try{
        const input=mic=new Recognition();
        input.interimResults=true;
        input.lang='en-US';
        if(local)input.processLocally=true;
        const active=()=>mic===input && !signal.aborted;
        input.onstart=()=>{
          if(!active())return;
          const lead=local?'Listening on this device…':'Listening…';
          status.textContent=lead+' '+(lastReply || 'Try “Read my tasks” or “What time is it?”');
        };
        input.onend=()=>{
          if(active())retry('Waiting for speech…');
        };
        input.onerror=async ({error})=>{
          if(!active())return;
          if(error==='no-speech'||error==='aborted')return retry('Waiting for speech…');
          if(error==='network' && !local && ++networkErrors<=2){
            // An installed language pack can work even when the network service fails.
            input.onend=null;
            if(Recognition.available && 'processLocally' in input){
              try{
                const result=await Recognition.available({langs:['en-US'],processLocally:true});
                if(active() && result==='available')local=true;
              }catch{ /* The browser may disallow checking local language packs. */ }
            }
            if(active())retry(local?'Switching to on-device speech…':'Reconnecting to browser speech…');
            return;
          }
          finish(({
            'not-allowed':'Microphone blocked. Allow microphone access for Dave and try again.',
            'service-not-allowed':'Speech recognition is blocked. Open Dave directly in Chrome or Safari.',
            'audio-capture':'No microphone available. Check the input device and microphone permissions.',
            'network':'Speech service unavailable. Check your connection or open Dave directly in Chrome.'
          })[error]||'Speech recognition stopped: '+error);
        };
        input.onresult=event=>{
          if(!active())return;
          const result=event.results[event.resultIndex??0];
          const words=result?.[0]?.transcript?.trim();
          if(!words)return;
          status.textContent='Heard “'+words+'”';
          if(result.isFinal===false)return;
          replying=true;
          clearTimeout(deadline);
          releaseMic();
          void answer(words);
        };
        status.textContent='Starting microphone… Allow access if prompted.';
        input.start();
      }catch(error){
        if(error.name==='InvalidStateError' && retries<2)return retry('Restarting microphone…');
        finish('Could not start speech recognition. '+error.message);
      }
    }
    function say(message){
      if(signal.aborted)return;
      clearTimeout(deadline);
      deadline=setTimeout(()=>finish('Playback timed out. Check Preview voice in Settings.'),180000);
      status.textContent=message;
      speak(message,()=>{
        if(signal.aborted)return;
        clearTimeout(deadline);
        replying=false;
        lastReply=message.length>120?message.slice(0,117)+'…':message;
        if(muted)status.textContent='Microphone muted. Unmute to continue.';
        else beginTurn(350);
      },()=>finish(message+' · Audio unavailable. Try Preview voice in Settings.'));
    }
    async function answer(words){
      try{
        const query=words.replace(/[.!?]+$/,'');
        if(/^(?:stop listening|end voice chat|goodbye (?:dave|andria))$/i.test(query))return finish('Voice chat ended.');
        deadline=setTimeout(()=>finish('Question timed out. Please retry.'),60000);
        if(/^(hi|hey|hello)( (?:dave|andria|andrea))?$|can you hear me/i.test(query))return say('Hi, I can hear you. Would you like me to read your tasks or reminders?');
        if(/what time is it|current time|time now/i.test(query))return say(new Date().toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}));
        if(/what day is it|today.s date/i.test(query))return say(new Date().toLocaleDateString('en-US',{dateStyle:'full'}));
        const action=command(words);
        if(!action){
          status.textContent='Thinking…';
          const fields=el('question').elements;
          if(aiReady){
            const result=await api('/intelligence/ask','POST',{message:words,search_web:fields.search.checked,include_saved_memory:fields.memory.checked},signal);
            return say(result.answer);
          }
          const model=window.LanguageModel;
          if(!fields.search.checked && !fields.memory.checked && model?.availability && await model.availability()==='available'){
            if(signal.aborted)return;
            const session=await model.create({signal});
            try{return say(await session.prompt('Give a short spoken answer in English. '+words,{signal}));}
            finally{session.destroy();}
          }
          if(signal.aborted)return;
          if(!el('prompt').value)el('prompt').value=words;
          return say('General AI is unavailable here. Connect an AI provider to answer this question.');
        }
        if(action.path){
          stopVoice();
          review('Save this '+(action.path==='/tasks'?'task':'reminder')+'?', action.label,async()=>{
            await api(action.path,'POST',action.body);
            document.dispatchEvent(new Event('refresh-tools'));
            el('notice').textContent='Saved.';
          });
          return;
        }
        status.textContent='Reading your workspace…';
        const data=await api('/workspace','GET',undefined,signal);
        if(signal.aborted)return;
        const fmt=t=>new Date(t).toLocaleString();
        const rows=action.list==='tasks'?data.tasks.filter(t=>t.status==='pending').map(t=>t.title):
          action.list==='plan'?(data.plans[0]?.slots??[]).map(t=>t.title+' at '+fmt(t.start)):
          data.reminders.filter(t=>!t.acknowledged).map(t=>t.title+' at '+fmt(t.due_at));
        say(rows.length?rows.slice(0,5).join('. ').slice(0,450):'No entries in your '+action.list+'.');
      }catch(error){finish(error.message);}
    }
    beginTurn();
  }
  let call;
  const mute = el('voice-mute');
  mute.onclick = () => {
    const muted = mute.getAttribute('aria-pressed') !== 'true';
    stream?.getAudioTracks().forEach(track => { track.enabled = !muted; });
    mute.setAttribute('aria-pressed', String(muted));
    mute.textContent = muted ? 'Unmute' : 'Mute';
    setBrowserMuted?.(muted);
  };
  function stopVoice() {
    playback++;silence();
    call?.abort();
    call = null;
    mute.hidden = true;
    mute.setAttribute('aria-pressed','false');
    mute.textContent = 'Mute';
    clearTimeout(timeout);
    stream?.getTracks().forEach(track => track.stop()); stream=null;
    if(peer) { peer.onconnectionstatechange=null; peer.close(); peer=null; }
    el('voice-audio').srcObject=null;
    el('voice-call').setAttribute('aria-pressed','false');
    updateVoiceButton();
    el('call-status').textContent='';
  }
  el('voice-call').onclick=run(async()=>{
    if(call) { stopVoice(); el('call-status').textContent='Microphone stopped.'; return; }
    if(el('dictate').disabled){el('call-status').textContent='Finish dictation before starting voice chat.';return;}
    playback++;
    silence();
    window.speechSynthesis?.cancel();
    const attempt = call = new AbortController();
    const {signal} = attempt;
    const dictate=el('dictate'), wasHidden=dictate.hidden;
    dictate.hidden=dictate.disabled=true;
    signal.addEventListener('abort',()=>{
      dictate.disabled=false;
      dictate.hidden=wasHidden;
    },{once:true});
    el('voice-call').textContent='Cancel call';
    el('call-status').textContent='Connecting voice…';
    try {
      if(useBrowser) return browserVoice(signal);
      const status=await api('/integrations/status','GET',undefined,signal);
      if(signal.aborted) return;
      aiReady=!!status.available.ai;
      if(!status.available.voice || !status.email_verified) return browserVoice(signal);

      if(!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) throw new Error('Voice needs a supported browser on HTTPS.');
      const input=await navigator.mediaDevices.getUserMedia({audio:true});
      if(signal.aborted) { input.getTracks().forEach(track=>track.stop()); return; }
      stream=input;
      mute.hidden=false;
      peer=new RTCPeerConnection();
      peer.ontrack=event=>{if(signal.aborted) return;el('voice-audio').srcObject=event.streams[0];};
      stream.getTracks().forEach(track=>peer.addTrack(track,stream));
      const channel=peer.createDataChannel('oai-events');
      channel.onmessage=event=>{
        if(signal.aborted) return;
        const message=JSON.parse(event.data);
        if(message.type==='response.function_call_arguments.done') {
          const paths={create_task:'/tasks',create_reminder:'/reminders',save_memory:'/memories',create_calendar_event:'/integrations/calendar'};
          const reply=output=>{if(channel.readyState==='open'){channel.send(JSON.stringify({type:'conversation.item.create',item:{type:'function_call_output',call_id:message.call_id,output:JSON.stringify(output)}}));channel.send(JSON.stringify({type:'response.create'}));}};
          if(!Object.hasOwn(paths,message.name)) { reply({error:'Unsupported action'}); return; }
          let args;
          try {args=JSON.parse(message.arguments);} catch {reply({error:'Invalid action arguments'});return;}
          review('Approve Dave’s action?', `${message.name.replaceAll('_',' ')}\n\n${JSON.stringify(args,null,2)}`,async()=>{
            if(signal.aborted) return;
            try {const result=await api(paths[message.name],'POST',args);reply({success:true,result});if(!signal.aborted) document.dispatchEvent(new Event('refresh-tools'));}
            catch(error) {reply({error:error.message});throw error;}
          },()=>reply({cancelled:true}));
        }
        if(message.type==='error') el('call-status').textContent=message.error?.message || 'Voice provider error.';
      };
      let reconnectTimer;
      signal.addEventListener('abort',()=>clearTimeout(reconnectTimer),{once:true});
      function lostConnection(){
        if(signal.aborted)return;
        stopVoice();
        el('call-status').textContent='Voice connection lost. Try calling again.';
      }
      peer.onconnectionstatechange=()=>{
        clearTimeout(reconnectTimer);
        if(signal.aborted) return;
        if(peer.connectionState==='connected') el('call-status').textContent='Connected — speak naturally. Dave’s voice is AI-generated. Up to 500 output tokens per reply. This call ends after 10 minutes.';
        if(peer.connectionState==='disconnected'){
          el('call-status').textContent='Voice disconnected. Reconnecting…';
          reconnectTimer=setTimeout(lostConnection,10000);
        }
        if(['failed','closed'].includes(peer.connectionState)) lostConnection();
      };
      const offer=await peer.createOffer();
      if(signal.aborted) return;
      await peer.setLocalDescription(offer);
      if(signal.aborted) return;
      const result=await api('/voice/session','POST',{sdp:offer.sdp,include_saved_memory:el('question').elements.memory.checked},signal);
      if(signal.aborted) return;
      await peer.setRemoteDescription({type:'answer',sdp:result.sdp});
      if(signal.aborted) return;
      el('voice-call').textContent='End voice call';
      el('voice-call').setAttribute('aria-pressed','true');
      timeout=setTimeout(stopVoice,10*60*1000);
    } catch(error) {if(signal.aborted) return; stopVoice();el('call-status').textContent=error.message;el('voice-call').textContent='Retry microphone';throw error;}
  });
  el('enable-alarms').onclick=run(async()=>{
    if(!audioContext) audioContext=new AudioContext();
    await audioContext.resume(); el('notice').textContent='Alarm sound enabled while this page remains open.';
  });
  function alarm(due) {
    if(!audioContext || audioContext.state!=='running') return;
    for(const item of due) {
      if(alarmed.has(item.id)) continue;
      alarmed.add(item.id);
      const oscillator=audioContext.createOscillator(), gain=audioContext.createGain();
      oscillator.connect(gain);gain.connect(audioContext.destination);gain.gain.value=.12;
      oscillator.frequency.value=660;oscillator.start();oscillator.stop(audioContext.currentTime+.7);
      el('notice').textContent=`Reminder: ${item.title}`;
    }
  }
  function stop() {
    useBrowser=false; aiReady=false; style='male'; stopVoice(); alarmed.clear(); pendingAction=null; pendingCancel=null;
    el('action-review').close();
    inboxVersion++;
    for(const item of document.querySelectorAll('.connections details')) item.open=false;
    for(const id of ['reception-inbox','line-status','phone-status','inbox','calendar-events','campaign-list','delivery-list','connection-status']) el(id).replaceChildren();
    if(audioContext) {void audioContext.close();audioContext=null;}
  }
  window.addEventListener('pagehide',stopVoice);
  document.addEventListener?.('visibilitychange',()=>{
    if(document.hidden && call && !peer) {
      stopVoice();
      el('call-status').textContent='Voice chat stopped when you left this tab.';
    }
  });
  const token=new URLSearchParams(location.search).get('unsubscribe');
  if(token) {
    el('unsubscribe-dialog').showModal();
    el('unsubscribe-confirm').onclick=run(async()=>{
      await api('/unsubscribe','POST',{token});
      history.replaceState(null,'','./');
      el('unsubscribe-dialog').close();
      el('notice').textContent='You have been unsubscribed.';
    });
  }
  return {load,stop,alarm,armed:()=>audioContext?.state==="running"};
}
