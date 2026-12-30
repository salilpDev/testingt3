// Asks before the current island is thrown away. Resolves true to go ahead.
import { TICKS_PER_SECOND } from '../constants.js';

const WORTH_KEEPING = 30 * TICKS_PER_SECOND; // less unsaved time than this, with no edits, is replaced without asking
let dialog = null;

export function confirmReplace(app, action) {
  const age = (app.latest?.tick ?? 0) - (app.savedTick ?? 0);
  if (!app.edited && age < WORTH_KEEPING) return Promise.resolve(true);
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.className = 'help-dialog confirm-dialog';
    dialog.setAttribute('aria-labelledby', 'confirm-title');
    dialog.innerHTML = `<h2 id="confirm-title">Replace this island?</h2>
      <p></p>
      <form method="dialog"><button value="no" autofocus>Keep this island</button><button value="yes" class="primary"></button></form>`;
    document.body.append(dialog);
  }
  if (dialog.open) return Promise.resolve(false);
  dialog.querySelector('.primary').textContent = action;
  dialog.querySelector('p').textContent = app.savedTick === null
    ? 'It has not been saved, so it will be lost.' : 'Everything since your last save will be lost.';
  const { speed } = app.state;
  app.set({ speed: 0 }); // hold still while the question is open
  dialog.returnValue = 'no'; // Escape leaves this unchanged
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      const yes = dialog.returnValue === 'yes';
      app.set({ speed });
      // Focus would return to the button that asked, where Space would discard the new island too.
      if (yes) document.getElementById('map')?.focus({ preventScroll: true });
      resolve(yes);
    }, { once: true });
  });
}
