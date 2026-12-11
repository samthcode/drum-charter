// Some privacy settings expose the API but throw on access.
function getServiceWorkers() {
  try {
    return process.env.NODE_ENV === 'production' && typeof window !== 'undefined'
      ? navigator.serviceWorker
      : undefined;
  } catch {
    return undefined;
  }
}

export const serviceWorkers = getServiceWorkers();

// Shared by client startup and Settings. Registration can resolve before the
// install event finishes, so wait for activation or a failed installation.
async function prepareOffline() {
  if (!serviceWorkers) return null;
  if (document.readyState !== 'complete') {
    await new Promise<void>((resolve) =>
      window.addEventListener('load', () => resolve(), { once: true }),
    );
  }
  const registration = await serviceWorkers.register('/sw.js');
  const worker = registration.active ?? registration.waiting ?? registration.installing;
  if (!worker) return null;
  return new Promise<ServiceWorker | null>((resolve) => {
    function check() {
      if (worker?.state === 'activated' || worker?.state === 'redundant') {
        worker.removeEventListener('statechange', check);
        resolve(worker.state === 'activated' ? worker : null);
      }
    }
    worker.addEventListener('statechange', check);
    check();
  });
}

let registration: Promise<ServiceWorker | null> | undefined;

function register() {
  registration ??= prepareOffline()
    .catch(() => null)
    .finally(() => {
      registration = undefined;
    });
  return registration;
}

if (serviceWorkers) void register();

async function registeredWorker() {
  if (!serviceWorkers) return null;
  // A tab can retain its controller after unregistration. Only a live
  // registration can handle the next launch.
  const current = await serviceWorkers.getRegistration('/');
  if (current?.active?.state === 'activated') return current.active;
  await register();
  return (await serviceWorkers.getRegistration('/'))?.active;
}

export function checkOffline() {
  return new Promise<boolean>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    function finish(ready: boolean) {
      clearTimeout(timeout);
      port1.close();
      done = true;
      resolve(ready);
    }
    let done = false;
    const timeout = setTimeout(() => finish(false), 15000);
    port1.onmessage = (event) => finish(event.data === true);
    registeredWorker()
      .then((worker) => {
        if (done) return;
        if (!worker) return finish(false);
        worker.postMessage('check-offline', [port2]);
      })
      .catch(() => finish(false));
  });
}
