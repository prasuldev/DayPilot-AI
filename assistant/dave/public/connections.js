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
  async function load() {
    const s = await api('/integrations/status');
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
  const emailInput = emailForm.elements.namedItem('code');
  const feedback = document.createElement('small');
  feedback.setAttribute('role','status');
  feedback.textContent = 'Use the latest 8-digit code within 10 minutes. A new code replaces the previous one.';
  feedback.hidden = true;
  emailForm.before(feedback);
  const sendCode = el('email-code');
  sendCode.onclick = run(async () => {
    sendCode.disabled = true;
    try {
      await api('/verify/email/start','POST');
      emailForm.reset();
      feedback.textContent = 'Code sent. Check Gmail Updates or Spam. Only the newest code works for 10 minutes.';
      emailInput.focus();
    } finally { sendCode.disabled = false; }
  });
  submit('email-verify', async data => {
    const code = String(data.get('code') ?? '').replace(/[\s\u200b-\u200f\ufeff-]/g,'');
    if (!/^[0-9]{8}$/.test(code)) {
      feedback.textContent = 'Enter all 8 digits from the newest email, including any leading zeros.';
      emailInput.focus();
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
  let call;
  const mute = el('voice-mute');
  mute.onclick = () => {
    const muted = mute.getAttribute('aria-pressed') !== 'true';
    stream?.getAudioTracks().forEach(track => { track.enabled = !muted; });
    mute.setAttribute('aria-pressed', String(muted));
    mute.textContent = muted ? 'Unmute' : 'Mute';
  };
  function stopVoice() {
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
    el('voice-call').textContent='Talk to Dave';
    el('call-status').textContent='';
  }
  el('voice-call').onclick=run(async()=>{
    if(call) { stopVoice(); return; }
    const attempt = call = new AbortController();
    const {signal} = attempt;
    el('voice-call').textContent='Cancel call';
    el('call-status').textContent='Connecting voice…';
    try {
    const status=await api('/integrations/status','GET',undefined,signal);
    if(signal.aborted) return;
    if(!status.available.voice) throw new Error('Voice calls are unavailable until the AI provider is connected.');
    if(!status.email_verified) throw new Error('Verify your email under Reminders to start a voice call.');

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
      peer.onconnectionstatechange=()=>{
        if(signal.aborted) return;
        if(peer.connectionState==='connected') el('call-status').textContent='Connected — speak naturally. Dave’s voice is AI-generated. Up to 500 output tokens per reply. This call ends after 10 minutes.';
        if(['failed','closed','disconnected'].includes(peer.connectionState)) stopVoice();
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
    } catch(error) {if(signal.aborted) return; stopVoice();throw error;}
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
    stopVoice(); alarmed.clear(); pendingAction=null; pendingCancel=null;
    el('action-review').close();
    inboxVersion++;
    for(const item of document.querySelectorAll('.connections details')) item.open=false;
    for(const id of ['reception-inbox','line-status','phone-status','inbox','calendar-events','campaign-list','delivery-list','connection-status']) el(id).replaceChildren();
    if(audioContext) {void audioContext.close();audioContext=null;}
  }
  window.addEventListener('pagehide',stopVoice);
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
