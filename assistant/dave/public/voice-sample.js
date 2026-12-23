export function needsCredits(message) {
  return /credits are exhausted|billing is inactive|quota (?:is unavailable|reached)|spending limit|usage limit/i.test(message || "");
}

// Only return known messages, never a raw provider error.
export function liveLimitMessage(message) {
  const error = message?.error || message?.response?.status_details?.error;
  const code = error?.code;
  if (code === 'credit_balance_exhausted') return 'OpenAI API credits are exhausted. Check the organization’s billing balance.';
  if (code === 'billing_not_active') return 'OpenAI API billing is inactive.';
  if (['rate_limit_exceeded','slow_down'].includes(code)) return 'OpenAI rate limit reached. Wait before trying again.';
  if (['api_key_spend_limit_exceeded','project_spend_limit_exceeded','organization_spend_limit_exceeded'].includes(code))
    return 'OpenAI API spending limit reached. Check the key, project and organization limits.';
  if (code === 'organization_usage_limit_exceeded') return 'OpenAI organization usage limit reached.';
  if (code === 'insufficient_quota' || error?.type === 'insufficient_quota')
    return 'OpenAI quota reached. Check API credits and spending limits.';
  return '';
}

// One short greeting through the call endpoint. This peer can only receive audio.
// No local track, conversation history, microphone request or tool handler.
export function startVoiceSample({api, audio, options, name, onStatus, onEnd}) {
  const request = new AbortController();
  const {signal} = request;
  let peer, channel, streamed = false, playing = false, drained = false;
  let tail;
  const timeout = setTimeout(() => finish('Live preview timed out. Try again.'), 35000);
  function finish(message = 'Preview stopped.') {
    if (signal.aborted) return;
    request.abort();
    clearTimeout(timeout);
    clearTimeout(tail);
    if (channel) {
      channel.onopen = channel.onmessage = channel.onclose = channel.onerror = null;
      channel.close();
    }
    if (peer) {
      peer.ontrack = peer.onconnectionstatechange = null;
      peer.close();
    }
    audio.srcObject = null;
    onEnd(message);
  }
  function failed() {
    if (!drained) finish('Could not play the live preview. Check the connection and try again.');
  }
  function receive(event) {
    if (signal.aborted) return;
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    switch (message?.type) {
      case 'error':
      case 'response.done': {
        if (message.type === 'response.done' && message.response?.status === 'completed') break;
        finish(liveLimitMessage(message) || 'OpenAI could not generate the preview. Check Realtime access.');
        break;
      }
      case 'output_audio_buffer.started':
        streamed = true;
        onStatus('Playing the live AI voice…');
        break;
      case 'output_audio_buffer.stopped':
        if (drained) break;
        drained = true;
        // Allow any audio still in the browser’s playout buffer to finish.
        tail = setTimeout(() => finish(playing && streamed
          ? 'Live voice preview finished.'
          : 'No audio played. Check site sound permissions.'), 400);
        break;
    }
  }
  async function open() {
    peer = new RTCPeerConnection();
    peer.addTransceiver('audio', {direction:'recvonly'});
    peer.ontrack = event => {
      if (signal.aborted) return;
      audio.srcObject = event.streams[0] || new MediaStream([event.track]);
      audio.play().then(() => { playing = true; }).catch(() =>
        finish('Allow sound on this site to hear the preview.'));
    };
    peer.onconnectionstatechange = () => {
      if (['failed','closed'].includes(peer.connectionState)) failed();
    };
    channel = peer.createDataChannel('oai-events');
    channel.onclose = channel.onerror = failed;
    channel.onmessage = receive;
    channel.onopen = () => {
      if (signal.aborted) return;
      const text = 'Please say exactly this greeting, then stop. “Hi, I’m ' + name + '. Take your time. How can I help today?”';
      const response = {
        output_modalities:['audio'], tool_choice:'none', tools:[], max_output_tokens:160,
        input:[{type:'message', role:'user', content:[{type:'input_text',text}]}],
      };
      try { channel.send(JSON.stringify({type:'response.create',response})); }
      catch { failed(); }
    };
    const offer = await peer.createOffer();
    if (signal.aborted) return;
    await peer.setLocalDescription(offer);
    if (signal.aborted) return;
    const answer = await api('/voice/session', 'POST',
      {...options, sdp:offer.sdp, include_saved_memory:false}, signal);
    if (!signal.aborted) await peer.setRemoteDescription({type:'answer', sdp:answer.sdp});
  }
  onStatus('Connecting to OpenAI…');
  open().catch(error => {
    if (signal.aborted) return;
    if (error?.status) finish(error.message);
    else failed();
  });
  return () => finish();
}
