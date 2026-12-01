const SALT = 'fotoritocco-by-margot::v1::';
const EXPECTED_HASHES = new Set([
  'f0ba8cec0dfc15bf36ac5e52ed8d80ce697ad8d6d5ff332b3ad9c375bb80a305',
  '6da54e3adf0593125d610904ddefb4da043fb71efffd82ac1ca3288b8c1fffe9',
]);
const STORAGE_KEY = 'fotoritocco_margot_auth_v1';

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function isAlreadyUnlocked() {
  try {
    return (
      EXPECTED_HASHES.has(localStorage.getItem(STORAGE_KEY)) ||
      EXPECTED_HASHES.has(sessionStorage.getItem(STORAGE_KEY))
    );
  } catch {
    return false;
  }
}

export function lockSession() {
  try {
    localStorage.removeItem(STORAGE_KEY);
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function initAuthGate(onUnlock) {
  const gateEl = document.getElementById('auth-gate');
  const appEl = document.getElementById('app-shell');
  const form = document.getElementById('auth-form');
  const input = document.getElementById('auth-password');
  const toggleBtn = document.getElementById('auth-toggle-visibility');
  const rememberBox = document.getElementById('auth-remember');
  const errorEl = document.getElementById('auth-error');
  const lockBtn = document.getElementById('lock-btn');

  let unlocked = false;

  const revealApp = () => {
    gateEl.classList.add('hidden');
    appEl.classList.remove('hidden');
    if (!unlocked) {
      unlocked = true;
      onUnlock?.();
    }
  };

  const showGate = () => {
    appEl.classList.add('hidden');
    gateEl.classList.remove('hidden');
    input.value = '';
    errorEl.textContent = '';
    setTimeout(() => input.focus(), 50);
  };

  if (lockBtn) {
    lockBtn.addEventListener('click', () => {
      lockSession();
      showGate();
    });
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      toggleBtn.textContent = showing ? 'Mostra' : 'Nascondi';
      toggleBtn.setAttribute('aria-pressed', String(!showing));
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorEl.textContent = '';
    const candidate = input.value;
    if (!candidate) {
      errorEl.textContent = 'Inserisci la password.';
      input.focus();
      return;
    }

    try {
      const hash = await sha256Hex(SALT + candidate.trim());
      if (EXPECTED_HASHES.has(hash)) {
        try {
          if (rememberBox.checked) {
            localStorage.setItem(STORAGE_KEY, hash);
            sessionStorage.removeItem(STORAGE_KEY);
          } else {
            sessionStorage.setItem(STORAGE_KEY, hash);
            localStorage.removeItem(STORAGE_KEY);
          }
        } catch {
          // ignore
        }
        revealApp();
      } else {
        errorEl.textContent = 'Password non corretta. Riprova.';
        form.classList.remove('shake');
        void form.offsetWidth;
        form.classList.add('shake');
        input.select();
      }
    } catch {
      errorEl.textContent = 'Verifica non disponibile in questo contesto.';
    }
  });

  if (isAlreadyUnlocked()) {
    revealApp();
  } else {
    showGate();
  }
}
