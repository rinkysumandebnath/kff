# Database Setup Guide

## Option A — SQLite (default, no setup)
The app uses SQLite automatically. On first run, `database/data.db` is created from `database/schema.sql` and an admin account is seeded (`admin` / `admin123`). No configuration needed.

To reset: stop the server, delete `database/data.db`, restart.

## Option B — Supabase (PostgreSQL, recommended for production)

### 1. Create a Supabase project
Go to https://supabase.com → New Project. Note the Project URL and the **service_role** secret key (Settings → API).

### 2. Run the schema
Open the Supabase SQL Editor and paste the contents of `database/supabase-schema.sql`, then Run. This creates all tables with Row Level Security enabled.

### 3. Configure the backend
Set environment variables before starting the server:

PowerShell:
```
$env:SUPABASE_URL = "https://YOUR_PROJECT.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = "YOUR_SERVICE_ROLE_KEY"
node server.js
```

Bash:
```
export SUPABASE_URL="https://YOUR_PROJECT.supabase.co"
export SUPABASE_SERVICE_ROLE_KEY="YOUR_SERVICE_ROLE_KEY"
node server.js
```

The server auto-detects Supabase and prints `DB mode: Supabase`.

### 4. Seed admin
On first run with an empty `admins` table, the backend seeds `admin` / `admin123`. (Make sure the schema was applied first.)

### Tables
- `admins` — admin accounts
- `users` — user accounts (User ID, password hash, display name, status, created_at)
- `wallets` — virtual points balance per user
- `points_transactions` — permanent transaction log
- `game_rounds` — game rounds / schedule
- `game_plays` — user plays
- `game_results` — published results
- `sessions` — auth sessions

### Security (RLS)
The Supabase schema enables Row Level Security:
- Users can only read their own `users`, `wallets`, `points_transactions`, and `game_plays` rows.
- `game_rounds` and `game_results` are readable by all.
- All writes are performed by the backend using the service role key, which bypasses RLS — this keeps point changes server-controlled.

### Backup
For SQLite: copy `database/data.db`.
For Supabase: use the Supabase dashboard backups or `pg_dump`.