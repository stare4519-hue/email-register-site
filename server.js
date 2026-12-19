// 自助注册账号邮箱网站
// 功能：邮箱注册（可选验证码）、登录、退出、用户中心、管理员查看用户
// 环境变量：
//   PORT            端口（默认 3000，Render 会自动给）
//   ADMIN_PASSWORD  管理员密码（默认 admin123，上线务必改）
//   SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / SMTP_FROM
//                   发验证码的邮箱配置；不填则跳过验证码、直接注册
//   REQUIRE_CODE    设为 1 时强制验证码（需先配 SMTP）
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const SMTP = {
  host: process.env.SMTP_HOST || '',
  port: Number(process.env.SMTP_PORT || 465),
  user: process.env.SMTP_USER || '',
  pass: process.env.SMTP_PASS || '',
  from: process.env.SMTP_FROM || process.env.SMTP_USER || '',
};
const SMTP_READY = !!(SMTP.host && SMTP.user && SMTP.pass);
const REQUIRE_CODE = process.env.REQUIRE_CODE === '1' && SMTP_READY;

const DATA_FILE = process.env.VERCEL ? '/tmp/data.json' : path.join(__dirname, 'data.json');
function loadData() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return { users: [] }; }
}
function saveData(d) { fs.writeFileSync(DATA_FILE, JSON.stringify(d, null, 2)); }
let db = loadData();

// 密码哈希（scrypt，Node 内置，无需额外依赖）
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return salt + ':' + hash;
}
function verifyPassword(pw, stored) {
  const [salt, hash] = stored.split(':');
  const test = crypto.scryptSync(pw, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(test));
}

// 登录令牌：HMAC 签名、无状态（serverless 多实例通用）
const TOKEN_SECRET = process.env.TOKEN_SECRET || 'dev-secret-change-me';
function makeToken(email) {
  const payload = Buffer.from(email).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  return payload + '.' + sig;
}
function authEmail(req) {
  const t = (req.headers.authorization || '').replace('Bearer ', '');
  const [payload, sig] = t.split('.');
  if (!payload || !sig) return null;
  const expect = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  return Buffer.from(payload, 'base64url').toString();
}

// 验证码（内存，5 分钟有效）
const codes = new Map(); // email -> {code, expires, lastSent}
async function sendCodeMail(email, code) {
  const nodemailer = require('nodemailer');
  const transporter = nodemailer.createTransport({
    host: SMTP.host, port: SMTP.port, secure: SMTP.port === 465,
    auth: { user: SMTP.user, pass: SMTP.pass },
  });
  await transporter.sendMail({
    from: SMTP.from, to: email,
    subject: '您的注册验证码',
    text: `您的验证码是 ${code}，5 分钟内有效。如非本人操作请忽略。`,
  });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// 网站配置（前端据此决定是否显示验证码框）
app.get('/api/config', (req, res) => {
  res.json({ requireCode: REQUIRE_CODE, smtpReady: SMTP_READY });
});

// 发送验证码
app.post('/api/send-code', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: '邮箱格式不正确' });
  if (!SMTP_READY) return res.status(400).json({ error: '本站未配置发信邮箱，无需验证码' });
  const prev = codes.get(email);
  if (prev && Date.now() - prev.lastSent < 60 * 1000)
    return res.status(429).json({ error: '发送太频繁，请 1 分钟后再试' });
  const code = String(crypto.randomInt(100000, 1000000));
  try {
    await sendCodeMail(email, code);
    codes.set(email, { code, expires: Date.now() + 5 * 60 * 1000, lastSent: Date.now() });
    res.json({ ok: true, message: '验证码已发送，请查收邮箱' });
  } catch (e) {
    res.status(500).json({ error: '验证码发送失败，请稍后再试' });
  }
});

// 注册
app.post('/api/register', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const nickname = String(req.body.nickname || '').trim().slice(0, 30);
  const code = String(req.body.code || '').trim();
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: '邮箱格式不正确' });
  if (password.length < 6) return res.status(400).json({ error: '密码至少 6 位' });
  if (db.users.some(u => u.email === email))
    return res.status(400).json({ error: '该邮箱已注册，请直接登录' });
  if (REQUIRE_CODE) {
    const rec = codes.get(email);
    if (!rec || rec.code !== code || Date.now() > rec.expires)
      return res.status(400).json({ error: '验证码错误或已过期' });
    codes.delete(email);
  }
  const user = {
    email, nickname: nickname || email.split('@')[0],
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
  };
  db.users.push(user); saveData(db);
  res.json({ ok: true, token: makeToken(email), user: { email, nickname: user.nickname } });
});

// 登录
app.post('/api/login', (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const user = db.users.find(u => u.email === email);
  if (!user || !verifyPassword(password, user.passwordHash))
    return res.status(400).json({ error: '邮箱或密码错误' });
  res.json({ ok: true, token: makeToken(email), user: { email, nickname: user.nickname } });
});

// 当前用户
app.get('/api/me', (req, res) => {
  const email = authEmail(req);
  if (!email) return res.status(401).json({ error: '未登录' });
  const user = db.users.find(u => u.email === email);
  res.json({ email: user.email, nickname: user.nickname, createdAt: user.createdAt });
});

// 退出
app.post('/api/logout', (req, res) => { res.json({ ok: true }); }); // 无状态令牌，退出由前端清 token

// 管理员：查看全部注册用户（请求头 x-admin-password）
app.get('/api/admin/users', (req, res) => {
  if (req.headers['x-admin-password'] !== ADMIN_PASSWORD)
    return res.status(403).json({ error: '管理员密码错误' });
  res.json({ total: db.users.length, users: db.users.map(u => ({ email: u.email, nickname: u.nickname, createdAt: u.createdAt })) });
});

if (!process.env.VERCEL) app.listen(PORT, () => {
  console.log(`自助注册站已启动: http://localhost:${PORT}`);
  console.log(`验证码: ${REQUIRE_CODE ? '已开启' : '未开启（配 SMTP + REQUIRE_CODE=1 后开启）'}`);
});

module.exports = app;
