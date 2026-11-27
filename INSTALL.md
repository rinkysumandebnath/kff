# Installation Guide (Beginner Friendly)

## 1. Prerequisites
- **Node.js 22 or newer** — download from https://nodejs.org
  - Verify: `node --version` should print `v22.x` or higher.
- A modern browser (Chrome / Edge / Firefox).
- (Optional, for Supabase) A Supabase account.

No `npm install` is needed — the backend uses only Node.js built-in modules.

## 2. Get the code
Place the `kolkata-fatafat-virtual` folder somewhere convenient, e.g.
`C:\Users\YourName\Documents\kolkata-fatafat-virtual`.

## 3. Run the app (SQLite mode — default)
Open a terminal / PowerShell:

```
cd "C:\Users\YourName\Documents\kolkata-fatafat-virtual\backend"
node server.js
```

You should see:
```
Seeded admin: admin / admin123
Kolkata Fatafat Virtual server running on http://localhost:8100
DB mode: SQLite
```

Open your browser at **http://localhost:8100**.

## 4. Login
- Click "User Login" tab for players (needs an admin-created account).
- Click "Admin Login" tab → username `admin`, password `admin123`.

## 5. (Optional) Use a different port
```
PORT=9000 node server.js
```
(On Windows PowerShell: `$env:PORT=9000; node server.js`)

## 6. (Optional) Use Supabase instead of SQLite
See `DB_SETUP.md`. Set environment variables before starting:
```
# PowerShell
$env:SUPABASE_URL="https://YOUR_PROJECT.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY="YOUR_SERVICE_ROLE_KEY"
node server.js
```
The server auto-detects Supabase when both variables are set.

## 7. Android / Mobile install (optional)
The frontend is a PWA. You can wrap it with Capacitor:
```
cd frontend
npm init -y
npm i @capacitor/core @capacitor/cli @capacitor/android
npx cap init "KF Virtual" "com.kf.virtual" --web-dir=.
npx cap add android
npx cap sync
npx cap open android
```
Build the APK in Android Studio.

## 8. Troubleshooting
- **Port in use**: `Get-Process node | Stop-Process -Force` (PowerShell), then restart.
- **DB error**: delete `database/data.db` and restart (re-seeds admin).
- **Node version error**: install Node 22+.
- **Blank page**: always open via `http://localhost:8100`, not by double-clicking the HTML file.