/** Talks to the small program on the visitor's own computer that makes pictures and clips. See studio_bridge.py. */
export const BRIDGE = 'http://127.0.0.1:8190';
const headers = { 'content-type': 'application/json', 'x-studio': '1' };

const local = () => ['localhost', '127.0.0.1'].includes(location.hostname);
export type Status = { ok: boolean; ready: boolean; message: string };
export async function status(): Promise<Status> {
  try {
    const r = await fetch(`${BRIDGE}/status`, { headers, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return { ok: false, ready: false, message: 'The picture maker is running but does not accept this site.' };
    const d = await r.json() as { ready: boolean; message: string };
    return { ok: true, ...d };
  } catch {
    // Chrome and Edge ask before a website may reach this computer.
    let state = '';
    for (const name of ['loopback-network', 'local-network-access']) { try { if ((await navigator.permissions.query({ name: name as PermissionName })).state === 'denied') state = 'denied'; } catch { /* this browser does not know it */ } }
    return { ok: false, ready: false, message: state === 'denied' && !local()
      ? 'This browser is blocking the site from reaching your computer. Click the icon left of the address, allow local network access, and try again. If there is no such setting, open the site in Chrome or Edge.'
      : 'The picture maker is not running. Open Start Picture Maker.bat, leave its window open, and try again.' };
  }
}

/** True where asking for the picture maker cannot open a browser question. */
export async function granted(): Promise<boolean> {
  if (local()) return true;
  for (const name of ['loopback-network', 'local-network-access']) { try { if ((await navigator.permissions.query({ name: name as PermissionName })).state === 'granted') return true; } catch { /* this browser does not know it */ } }
  return false;
}

/** Waits while the picture maker starts. Gives up if it is not there, says it failed, or takes over four minutes. */
export async function waitReady(signal: AbortSignal, onWait: (s: Status) => void): Promise<Status> {
  const until = Date.now() + 240e3;
  for (;;) {
    const s = await status();
    if (s.ready || !s.ok || signal.aborted || /could not start|stopped/.test(s.message) || Date.now() > until) return s;
    onWait(s);
    await new Promise(r => setTimeout(r, 3000));
  }
}

async function make(path: string, body: object, signal: AbortSignal): Promise<Blob> {
  let r: Response;
  try { r = await fetch(`${BRIDGE}/${path}`, { method: 'POST', headers, body: JSON.stringify(body), signal }); }
  catch (e) { if (signal.aborted) throw e; throw new Error('The picture maker on your computer stopped answering. Start it again, then continue.'); }
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? 'The picture could not be made.');
  return r.blob();
}
export const makeImage = (prompt: string, photo: boolean, portrait: boolean, seed: number, signal: AbortSignal) => make('image', { prompt, photo, portrait, seed }, signal);

export async function makeClip(image: Blob, prompt: string, photo: boolean, portrait: boolean, seed: number, signal: AbortSignal) {
  const img = await createImageBitmap(image), c = new OffscreenCanvas(portrait ? 720 : 1280, portrait ? 1280 : 720), s = Math.max(c.width / img.width, c.height / img.height);
  c.getContext('2d')!.drawImage(img, (c.width - img.width * s) / 2, (c.height - img.height * s) / 2, img.width * s, img.height * s);
  img.close();
  const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.95 })).arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return make('clip', { image: btoa(bin), prompt, photo, portrait, seed }, signal);
}
