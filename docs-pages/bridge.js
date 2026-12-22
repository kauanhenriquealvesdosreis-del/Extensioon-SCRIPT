const KEY = 'vessie.local.bridge.url';
const out = document.getElementById('out');
const input = document.getElementById('localUrl');

function log(msg, obj) {
  const text = typeof msg === 'string' ? msg : JSON.stringify(msg, null, 2);
  out.textContent = obj === undefined ? text : `${text}\n${JSON.stringify(obj, null, 2)}`;
}

function getLocalUrl() {
  return localStorage.getItem(KEY) || input.value.trim() || 'http://localhost:8787';
}

function setLocalUrl(v) {
  localStorage.setItem(KEY, v);
  input.value = v;
}

input.value = getLocalUrl();

document.getElementById('save').addEventListener('click', () => {
  setLocalUrl(input.value.trim());
  log('URL local salva.', { localUrl: getLocalUrl(), pagesOrigin: location.origin });
});

document.getElementById('ping').addEventListener('click', async () => {
  const base = getLocalUrl().replace(/\/$/, '');
  const url = `${base}/health`;
  log('Testando endpoint local...', { url, note: 'GitHub Pages é estático; backend deve rodar localmente.' });
  try {
    const r = await fetch(url, { method: 'GET' });
    const body = await r.text();
    log(`Resposta local: HTTP ${r.status}`, { ok: r.ok, body: body.slice(0, 2000) });
  } catch (err) {
    log('Falha ao contatar servidor local. Isso é esperado se a API local não estiver ativa.', { error: String(err), hint: 'Inicie o serviço/servidor local na máquina e mantenha a URL em localhost/LAN.' });
  }
});
