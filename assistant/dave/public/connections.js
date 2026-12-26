import { liveLimitMessage, needsCredits, startVoiceSample } from './voice-sample.js';
import { clockReply, command, listReply, normalizeSpeech, reminderDialogue, speechSegments, spokenText, voiceContext } from './voice-dialogue.js';
import { microphoneCheck } from './sound-check.js?v=voice3';
import { setupDictation } from './dictation.js?v=voice3';
import { setupDeviceVoice } from './device-voice.js?v=voice4';
import { devicePreferences } from './preferences.js?v=voice3';
import { memoryIntent, recalledText } from './memory.js';

export function setupConnections(api, run, submit, preferences=devicePreferences(), voiceRoom=false) {
  const el = (id) => document.getElementById(id);
  let peer, stream, timeout, audioContext;
  const micCheck=microphoneCheck({
    devices:globalThis.navigator?.mediaDevices,
    secure:window.isSecureContext,
    Audio:window.AudioContext || window.webkitAudioContext,
    onLevel:value=>{el('mic-level').value=value;},
    onStatus:(text,active)=>{
      el('mic-level').hidden=!active;
      el('mic-result').textContent=text;
      el('mic-check').textContent=active?'Stop check':'Check microphone';
    }
  });
  const dictation=setupDictation({
    button:el('dictate'), prompt:el('prompt'), status:el('voice-note'),
    choices:{panel:el('voice-options'),speech:el('browser-once'),keyboard:el('voice-keyboard')},
    locale:()=>preferences.get().locale,
    canWrite:()=>!call && !document.hidden && !el('workspace').hidden,
    beforeStart(){
      leaveVoiceSettings();
      playback++;
      silence();
      window.speechSynthesis?.cancel();
      el('call-status').textContent='';
      el('notice').textContent='';
      el('switch-browser').hidden=true;
    }
  });
  document.addEventListener?.('keydown',event=>{
    if(event.key==='Escape' && dictation.active())dictation.cancel();
  });
  el('settings').addEventListener('focusin',()=>dictation.cancel());
  el('mic-check').onclick=()=>{
    if(call || dictation.active()){
      el('mic-result').textContent='End voice chat or dictation before testing the microphone.';
      return;
    }
    stopPreview();
    playback++;
    silence();
    window.speechSynthesis?.cancel();
    return micCheck.toggle();
  };
  el('settings').addEventListener('close',leaveVoiceSettings);
  const interrupt = el('voice-interrupt');
  const voicePanel = el('voice-panel');
  const caption = el('voice-reply');
  function phase(name, canInterrupt=false) {
    voicePanel.hidden=false;
    el('voice-state').textContent=name;
    interrupt.hidden=!canInterrupt;
  }
  function showSources(sources=[]) {
    const links=el('voice-sources');
    links.textContent='';
    for(const source of sources) {
      let url;
      try {url=new URL(source.url);} catch {continue;}
      if(!['http:','https:'].includes(url.protocol))continue;
      const link=document.createElement('a');
      link.href=url.href;
      link.target='_blank';
      link.rel='noopener noreferrer';
      link.textContent=source.title || url.hostname;
      links.append(link);
    }
  }
  el('voice-type').onclick=()=>{
    stopVoice();
    el('prompt').focus();
  };
  const alarmed = new Set();
  let pendingAction, pendingCancel;
  function review(title, text, action, cancel, confirmText='Confirm and send') {
    if (pendingAction) { if(cancel) cancel(); return; }
    pendingCancel = cancel;
    el('action-heading').textContent = title;
    el('action-content').textContent = text;
    el('action-confirm').textContent=confirmText;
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
  let useBrowser=false, aiReady=false, style='male', freeAccount=false;
  let textConfigured=false, liveConfigured=false;
  let providers=[];
  const providerId=()=>preferences.get().provider || 'openai';
  const selectedAI=()=>providers.find(item=>item.id===providerId());
  const webSearch=()=>aiReady && providerId()==='openai';
  function applyMode(changed=true){
    if(changed){
      if(call)stopVoice();
      stopPreview();
      el('call-status').textContent='';
    }
    const basic=preferences.get().toolsOnly===true;
    el('prompt').placeholder=basic || freeAccount?'Try a calculation or add a task…':'Ask Dave anything…';
    const active=selectedAI();
    aiReady=(active?.configured ?? (providerId()==='openai' && textConfigured)) && !basic;
    useBrowser=basic || !liveConfigured || providerId()!=='openai';
    el('ai-picker').textContent=freeAccount?'Dave Free':basic?'Basic tools':aiReady?(active?.label || 'OpenAI GPT'):'Choose AI';
    el('voice-route-row').hidden=el('live-sample-row').hidden=useBrowser;
    if(useBrowser){
      stopLiveSample?.();
      el('live-recovery').hidden=true;
    }
    configureLookup();
    updateRoute();
    if(basic){
      el('app-model').textContent='Basic tools · Browser voice · AI providers off';
      el('voice-scope').textContent='Basic tools are on. Browser speech may be processed by your browser provider. Change this in Settings → Apps.';
    }
  }
  const route=el('voice-route');
  const switchBrowser=el('switch-browser');
  function chooseBasic(){
    const toggle=el('setting-toolsOnly');
    toggle.checked=true;
    toggle.dispatchEvent(new Event('input',{bubbles:true}));
    el('call-status').textContent='Basic tools on. Your browser may process speech when you start a call.';
    updateVoiceButton();
  }
  el('live-basic').onclick=()=>{
    chooseBasic();
    el('preview-voice').focus?.();
  };
  switchBrowser.onclick=()=>{
    route.value='browser';
    route.onchange();
    updateVoiceButton();
    el('voice-call').focus?.();
  };
  function recoverCredits(){
    // Never replay a failed turn, reopen the microphone or forward speech to another AI.
    preferences.useFreeTools();
    el('setting-toolsOnly').checked=true;
    const fields=el('question').elements;
    if(fields?.search)fields.search.checked=false;
    if(fields?.memory)fields.memory.checked=false;
    el('setting-memory').checked=false;
    applyMode(false);
  }
  function offerVoiceChoice(message, available=true){
    const speech=!!(window.SpeechRecognition||window.webkitSpeechRecognition);
    if(needsCredits(message)){
      recoverCredits();
      if(!speech)return dictation.offerInput('Live credits ran out. Basic tools are on for this visit.');
      el('call-status').textContent='Live credits ran out. Tap Talk to '+assistantName()+' for free tools. Your browser may process speech.';
      return;
    }
    const offer=available && speech;
    switchBrowser.hidden=!offer;
    switchBrowser.textContent='Use browser voice';
    el('call-status').textContent=message+(offer && speech?' Your browser can process speech for basic requests.':'');
  }
  function updateRoute(){
    switchBrowser.hidden=true;
    const browser=useBrowser || route.value==='browser';
    const guided=voiceRoom && preferences.usingFreeTools?.();
    el('voice-scope').textContent=browser?
      'Browser chat and read-aloud use your selected voice. Young Dave is a lighter neural voice. An installed voice is used if playback fails.':
      'Realtime uses an OpenAI voice with your pace and delivery. Young Dave requests a lighter, youthful tone. Preview voice and read-aloud use local speech. Preview live uses the call voice.';
    el('voice-route-note').textContent=browser?
      'Your browser may process speech. '+(aiReady?'Questions go to '+(selectedAI()?.label || 'OpenAI GPT')+'.':'Use basic tools or choose a configured AI in Apps.'):
      'Metered live conversation. If it’s unavailable, choose Browser voice for tasks, reminders and calculations.';
    el('voice-call').title=browser?'Browser voice · Say “Stop listening” to end':'Up to 500 output tokens per spoken reply';
    if(guided)el('voice-call').title='Use keyboard dictation or a local voice note';
    el('app-model').textContent=(aiReady?(selectedAI()?.label || 'OpenAI GPT')+' configured':'Calculations and optional Wikipedia lookup · Cloud AI off')+' · '+(browser?'Browser voice':'OpenAI Realtime');
  }
  route.onchange=()=>{
    if(call)stopVoice();
    stopPreview();
    updateRoute();
    el('call-status').textContent=route.value==='browser'?
      'Browser voice selected. Your browser provider may process speech.':'OpenAI Realtime selected.';
    try{localStorage.setItem(voiceKey()+'.route',route.value);}
    catch{el('settings-status').textContent='Call mode applies to this session.';}
  };
  const composer=el('question');
  function configureLookup(){
    const search=composer.elements?.search;
    if(!search || !composer.dataset)return;
    const label=el('lookup-label');
    const mode=webSearch()?'web':'wikipedia';
    if(composer.dataset.lookup!==mode)search.checked=false;
    composer.dataset.lookup=mode;
    label.textContent=webSearch()?'Search web':'Wikipedia';
    label.parentElement.title=webSearch()?'Search web':'Look up the next topic on Wikipedia';
    search.onchange=()=>{el('lookup-note').hidden=webSearch() || !search.checked;};
    search.onchange();
  }
  let statusVersion=0;
  const assistantName=()=>style==='female'?'Andria':'Dave';
  function updateVoiceButton(){
    if(!call)el('voice-call').textContent='Talk to '+assistantName();
  }
  const voiceKey=()=> 'dave.voice.'+el('account').textContent;
  let tone='aman',toneSelect;
  const speakers=new Map([
    ['neural-young',{name:'Young Dave',id:'am_fenrir',pitch:1.21}],
    ['neural',{name:'George',id:'bm_george'}],
    ['neural-heart',{name:'Heart',id:'af_heart'}],
    ['neural-michael',{name:'Michael',id:'am_michael'}],
    ['neural-fenrir',{name:'Fenrir',id:'am_fenrir'}],
  ]);
  const selectedSpeaker=()=>style==='male' ? speakers.get(tone) : undefined;
  const installedVoices=()=> (window.speechSynthesis?.getVoices?.()||[]).filter(v=>/^en/i.test(v.lang) && v.localService!==false);
  const installedId=voice=>'local:'+(voice.voiceURI || voice.name);
  function refreshVoiceChoices(){
    if(!toneSelect)return;
    const choices=new Map([['auto','Automatic']]);
    for(const voice of installedVoices())choices.set(installedId(voice),voice.name);
    if(['aman','eddy','reed'].includes(tone)) {
      const preferred=installedVoices().find(voice=>voice.name.toLowerCase().split(/[^a-z]+/).includes(tone));
      if(preferred)tone=installedId(preferred);
    }
    for(const [value,speaker] of speakers)choices.set(value,'Neural · '+speaker.name);
    toneSelect.replaceChildren(...Array.from(choices,([value,label])=>new Option(label,value)));
    toneSelect.value=choices.has(tone)?tone:'auto';
  }
  function matchingVoices(){
    const order=style==='male'
      ? [tone,'aman','daniel','aaron','rishi','eddy','reed','ryan','oliver','arthur','alex','andrew','brian','guy',
        ...(preferences.get().delivery==='soft'?['mark']:[]),'male','david','tom','james','lee','evan','nathan']
      : ['samantha','ava','emma','aria','jenny','zoe','female','sonia','kate','karen','moira','zira','victoria','susan','fiona'];
    const voices=installedVoices();
    const matches=style==='male'?voices.filter(v=>installedId(v)===tone):[];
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
    dictation.cancel();
    if(call)stopVoice();
    const status=el('call-status');
    speak(spokenText(event.detail.text)||'The link is on screen.',name=>{status.textContent='Read aloud · '+name;},()=>{status.textContent='No matching voice could play. Check Settings → Browser voice.';});
  });
  async function load() {
    const version=++statusVersion;
    const s = await api('/integrations/status');
    if(version!==statusVersion)return;
    freeAccount=s.free_account===true;
    el('free-plan').hidden=!freeAccount;
    el('settings-apps').classList?.toggle('free-apps',freeAccount);
    textConfigured=!!s.available.ai;
    providers=s.ai_providers || [];
    liveConfigured=!!s.available.voice && !!s.email_verified;
    applyMode(false);
    el('app-google').textContent=s.google_connected?'Connected':s.available.google?'Not connected':'Unavailable on this server';
    el('security-email').textContent=s.email_verified?'Verified':'Not verified';
    el('security-phone').textContent=el('app-mobile').textContent=s.phone_verified?'Verified':s.phone_verification_pending?'Code pending':'Not verified';
    el('app-line').textContent=s.reception.ready?
      'Calls '+(s.reception.calls?'on':'off')+' · WhatsApp '+(s.reception.whatsapp?'on':'off'):'No active line';
    if(!call && useBrowser && el('voice-note').hidden && !el('call-status').textContent) el('call-status').textContent=preferences.get().toolsOnly
      ? preferences.usingFreeTools?.()
        ? voiceRoom?'Free voice · Tap Talk to '+assistantName()+' to ask a question.':
          'Free voice for this visit · Tap Talk to '+assistantName()+'. Your browser may process speech.'
        : 'Basic tools · Your browser may process speech.'
      : 'Browser voice · Dave listens after each reply. Your browser provider may process speech.';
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
    const canVerify = s.email_verified && s.available.otp;
    const complete = s.phone_verified && !s.phone_verification_pending;
    el('change-phone').hidden = !canVerify || !complete;
    el('phone-start').hidden = !canVerify || complete;
    el('phone-verify').hidden = !canVerify || !s.phone_verification_pending;
    if (el('phone-verify').hidden) el('phone-verify').reset();
    if (complete) el('phone-start').reset();
    const line = s.reception;
    el('line-consent').textContent=line.trial
      ? 'Only your verified phone can test these channels. Dave saves transcribed messages and sends a fixed acknowledgement. OpenAI stays off. Twilio usage may count against trial limits.'
      : 'Dave takes one spoken message per call and acknowledges incoming WhatsApp texts. Messages are saved here and processed by AI. Only your assigned business line is supported.';
    el('line-status').textContent = line.trial
      ? 'Test mode · '+[line.channels.calls && 'Calls '+line.channels.calls,
          line.channels.whatsapp && 'WhatsApp '+line.channels.whatsapp].filter(Boolean).join(' · ')
      : line.ready ? 'Assigned line · ' + line.number :
      !s.phone_verified ? 'Connect and verify your phone first.' :
      !line.number ? 'Phone verified. A Twilio voice number or WhatsApp sender still needs to be assigned.' :
      'The assigned line needs a connected Twilio account and AI provider.';
    if(line.trial)el('app-line').textContent='Test only · '+(line.ready?'Verified sender required':'Twilio connection required');
    for (const key of ['calls','whatsapp']) {
      const field = el('answering').elements[key];
      field.checked = line[key];
      field.disabled = (!line.ready || (line.trial && !line.channels[key])) && !line[key];
    }
    el('answering').querySelector('button').disabled = !line.ready && !line.calls && !line.whatsapp;
    applyNotificationForm(s);
  }
  let notificationValues;
  function applyNotificationForm(s) {
    notificationValues = {reminder_channel:s.reminder_channel, email_marketing:s.email_marketing, sms_marketing:s.sms_marketing};
    const form = el('preferences');
    form.elements.reminder_channel.value = s.reminder_channel;
    form.elements.email_marketing.checked = s.email_marketing;
    form.elements.sms_marketing.checked = s.sms_marketing;
    if(freeAccount){
      el('connection-status').textContent='Dave Free · Browser reminders only. External services are off.';
      el('voice-scope').textContent='Free browser voice. Your browser provider may process speech.';
      el('google-status').textContent='Google connections are unavailable on this plan.';
      el('phone-status').textContent='Mobile verification is unavailable on this plan.';
    }
    for(const option of (form.elements.reminder_channel.options || [])){
      if(option.value!=='browser')option.disabled=freeAccount;
    }
    form.elements.email_marketing.disabled=form.elements.sms_marketing.disabled=freeAccount;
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
  el('change-phone').onclick = () => {
    el('change-phone').hidden = true;
    el('phone-start').hidden = false;
    el('phone-start').elements.phone.focus();
  };
  submit('phone-start', async data => {
    await api('/verify/phone/start','POST',Object.fromEntries(data));
    el('phone-verify').reset();
    el('phone-verify').hidden = false;
    el('phone-verify').elements.code.focus();
    el('notice').textContent = 'SMS verification code sent.';
  });
  let checkingPhone = false;
  submit('phone-verify', async data => {
    if (checkingPhone || el('phone-verify').hidden) return;
    checkingPhone = true;
    try {
      await api('/verify/phone/check','POST',Object.fromEntries(data));
      el('phone-verify').hidden = true;
      el('phone-verify').reset();
      await load();
      el('notice').textContent = 'Mobile number verified.';
    } finally {
      checkingPhone = false;
    }
  });
  submit('preferences', async (data) => {
    const values={reminder_channel:data.get('reminder_channel'),email_marketing:data.has('email_marketing'),sms_marketing:data.has('sms_marketing')};
    const account=el('account').textContent;
    const feedback=()=>el('settings').open?el('settings-status'):el('notice');
    try{
      await api('/preferences','PUT',values);
      if(el('account').textContent!==account)return;
      applyNotificationForm(values);
      feedback().textContent='Notification preferences saved.';
    }catch(error){if(el('account').textContent===account)feedback().textContent=error.message;}
  });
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
  let playback=0;
  let engine,context,source,watch,neuralReady=false,rendering=false;
  function silence(){
    clearTimeout(watch);
    if(source){source.onended=null;source.stop();source=null;}
    if(engine && rendering){
      engine.terminate();engine=null;rendering=neuralReady=false;
    }
  }
  async function neural(text,id,speaker,done,failed){
    const chunks=speechSegments(text,185);
    const {speed,volume,delivery}=preferences.get();
    // Restore the original cadence after lifting the pitch, including the formants.
    // Kokoro renders at a slower pace first. The filter runs after resampling.
    const pitch=speaker.pitch || 1;
    const soft=delivery==='soft' || pitch>1;
    function fail(reason){
      if(id!==playback)return;
      clearTimeout(watch);
      engine?.terminate();engine=null;rendering=neuralReady=false;
      failed(reason,chunks.join(''));
    }
    try{
      context ||= new AudioContext();
      await context.resume();
      if(id!==playback)return;
      engine ||= new Worker(new URL('./neural.js',import.meta.url),{type:'module'});
      engine.onerror=()=>fail('Voice engine could not load.');
      function next(){
        if(id!==playback)return;
        if(!chunks.length){done('Neural · '+speaker.name);return;}
        watch=setTimeout(()=>fail('Voice download timed out.'),150000);
        rendering=true;
        engine.postMessage({id,text:chunks[0],voice:speaker.id,speed:speed/(100*pitch),soft,preview:previewing});
      }
      engine.onmessage=({data})=>{
        if(data.id!==id||id!==playback)return;
        if(Number.isFinite(data.percent)||data.generating){
          if(previewing)info.textContent=data.generating?'Preparing speech…':'Loading Soft neural · '+data.percent+'%';
          return;
        }
        clearTimeout(watch);
        if(data.error)return fail(data.error);
        try{
          if(!data.samples?.length)return fail('Soft neural returned no audio.');
          rendering=false;
          neuralReady=true;
          const buffer=context.createBuffer(1,data.samples.length,data.rate||24000);
          buffer.copyToChannel(data.samples,0);
          source=context.createBufferSource();
          source.buffer=buffer;
          if(pitch!==1)source.playbackRate.value=pitch;
          const duration=buffer.duration/pitch;
          const gain=context.createGain();
          const level=0.76*volume/100;
          const now=context.currentTime, fade=Math.min(0.022,duration/3);
          gain.gain.setValueAtTime(0,now);
          gain.gain.linearRampToValueAtTime(level,now+fade);
          gain.gain.setValueAtTime(level,now+duration-fade);
          gain.gain.linearRampToValueAtTime(0,now+duration);
          if(soft){
            // Tame sibilants and sharp peaks without shifting the voice's pitch.
            const warmth=context.createBiquadFilter();
            warmth.type='highshelf';
            warmth.frequency.value=2950;
            warmth.gain.value=pitch>1?-9:-7;
            const presence=context.createBiquadFilter();
            presence.type='peaking';
            presence.frequency.value=2150;
            presence.Q.value=0.9;
            presence.gain.value=pitch>1?-4:-3;
            const peaks=context.createDynamicsCompressor();
            peaks.threshold.value=-15;
            peaks.knee.value=12;
            peaks.ratio.value=2;
            peaks.attack.value=0.005;
            peaks.release.value=0.15;
            source.connect(presence).connect(warmth).connect(peaks).connect(gain);
          }else source.connect(gain);
          gain.connect(context.destination);
          source.onended=()=>{source=null;chunks.shift();next();};
          source.start();
          if(previewing)info.textContent='Playing Neural · '+speaker.name+'…';
        }catch{fail('Audio playback failed.');}
      };
      next();
    }catch{fail('Local voice unavailable.');}
  }
  function speak(text,done,failed) {
    silence();
    const speaker=selectedSpeaker();
    if(speaker){
      window.speechSynthesis?.cancel();
      const sample=previewing;
      return neural(text,++playback,speaker,done,(reason,remaining)=>{
        if(sample)return failed(reason);
        const message='Soft neural unavailable. Using an installed voice.';
        el('call-status').textContent=info.textContent=message;
        deviceSpeech(remaining,name=>done(name+' (installed fallback)'),()=>failed(reason));
      });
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
      const segments=speechSegments(text);
      if(!segments.length)return failed();
      function play(index,part=0){
        if(playback!==id||preset!==style)return;
        if(index>=voices.length){failed();return;}
        const voice=voices[index];
        const reply=new window.SpeechSynthesisUtterance(segments[part]);
        reply.lang=voice?.lang||'en-US';
        if(voice){
          reply.voice=voice;
          reply.voiceURI=voice.voiceURI;
          reply.pitch=selectedSpeaker()?.pitch || 1;
          reply.rate=preferences.get().speed/100;
          reply.volume=preferences.get().volume/100;
        }
        reply.onend=()=>{
          reply.onend=reply.onerror=null;
          if(playback!==id)return;
          if(part+1<segments.length)play(index,part+1);
          else done(voice.name);
        };
        reply.onerror=event=>{
          reply.onend=reply.onerror=null;
          if(playback!==id)return;
          if(['canceled','interrupted'].includes(event?.error))failed();
          else play(index+1,part);
        };
        try{synth.speak(reply);}catch{play(index+1,part);}
      }
      play(0);
    };
    if(!matchingVoices().length)setTimeout(start,1200);
    else start();
  }
  const voiceSelect=el('dave-voice'), preview=el('preview-voice'), info=el('preview-info');
  let previewing=false, stopLiveSample;
  const liveButton=el('live-sample'), liveInfo=el('live-info');
  const voiceOptions=()=>({
    speaker:style==='female'?'andria':tone==='neural-young'?'young':'dave',
    delivery:preferences.get().delivery, speed:preferences.get().speed/100,
  });
  liveButton.onclick=()=>{
    if(stopLiveSample)return stopLiveSample();
    if(useBrowser || el('live-sample-row').hidden)return;
    el('live-recovery').hidden=true;
    if(call || dictation.active()){
      liveInfo.textContent='End voice chat or dictation before previewing.';
      return;
    }
    if(!window.RTCPeerConnection){
      liveInfo.textContent='Live voice needs a browser with WebRTC.';
      return;
    }
    micCheck.stop();
    stopPreview();
    playback++;
    silence();
    window.speechSynthesis?.cancel();
    const audio=el('live-audio');
    audio.volume=preferences.get().volume/100;
    liveButton.textContent='Stop preview';
    stopLiveSample=startVoiceSample({
      api, audio, options:voiceOptions(), name:assistantName(),
      onStatus:message=>{liveInfo.textContent=message;},
      onEnd:message=>{
        stopLiveSample=null;
        liveButton.textContent='Preview live';
        liveInfo.textContent=message;
        el('live-recovery').hidden=useBrowser || !needsCredits(message);
      },
    });
  };
  function stopPreview(){
    stopLiveSample?.();
    if(!previewing)return;
    previewing=false;
    playback++;
    silence();
    window.speechSynthesis?.cancel();
    preview.textContent='Preview voice';
    info.textContent='Preview stopped.';
  }
  function leaveVoiceSettings(){
    micCheck.stop();
    stopPreview();
  }
  function setVoice(){
    voiceSelect.value=style;
    refreshVoiceChoices();
    if(toneSelect)toneSelect.parentElement.hidden=style!=='male';
    el('sample-name').textContent=assistantName();
    info.textContent=selectedSpeaker()?(neuralReady?'Neural · '+selectedSpeaker().name:'First use downloads about 120 MB.'):
      matchingVoices()[0]?.name || 'Preview to check availability.';
    updateVoiceButton();
  }
  function loadVoice(reset=false){
    leaveVoiceSettings();
    route.value='realtime';
    style='male';
    tone='aman';
    let saved=true;
    try{
      if(reset){
        localStorage.removeItem(voiceKey());
        localStorage.removeItem(voiceKey()+'.tone');
        localStorage.removeItem(voiceKey()+'.route');
      }else{
        if(localStorage.getItem(voiceKey()+'.route')==='browser')route.value='browser';
        if(localStorage.getItem(voiceKey())==='female')style='female';
        const stored=localStorage.getItem(voiceKey()+'.tone')||'aman';
        if(speakers.has(stored)||['auto','aman','eddy','reed'].includes(stored)||stored.startsWith('local:'))tone=stored;
      }
    }catch{saved=false;}
    setVoice();
    applyMode(false);
    return saved;
  }
  toneSelect=el('voice-tone');
  window.speechSynthesis?.addEventListener?.('voiceschanged',()=>{if(!previewing)setVoice();});
  toneSelect.onchange=voiceSelect.onchange=event=>{
    stopPreview();
    if(call)stopVoice();
    style=voiceSelect.value;
    if(event.target===toneSelect)tone=toneSelect.value;
    setVoice();
    try{
      localStorage.setItem(voiceKey(),style);
      localStorage.setItem(voiceKey()+'.tone',tone);
    }catch{info.textContent='Voice preference applies to this session.';}
  };
  preview.onclick=()=>{
    stopLiveSample?.();
    if(previewing)return stopPreview();
    micCheck.stop();
    if(call)stopVoice();
    previewing=true;
    preview.textContent='Stop preview';
    const name=matchingVoices()[0]?.name||'Loading voices';
    info.textContent=selectedSpeaker()?'Preparing Neural · '+selectedSpeaker().name+'…':'Playing '+name+'…';
    const finish=message=>{
      previewing=false;
      preview.textContent='Preview voice';
      info.textContent=message;
    };
    speak('Hi, I’m '+assistantName()+'. Take your time. How can I help today?',
      used=>finish('Preview finished · '+(used||name)),
      reason=>finish(reason||'Check site sound permissions and installed English voices.'));
  };
  let setBrowserMuted, refreshRealtime;
  function voiceOptionsForDevice(reason, allowSpeech=false){
    stopVoice();
    // Switching providers requires a separate tap. Do not persist a new route.
    const speech=allowSpeech && (window.SpeechRecognition || window.webkitSpeechRecognition);
    dictation.offerInput(reason, {
      focus:!speech,
      startSpeech:speech ? run(()=>startVoice(true)) : null
    });
  }
  function browserVoice(signal, manual=false) {
    const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
    const status=el('call-status'), button=el('voice-call');
    if(!Recognition && dictation.appleMobile)manual=true;
    if(!Recognition && !manual) {
      stopVoice();
      status.textContent='Speech recognition is unavailable here. Type your question or use a browser with speech support.';
      el('prompt').focus();
      return;
    }
    button.textContent='End voice chat';
    button.setAttribute('aria-pressed','true');
    mute.hidden=manual;
    el('voice-alternate').hidden=manual;
    let mic, retryTimer, deadline, retries=0, networkErrors=0;
    let device;
    let muted=false, replying=false, local=false;
    const context=voiceContext(), reminder=reminderDialogue();
    let turn, previous='', lastSources=[];
    const repeat=el('voice-repeat');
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
    function speechFailed(message){
      if(signal.aborted)return;
      if(dictation.appleMobile)return voiceOptionsForDevice(message);
      finish(message);
    }
    const limit=setTimeout(()=>finish('Voice chat ended after 10 minutes.'),600000);
    signal.addEventListener('abort',()=>{
      clearTimeout(limit);
      clearTimeout(deadline);
      releaseMic();
      turn?.abort();
      setBrowserMuted=null;
      window.speechSynthesis?.cancel();
    },{once:true});
    function beginTurn(delay=0){
      if(signal.aborted || replying || muted)return;
      if(manual){
        phase('Your turn');
        repeat.hidden=!previous;
        repeat.onclick=()=>{
          if(replying || !previous || signal.aborted || !device.replay())return;
          repeat.hidden=true;
          replying=true;
          turn=new AbortController();
          say(previous,lastSources);
        };
        status.textContent='';
        device.ready();
        return;
      }
      phase('Starting');
      retries=networkErrors=0;
      deadline=setTimeout(()=>speechFailed('No speech for 30 seconds. Start voice chat to try again.'),30000);
      if(delay)retryTimer=setTimeout(listen,delay);
      else listen();
    }
    interrupt.onclick=()=>{
      if(signal.aborted || !replying)return;
      turn?.abort();
      clearTimeout(deadline);
      playback++;
      silence();
      window.speechSynthesis?.cancel();
      replying=false;
      if(muted){
        phase('Muted');
        status.textContent='Microphone muted. Unmute to continue.';
      }else beginTurn();
    };
    setBrowserMuted=value=>{
      muted=value;
      if(replying)return;
      if(muted){
        phase('Muted');
        clearTimeout(deadline);
        releaseMic();
        status.textContent='Microphone muted. Unmute to continue.';
      }else beginTurn();
    };
    function retry(message){
      releaseMic();
      phase('Reconnecting');
      status.textContent=message;
      retryTimer=setTimeout(listen,Math.min(3000,500*++retries));
    }
    function submitWords(words){
      if(signal.aborted || muted || replying || !words)return;
      repeat.hidden=true;
      el('voice-heard').textContent='You · '+words;
      replying=true;
      clearTimeout(deadline);
      releaseMic();
      turn=new AbortController();
      void answer(words,turn.signal);
    }
    function listen(){
      if(signal.aborted || muted || replying)return;
      try{
        const input=mic=new Recognition();
        input.interimResults=true;
        input.lang=preferences.get().locale;
        if(local)input.processLocally=true;
        const active=()=>mic===input && !signal.aborted;
        let started=false;
        input.onstart=()=>{
          if(!active())return;
          started=true;
          phase('Listening');
          const lead=local?'Listening on this device…':'Listening…';
          status.textContent=lead+' '+(previous ? 'Ask a follow-up or say “Repeat that”.' : 'Try “Read my tasks” or ask a question.');
        };
        input.onend=()=>{
          if(active() && !started && dictation.appleMobile)return speechFailed('Browser voice could not start.');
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
                const result=await Recognition.available({langs:[input.lang],processLocally:true});
                if(active() && result==='available')local=true;
              }catch{ /* The browser may disallow checking local language packs. */ }
            }
            if(active())retry(local?'Switching to on-device speech…':'Reconnecting to browser speech…');
            return;
          }
          speechFailed(({
            'not-allowed':'Microphone blocked. Allow microphone access for Dave and try again.',
            'service-not-allowed':dictation.appleMobile?'Speech recognition is blocked.':'Speech recognition is blocked. Open Dave directly in Chrome or Safari.',
            'audio-capture':'No microphone available. Check the input device and microphone permissions.',
            'network':dictation.appleMobile?'Speech recognition could not connect.':'Speech recognition could not connect. Check your microphone in Settings, then try a direct Chrome connection or type instead.'
          })[error]||'Speech recognition stopped: '+error);
        };
        input.onresult=event=>{
          if(!active())return;
          // A recognition attempt ends after one utterance. Keep unchanged final
          // segments when a later event updates only the interim suffix.
          const results=Array.from(event.results);
          const words=results.map(item=>item[0]?.transcript?.trim()).filter(Boolean).join(' ');
          if(!words)return;
          el('voice-heard').textContent='You · '+words;
          if(results.some(item=>item.isFinal===false))return;
          submitWords(words);
        };
        status.textContent='Starting microphone… Allow access if prompted.';
        input.start();
      }catch(error){
        if(error.name==='InvalidStateError' && retries<2)return retry('Restarting microphone…');
        speechFailed('Could not start speech recognition. '+error.message);
      }
    }
    function say(message, sources=[]){
      if(signal.aborted)return;
      const current=turn;
      previous=message;
      lastSources=sources;
      phase('Speaking',true);
      caption.textContent=message;
      caption.parentElement?.scrollTo(0,0);
      showSources(sources);
      clearTimeout(deadline);
      deadline=setTimeout(()=>finish('Playback timed out. Check Preview voice in Settings.'),180000);
      status.textContent='Interrupt to ask another question.';
      const play=manual?deviceSpeech:speak;
      play(spokenText(message) || 'I’ve put the link on screen.',()=>{
        if(signal.aborted || current.signal.aborted)return;
        clearTimeout(deadline);
        replying=false;
        if(muted){phase('Muted');status.textContent='Microphone muted. Unmute to continue.';}
        else beginTurn(350);
      },()=>{
        if(current.signal.aborted || signal.aborted)return;
        if(!manual)return finish(message+' · Audio unavailable. Try Preview voice in Settings.');
        clearTimeout(deadline);
        replying=false;
        beginTurn();
        status.textContent='No voice could play. The reply is above.';
      });
    }
    async function answer(words, request){
      try{
        const query=normalizeSpeech(words);
        const fields=el('question').elements;
        const wiki=!manual && !webSearch() && !!fields?.search?.checked;
        if(wiki){
          fields.search.checked=false;
          el('lookup-note').hidden=true;
        }
        if(/^(?:stop listening|end voice chat|goodbye (?:dave|andria))$/i.test(query))return finish('Voice chat ended.');
        deadline=setTimeout(()=>finish('Question timed out. Please retry.'),60000);
        if(/^(repeat( that)?|say that again)$/i.test(query))return say(previous || 'Ask me a question first.',lastSources);
        if(/^(hi|hai|hey|hello)( (?:dave|andria|andrea))?$|^hear me( now)?$/i.test(query))return say('Hi, I can hear you. What would you like to talk about?');
        const clock=clockReply(query);
        if(clock)return say(clock);
        const note=memoryIntent(query,preferences.get().suggestMemory && !words.includes('?'));
        if(note && 'topic' in note){
          const rows=await api('/memories/recall','POST',{topic:note.topic},request);
          if(!request.aborted)return say(recalledText(rows));
          return;
        }
        const action=note || reminder(query) || command(query);
        if(action?.prompt)return say(action.prompt);
        phase('Thinking',true);
        caption.textContent='';
        showSources();
        if(!action){
          status.textContent='Thinking…';
          const search=!manual && (wiki || fields.search.checked), memory=!manual && fields.memory.checked;
          const history=context.read(search,memory);
          if(manual || freeAccount || preferences.get().toolsOnly){
            const result=await api('/intelligence/ask','POST',{message:words,spoken:true,history,
              lookup_wikipedia:wiki,tools_only:true},request);
            if(request.aborted)return;
            context.remember(words,result.answer);
            return say(result.answer,result.sources);
          }
          if(aiReady || search){
            const result=await api('/intelligence/ask','POST',{message:words,spoken:true,history,
              provider:providerId(),search_web:webSearch() && search,lookup_wikipedia:wiki,
              include_saved_memory:!wiki && aiReady && memory},request);
            if(request.aborted)return;
            context.remember(words,result.answer);
            return say(result.answer,result.sources);
          }
          const model=window.LanguageModel;
          const math=/\d\s*[+*/×÷%−-]|\b(plus|minus|times|divided|percent|double|triple|multiply|convert|calculate|add|subtract)\b|\d\s*[a-z]+\s+(to|in|into)\s+[a-z]+$/i.test(query);
          if(!memory && !math
              && model?.availability && await model.availability()==='available'){
            if(request.aborted)return;
            const session=await model.create({signal:request});
            try{
              if(request.aborted)return;
              const reply=await session.prompt('Answer briefly for speech. No web or action tools. Prior exchanges: '+
                JSON.stringify(history)+'\nCurrent question: '+words,{signal:request});
              if(request.aborted)return;
              context.remember(words,reply);
              return say(reply);
            }
            finally{session.destroy();}
          }
          if(request.aborted)return;
          try{
            const result=await api('/intelligence/ask','POST',{message:words,spoken:true,history,provider:providerId()},request);
            if(request.aborted)return;
            context.remember(words,result.answer);
            return say(result.answer,result.sources);
          }catch(error){
            if(request.aborted || error.status!==503)throw error;
            if(!el('prompt').value)el('prompt').value=words;
            return say(error.message);
          }
        }
        if(action.path){
          stopVoice();
          status.textContent='Waiting for your approval. Nothing has been saved.';
          const name=action.path==='/tasks'?'task':action.path==='/memories'?'memory':'reminder';
          review('Save this '+name+'?', action.label,async()=>{
            status.textContent='';
            await api(action.path,'POST',action.body);
            document.dispatchEvent(new Event('refresh-tools'));
            el('notice').textContent='Saved.';
          },()=>{status.textContent='Cancelled. Nothing was saved.';},'Save '+name);
          return;
        }
        status.textContent='Reading your workspace…';
        const data=await api('/workspace','GET',undefined,request);
        if(request.aborted)return;
        say(listReply(action.list,data));
      }catch(error){
        if(request.aborted)return;
        if([429,502,503,504].includes(error.status)){
          if(manual || freeAccount || preferences.get().toolsOnly)return say(error.message);
          if(providerId()==='openai' && needsCredits(error.message) && preferences.useFreeTools){
            recoverCredits();
            return say('OpenAI credits are unavailable. Free tools are on for this visit. Try asking the time or a calculation.');
          }
          const reason=providerId()==='openai' && /credits are exhausted|API billing|quota is unavailable/i.test(error.message)
            ? 'OpenAI credits are unavailable.' : 'I couldn’t get an AI reply.';
          return say(reason+' I can still read your tasks, check reminders or do a calculation.');
        }
        if(!el('prompt').value)el('prompt').value=words;
        finish(error.message+' You can retry or type your question.');
      }
    }
    if(manual)device=setupDeviceVoice({el,signal,onAsk:submitWords});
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
    refreshRealtime?.();
  };
  function stopVoice() {
    playback++;silence();
    call?.abort();
    call = null;
    refreshRealtime=null;
    voicePanel.hidden=true;
    el('voice-alternate').hidden=true;
    el('voice-repeat').hidden=true;
    el('voice-repeat').onclick=null;
    interrupt.onclick=null;
    caption.textContent=el('voice-heard').textContent='';
    showSources();
    mute.hidden = true;
    mute.setAttribute('aria-pressed','false');
    mute.textContent = 'Mute';
    clearTimeout(timeout);
    stream?.getTracks().forEach(track => track.stop()); stream=null;
    if(peer) { peer.onconnectionstatechange=null; peer.close(); peer=null; }
    el('voice-resume').hidden=true;
    el('voice-resume').onclick=null;
    el('voice-audio').srcObject=null;
    el('voice-call').setAttribute('aria-pressed','false');
    updateVoiceButton();
    el('call-status').textContent='';
  }
  el('voice-call').onclick=run(()=>startVoice(false,voiceRoom && preferences.usingFreeTools?.()));
  el('voice-alternate').onclick=el('device-open').onclick=run(()=>{
    if(call)stopVoice();
    return startVoice(true,true);
  });
  async function startVoice(browserOnce,manual=false){
    if(document.hidden || el('workspace').hidden)return;
    stopLiveSample?.();
    micCheck.stop();
    if(call) { stopVoice(); el('call-status').textContent='Microphone stopped.'; return; }
    if(dictation.active()){el('call-status').textContent='Finish dictation before starting voice chat.';return;}
    dictation.cancel();
    playback++;
    silence();
    window.speechSynthesis?.cancel();
    switchBrowser.hidden=true;
    if(window.isSecureContext===false){
      el('call-status').textContent='Open Dave on HTTPS or localhost to use voice.';
      return;
    }
    const browser=manual || browserOnce || preferences.get().toolsOnly || useBrowser || route.value==='browser';
    const canCall=!!(globalThis.navigator?.mediaDevices?.getUserMedia && window.RTCPeerConnection);
    // Check before awaiting the account refresh so a keyboard can open in the original tap.
    if(!browser && !canCall && (liveConfigured || dictation.appleMobile)){
      return voiceOptionsForDevice('Live calls are unavailable here.',true);
    }
    const attempt = call = new AbortController();
    phase('Connecting');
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
      if(browser) return browserVoice(signal,manual);
      const status=await api('/integrations/status','GET',undefined,signal);
      if(signal.aborted) return;
      freeAccount=status.free_account===true;
      aiReady=!!status.available.ai;
      configureLookup();
      if(!status.available.voice || !status.email_verified) return browserVoice(signal);

      if(!canCall)return voiceOptionsForDevice('Live calls are unavailable here.',true);
      const input=await navigator.mediaDevices.getUserMedia({audio:true});
      if(signal.aborted) { input.getTracks().forEach(track=>track.stop()); return; }
      stream=input;
      mute.hidden=false;
      peer=new RTCPeerConnection();
      const audio=el('voice-audio'), resume=el('voice-resume');
      async function playCall(){
        if(signal.aborted)return;
        try{
          await audio.play();
          if(!signal.aborted)resume.hidden=true;
        }catch{
          if(!signal.aborted)resume.hidden=false;
        }
      }
      resume.onclick=playCall;
      peer.ontrack=event=>{
        if(signal.aborted) return;
        audio.volume=preferences.get().volume/100;
        audio.srcObject=event.streams?.[0] || new MediaStream([event.track]);
        void playCall();
      };
      stream.getTracks().forEach(track=>peer.addTrack(track,stream));
      const channel=peer.createDataChannel('oai-events');
      let responding=false, playing=false, thinking=false, reviewing=false, reconnecting=false, hearing=false;
      const seenCalls=new Set(), abandoned=new Set();
      let responseId;
      function renderCall(){
        if(signal.aborted)return;
        const muted=mute.getAttribute('aria-pressed')==='true';
        if(reconnecting)return phase('Reconnecting');
        if(reviewing)return phase('Awaiting approval');
        if(hearing && !muted)return phase('Hearing you');
        if(playing)return phase('Speaking',true);
        if(thinking || responding)return phase('Thinking',responding);
        phase(muted?'Muted':'Listening');
      }
      refreshRealtime=renderCall;
      function pauseForReview(value){
        reviewing=value;
        for(const track of input.getTracks())track.enabled=!signal.aborted && !value && !reconnecting && mute.getAttribute('aria-pressed')!=='true';
        renderCall();
      }
      function discardReview(){
        if(!reviewing)return;
        pendingAction=pendingCancel=null;
        el('action-review').close();
        pauseForReview(false);
      }
      function interrupted(){
        if(responseId)abandoned.add(responseId);
        responding=playing=thinking=false;
        caption.textContent='';
        renderCall();
      }
      interrupt.onclick=()=>{
        if(signal.aborted || reviewing || channel.readyState!=='open')return;
        if(responding)channel.send(JSON.stringify({type:'response.cancel'}));
        if(playing)channel.send(JSON.stringify({type:'output_audio_buffer.clear'}));
        interrupted();
      };
      channel.onmessage=event=>{
        if(signal.aborted || reconnecting)return;
        let message;
        try{message=JSON.parse(event.data);}catch{return;}
        if(!message || typeof message.type!=='string')return;
        const id=message.response_id || message.response?.id;
        if(id && abandoned.has(id))return;
        if(message.type==='error' || (message.type==='response.done' && message.response?.status==='failed')){
          const limit=liveLimitMessage(message);
          if(limit){
            stopVoice();
            offerVoiceChoice(limit);
            if(!needsCredits(limit))el('voice-call').textContent='Retry call';
            return;
          }
        }
        switch(message.type){
          case 'input_audio_buffer.speech_started':
            if(playing || responding)interrupted();
            hearing=true;
            thinking=false;
            break;
          case 'input_audio_buffer.speech_stopped':hearing=false;thinking=true;break;
          case 'response.created':
            responseId=id;
            hearing=false;
            responding=true;
            caption.textContent='';
            break;
          case 'response.output_audio_transcript.delta':
            if(typeof message.delta==='string')caption.textContent=(caption.textContent+message.delta).slice(-4000);
            break;
          case 'output_audio_buffer.started':playing=true;break;
          case 'output_audio_buffer.cleared':
          case 'output_audio_buffer.stopped':playing=false;break;
          case 'response.done':
            if(id && responseId && id!==responseId)return;
            responding=thinking=false;
            if(message.response?.status==='failed')el('call-status').textContent='Dave couldn’t finish that response. Try again or type your question.';
            break;
          case 'error':
            responding=playing=thinking=false;
            el('call-status').textContent='There was a voice connection error. Try again or type your question.';
            break;
        }
        renderCall();
        if(message.type==='response.function_call_arguments.done') {
          if(typeof message.call_id!=='string' || !message.call_id || seenCalls.has(message.call_id))return;
          seenCalls.add(message.call_id);
          const paths={create_task:'/tasks',create_reminder:'/reminders',save_memory:'/memories',create_calendar_event:'/integrations/calendar'};
          const reply=output=>{
            if(signal.aborted || channel.readyState!=='open')return;
            channel.send(JSON.stringify({type:'conversation.item.create',item:{type:'function_call_output',call_id:message.call_id,output:JSON.stringify(output)}}));
            channel.send(JSON.stringify({type:'response.create'}));
          };
          if(!Object.hasOwn(paths,message.name)) { reply({error:'Unsupported action'}); return; }
          if(pendingAction){reply({cancelled:true});return;}
          let args;
          try {args=JSON.parse(message.arguments);} catch {reply({error:'Invalid action arguments'});return;}
          if(!args || Array.isArray(args) || typeof args!=='object'){reply({error:'Invalid action arguments'});return;}
          pauseForReview(true);
          review('Approve Dave’s action?', `${message.name.replaceAll('_',' ')}\n\n${JSON.stringify(args,null,2)}`,async()=>{
            pauseForReview(false);
            if(signal.aborted || reconnecting || channel.readyState!=='open')return;
            try {await api(paths[message.name],'POST',args);reply({success:true});if(!signal.aborted) document.dispatchEvent(new Event('refresh-tools'));}
            catch(error) {reply({error:error.message});throw error;}
          },()=>{pauseForReview(false);reply({cancelled:true});},
          {create_task:'Save task',create_reminder:'Save reminder',save_memory:'Save memory',create_calendar_event:'Create calendar event'}[message.name]);
        }
      };
      let reconnectTimer;
      signal.addEventListener('abort',()=>{
        clearTimeout(reconnectTimer);
        discardReview();
        channel.onmessage=channel.onclose=null;
      },{once:true});
      function lostConnection(){
        if(signal.aborted)return;
        stopVoice();
        el('call-status').textContent='Voice connection lost. Try calling again.';
      }
      channel.onclose=lostConnection;
      peer.onconnectionstatechange=()=>{
        clearTimeout(reconnectTimer);
        if(signal.aborted) return;
        if(peer.connectionState==='connected'){
          reconnecting=false;
          pauseForReview(reviewing);
          el('call-status').textContent='AI-generated voice · Speak to interrupt · 10-minute call limit.';
        }
        if(peer.connectionState==='disconnected'){
          reconnecting=true;
          discardReview();
          pauseForReview(false);
          el('call-status').textContent='Voice disconnected. Reconnecting…';
          reconnectTimer=setTimeout(lostConnection,10000);
        }
        if(['failed','closed'].includes(peer.connectionState)) lostConnection();
      };
      const offer=await peer.createOffer();
      if(signal.aborted) return;
      await peer.setLocalDescription(offer);
      if(signal.aborted) return;
      const result=await api('/voice/session','POST',{sdp:offer.sdp,...voiceOptions(),
        include_saved_memory:el('question').elements.memory.checked},signal);
      if(signal.aborted) return;
      await peer.setRemoteDescription({type:'answer',sdp:result.sdp});
      if(signal.aborted) return;
      el('voice-call').textContent='End voice call';
      el('voice-call').setAttribute('aria-pressed','true');
      timeout=setTimeout(stopVoice,10*60*1000);
    } catch(error) {
      if(signal.aborted)return;
      if(!peer && error.name==='NotSupportedError')return voiceOptionsForDevice('Live calls are unavailable here.',true);
      if(!peer && dictation.appleMobile && ['NotAllowedError','SecurityError','NotReadableError','NotFoundError'].includes(error.name)){
        return voiceOptionsForDevice('Check microphone access for Dave.');
      }
      stopVoice();
      offerVoiceChoice(error.message,[429,502,503,504].includes(error.status));
      if(!needsCredits(error.message))el('voice-call').textContent=error.name==='NotAllowedError'?'Retry microphone':'Retry call';
    }
  }
  function alarmLabel(){
    const armed=audioContext?.state==='running';
    el('settings-alarm').textContent=armed?'Disable sound':'Enable sound';
    el('settings-alarm').setAttribute('aria-pressed',String(armed));
    el('enable-alarms').textContent=(armed?'Disable':'Enable')+' browser alarm sound';
  }
  el('settings-alarm').onclick=el('enable-alarms').onclick=run(async()=>{
    const output=el('settings').open?el('settings-status'):el('notice');
    try{
      if(audioContext?.state==='running'){
        await audioContext.close();
        audioContext=null;
        output.textContent='Alarm sound disabled.';
      }else{
        audioContext ||= new AudioContext();
        await audioContext.resume();
        output.textContent='Alarm sound enabled while this page remains open.';
      }
    }catch{output.textContent='This browser could not change alarm sound.';}
    alarmLabel();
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
    statusVersion++;
    dictation.cancel();
    switchBrowser.hidden=true;
    notificationValues=null;
    leaveVoiceSettings();
    window.speechSynthesis?.cancel();
    tone='aman';
    route.value='realtime';
    el('voice-route-row').hidden=el('live-sample-row').hidden=true;
    el('live-recovery').hidden=true;
    liveInfo.textContent=el('preview-info').textContent='';
    for(const id of ['security-email','security-phone','app-google','app-mobile','app-line','app-model'])el(id).textContent='';
    el('mic-result').textContent='Six-second input check. No audio is saved or sent.';
    textConfigured=liveConfigured=freeAccount=false;
    providers=[];
    useBrowser=false; aiReady=false; style='male'; stopVoice(); alarmed.clear(); pendingAction=null; pendingCancel=null;
    el('action-content').textContent='';
    configureLookup();
    el('action-review').close();
    inboxVersion++;
    for(const item of document.querySelectorAll('.connections details')) item.open=false;
    for(const id of ['reception-inbox','line-status','phone-status','inbox','calendar-events','campaign-list','delivery-list','connection-status']) el(id).replaceChildren();
    if(audioContext) {void audioContext.close();audioContext=null;}
    alarmLabel();
  }
  window.addEventListener('pagehide',()=>{dictation.cancel();leaveVoiceSettings();stopVoice();});
  document.addEventListener?.('visibilitychange',()=>{
    if(document.hidden){dictation.cancel();leaveVoiceSettings();}
    if(document.hidden && call) {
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
  return {load,stop,alarm,loadVoice,applyMode,leaveVoiceSettings,review,stopDictation:dictation.cancel,providers:()=>providers,armed:()=>audioContext?.state==="running",
    refreshDelivery(){stopPreview();setVoice();},
    resetNotifications(){if(notificationValues)applyNotificationForm(notificationValues);}
  };
}
