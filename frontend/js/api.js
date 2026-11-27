const API_BASE = window.FATAFAT_API_BASE || '';
let token = localStorage.getItem('kf_token') || null;
let currentUser = null;

export function setToken(t){ token = t; if(t) localStorage.setItem('kf_token',t); else localStorage.removeItem('kf_token'); }
export function getToken(){ return token; }
export async function api(path, opts={}){
  const headers = { 'Content-Type': 'application/json', ...(opts.headers||{}) };
  if (token) headers['Authorization'] = 'Bearer ' + token;
  const res = await fetch(API_BASE + path, { ...opts, headers });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch(e){ data = { raw:text }; }
  if (!res.ok) throw new Error((data && data.error) || res.statusText);
  return data;
}
export function setUser(u){ currentUser = u; }
export function getUser(){ return currentUser; }
export function clearAuth(){ token = null; currentUser = null; localStorage.removeItem('kf_token'); }