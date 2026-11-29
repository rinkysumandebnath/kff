import http from 'http';
import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SqliteDB, SupabaseDB, USE_SUPABASE } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = process.env.PORT || 8100;
const DB_PATH = path.join(ROOT, 'database', 'data.db');
const SCHEMA_PATH = path.join(ROOT, 'database', 'schema.sql');
const FRONTEND_DIR = path.join(ROOT, 'frontend');

let db;
if (USE_SUPABASE) {
  db = new SupabaseDB(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  console.log('Using Supabase:', process.env.SUPABASE_URL);
} else {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const raw = new DatabaseSync(DB_PATH);
  raw.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  // migrations
  try { raw.exec('ALTER TABLE users ADD COLUMN created_by TEXT'); } catch (e) {}
  try { raw.exec('ALTER TABLE game_rounds ADD COLUMN status_manual INTEGER NOT NULL DEFAULT 0'); } catch (e) {}
  db = new SqliteDB(raw);
  console.log('Using SQLite:', DB_PATH);
}

const ADMIN_DEFAULT_USER = 'admin';
const ADMIN_DEFAULT_PASS = 'admin123';

// init
(async () => {
  await db.init();
  await db.seedAdmin();
  await db.ensureTodayRounds();
  await db.closeExpiredRounds();
  await db.cleanupOldPlays();
  // await db.cleanupOldResults(); // only run on schedule, not on startup
  // weekly cleanup of play history older than 7 days: every Sunday 23:50 IST
  function scheduleWeeklyCleanup() {
    const now = new Date();
    const istNow = new Date(now.getTime() + 5.5*60*60*1000);
    const day = istNow.getUTCDay(); // 0 = Sunday
    // days until next Sunday (0 if today is Sunday and time not passed yet)
    let daysUntil = (7 - day) % 7;
    const targetUtcMsForToday = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate(), 23, 50, 0, 0) - 5.5*60*60*1000;
    if (daysUntil === 0 && targetUtcMsForToday <= now.getTime()) {
      daysUntil = 7; // next Sunday
    }
    const nextTargetUtc = targetUtcMsForToday + daysUntil * 24 * 60 * 60 * 1000;
    const delay = Math.max(1000, nextTargetUtc - now.getTime());
    setTimeout(() => {
      db.cleanupOldPlays().catch(()=>{});
      scheduleWeeklyCleanup();
    }, delay);
  }
  scheduleWeeklyCleanup();

  // monthly cleanup of old results: last day of each month at 23:50 IST
  function scheduleMonthlyCleanup() {
    const now = new Date();
    const istNow = new Date(now.getTime() + 5.5*60*60*1000);
    // last day of current month
    const lastDay = new Date(Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth() + 1, 0)).getUTCDate();
    let targetUtc = Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), lastDay, 23, 50, 0, 0) - 5.5*60*60*1000;
    if (targetUtc <= now.getTime()) {
      // move to last day of next month
      const nextMonth = istNow.getUTCMonth() + 1;
      const nextYear = nextMonth > 11 ? istNow.getUTCFullYear() + 1 : istNow.getUTCFullYear();
      const nm = nextMonth > 11 ? 0 : nextMonth;
      const lastDayNext = new Date(Date.UTC(nextYear, nm + 1, 0)).getUTCDate();
      targetUtc = Date.UTC(nextYear, nm, lastDayNext, 23, 50, 0, 0) - 5.5*60*60*1000;
    }
    const delay = Math.max(1000, targetUtc - now.getTime());
    setTimeout(() => {
      db.cleanupOldResults().catch(()=>{});
      scheduleMonthlyCleanup();
    }, delay);
  }
  scheduleMonthlyCleanup();
})();

function hashPassword(password, salt) { return crypto.scryptSync(password, salt, 64).toString('hex'); }
function parseBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => data += c);
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type,Authorization', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS' });
  res.end(body);
}
function auth(req) {
  const h = req.headers['authorization'] || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  return token ? db.getUserByToken(token) : Promise.resolve(null);
}
// auth is async; wrapper
async function authAsync(req) {
  const h = req.headers['authorization'] || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return null;
  return await db.getUserByToken(token);
}

const MIME = { '.html':'text/html; charset=utf-8', '.css':'text/css', '.js':'application/javascript', '.json':'application/json', '.png':'image/png', '.svg':'image/svg+xml', '.ico':'image/x-icon', '.webmanifest':'application/manifest+json', '.csv':'text/csv' };

function serveStatic(req, res, pathname) {
  let filePath = path.join(FRONTEND_DIR, pathname === '/' ? 'index.html' : pathname);
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    // SPA fallback
    filePath = path.join(FRONTEND_DIR, 'index.html');
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Headers':'Content-Type,Authorization', 'Access-Control-Allow-Methods':'GET,POST,PATCH,DELETE,OPTIONS' }); res.end(); return; }

  const url = new URL(req.url, `http://${req.headers.host}`);
  const pathname = url.pathname;

  // health
  if (pathname === '/api/health') { send(res, 200, { ok: true, db: USE_SUPABASE ? 'supabase' : 'sqlite' }); return; }

  if (pathname.startsWith('/api/')) {
    try {
      // admin login
      if (pathname === '/api/admin/login' && req.method === 'POST') {
        const { username, password } = await parseBody(req);
        const admin = await db.adminLogin(username, password);
        if (!admin) return send(res, 401, { error: 'Invalid credentials' });
        const token = await db.createSession('admin', admin.id);
        return send(res, 200, { token, admin: { id: admin.id, username: admin.username, displayName: admin.displayName } });
      }
      // user login
      if (pathname === '/api/user/login' && req.method === 'POST') {
        const { userId, password } = await parseBody(req);
        const r = await db.userLogin(userId, password);
        if (!r) return send(res, 401, { error: 'Invalid credentials' });
        if (r.blocked) return send(res, 403, { error: 'Account blocked' });
        const token = await db.createSession('user', r.id);
        return send(res, 200, { token, user: { id: r.id, displayName: r.displayName, balance: r.balance } });
      }
      // logout
      if (pathname === '/api/logout' && req.method === 'POST') {
        const h = req.headers['authorization'] || '';
        const token = h.startsWith('Bearer ') ? h.slice(7) : null;
        if (token) await db.deleteSession(token);
        return send(res, 200, { ok: true });
      }

      const user = await authAsync(req);
      if (!user) return send(res, 401, { error: 'Unauthorized' });

      // me
      if (pathname === '/api/me' && req.method === 'GET') {
        if (user.isAdmin) return send(res, 200, { user: { type:'admin', id:user.id, username:user.username, displayName:user.displayName } });
        const w = await db.getWallet(user.id);
        return send(res, 200, { user: { type:'user', id:user.id, displayName:user.displayName, balance: w ? w.balance : 0, status: user.status } });
      }

      // ensure today's rounds on any rounds request
      // rounds list
      if (pathname === '/api/rounds' && req.method === 'GET') {
        await db.ensureTodayRounds();
        await db.closeExpiredRounds();
        const date = url.searchParams.get('date') || undefined;
        const rounds = await db.listRounds({ date });
        return send(res, 200, { rounds });
      }
      // single round
      const roundMatch = pathname.match(/^\/api\/rounds\/([^/]+)$/);
      if (roundMatch && req.method === 'GET') {
        const r = await db.getRound(roundMatch[1]);
        if (!r) return send(res, 404, { error: 'not found' });
        return send(res, 200, { round: r });
      }

      // user plays create
      if (pathname === '/api/plays' && req.method === 'POST') {
        if (user.isAdmin) return send(res, 403, { error: 'admin cannot play' });
        const body = await parseBody(req);
        try {
          const r = await db.createPlay({ userId: user.id, roundId: body.roundId, playType: body.playType, pick: body.pick, points: body.points });
          const w = await db.getWallet(user.id);
          return send(res, 200, { play: r, balance: w.balance });
        } catch (e) { return send(res, 400, { error: e.message }); }
      }
      if (pathname === '/api/plays' && req.method === 'GET') {
        const userId = user.isAdmin ? (url.searchParams.get('userId') || undefined) : user.id;
        const roundId = url.searchParams.get('roundId') || undefined;
        const status = url.searchParams.get('status') || undefined;
        const plays = await db.listPlays({ userId, roundId, status });
        return send(res, 200, { plays });
      }

      // transactions
      if (pathname === '/api/transactions' && req.method === 'GET') {
        const userId = user.isAdmin ? (url.searchParams.get('userId') || undefined) : user.id;
        const txs = await db.listTransactions({ userId });
        return send(res, 200, { transactions: txs });
      }

      // results history (rounds drawn)
      if (pathname === '/api/results' && req.method === 'GET') {
        await db.ensureTodayRounds();
        const date = url.searchParams.get('date');
        const rounds = await db.listRounds({ date });
        const drawn = rounds.filter(r => r.status === 'drawn');
        return send(res, 200, { results: drawn });
      }
      if (pathname === '/api/old-results' && req.method === 'GET') {
        const results = await db.listAllResults();
        return send(res, 200, { results });
      }
      if (pathname === '/api/tips' && req.method === 'GET') {
        const tips = await db.listTips();
        return send(res, 200, { tips });
      }

      // profile
      if (pathname === '/api/profile' && req.method === 'GET') {
        if (user.isAdmin) return send(res, 200, { profile: { type:'admin', id:user.id, username:user.username, displayName:user.displayName } });
        const u = await db.getUser(user.id);
        return send(res, 200, { profile: { type:'user', id:u.id, displayName:u.displayName, status:u.status, createdAt:u.createdAt, balance:u.balance } });
      }

      // ---- Admin-only below ----
      if (!user.isAdmin) return send(res, 403, { error: 'admin only' });

      // stats
      if (pathname === '/api/admin/stats' && req.method === 'GET') {
        const s = await db.stats();
        return send(res, 200, { stats: s });
      }
      if (pathname === '/api/admin/password' && req.method === 'POST') {
        const body = await parseBody(req);
        const { currentPassword, newPassword } = body;
        if (!newPassword || String(newPassword).length < 4) return send(res, 400, { error: 'New password must be at least 4 characters' });
        const auth = await db.getAdminAuth(user.id);
        if (!auth) return send(res, 404, { error: 'admin not found' });
        const hash = crypto.scryptSync(String(currentPassword||''), auth.salt, 64).toString('hex');
        if (hash !== auth.password_hash) return send(res, 401, { error: 'Current password is incorrect' });
        await db.updateAdminPassword(user.id, String(newPassword));
        return send(res, 200, { ok: true });
      }

      // users list/search
      if (pathname === '/api/admin/users' && req.method === 'GET') {
        const q = url.searchParams.get('q') || '';
        const limit = parseInt(url.searchParams.get('limit')||'50');
        const offset = parseInt(url.searchParams.get('offset')||'0');
        const r = await db.listUsers({ q, limit, offset });
        return send(res, 200, r);
      }
      if (pathname === '/api/admin/users' && req.method === 'POST') {
        const body = await parseBody(req);
        const displayName = (body.displayName||'').trim();
        if (!displayName) return send(res, 400, { error: 'displayName required' });
        const startingPoints = parseInt(body.startingPoints ?? 1000);
        const status = body.status === 'blocked' ? 'blocked' : 'active';
        const r = await db.createUser({ displayName, startingPoints, status, adminId: user.id });
        return send(res, 200, { user: r });
      }
      const adminUserMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)$/);
      if (adminUserMatch) {
        const uid_ = decodeURIComponent(adminUserMatch[1]);
        if (req.method === 'GET') {
          const u = await db.getUser(uid_);
          if (!u) return send(res, 404, { error: 'not found' });
          const plays = await db.listPlays({ userId: uid_ });
          const txs = await db.listTransactions({ userId: uid_ });
          return send(res, 200, { user: u, plays, transactions: txs });
        }
        if (req.method === 'PATCH') {
          const body = await parseBody(req);
          const r = await db.updateUser(uid_, { displayName: body.displayName, status: body.status, password: body.password, resetPassword: body.resetPassword });
          if (!r || !r.user) return send(res, 404, { error: 'not found' });
          return send(res, 200, { user: r.user, generatedPassword: r.generatedPassword });
        }
      }
      // points adjust
      const pointsMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/points$/);
      if (pointsMatch && req.method === 'POST') {
        const uid_ = decodeURIComponent(pointsMatch[1]);
        const body = await parseBody(req);
        const type = body.type === 'deduct' ? 'deduct' : 'add';
        const amount = parseInt(body.amount);
        if (!amount || amount <= 0) return send(res, 400, { error: 'invalid amount' });
        try {
          const r = await db.addPoints(uid_, { type, amount, note: body.note, adminId: user.id });
          return send(res, 200, { transaction: r });
        } catch (e) { return send(res, 400, { error: e.message }); }
      }
      // user plays
      const userPlaysMatch = pathname.match(/^\/api\/admin\/users\/([^/]+)\/plays$/);
      if (userPlaysMatch && req.method === 'GET') {
        const uid_ = decodeURIComponent(userPlaysMatch[1]);
        const plays = await db.listPlays({ userId: uid_ });
        return send(res, 200, { plays });
      }

      // rounds admin create
      if (pathname === '/api/admin/rounds' && req.method === 'POST') {
        const body = await parseBody(req);
        try {
          const r = await db.createRound({
            roundCode: body.roundCode,
            roundName: body.roundName,
            roundDate: body.roundDate,
            drawTime: body.drawTime,
            status: 'open'
          });
          return send(res, 200, { round: r });
        } catch (e) { return send(res, 400, { error: e.message }); }
      }
      // rounds admin update / delete
      const adminRoundMatch = pathname.match(/^\/api\/admin\/rounds\/([^/]+)$/);
      if (adminRoundMatch) {
        const rid = adminRoundMatch[1];
        if (req.method === 'PATCH') {
          const body = await parseBody(req);
          const r = await db.updateRound(rid, { drawTime: body.drawTime, roundName: body.roundName, status: body.status });
          if (!r) return send(res, 404, { error: 'not found' });
          return send(res, 200, { round: r });
        }
        if (req.method === 'DELETE') {
          const ok = await db.deleteRound(rid);
          if (!ok) return send(res, 404, { error: 'not found' });
          return send(res, 200, { ok: true });
        }
      }
      // publish result
      const publishMatch = pathname.match(/^\/api\/admin\/rounds\/([^/]+)\/publish$/);
      if (publishMatch && req.method === 'POST') {
        const rid = publishMatch[1];
        const body = await parseBody(req);
        try {
          const r = await db.publishResult(rid, { resultSingle: body.resultSingle, resultPatti: body.resultPatti, adminId: user.id });
          return send(res, 200, { result: r });
        } catch (e) { return send(res, 400, { error: e.message }); }
      }

      // tips admin
      if (pathname === '/api/admin/tips' && req.method === 'GET') {
        const tips = await db.listAllTips();
        return send(res, 200, { tips });
      }
      if (pathname === '/api/admin/tips' && req.method === 'POST') {
        const body = await parseBody(req);
        try {
          const t = await db.createTip(body.text);
          return send(res, 200, { tip: t });
        } catch (e) { return send(res, 400, { error: e.message }); }
      }
      const adminTipMatch = pathname.match(/^\/api\/admin\/tips\/([^/]+)$/);
      if (adminTipMatch) {
        const tid = adminTipMatch[1];
        if (req.method === 'PATCH') {
          const body = await parseBody(req);
          const t = await db.updateTip(tid, { text: body.text, status: body.status });
          if (!t) return send(res, 404, { error: 'not found' });
          return send(res, 200, { tip: t });
        }
        if (req.method === 'DELETE') {
          const ok = await db.deleteTip(tid);
          if (!ok) return send(res, 404, { error: 'not found' });
          return send(res, 200, { ok: true });
        }
      }
      const tipPublishMatch = pathname.match(/^\/api\/admin\/tips\/([^/]+)\/publish$/);
      if (tipPublishMatch && req.method === 'POST') {
        const t = await db.publishTip(tipPublishMatch[1]);
        if (!t) return send(res, 404, { error: 'not found' });
        return send(res, 200, { tip: t });
      }
      const tipUnpublishMatch = pathname.match(/^\/api\/admin\/tips\/([^/]+)\/unpublish$/);
      if (tipUnpublishMatch && req.method === 'POST') {
        const t = await db.unpublishTip(tipUnpublishMatch[1]);
        if (!t) return send(res, 404, { error: 'not found' });
        return send(res, 200, { tip: t });
      }

      // export CSV
      if (pathname === '/api/admin/export/users.csv' && req.method === 'GET') {
        const r = await db.listUsers({ q: '', limit: 100000, offset: 0 });
        let csv = 'User ID,Display Name,Status,Balance,Created At\n';
        for (const u of r.users) csv += `${u.id},${JSON.stringify(u.displayName)},${u.status},${u.balance},${u.createdAt}\n`;
        res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="users.csv"', 'Access-Control-Allow-Origin': '*' });
        res.end(csv); return;
      }
      if (pathname === '/api/admin/export/plays.csv' && req.method === 'GET') {
        const plays = await db.listPlays({});
        let csv = 'Play ID,User ID,Round,Type,Pick,Points,Status,Payout,Created At\n';
        for (const p of plays) csv += `${p.id},${p.userId},${p.roundCode||p.roundId},${p.playType},${p.pick},${p.points},${p.status},${p.payout},${p.createdAt}\n`;
        res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="plays.csv"', 'Access-Control-Allow-Origin': '*' });
        res.end(csv); return;
      }
      if (pathname === '/api/admin/export/transactions.csv' && req.method === 'GET') {
        const txs = await db.listTransactions({});
        let csv = 'Transaction ID,User ID,Type,Amount,Prev Balance,New Balance,Note,Date\n';
        for (const t of txs) csv += `${t.id},${t.userId},${t.type},${t.amount},${t.prevBalance},${t.newBalance},${JSON.stringify(t.adminNote||'')},${t.createdAt}\n`;
        res.writeHead(200, { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="transactions.csv"', 'Access-Control-Allow-Origin': '*' });
        res.end(csv); return;
      }

      return send(res, 404, { error: 'not found' });
    } catch (e) {
      console.error(e);
      return send(res, 500, { error: e.message || 'server error' });
    }
  }

  // static
  serveStatic(req, res, pathname);
});

server.listen(PORT, () => {
  console.log(`Kolkata Fatafat Virtual server running on http://localhost:${PORT}`);
  console.log(`DB mode: ${USE_SUPABASE ? 'Supabase' : 'SQLite'}`);
});