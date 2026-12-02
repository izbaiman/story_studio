// The browser cache can refuse very large entries, so model files over 100 MB are kept in private file storage (OPFS) instead.
const BIG = 100e6;
const keyOf = r => (typeof r === 'string' ? r : r.url);
const fileName = async url => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url)))].map(b => b.toString(16).padStart(2, '0')).join('');
const folder = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('models', { create: true });

const nativeMatch = Cache.prototype.match, nativePut = Cache.prototype.put;
Cache.prototype.match = async function (req, opts) {
  const hit = await nativeMatch.call(this, req, opts);
  if (hit) return hit;
  try {
    const f = await (await (await folder()).getFileHandle(await fileName(keyOf(req)))).getFile();
    if (f.size) return new Response(f, { headers: { 'content-length': String(f.size), 'content-type': 'application/octet-stream' } });
  } catch { /* not stored yet */ }
  return undefined;
};
Cache.prototype.put = async function (req, res) {
  if (!(Number(res.headers.get('content-length')) > BIG)) return nativePut.call(this, req, res);
  // createWritable only replaces the file once everything has arrived, so a cancelled download leaves nothing behind.
  const w = await (await (await folder()).getFileHandle(await fileName(keyOf(req)), { create: true })).createWritable();
  await res.body.pipeTo(w);
};
