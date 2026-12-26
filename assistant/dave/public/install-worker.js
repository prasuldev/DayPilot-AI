// Online-only. Never store private pages, credentials, or API responses.
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.mode !== 'navigate' || request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin + url.pathname !== self.registration.scope) return;
  event.respondWith(fetch(request,{cache:'no-store'}).catch(() => new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Dave is offline</title><body><h1>Dave is offline</h1><p>Reconnect to open your workspace.</p><a href="./">Try again</a></body></html>',
    {status:503,headers:{'Cache-Control':'no-store','Content-Type':'text/html; charset=utf-8'}}
  )));
});
