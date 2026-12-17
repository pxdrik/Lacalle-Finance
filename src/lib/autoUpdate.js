// O app instalado não atualizava (17/12/2026): o registerSW.js do plugin só registra o
// service worker. Aqui, como no Life: ao voltar para o app, procura versão nova; quando
// ela assume, recarrega, esperando não haver salvamento pendente, formulário aberto ou
// campo sendo digitado.
let busy = () => false;

/** O app informa o que ainda não pode ser interrompido (salvamento pendente). */
export function holdUpdateWhile(fn) {
  busy = fn;
  return () => { busy = () => false; };
}

export function startAutoUpdate({ sw = globalThis.navigator?.serviceWorker, doc = globalThis.document, reload = () => globalThis.location.reload(), retryMs = 3000 } = {}) {
  if (!sw) return;
  let controlled = !!sw.controller; // a primeira instalação não recarrega
  let pending = false;
  let timer;
  const apply = () => {
    clearTimeout(timer);
    if (!pending) return;
    const field = doc.activeElement;
    const typing = field?.matches?.("input, textarea") && field.value;
    if (busy() || typing || doc.querySelector('dialog[open], [role="dialog"]')) {
      timer = setTimeout(apply, retryMs);
      return;
    }
    pending = false;
    reload();
  };
  sw.addEventListener("controllerchange", () => {
    if (controlled) { pending = true; apply(); }
    controlled = true;
  });
  doc.addEventListener("visibilitychange", () => {
    if (doc.visibilityState !== "visible") return;
    sw.getRegistration().then((r) => r?.update()).catch(() => {});
    apply();
  });
}
