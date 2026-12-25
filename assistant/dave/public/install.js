const display = matchMedia('(display-mode: standalone)');
const buttons = [...document.querySelectorAll('[data-install]')];
const help = document.getElementById('install-help');
let pending;
function refresh(installed = false) {
  const hide = installed || display.matches || navigator.standalone === true;
  for (const b of buttons) (b.closest('[data-install-row]') || b).hidden = hide;
}
refresh();
display.addEventListener?.('change', () => refresh());
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  pending = event;
});
window.addEventListener('appinstalled', () => {
  pending = null;
  help.close();
  refresh(true);
});
for (const button of buttons) {
  button.addEventListener('click', async () => {
    const prompt = pending;
    pending = null;
    if (prompt) {
      try {
        await prompt.prompt();
        await prompt.userChoice;
        return;
      } catch { /* This browser may require installation through its menu. */ }
    }
    if (!help.open) help.showModal();
  });
}
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./install-worker.js', {scope:'./', updateViaCache:'none'})
    .catch(() => { /* Online access still works in browsers without workers. */ });
}
