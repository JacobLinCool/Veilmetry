import { replaceState } from '$app/navigation';
import { page } from '$app/state';

type InstallOutcome = 'accepted' | 'dismissed' | 'unavailable';
type InstallPromptEvent = Event & {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: Exclude<InstallOutcome, 'unavailable'> }>;
};

export interface InstallStatus {
  installed: boolean;
  canPrompt: boolean;
  platform: 'ios' | 'other';
}

export function watchInstallation(onChange: (status: InstallStatus) => void) {
  const standalone = window.matchMedia('(display-mode: standalone)');
  const mobileApple = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  let installed = standalone.matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  let deferred: InstallPromptEvent | undefined;

  const publish = () => onChange({
    installed,
    canPrompt: !installed && Boolean(deferred),
    platform: mobileApple ? 'ios' : 'other',
  });
  const beforeInstall = (event: Event) => {
    if (!('prompt' in event) || typeof event.prompt !== 'function') return;
    event.preventDefault();
    deferred = event as InstallPromptEvent;
    publish();
  };
  const afterInstall = () => {
    installed = true;
    deferred = undefined;
    publish();
  };
  const displayChanged = (event: MediaQueryListEvent) => {
    if (event.matches) afterInstall();
  };
  window.addEventListener('beforeinstallprompt', beforeInstall);
  window.addEventListener('appinstalled', afterInstall);
  standalone.addEventListener('change', displayChanged);
  publish();

  return {
    async prompt(): Promise<InstallOutcome> {
      const event = deferred;
      if (!event || installed) return 'unavailable';
      deferred = undefined;
      try {
        await event.prompt();
        const response = await event.userChoice;
        return response.outcome;
      } finally {
        publish();
      }
    },
    dispose(): void {
      window.removeEventListener('beforeinstallprompt', beforeInstall);
      window.removeEventListener('appinstalled', afterInstall);
      standalone.removeEventListener('change', displayChanged);
    },
  };
}

export function getShareArrival(): { status: 'received'; token: string } | { status: 'error' } | undefined {
  const url = new URL(window.location.href);
  const status = url.searchParams.get('share');
  if (status === 'error') return { status };
  if (status !== 'received') return;
  const match = /^#share=([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i.exec(url.hash);
  return match?.[1] ? { status, token: match[1] } : { status: 'error' };
}

export function clearShareArrival(): void {
  const url = new URL(window.location.href);
  url.searchParams.delete('share');
  if (url.hash.startsWith('#share=')) url.hash = '';
  replaceState(url, page.state);
}
