/**
 * Módulo: xcloud-pointerlock-fix
 * Mitigação conservadora para bug de "trava de mouse / pointer lock" no xCloud.
 *
 * Sintoma alvo (relatado): ao ativar captura/trava do mouse, a página pode travar,
 * perder controle do jogo e até crashar o navegador.
 *
 * Estratégia segura (sem mexer no player interno):
 * - rate-limit em requestPointerLock para evitar loop de re-lock
 * - bloqueio temporário após pointerlockerror
 * - kill-switch (Alt+Shift+L) para soltar o mouse e pausar recaptura
 * - API para diagnóstico/configuração
 */
(() => {
  if (window.__EXTENSIOON_XCLOUD_POINTERLOCK_FIX__ && window.__EXTENSIOON_XCLOUD_POINTERLOCK_FIX__.__installed) return;
  const CFG_KEY = 'xcloudPointerLockFix';
  const defaults = {
    enabled: true,
    safeMode: true,
    blockRapidRelockMs: 1500,
    maxAttemptsPer10s: 4,
    autoEscapeOnError: true,
    showToast: true,
    paused: false, // quando true, bloqueia novas capturas até reativar
  };

  const cfg = Object.assign({}, defaults, (ctx.storage && ctx.storage.get(CFG_KEY)) || {});
  const state = {
    installed: false,
    attempts: [], // timestamps
    errors: [],
    lastErrorAt: 0,
    lastAttemptAt: 0,
    blockedCount: 0,
    lastBlockReason: '',
    lastLockAt: 0,
    lastUnlockAt: 0,
    nativeRequest: null,
  };

  function saveCfg() { if (ctx.storage) ctx.storage.set(CFG_KEY, cfg); }

  function now() { return Date.now(); }

  function pruneAttempts() {
    const t = now() - 10000;
    state.attempts = state.attempts.filter((x) => x >= t);
  }

  function toast(msg) {
    if (!cfg.showToast) return;
    try {
      let el = document.getElementById('extensioon-xcloud-pl-toast');
      if (!el) {
        el = document.createElement('div');
        el.id = 'extensioon-xcloud-pl-toast';
        el.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:2147483647;background:#1a1a1a;color:#fff;border:1px solid #107c10;padding:8px 12px;border-radius:8px;font:12px/1.4 ui-monospace,Consolas,monospace;max-width:80vw;display:none;box-shadow:0 6px 20px rgba(0,0,0,.4)';
        document.documentElement.appendChild(el);
      }
      el.textContent = '[Extensioon-SCRIPT] ' + msg;
      el.style.display = 'block';
      clearTimeout(el.__t);
      el.__t = setTimeout(() => { el.style.display = 'none'; }, 2600);
    } catch {}
  }

  function recordError(reason, err) {
    const entry = {
      at: new Date().toISOString(),
      reason,
      message: err && err.message ? err.message : String(err || ''),
    };
    state.errors.push(entry);
    if (state.errors.length > 30) state.errors.splice(0, state.errors.length - 30);
    state.lastErrorAt = now();
    (ctx.state.logger?.warn || ctx.log || console.warn)('xcloud-pointerlock-fix:', reason, entry.message);
  }

  function releasePointerLock(reason) {
    try {
      if (document.pointerLockElement || document.mozPointerLockElement) {
        document.exitPointerLock();
        state.lastUnlockAt = now();
        if (reason) toast('Mouse liberado: ' + reason);
        return true;
      }
    } catch (e) {
      recordError('exitPointerLock-failed', e);
    }
    return false;
  }

  function shouldBlockRequest() {
    if (!cfg.enabled) return { block: false };
    if (cfg.paused) return { block: true, reason: 'captura pausada (Alt+Shift+L para alternar)' };
    if (!cfg.safeMode) return { block: false };

    pruneAttempts();
    const t = now();

    if (state.lastErrorAt && (t - state.lastErrorAt) < Number(cfg.blockRapidRelockMs || 1500)) {
      return { block: true, reason: 'aguardando após erro de pointer lock' };
    }
    if (state.attempts.length >= Number(cfg.maxAttemptsPer10s || 4)) {
      return { block: true, reason: 'muitas tentativas de pointer lock em 10s (possível loop)' };
    }
    return { block: false };
  }

  function installPatch() {
    if (state.installed) return;
    const proto = (window.Element && Element.prototype) || null;
    const native = proto && proto.requestPointerLock;
    if (typeof native !== 'function') {
      recordError('patch-unavailable', 'Element.prototype.requestPointerLock não encontrado');
      return;
    }

    state.nativeRequest = native;
    proto.requestPointerLock = function patchedRequestPointerLock(...args) {
      const gate = shouldBlockRequest();
      if (gate.block) {
        state.blockedCount += 1;
        state.lastBlockReason = gate.reason || 'bloqueado';
        toast('Bloqueado: ' + state.lastBlockReason);
        return Promise.reject(new DOMException(state.lastBlockReason, 'NotAllowedError'));
      }

      pruneAttempts();
      state.attempts.push(now());
      state.lastAttemptAt = now();

      try {
        const ret = native.apply(this, args);
        // Normaliza retorno para Promise quando possível
        if (ret && typeof ret.then === 'function') {
          return ret.catch((e) => {
            recordError('requestPointerLock-rejected', e);
            if (cfg.autoEscapeOnError) releasePointerLock('erro na captura');
            throw e;
          });
        }
        return ret;
      } catch (e) {
        recordError('requestPointerLock-thrown', e);
        if (cfg.autoEscapeOnError) releasePointerLock('erro na captura');
        throw e;
      }
    };

    document.addEventListener('pointerlockchange', () => {
      const locked = !!document.pointerLockElement;
      if (locked) state.lastLockAt = now();
      else state.lastUnlockAt = now();
    }, true);

    document.addEventListener('pointerlockerror', () => {
      recordError('pointerlockerror', 'Evento pointerlockerror disparado pelo navegador/página');
      if (cfg.autoEscapeOnError) {
        // evita loop imediato
        state.lastErrorAt = now();
        try { document.exitPointerLock(); } catch {}
      }
    }, true);

    state.installed = true;
    (ctx.state.logger?.info || ctx.log)('xcloud-pointerlock-fix: patch instalado.');
  }

  function onKeydown(e) {
    if (!e.altKey || !e.shiftKey) return;
    if (e.key !== 'L' && e.key !== 'l') return;
    e.preventDefault();
    cfg.paused = !cfg.paused;
    saveCfg();
    if (cfg.paused) {
      releasePointerLock('kill-switch');
      toast('Safe mode: captura de mouse PAUSADA (Alt+Shift+L reativa).');
    } else {
      toast('Safe mode: captura de mouse REATIVADA.');
    }
    renderStatusLine();
  }

  function getStatus() {
    pruneAttempts();
    return {
      enabled: !!cfg.enabled,
      safeMode: !!cfg.safeMode,
      paused: !!cfg.paused,
      installed: !!state.installed,
      locked: !!document.pointerLockElement,
      attemptsLast10s: state.attempts.length,
      blockedCount: state.blockedCount,
      lastBlockReason: state.lastBlockReason,
      lastErrorAt: state.lastErrorAt ? new Date(state.lastErrorAt).toISOString() : null,
      lastAttemptAt: state.lastAttemptAt ? new Date(state.lastAttemptAt).toISOString() : null,
      config: { ...cfg },
    };
  }

  function setConfig(patch = {}) {
    Object.assign(cfg, patch || {});
    saveCfg();
    return getStatus();
  }

  function renderStatusLine() {
    // Atualiza menu principal se aberto (ele lê status ao abrir/atualizar)
    try { if (window.__EXTENSIOON_SCRIPT__ && typeof window.__EXTENSIOON_SCRIPT__ === 'object') {} } catch {}
  }

  function installUi() {
    // kill-switch global
    if (window.__EXTENSIOON_XCLOUD_PL_KEYS__) return;
    window.__EXTENSIOON_XCLOUD_PL_KEYS__ = true;
    window.addEventListener('keydown', onKeydown, true);
  }

  installPatch();
  installUi();

  const api = {
    __installed: true,
    name: 'xcloud-pointerlock-fix',
    getStatus,
    setConfig,
    release: (reason = 'manual') => releasePointerLock(reason),
    pause: () => setConfig({ paused: true }),
    resume: () => setConfig({ paused: false }),
  };

  ctx.register('xcloud-pointerlock-fix', api);
  window.__EXTENSIOON_XCLOUD_POINTERLOCK_FIX__ = api;
  (ctx.state.logger?.info || ctx.log)('xcloud-pointerlock-fix pronto (Alt+Shift+L pausa/solta mouse).');
})();
