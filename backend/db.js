import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const USE_SUPABASE = !!(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);

function uid() { return crypto.randomUUID(); }
function nowIso() { return new Date().toISOString(); }
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
function istNow() { return new Date(Date.now() + IST_OFFSET_MS); }
function todayStr() { return istNow().toISOString().slice(0,10); }
function isSunday(dateStr) { const d = new Date(dateStr + 'T00:00:00Z'); return d.getUTCDay() === 0; }
// Auto-cleanup: delete play history older than 7 days (settled plays only)
function cleanupCutoff() { return new Date(Date.now() - 7*24*3600*1000).toISOString(); }
// Parse a draw time string (12h like "1:30", "10:00" or 24h "13:30") on a given IST date (YYYY-MM-DD) into a UTC Date.
function parseDrawDateTime(dateStr, timeStr) {
  const m = String(timeStr || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  let hour = parseInt(m[1], 10);
  const minute = parseInt(m[2], 10);
  if (isNaN(hour) || isNaN(minute)) return null;
  // 24h if hour >= 13; otherwise apply 12h heuristic for a daytime schedule (IST)
  if (hour < 13) {
    if (hour === 12) { /* noon */ }
    else if (hour >= 10) { /* AM: 10, 11 */ }
    else { hour += 12; } // 1-9 -> PM
  }
  const [y, mo, d] = dateStr.split('-').map(Number);
  // construct as IST then convert to UTC
  const utcMs = Date.UTC(y, mo - 1, d, hour, minute, 0, 0) - IST_OFFSET_MS;
  return new Date(utcMs);
}

// ---------------- SQLite implementation ----------------
class SqliteDB {
  constructor(db) { this.db = db; }

  async init() {
    // schema already loaded by server.js
  }

  async seedAdmin() {
    const row = this.db.prepare("SELECT id FROM admins WHERE username='admin'").get();
    if (row) return;
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync('admin123', salt, 64).toString('hex');
    this.db.prepare('INSERT INTO admins (username,password_hash,salt,display_name,created_at) VALUES (?,?,?,?,?)')
      .run('admin', hash, salt, 'Administrator', nowIso());
    console.log('Seeded admin: admin / admin123');
  }
  async cleanupOldPlays() {
    const cutoff = cleanupCutoff();
    this.db.prepare("DELETE FROM game_plays WHERE created_at < ? AND status IN ('won','lost','cancelled')").run(cutoff);
  }
  async cleanupOldResults() {
    const istNow = new Date(Date.now() + 5.5*60*60*1000);
    const y = istNow.getUTCFullYear();
    const m = istNow.getUTCMonth();
    const firstDay = y + '-' + String(m+1).padStart(2,'0') + '-01';
    this.db.prepare("DELETE FROM game_rounds WHERE round_date < ?").run(firstDay);
  }

  async createSession(subjectType, subjectId) {
    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 7*24*3600*1000).toISOString();
    this.db.prepare('INSERT INTO sessions (token,subject_type,subject_id,created_at,expires_at) VALUES (?,?,?,?,?)')
      .run(token, subjectType, subjectId, nowIso(), expires);
    return token;
  }
  async deleteSession(token) {
    this.db.prepare('DELETE FROM sessions WHERE token=?').run(token);
  }
  async getUserByToken(token) {
    if (!token) return null;
    const sess = this.db.prepare('SELECT subject_type,subject_id,expires_at FROM sessions WHERE token=?').get(token);
    if (!sess) return null;
    if (new Date(sess.expires_at) < new Date()) { this.db.prepare('DELETE FROM sessions WHERE token=?').run(token); return null; }
    if (sess.subject_type === 'admin') {
      const a = this.db.prepare('SELECT id,username,display_name FROM admins WHERE id=?').get(sess.subject_id);
      if (!a) return null;
      return { type: 'admin', id: a.id, username: a.username, displayName: a.display_name, isAdmin: true };
    }
    const u = this.db.prepare('SELECT id,display_name,status FROM users WHERE id=?').get(sess.subject_id);
    if (!u) return null;
    const w = this.db.prepare('SELECT balance FROM wallets WHERE user_id=?').get(u.id);
    return { type: 'user', id: u.id, displayName: u.display_name, status: u.status, balance: w ? w.balance : 0, isAdmin: false };
  }

  async adminLogin(username, password) {
    const row = this.db.prepare('SELECT id,username,password_hash,salt,display_name FROM admins WHERE username=?').get(username);
    if (!row) return null;
    const hash = crypto.scryptSync(password, row.salt, 64).toString('hex');
    if (hash !== row.password_hash) return null;
    return { id: row.id, username: row.username, displayName: row.display_name };
  }
  async getAdminAuth(id) {
    const row = this.db.prepare('SELECT id,username,password_hash,salt FROM admins WHERE id=?').get(id);
    if (!row) return null;
    return row;
  }
  async updateAdminPassword(id, password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    this.db.prepare('UPDATE admins SET password_hash=?,salt=? WHERE id=?').run(hash, salt, id);
  }
  async userLogin(userId, password) {
    const row = this.db.prepare('SELECT id,display_name,status,password_hash,salt FROM users WHERE id=?').get(userId);
    if (!row) return null;
    const hash = crypto.scryptSync(password, row.salt, 64).toString('hex');
    if (hash !== row.password_hash) return null;
    if (row.status !== 'active') return { blocked: true };
    const w = this.db.prepare('SELECT balance FROM wallets WHERE user_id=?').get(row.id);
    return { id: row.id, displayName: row.display_name, status: row.status, balance: w ? w.balance : 0 };
  }

  // users
  async listUsers({ q, limit=50, offset=0 }) {
    let sql = 'SELECT u.id,u.display_name,u.status,u.created_at,w.balance FROM users u LEFT JOIN wallets w ON w.user_id=u.id';
    const params = [];
    if (q) { sql += ' WHERE u.id LIKE ? OR u.display_name LIKE ?'; params.push('%'+q+'%','%'+q+'%'); }
    sql += ' ORDER BY u.created_at DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);
    const rows = this.db.prepare(sql).all(...params);
    const total = this.db.prepare('SELECT COUNT(*) c FROM users' + (q ? ' WHERE id LIKE ? OR display_name LIKE ?' : '')).get(...(q?['%'+q+'%','%'+q+'%']:[]));
    return { users: rows.map(r=>({id:r.id,displayName:r.display_name,status:r.status,createdAt:r.created_at,balance:r.balance??0})), total: total.c };
  }
  async getUser(id) {
    const r = this.db.prepare('SELECT u.id,u.display_name,u.status,u.created_at,w.balance FROM users u LEFT JOIN wallets w ON w.user_id=u.id WHERE u.id=?').get(id);
    if (!r) return null;
    return { id:r.id, displayName:r.display_name, status:r.status, createdAt:r.created_at, balance:r.balance??0 };
  }
  async createUser({ displayName, startingPoints=1000, status='active', adminId }) {
    // generate unique id
    let id;
    for (let i=0;i<20;i++){
      id = 'KF' + String(Math.floor(1000 + Math.random()*9000));
      const exists = this.db.prepare('SELECT 1 FROM users WHERE id=?').get(id);
      if (!exists) break;
    }
    const password = crypto.randomBytes(4).toString('hex'); // 8 hex chars
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    this.db.prepare('INSERT INTO users (id,password_hash,salt,display_name,status,created_at,created_by) VALUES (?,?,?,?,?,?,?)')
      .run(id, hash, salt, displayName, status, nowIso(), adminId ?? null);
    this.db.prepare('INSERT INTO wallets (user_id,balance,updated_at) VALUES (?,?,?)').run(id, startingPoints, nowIso());
    // transaction log
    const txId = uid();
    this.db.prepare('INSERT INTO points_transactions (id,user_id,type,amount,prev_balance,new_balance,admin_note,admin_id,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(txId, id, 'admin_add', startingPoints, 0, startingPoints, 'Initial starting points', adminId ?? null, nowIso());
    return { id, password, displayName, startingPoints };
  }
  async updateUser(id, { displayName, status, password, resetPassword }) {
    const u = this.db.prepare('SELECT id,salt FROM users WHERE id=?').get(id);
    if (!u) return null;
    if (displayName !== undefined) this.db.prepare('UPDATE users SET display_name=? WHERE id=?').run(displayName, id);
    if (status !== undefined) this.db.prepare('UPDATE users SET status=? WHERE id=?').run(status, id);
    let generatedPassword = null;
    let finalPw = null;
    if (typeof password === 'string' && password.length > 0) finalPw = password;
    if (resetPassword) { finalPw = crypto.randomBytes(4).toString('hex'); generatedPassword = finalPw; }
    if (finalPw) {
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = crypto.scryptSync(finalPw, salt, 64).toString('hex');
      this.db.prepare('UPDATE users SET password_hash=?,salt=? WHERE id=?').run(hash, salt, id);
    }
    const user = await this.getUser(id);
    return { user, generatedPassword };
  }
  async addPoints(userId, { type, amount, note, adminId }) {
    // type: 'add' or 'deduct'
    const w = this.db.prepare('SELECT balance FROM wallets WHERE user_id=?').get(userId);
    if (!w) throw new Error('wallet not found');
    const prev = w.balance;
    const amt = Math.abs(parseInt(amount));
    const delta = type === 'deduct' ? -amt : amt;
    const newBal = prev + delta;
    if (newBal < 0) throw new Error('insufficient balance');
    this.db.prepare('UPDATE wallets SET balance=?,updated_at=? WHERE user_id=?').run(newBal, nowIso(), userId);
    const txType = type === 'deduct' ? 'admin_deduct' : 'admin_add';
    const txId = uid();
    this.db.prepare('INSERT INTO points_transactions (id,user_id,type,amount,prev_balance,new_balance,admin_note,admin_id,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(txId, userId, txType, amt, prev, newBal, note || '', adminId ?? null, nowIso());
    return { id: txId, userId, type: txType, amount: amt, prevBalance: prev, newBalance: newBal };
  }

  async getWallet(userId) {
    const w = this.db.prepare('SELECT balance,updated_at FROM wallets WHERE user_id=?').get(userId);
    return w ? { balance: w.balance, updatedAt: w.updated_at } : null;
  }
  async listTransactions({ userId, limit=100, offset=0 }) {
    let sql = 'SELECT * FROM points_transactions';
    const params = [];
    if (userId) { sql += ' WHERE user_id=?'; params.push(userId); }
    sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);
    const rows = this.db.prepare(sql).all(...params);
    return rows.map(r=>({id:r.id,userId:r.user_id,type:r.type,amount:r.amount,prevBalance:r.prev_balance,newBalance:r.new_balance,adminNote:r.admin_note,adminId:r.admin_id,createdAt:r.created_at}));
  }

  // rounds
  async ensureTodayRounds() {
    const date = todayStr();
    // migrate old default bazi times to new ones (idempotent)
    const oldTimes = ['10:30','12:00','1:30','3:00','4:30','6:00','7:30','9:00'];
    const newTimes = ['10:00','11:30','1:00','2:30','4:00','5:30','7:00','8:30'];
    for (let i = 0; i < 8; i++) {
      this.db.prepare('UPDATE game_rounds SET draw_time=?, round_code=? WHERE (round_code=? OR round_code=?) AND round_date=? AND draw_time IN (?,?,?,?,?,?,?,?)')
        .run(newTimes[i], String(i + 1), 'R' + (i + 1), String(i + 1), date, ...oldTimes);
    }
    // migrate round_code for all existing rounds (R1 -> 1)
    for (let i = 0; i < 8; i++) {
      this.db.prepare("UPDATE game_rounds SET round_code=? WHERE round_code=?").run(String(i + 1), 'R' + (i + 1));
    }
    const existing = this.db.prepare('SELECT COUNT(*) c FROM game_rounds WHERE round_date=?').get(date);
    // Today's rounds are already set up -> leave the admin's open/close state untouched.
    if (existing.c > 0) return;
    // Build today's set from the most recent previous day, so Bazi added/removed by
    // the admin stays added/removed on following days.
    const prev = this.db.prepare('SELECT MAX(round_date) d FROM game_rounds WHERE round_date < ?').get(date);
    if (prev && prev.d) {
      const tpl = this.db.prepare('SELECT round_code, round_name, draw_time FROM game_rounds WHERE round_date=? ORDER BY round_code').all(prev.d);
      for (const t of (tpl || [])) {
        this.db.prepare('INSERT INTO game_rounds (round_code,round_name,round_date,draw_time,status,created_at) VALUES (?,?,?,?,?,?)')
          .run(t.round_code, t.round_name, date, t.draw_time, 'open', nowIso());
      }
      if (tpl && tpl.length) return;
    }
    const times = ['10:00','11:30','1:00','2:30','4:00','5:30','7:00','8:30'];
    const names = ['Bazi 1','Bazi 2','Bazi 3','Bazi 4','Bazi 5','Bazi 6','Bazi 7','Bazi 8'];
    for (let i=0;i<8;i++){
      this.db.prepare('INSERT INTO game_rounds (round_code,round_name,round_date,draw_time,status,created_at) VALUES (?,?,?,?,?,?)')
        .run(String(i+1), names[i], date, times[i], 'open', nowIso());
    }
  }
  async listAllResults() {
    const rows = this.db.prepare("SELECT * FROM game_rounds WHERE status='drawn' ORDER BY round_date DESC, round_code").all();
    return rows.map(r=>({id:r.id,roundCode:r.round_code,roundName:r.round_name,roundDate:r.round_date,drawTime:r.draw_time,status:r.status,resultSingle:r.result_single,resultPatti:r.result_patti,publishedAt:r.published_at}));
  }
  async closeExpiredRounds() {
    const date = todayStr();
    const rows = this.db.prepare('SELECT id,round_code,draw_time,status,round_date,status_manual FROM game_rounds WHERE round_date=?').all(date);
    const now = new Date();
    for (const r of (rows || [])) {
      if (r.status !== 'open') continue;
      // admin manually opened this round -> respect it
      if (r.status_manual) continue;
      const dt = parseDrawDateTime(r.round_date, r.draw_time);
      if (dt && now >= dt) {
        this.db.prepare('UPDATE game_rounds SET status=? WHERE id=?').run('closed', r.id);
      }
    }
  }
  async listRounds({ date }) {
    const d = date || todayStr();
    const rows = this.db.prepare('SELECT * FROM game_rounds WHERE round_date=? ORDER BY round_code').all(d);
    return rows.map(r=>({id:r.id,roundCode:r.round_code,roundName:r.round_name,roundDate:r.round_date,drawTime:r.draw_time,status:r.status,resultSingle:r.result_single,resultPatti:r.result_patti,publishedAt:r.published_at}));
  }
  async getRound(id) {
    const r = this.db.prepare('SELECT * FROM game_rounds WHERE id=?').get(id);
    if (!r) return null;
    return {id:r.id,roundCode:r.round_code,roundName:r.round_name,roundDate:r.round_date,drawTime:r.draw_time,status:r.status,resultSingle:r.result_single,resultPatti:r.result_patti,publishedAt:r.published_at};
  }
  async updateRound(id, { drawTime, roundName, status }) {
    const r = this.db.prepare('SELECT id FROM game_rounds WHERE id=?').get(id);
    if (!r) return null;
    if (drawTime !== undefined) this.db.prepare('UPDATE game_rounds SET draw_time=? WHERE id=?').run(drawTime, id);
    if (roundName !== undefined) this.db.prepare('UPDATE game_rounds SET round_name=? WHERE id=?').run(roundName, id);
    if (status !== undefined) {
      this.db.prepare('UPDATE game_rounds SET status=?, status_manual=1 WHERE id=?').run(status, id);
    }
    return this.getRound(id);
  }
  async createRound({ roundCode, roundName, roundDate, drawTime, status='open' }) {
    const date = roundDate || todayStr();
    const code = String(roundCode || '').trim();
    if (!code) throw new Error('roundCode required');
    const dup = this.db.prepare('SELECT id FROM game_rounds WHERE round_code=? AND round_date=?').get(code, date);
    if (dup) throw new Error('Bazi ' + code + ' already exists for ' + date);
    const info = this.db.prepare('INSERT INTO game_rounds (round_code,round_name,round_date,draw_time,status,created_at) VALUES (?,?,?,?,?,?)')
      .run(code, roundName || ('Bazi ' + code), date, drawTime || '00:00', status, nowIso());
    return this.getRound(info.lastInsertRowid);
  }
  async deleteRound(id) {
    const r = this.db.prepare('SELECT id FROM game_rounds WHERE id=?').get(id);
    if (!r) return false;
    this.db.prepare('DELETE FROM game_rounds WHERE id=?').run(id);
    return true;
  }
  // tips
  _tipRow(r){ return r ? { id:r.id, text:r.text, status:r.status, createdAt:r.created_at, publishedAt:r.published_at } : null; }
  async listTips(){ // published only
    try {
      const rows = this.db.prepare("SELECT * FROM tips WHERE status='published' ORDER BY published_at DESC, id DESC").all();
      return rows.map(r=>this._tipRow(r));
    } catch(e) { return []; }
  }
  async listAllTips(){
    try {
      const rows = this.db.prepare("SELECT * FROM tips ORDER BY id DESC").all();
      return rows.map(r=>this._tipRow(r));
    } catch(e) { return []; }
  }
  async getTip(id){
    try {
      const r = this.db.prepare('SELECT * FROM tips WHERE id=?').get(id);
      return this._tipRow(r);
    } catch(e) { return null; }
  }
  async createTip(text){
    try {
      const info = this.db.prepare('INSERT INTO tips (text,status,created_at) VALUES (?,?,?)').run(String(text||'').trim(), 'draft', nowIso());
      return this.getTip(info.lastInsertRowid);
    } catch(e) { throw new Error('tips table missing: ' + e.message); }
  }
  async updateTip(id, { text, status }){
    const r = this.db.prepare('SELECT id FROM tips WHERE id=?').get(id);
    if (!r) return null;
    if (text !== undefined) this.db.prepare('UPDATE tips SET text=? WHERE id=?').run(String(text).trim(), id);
    if (status !== undefined) this.db.prepare('UPDATE tips SET status=? WHERE id=?').run(status, id);
    return this.getTip(id);
  }
  async deleteTip(id){
    const r = this.db.prepare('SELECT id FROM tips WHERE id=?').get(id);
    if (!r) return false;
    this.db.prepare('DELETE FROM tips WHERE id=?').run(id);
    return true;
  }
  async publishTip(id){
    const r = this.db.prepare('SELECT id FROM tips WHERE id=?').get(id);
    if (!r) return null;
    this.db.prepare("UPDATE tips SET status='published', published_at=? WHERE id=?").run(nowIso(), id);
    return this.getTip(id);
  }
  async unpublishTip(id){
    const r = this.db.prepare('SELECT id FROM tips WHERE id=?').get(id);
    if (!r) return null;
    this.db.prepare("UPDATE tips SET status='draft', published_at=NULL WHERE id=?").run(id);
    return this.getTip(id);
  }

  async publishResult(roundId, { resultSingle, resultPatti, adminId }) {
    const round = this.db.prepare('SELECT id,status,round_date,draw_time FROM game_rounds WHERE id=?').get(roundId);
    if (!round) throw new Error('round not found');
    if (round.status === 'drawn') throw new Error('already drawn');
    const rs = String(resultSingle);
    const rj = String(resultPatti).padStart(2,'0');
    if (!/^\d$/.test(rs)) throw new Error('invalid single');
    if (!/^\d{3}$/.test(rj)) throw new Error('invalid patti');
    const publishedAt = nowIso();
    this.db.prepare('UPDATE game_rounds SET status=?,result_single=?,result_patti=?,published_at=?,published_by=? WHERE id=?')
      .run('drawn', rs, rj, publishedAt, adminId ?? null, roundId);
    this.db.prepare('INSERT INTO game_results (round_id,result_single,result_patti,published_at,published_by) VALUES (?,?,?,?,?)')
      .run(roundId, rs, rj, publishedAt, adminId ?? null);
    // settle plays
    const plays = this.db.prepare('SELECT * FROM game_plays WHERE round_id=? AND status=?').all(roundId, 'pending');
    for (const p of plays) {
      let won = false;
      if (p.play_type === 'single' && p.pick === rs) won = true;
      if (p.play_type === 'patti' && p.pick === rj) won = true;
      const payout = won ? (p.play_type === 'single' ? p.points * 9 : p.points * 100) : 0;
      const status = won ? 'won' : 'lost';
      this.db.prepare('UPDATE game_plays SET status=?,payout=?,settled_at=? WHERE id=?').run(status, payout, publishedAt, p.id);
      if (won) {
        const w = this.db.prepare('SELECT balance FROM wallets WHERE user_id=?').get(p.user_id);
        const prev = w.balance;
        const newBal = prev + payout;
        this.db.prepare('UPDATE wallets SET balance=?,updated_at=? WHERE user_id=?').run(newBal, nowIso(), p.user_id);
        const txId = uid();
        this.db.prepare('INSERT INTO points_transactions (id,user_id,type,amount,prev_balance,new_balance,admin_note,admin_id,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
          .run(txId, p.user_id, 'play_win', payout, prev, newBal, `Win on round ${roundId} (${p.play_type} ${p.pick})`, adminId ?? null, nowIso());
      }
    }
    return { roundId, resultSingle: rs, resultPatti: rj, settled: plays.length };
  }

  async createPlay({ userId, roundId, playType, pick, points }) {
    await this.closeExpiredRounds();
    // validate round open
    const round = this.db.prepare('SELECT id,status,round_date,draw_time FROM game_rounds WHERE id=?').get(roundId);
    if (!round) throw new Error('round not found');
    if (round.status !== 'open') throw new Error('round not open');
    const rdt = parseDrawDateTime(round.roundDate || round.round_date, round.drawTime || round.draw_time);
    if (rdt && new Date() >= rdt) throw new Error('round closed');
    // validate pick
    if (playType === 'single' && !/^\d$/.test(pick)) throw new Error('invalid single pick');
    if (playType === 'patti' && !/^\d{3}$/.test(pick)) throw new Error('invalid patti pick');
    const pts = parseInt(points);
    if (!pts || pts <= 0) throw new Error('invalid points');
    if (playType === 'patti') {
      const allowedPoints = [10,15,20,25,30,40,50,60,70,75,80,90,100];
      if (!allowedPoints.includes(pts)) throw new Error('invalid points amount');
    }
    // check wallet
    const w = this.db.prepare('SELECT balance FROM wallets WHERE user_id=?').get(userId);
    if (!w || w.balance < pts) throw new Error('insufficient balance');
    // deduct
    const prev = w.balance;
    const newBal = prev - pts;
    this.db.prepare('UPDATE wallets SET balance=?,updated_at=? WHERE user_id=?').run(newBal, nowIso(), userId);
    const playUid = 'PL' + crypto.randomBytes(6).toString('hex').toUpperCase();
    this.db.prepare('INSERT INTO game_plays (play_uid,user_id,round_id,play_type,pick,points,status,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(playUid, userId, roundId, playType, pick, pts, 'pending', nowIso());
    const row = this.db.prepare('SELECT id FROM game_plays WHERE play_uid=?').get(playUid);
    const txId = uid();
    this.db.prepare('INSERT INTO points_transactions (id,user_id,type,amount,prev_balance,new_balance,admin_note,created_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(txId, userId, 'play_bet', pts, prev, newBal, `Bet on round ${roundId} (${playType} ${pick})`, nowIso());
    return { playId: playUid, roundId, playType, pick, points: pts, status: 'pending' };
  }

  async listPlays({ userId, roundId, status, limit=200, offset=0 }) {
    let sql = 'SELECT gp.*, gr.round_code, gr.round_name, gr.round_date, gr.result_single, gr.result_patti FROM game_plays gp JOIN game_rounds gr ON gr.id=gp.round_id WHERE 1=1';
    const params = [];
    if (userId) { sql += ' AND gp.user_id=?'; params.push(userId); }
    if (roundId) { sql += ' AND gp.round_id=?'; params.push(roundId); }
    if (status) { sql += ' AND gp.status=?'; params.push(status); }
    sql += ' ORDER BY gp.created_at DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);
    const rows = this.db.prepare(sql).all(...params);
    return rows.map(r=>({id:r.play_uid,userId:r.user_id,roundId:r.round_id,roundCode:r.round_code,roundName:r.round_name,roundDate:r.round_date,playType:r.play_type,pick:r.pick,points:r.points,status:r.status,payout:r.payout,createdAt:r.created_at,settledAt:r.settled_at,resultSingle:r.result_single,resultPatti:r.result_patti}));
  }

  async stats() {
    const users = this.db.prepare('SELECT COUNT(*) c FROM users').get().c;
    const active = this.db.prepare("SELECT COUNT(*) c FROM users WHERE status='active'").get().c;
    const blocked = this.db.prepare("SELECT COUNT(*) c FROM users WHERE status='blocked'").get().c;
    const plays = this.db.prepare('SELECT COUNT(*) c FROM game_plays').get().c;
    const pending = this.db.prepare("SELECT COUNT(*) c FROM game_plays WHERE status='pending'").get().c;
    const won = this.db.prepare("SELECT COUNT(*) c FROM game_plays WHERE status='won'").get().c;
    const lost = this.db.prepare("SELECT COUNT(*) c FROM game_plays WHERE status='lost'").get().c;
    const totalPoints = this.db.prepare('SELECT COALESCE(SUM(balance),0) s FROM wallets').get().s;
    const rounds = this.db.prepare('SELECT COUNT(*) c FROM game_rounds').get().c;
    const drawn = this.db.prepare("SELECT COUNT(*) c FROM game_rounds WHERE status='drawn'").get().c;
    const totalStaked = this.db.prepare('SELECT COALESCE(SUM(points),0) s FROM game_plays').get().s;
    const totalPayout = this.db.prepare('SELECT COALESCE(SUM(payout),0) s FROM game_plays').get().s;
    return { users, active, blocked, plays, pending, won, lost, totalPoints, rounds, drawn, totalStaked, totalPayout };
  }

  async searchUsers(q) { return this.listUsers({ q, limit: 50, offset: 0 }); }
}

// ---------------- Supabase implementation ----------------
class SupabaseDB {
  constructor(url, key) {
    this.url = url.replace(/\/$/, '');
    this.key = key;
  }
  async _req(method, table, { query='', body, headers={} } = {}) {
    const res = await fetch(`${this.url}/rest/v1/${table}${query}`, {
      method,
      headers: {
        'apikey': this.key,
        'Authorization': `Bearer ${this.key}`,
        'Content-Type': 'application/json',
        'Prefer': 'return=representation',
        ...headers
      },
      body: body ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Supabase ${method} ${table}: ${res.status} ${text}`);
    return text ? JSON.parse(text) : null;
  }
  _eq(col, val) { return `?${col}=eq.${encodeURIComponent(val)}`; }

  async init() { /* assume schema applied */ }
  async seedAdmin() {
    const rows = await this._req('GET', 'admins', { query: '?username=eq.admin&select=id' });
    if (rows && rows.length) return;
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync('admin123', salt, 64).toString('hex');
    await this._req('POST', 'admins', { body: { username:'admin', password_hash:hash, salt, display_name:'Administrator', created_at: nowIso() } });
    console.log('Seeded admin: admin / admin123');
  }
  async cleanupOldPlays() {
    const cutoff = cleanupCutoff();
    try {
      await this._req('DELETE', 'game_plays', { query: `?created_at=lt.${encodeURIComponent(cutoff)}&status=in.(won,lost,cancelled)` });
    } catch (e) {}
  }
  async cleanupOldResults() {
    const istNow = new Date(Date.now() + 5.5*60*60*1000);
    const y = istNow.getUTCFullYear();
    const m = istNow.getUTCMonth();
    const firstDay = y + '-' + String(m+1).padStart(2,'0') + '-01';
    try {
      await this._req('DELETE', 'game_rounds', { query: `?round_date=lt.${firstDay}` });
    } catch (e) {}
  }

  async createSession(subjectType, subjectId) {
    const token = crypto.randomBytes(32).toString('hex');
    const expires = new Date(Date.now() + 7*24*3600*1000).toISOString();
    await this._req('POST', 'sessions', { body: { token, subject_type: subjectType, subject_id: subjectId, created_at: nowIso(), expires_at: expires } });
    return token;
  }
  async deleteSession(token) {
    await this._req('DELETE', 'sessions', { query: `?token=eq.${encodeURIComponent(token)}` });
  }
  async getUserByToken(token) {
    if (!token) return null;
    const sess = await this._req('GET', 'sessions', { query: `?token=eq.${encodeURIComponent(token)}&select=subject_type,subject_id,expires_at` });
    if (!sess || !sess.length) return null;
    const s = sess[0];
    if (new Date(s.expires_at) < new Date()) { await this.deleteSession(token); return null; }
    if (s.subject_type === 'admin') {
      const a = await this._req('GET', 'admins', { query: `?id=eq.${encodeURIComponent(s.subject_id)}&select=id,username,display_name` });
      if (!a || !a.length) return null;
      return { type:'admin', id:a[0].id, username:a[0].username, displayName:a[0].display_name, isAdmin:true };
    }
    const u = await this._req('GET', 'users', { query: `?id=eq.${encodeURIComponent(s.subject_id)}&select=id,display_name,status` });
    if (!u || !u.length) return null;
    const w = await this._req('GET', 'wallets', { query: `?user_id=eq.${encodeURIComponent(s.subject_id)}&select=balance` });
    return { type:'user', id:u[0].id, displayName:u[0].display_name, status:u[0].status, balance: (w&&w.length)?w[0].balance:0, isAdmin:false };
  }
  async adminLogin(username, password) {
    const rows = await this._req('GET', 'admins', { query: `?username=eq.${encodeURIComponent(username)}&select=id,username,password_hash,salt,display_name` });
    if (!rows || !rows.length) return null;
    const row = rows[0];
    const hash = crypto.scryptSync(password, row.salt, 64).toString('hex');
    if (hash !== row.password_hash) return null;
    return { id: row.id, username: row.username, displayName: row.display_name };
  }
  async getAdminAuth(id) {
    const rows = await this._req('GET', 'admins', { query: `?id=eq.${encodeURIComponent(id)}&select=id,username,password_hash,salt` });
    if (!rows || !rows.length) return null;
    return rows[0];
  }
  async updateAdminPassword(id, password) {
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    await this._req('PATCH', 'admins', { query: `?id=eq.${encodeURIComponent(id)}`, body: { password_hash: hash, salt } });
  }
  async userLogin(userId, password) {
    const rows = await this._req('GET', 'users', { query: `?id=eq.${encodeURIComponent(userId)}&select=id,display_name,status,password_hash,salt` });
    if (!rows || !rows.length) return null;
    const row = rows[0];
    const hash = crypto.scryptSync(password, row.salt, 64).toString('hex');
    if (hash !== row.password_hash) return null;
    if (row.status !== 'active') return { blocked: true };
    const w = await this._req('GET', 'wallets', { query: `?user_id=eq.${encodeURIComponent(userId)}&select=balance` });
    return { id: row.id, displayName: row.display_name, status: row.status, balance: (w&&w.length)?w[0].balance:0 };
  }

  async listUsers({ q, limit=50, offset=0 }) {
    let query = `?select=id,display_name,status,created_at&order=created_at.desc&limit=${limit}&offset=${offset}`;
    if (q) query += `&or=(id.ilike.*${encodeURIComponent(q)}*,display_name.ilike.*${encodeURIComponent(q)}*)`;
    const rows = await this._req('GET', 'users', { query });
    // fetch wallets separately (could be heavy) - join not in postgrest default; use separate
    const ids = rows.map(r=>r.id);
    let balMap = {};
    if (ids.length) {
      const w = await this._req('GET', 'wallets', { query: `?user_id=in.(${ids.map(encodeURIComponent).join(',')})&select=user_id,balance` });
      for (const x of (w||[])) balMap[x.user_id]=x.balance;
    }
    const totalRows = await this._req('GET', 'users', { query: `?select=id${q?`&or=(id.ilike.*${encodeURIComponent(q)}*,display_name.ilike.*${encodeURIComponent(q)}*)`:''}` , headers: { 'Prefer': 'count=exact' } });
    // count via header not parsed easily; approximate with length of full fetch
    const all = await this._req('GET', 'users', { query: `?select=id${q?`&or=(id.ilike.*${encodeURIComponent(q)}*,display_name.ilike.*${encodeURIComponent(q)}*)`:''}` });
    return { users: rows.map(r=>({id:r.id,displayName:r.display_name,status:r.status,createdAt:r.created_at,balance:balMap[r.id]??0})), total: (all||[]).length };
  }
  async getUser(id) {
    const rows = await this._req('GET', 'users', { query: `?id=eq.${encodeURIComponent(id)}&select=id,display_name,status,created_at` });
    if (!rows || !rows.length) return null;
    const r = rows[0];
    const w = await this._req('GET', 'wallets', { query: `?user_id=eq.${encodeURIComponent(id)}&select=balance` });
    return { id:r.id, displayName:r.display_name, status:r.status, createdAt:r.created_at, balance: (w&&w.length)?w[0].balance:0 };
  }
  async createUser({ displayName, startingPoints=1000, status='active', adminId }) {
    let id;
    for (let i=0;i<20;i++){
      id = 'KF' + String(Math.floor(1000 + Math.random()*9000));
      const exists = await this._req('GET', 'users', { query: `?id=eq.${encodeURIComponent(id)}&select=id` });
      if (!exists || !exists.length) break;
    }
    const password = crypto.randomBytes(4).toString('hex');
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(password, salt, 64).toString('hex');
    await this._req('POST', 'users', { body: { id, password_hash:hash, salt, display_name:displayName, status, created_at: nowIso(), created_by: adminId || null } });
    await this._req('POST', 'wallets', { body: { user_id: id, balance: startingPoints, updated_at: nowIso() } });
    const txId = uid();
    await this._req('POST', 'points_transactions', { body: { id: txId, user_id: id, type:'admin_add', amount: startingPoints, prev_balance:0, new_balance: startingPoints, admin_note:'Initial starting points', admin_id: adminId || null, created_at: nowIso() } });
    return { id, password, displayName, startingPoints };
  }
  async updateUser(id, { displayName, status, password, resetPassword }) {
    const body = {};
    if (displayName !== undefined) body.display_name = displayName;
    if (status !== undefined) body.status = status;
    let generatedPassword = null;
    let finalPw = null;
    if (typeof password === 'string' && password.length > 0) finalPw = password;
    if (resetPassword) { finalPw = crypto.randomBytes(4).toString('hex'); generatedPassword = finalPw; }
    if (finalPw) {
      const salt = crypto.randomBytes(16).toString('hex');
      const hash = crypto.scryptSync(finalPw, salt, 64).toString('hex');
      body.password_hash = hash;
      body.salt = salt;
    }
    if (Object.keys(body).length) {
      await this._req('PATCH', 'users', { query: `?id=eq.${encodeURIComponent(id)}`, body });
    }
    const user = await this.getUser(id);
    return { user, generatedPassword };
  }
  async addPoints(userId, { type, amount, note, adminId }) {
    const w = await this._req('GET', 'wallets', { query: `?user_id=eq.${encodeURIComponent(userId)}&select=balance` });
    if (!w || !w.length) throw new Error('wallet not found');
    const prev = w[0].balance;
    const amt = Math.abs(parseInt(amount));
    const delta = type === 'deduct' ? -amt : amt;
    const newBal = prev + delta;
    if (newBal < 0) throw new Error('insufficient balance');
    await this._req('PATCH', 'wallets', { query: `?user_id=eq.${encodeURIComponent(userId)}`, body: { balance: newBal, updated_at: nowIso() } });
    const txType = type === 'deduct' ? 'admin_deduct' : 'admin_add';
    const txId = uid();
    await this._req('POST', 'points_transactions', { body: { id: txId, user_id: userId, type: txType, amount: amt, prev_balance: prev, new_balance: newBal, admin_note: note || '', admin_id: adminId || null, created_at: nowIso() } });
    return { id: txId, userId, type: txType, amount: amt, prevBalance: prev, newBalance: newBal };
  }
  async getWallet(userId) {
    const w = await this._req('GET', 'wallets', { query: `?user_id=eq.${encodeURIComponent(userId)}&select=balance,updated_at` });
    if (!w || !w.length) return null;
    return { balance: w[0].balance, updatedAt: w[0].updated_at };
  }
  async listTransactions({ userId, limit=100, offset=0 }) {
    let query = `?select=*&order=created_at.desc&limit=${limit}&offset=${offset}`;
    if (userId) query += `&user_id=eq.${encodeURIComponent(userId)}`;
    const rows = await this._req('GET', 'points_transactions', { query });
    return (rows||[]).map(r=>({id:r.id,userId:r.user_id,type:r.type,amount:r.amount,prevBalance:r.prev_balance,newBalance:r.new_balance,adminNote:r.admin_note,adminId:r.admin_id,createdAt:r.created_at}));
  }

  async ensureTodayRounds() {
    const date = todayStr();
    // migrate old default bazi times and round codes (R1 -> 1)
    const oldTimes = ['10:30','12:00','1:30','3:00','4:30','6:00','7:30','9:00'];
    const newTimes = ['10:00','11:30','1:00','2:30','4:00','5:30','7:00','8:30'];
    for (let i = 0; i < 8; i++) {
      try {
        const rows = await this._req('GET', 'game_rounds', { query: `?round_code=eq.R${i+1}&round_date=eq.${date}&draw_time=in.(${oldTimes.map(encodeURIComponent).join(',')})&select=id` });
        for (const r of (rows || [])) {
          await this._req('PATCH', 'game_rounds', { query: `?id=eq.${encodeURIComponent(r.id)}`, body: { draw_time: newTimes[i], round_code: String(i + 1) } });
        }
      } catch (e) {}
    }
    for (let i = 0; i < 8; i++) {
      try {
        const old = await this._req('GET', 'game_rounds', { query: `?round_code=eq.R${i+1}&select=id` });
        for (const r of (old || [])) {
          await this._req('PATCH', 'game_rounds', { query: `?id=eq.${encodeURIComponent(r.id)}`, body: { round_code: String(i + 1) } });
        }
      } catch (e) {}
    }
    const existing = await this._req('GET', 'game_rounds', { query: `?round_date=eq.${date}&select=id` });
    // Today's rounds already exist -> keep the admin's open/close state as-is.
    if (existing && existing.length) return;
    // Reuse the most recent previous day's set so admin add/remove of Bazi persists.
    try {
      const prev = await this._req('GET', 'game_rounds', { query: `?round_date=lt.${date}&select=round_date&order=round_date.desc&limit=1` });
      const prevDate = prev && prev[0] && prev[0].round_date;
      if (prevDate) {
        const tpl = await this._req('GET', 'game_rounds', { query: `?round_date=eq.${prevDate}&select=round_code,round_name,draw_time&order=round_code` });
        if (tpl && tpl.length) {
          for (const t of tpl) {
            await this._req('POST', 'game_rounds', { body: { round_code: t.round_code, round_name: t.round_name, round_date: date, draw_time: t.draw_time, status: 'open', created_at: nowIso() } });
          }
          return;
        }
      }
    } catch (e) {}
    const times = ['10:00','11:30','1:00','2:30','4:00','5:30','7:00','8:30'];
    const names = ['Bazi 1','Bazi 2','Bazi 3','Bazi 4','Bazi 5','Bazi 6','Bazi 7','Bazi 8'];
    for (let i=0;i<8;i++){
      await this._req('POST', 'game_rounds', { body: { round_code:String(i+1), round_name:names[i], round_date:date, draw_time:times[i], status:'open', created_at: nowIso() } });
    }
  }
  async listAllResults() {
    const rows = await this._req('GET', 'game_rounds', { query: "?status=eq.drawn&select=*&order=round_date.desc,round_code" });
    return (rows || []).map(r=>({id:r.id,roundCode:r.round_code,roundName:r.round_name,roundDate:r.round_date,drawTime:r.draw_time,status:r.status,resultSingle:r.result_single,resultPatti:r.result_patti,publishedAt:r.published_at}));
  }
  async closeExpiredRounds() {
    const date = todayStr();
    try {
      let rows;
      try {
        rows = await this._req('GET', 'game_rounds', { query: `?round_date=eq.${date}&status=eq.open&select=id,round_code,draw_time,round_date,status_manual` });
      } catch (e) {
        // older databases may not have the status_manual column yet
        rows = await this._req('GET', 'game_rounds', { query: `?round_date=eq.${date}&status=eq.open&select=id,round_code,draw_time,round_date` });
      }
      const now = new Date();
      for (const r of (rows || [])) {
        if (r.status_manual) continue; // admin manually opened it
        const dt = parseDrawDateTime(r.round_date, r.draw_time);
        if (dt && now >= dt) {
          await this._req('PATCH', 'game_rounds', { query: `?id=eq.${encodeURIComponent(r.id)}`, body: { status: 'closed' } });
        }
      }
    } catch (e) {}
  }
  async listRounds({ date }) {
    const d = date || todayStr();
    const rows = await this._req('GET', 'game_rounds', { query: `?round_date=eq.${d}&select=*&order=round_code` });
    return (rows||[]).map(r=>({id:r.id,roundCode:r.round_code,roundName:r.round_name,roundDate:r.round_date,drawTime:r.draw_time,status:r.status,resultSingle:r.result_single,resultPatti:r.result_patti,publishedAt:r.published_at}));
  }
  async getRound(id) {
    const rows = await this._req('GET', 'game_rounds', { query: `?id=eq.${encodeURIComponent(id)}&select=*` });
    if (!rows || !rows.length) return null;
    const r = rows[0];
    return {id:r.id,roundCode:r.round_code,roundName:r.round_name,roundDate:r.round_date,drawTime:r.draw_time,status:r.status,resultSingle:r.result_single,resultPatti:r.result_patti,publishedAt:r.published_at};
  }
  async updateRound(id, { drawTime, roundName, status }) {
    const body = {};
    if (drawTime !== undefined) body.draw_time = drawTime;
    if (roundName !== undefined) body.round_name = roundName;
    if (status !== undefined) { body.status = status; body.status_manual = true; }
    if (Object.keys(body).length) await this._req('PATCH', 'game_rounds', { query: `?id=eq.${encodeURIComponent(id)}`, body });
    return this.getRound(id);
  }
  async createRound({ roundCode, roundName, roundDate, drawTime, status='open' }) {
    const date = roundDate || todayStr();
    const code = String(roundCode || '').trim();
    if (!code) throw new Error('roundCode required');
    const dup = await this._req('GET', 'game_rounds', { query: `?round_code=eq.${encodeURIComponent(code)}&round_date=eq.${date}&select=id` });
    if (dup && dup.length) throw new Error('Bazi ' + code + ' already exists for ' + date);
    const rows = await this._req('POST', 'game_rounds', { body: { round_code: code, round_name: roundName || ('Bazi ' + code), round_date: date, draw_time: drawTime || '00:00', status, created_at: nowIso() } });
    return this.getRound((rows && rows[0] && rows[0].id) || '');
  }
  async deleteRound(id) {
    const rows = await this._req('GET', 'game_rounds', { query: `?id=eq.${encodeURIComponent(id)}&select=id` });
    if (!rows || !rows.length) return false;
    await this._req('DELETE', 'game_rounds', { query: `?id=eq.${encodeURIComponent(id)}` });
    return true;
  }
  _tipRow(r){ return r ? { id:r.id, text:r.text, status:r.status, createdAt:r.created_at, publishedAt:r.published_at } : null; }
  async listTips(){
    try {
      const rows = await this._req('GET', 'tips', { query: `?status=eq.published&select=*&order=published_at.desc` });
      return (rows||[]).map(r=>this._tipRow(r));
    } catch(e) { return []; }
  }
  async listAllTips(){
    try {
      const rows = await this._req('GET', 'tips', { query: `?select=*&order=id.desc` });
      return (rows||[]).map(r=>this._tipRow(r));
    } catch(e) { return []; }
  }
  async getTip(id){
    try {
      const rows = await this._req('GET', 'tips', { query: `?id=eq.${encodeURIComponent(id)}&select=*` });
      return this._tipRow(rows && rows[0]);
    } catch(e) { return null; }
  }
  async createTip(text){
    try {
      const rows = await this._req('POST', 'tips', { body: { text: String(text||'').trim(), status:'draft', created_at: nowIso() } });
      return this.getTip((rows && rows[0] && rows[0].id) || '');
    } catch(e) { throw new Error('tips table missing: ' + e.message); }
  }
  async updateTip(id, { text, status }){
    try {
      const body = {};
      if (text !== undefined) body.text = String(text).trim();
      if (status !== undefined) body.status = status;
      if (Object.keys(body).length) await this._req('PATCH', 'tips', { query: `?id=eq.${encodeURIComponent(id)}`, body });
      return this.getTip(id);
    } catch(e) { return null; }
  }
  async deleteTip(id){
    try {
      const rows = await this._req('GET', 'tips', { query: `?id=eq.${encodeURIComponent(id)}&select=id` });
      if (!rows || !rows.length) return false;
      await this._req('DELETE', 'tips', { query: `?id=eq.${encodeURIComponent(id)}` });
      return true;
    } catch(e) { return false; }
  }
  async publishTip(id){
    try {
      await this._req('PATCH', 'tips', { query: `?id=eq.${encodeURIComponent(id)}`, body: { status:'published', published_at: nowIso() } });
      return this.getTip(id);
    } catch(e) { return null; }
  }
  async unpublishTip(id){
    try {
      await this._req('PATCH', 'tips', { query: `?id=eq.${encodeURIComponent(id)}`, body: { status:'draft', published_at: null } });
      return this.getTip(id);
    } catch(e) { return null; }
  }
  async publishResult(roundId, { resultSingle, resultPatti, adminId }) {
    const round = await this.getRound(roundId);
    if (!round) throw new Error('round not found');
    if (round.status === 'drawn') throw new Error('already drawn');
    const rs = String(resultSingle);
    const rj = String(resultPatti).padStart(2,'0');
    if (!/^\d$/.test(rs)) throw new Error('invalid single');
    if (!/^\d{3}$/.test(rj)) throw new Error('invalid patti');
    const publishedAt = nowIso();
    await this._req('PATCH', 'game_rounds', { query: `?id=eq.${encodeURIComponent(roundId)}`, body: { status:'drawn', result_single:rs, result_patti:rj, published_at:publishedAt, published_by:adminId||null } });
    await this._req('POST', 'game_results', { body: { round_id:roundId, result_single:rs, result_patti:rj, published_at:publishedAt, published_by:adminId||null } });
    // settle plays
    const plays = await this._req('GET', 'game_plays', { query: `?round_id=eq.${encodeURIComponent(roundId)}&status=eq.pending&select=*` });
    for (const p of (plays||[])) {
      let won = false;
      if (p.play_type === 'single' && p.pick === rs) won = true;
      if (p.play_type === 'patti' && p.pick === rj) won = true;
      const payout = won ? (p.play_type === 'single' ? p.points * 9 : p.points * 100) : 0;
      const status = won ? 'won' : 'lost';
      await this._req('PATCH', 'game_plays', { query: `?id=eq.${encodeURIComponent(p.id)}`, body: { status, payout, settled_at: publishedAt } });
      if (won) {
        const w = await this._req('GET', 'wallets', { query: `?user_id=eq.${encodeURIComponent(p.user_id)}&select=balance` });
        const prev = w[0].balance;
        const newBal = prev + payout;
        await this._req('PATCH', 'wallets', { query: `?user_id=eq.${encodeURIComponent(p.user_id)}`, body: { balance: newBal, updated_at: nowIso() } });
        const txId = uid();
        await this._req('POST', 'points_transactions', { body: { id: txId, user_id: p.user_id, type:'play_win', amount: payout, prev_balance: prev, new_balance: newBal, admin_note: `Win on round ${roundId} (${p.play_type} ${p.pick})`, admin_id: adminId||null, created_at: nowIso() } });
      }
    }
    return { roundId, resultSingle: rs, resultPatti: rj, settled: (plays||[]).length };
  }
  async createPlay({ userId, roundId, playType, pick, points }) {
    await this.closeExpiredRounds();
    const round = await this.getRound(roundId);
    if (!round) throw new Error('round not found');
    if (round.status !== 'open') throw new Error('round not open');
    const rdt = parseDrawDateTime(round.roundDate || round.round_date, round.drawTime || round.draw_time);
    if (rdt && new Date() >= rdt) throw new Error('round closed');
    if (playType === 'single' && !/^\d$/.test(pick)) throw new Error('invalid single pick');
    if (playType === 'patti' && !/^\d{3}$/.test(pick)) throw new Error('invalid patti pick');
    const pts = parseInt(points);
    if (!pts || pts <= 0) throw new Error('invalid points');
    if (playType === 'patti') {
      const allowedPoints = [10,15,20,25,30,40,50,60,70,75,80,90,100];
      if (!allowedPoints.includes(pts)) throw new Error('invalid points amount');
    }
    const w = await this._req('GET', 'wallets', { query: `?user_id=eq.${encodeURIComponent(userId)}&select=balance` });
    if (!w || !w.length || w[0].balance < pts) throw new Error('insufficient balance');
    const prev = w[0].balance;
    const newBal = prev - pts;
    await this._req('PATCH', 'wallets', { query: `?user_id=eq.${encodeURIComponent(userId)}`, body: { balance: newBal, updated_at: nowIso() } });
    const playUid = 'PL' + crypto.randomBytes(6).toString('hex').toUpperCase();
    await this._req('POST', 'game_plays', { body: { play_uid: playUid, user_id: userId, round_id: roundId, play_type: playType, pick, points: pts, status:'pending', created_at: nowIso() } });
    const txId = uid();
    await this._req('POST', 'points_transactions', { body: { id: txId, user_id: userId, type:'play_bet', amount: pts, prev_balance: prev, new_balance: newBal, admin_note: `Bet on round ${roundId} (${playType} ${pick})`, created_at: nowIso() } });
    return { playId: playUid, roundId, playType, pick, points: pts, status: 'pending' };
  }
  async listPlays({ userId, roundId, status, limit=200, offset=0 }) {
    let query = `?select=*&order=created_at.desc&limit=${limit}&offset=${offset}`;
    if (userId) query += `&user_id=eq.${encodeURIComponent(userId)}`;
    if (roundId) query += `&round_id=eq.${encodeURIComponent(roundId)}`;
    if (status) query += `&status=eq.${encodeURIComponent(status)}`;
    const rows = await this._req('GET', 'game_plays', { query });
    // fetch rounds for mapping
    const roundIds = [...new Set((rows||[]).map(r=>r.round_id))];
    let roundMap = {};
    if (roundIds.length) {
      const rs = await this._req('GET', 'game_rounds', { query: `?id=in.(${roundIds.map(encodeURIComponent).join(',')})&select=*` });
      for (const r of (rs||[])) roundMap[r.id] = r;
    }
    return (rows||[]).map(r=>{
      const gr = roundMap[r.round_id] || {};
      return {id:r.play_uid,userId:r.user_id,roundId:r.round_id,roundCode:gr.round_code,roundName:gr.round_name,roundDate:gr.round_date,playType:r.play_type,pick:r.pick,points:r.points,status:r.status,payout:r.payout,createdAt:r.created_at,settledAt:r.settled_at,resultSingle:gr.result_single,resultPatti:gr.result_patti};
    });
  }
  async stats() {
    const users = (await this._req('GET','users',{query:'?select=id'}))||[];
    const active = (await this._req('GET','users',{query:"?status=eq.active&select=id"}))||[];
    const blocked = (await this._req('GET','users',{query:"?status=eq.blocked&select=id"}))||[];
    const plays = (await this._req('GET','game_plays',{query:'?select=id'}))||[];
    const pending = (await this._req('GET','game_plays',{query:"?status=eq.pending&select=id"}))||[];
    const won = (await this._req('GET','game_plays',{query:"?status=eq.won&select=id"}))||[];
    const lost = (await this._req('GET','game_plays',{query:"?status=eq.lost&select=id"}))||[];
    const wallets = (await this._req('GET','wallets',{query:'?select=balance'}))||[];
    const totalPoints = wallets.reduce((a,b)=>a+(b.balance||0),0);
    const rounds = (await this._req('GET','game_rounds',{query:'?select=id'}))||[];
    const drawn = (await this._req('GET','game_rounds',{query:"?status=eq.drawn&select=id"}))||[];
    const allPlays = (await this._req('GET','game_plays',{query:'?select=points,payout'}))||[];
    const totalStaked = allPlays.reduce((a,b)=>a+(b.points||0),0);
    const totalPayout = allPlays.reduce((a,b)=>a+(b.payout||0),0);
    return { users:users.length, active:active.length, blocked:blocked.length, plays:plays.length, pending:pending.length, won:won.length, lost:lost.length, totalPoints, rounds:rounds.length, drawn:drawn.length, totalStaked, totalPayout };
  }
}

export function createDB() {
  if (USE_SUPABASE) {
    console.log('Using Supabase backend');
    return new SupabaseDB(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
  }
  // sqlite
  const ROOT = path.resolve(process.cwd(), '..');
  // server.js will pass db instance; but factory called without. We'll handle in server.
  return null;
}

export { SqliteDB, SupabaseDB, USE_SUPABASE };