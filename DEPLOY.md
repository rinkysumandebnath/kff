# Publish / Deploy Guide

## Recommendation
For production, use **Supabase** as the database (SQLite file may be wiped on redeploy on many hosts).
Follow `DB_SETUP.md` → Option B first, then come back here.

## Option 1 — Render (easiest, free tier available)

1. Push the project to a GitHub repository.
2. Go to https://render.com → New → Web Service → connect your repo.
3. Settings:
   - **Root Directory**: (leave blank, or set to repo root)
   - **Build Command**: (leave blank — no npm install needed)
   - **Start Command**: `node backend/server.js`
   - **Environment**: Node
4. Add Environment Variables:
   - `SUPABASE_URL` = your Supabase project URL
   - `SUPABASE_SERVICE_ROLE_KEY` = your service role key
   - `PORT` = 10000 (Render provides PORT automatically; the app reads it)
5. Deploy. Render gives you a public URL like `https://kf-virtual.onrender.com`.

## Option 2 — Fly.io

```sh
fly launch --no-deploy
# edit fly.toml: internal_port = 8100, cmd = ["node","backend/server.js"]
fly secrets set SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=...
fly deploy
```

## Option 3 — VPS (DigitalOcean / Hetzner / EC2)

```sh
# on the server
git clone <your-repo>
cd kolkata-fatafat-virtual/backend
# install node 22+ (nvm recommended)
npm install -g pm2
pm2 start server.js --name kf-virtual
pm2 save
pm2 startup
```
Put Nginx in front for HTTPS:
```
server {
  listen 443 ssl;
  server_name yourdomain.com;
  location / {
    proxy_pass http://127.0.0.1:8100;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
  }
}
```

## Option 4 — Docker

Create `Dockerfile` at project root:
```dockerfile
FROM node:22-alpine
WORKDIR /app
COPY . .
ENV PORT=8100
EXPOSE 8100
CMD ["node","backend/server.js"]
```
Build & run:
```sh
docker build -t kf-virtual .
docker run -p 8100:8100 -e SUPABASE_URL=... -e SUPABASE_SERVICE_ROLE_KEY=... kf-virtual
```

## After deploying
- Open your public URL → Admin login `admin` / `admin123`.
- Go to **Settings → Change Admin Password** immediately.
- Create users from the Users tab.
- Share the public URL with users.

## Notes
- The backend serves the frontend too, so one deployment covers everything.
- For SQLite mode on a host without persistent disk, data will reset on redeploy — use Supabase for production.
- Make sure HTTPS is enabled (required for PWA install and secure cookies).