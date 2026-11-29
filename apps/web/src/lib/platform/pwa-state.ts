export function watchWaitingUpdate(onWaiting: (waiting: boolean) => void): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.ready.then((registration) => {
      if (signal.aborted) return;
      const report = () => onWaiting(Boolean(registration.waiting));
      const track = () => registration.installing?.addEventListener('statechange', report, { signal });
      registration.addEventListener('updatefound', track, { signal });
      navigator.serviceWorker.addEventListener('controllerchange', report, { signal });
      track();
      report();
    }).catch(() => undefined);
  }
  return () => controller.abort();
}
