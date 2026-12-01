// The app can talk to more than one backend. Whichever answers /api/health
// first is used, so the same APK works on the local Wi-Fi server and on the
// deployed one.
const API_BASES = (() => {
  const raw = window.FATAFAT_API_BASE;
  const list = Array.isArray(raw) ? raw : (raw ? [raw] : ['']);
  return list.filter(b => b !== undefined && b !== null);
})();
let basePromise = null;
function probeBase(base, ms = 8000){
  return new Promise(resolve => {
    let settled = false;
    const done = ok => { if (!settled) { settled = true; resolve(ok); } };
    const ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const timer = setTimeout(() => { try { if (ctrl) ctrl.abort(); } catch(e){} done(false); }, ms);
    fetch(base + '/api/health', { cache:'no-store', signal: ctrl ? ctrl.signal : undefined })
      .then(r => { clearTimeout(timer); done(!!r.ok); })
      .catch(() => { clearTimeout(timer); done(false); });
  });
}
function resolveBase(){
  if (!basePromise) {
    basePromise = (async () => {
      for (const b of API_BASES) { if (await probeBase(b)) return b; }
      return API_BASES[API_BASES.length - 1] || '';
    })();
  }
  return basePromise;
}
let token = localStorage.getItem('kf_token') || null;
let currentUser = null;

export function setToken(t){ token = t; if(t) localStorage.setItem('kf_token',t); else localStorage.removeItem('kf_token'); }
export function getToken(){ return token; }
export async function api(path, opts={}){
  const base = await resolveBase();
  const headers = { 'Content-Type': 'application/json', ...(opts.headers||{}) };
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch(base + path, { ...opts, headers });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch(e){ data = { raw:text }; }
  if (!res.ok) throw new Error((data && data.error) || res.statusText);
  return data;
}
export function setUser(u){ currentUser = u; }
export function getUser(){ return currentUser; }
export function clearAuth(){ token = null; currentUser = null; localStorage.removeItem('kf_token'); }