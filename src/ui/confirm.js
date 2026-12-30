// Asks before the current island is thrown away. Resolves true to go ahead.
import { TICKS_PER_SECOND } from '../constants.js';

const WORTH_KEEPING = 30 * TICKS_PER_SECOND; // a younger island is replaced without asking
let dialog = null;

export function confirmReplace(app, action) {
  if ((app.latest?.tick ?? 0) < WORTH_KEEPING) return Promise.resolve(true);
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.className = 'help-dialog confirm-dialog';
    dialog.setAttribute('aria-labelledby', 'confirm-title');
    dialog.innerHTML = `<h2 id="confirm-title">Replace this island?</h2>
      <p>Everything since your last save will be lost.</p>
      <form method="dialog"><button value="no" autofocus>Keep this island</button><button value="yes" class="primary"></button></form>`;
    document.body.append(dialog);
  }
  if (dialog.open) return Promise.resolve(false);
  dialog.querySelector('.primary').textContent = action;
  dialog.returnValue = 'no'; // Escape leaves this unchanged
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true });
  });
}
