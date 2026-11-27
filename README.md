# Kolkata Fatafat Virtual Game

A mobile-first, responsive web application inspired by the Kolkata Fatafat number game concept.
**Strictly for entertainment and practice using virtual points only.** No real money, no deposits, no withdrawals, no payment gateway, no cash prizes, no point-to-money conversion.

## Features
- User login (User ID + password), accounts created only by Admin.
- Admin panel: create users, generate unique User IDs, reset passwords, add/deduct virtual points, block/unblock, view plays/transactions, publish results, edit schedules, export CSV, dashboard stats.
- Game: Single digit (0-9) and Patti (000-999) practice plays with virtual points.
- Result system: Admin manually publishes results; plays auto-settle (Single 9x, Patti 100x).
- Permanent points transaction log.
- Virtual-points-only safety notice on every page.

## Tech Stack
- Frontend: Vanilla HTML/CSS/JS (mobile-first, PWA-ready).
- Backend: Node.js 22+ (built-in `http`, `node:sqlite`, `node:crypto`). No npm dependencies.
- Database: SQLite by default (runs out of the box). Supabase (PostgreSQL) supported via env vars + provided schema.

## Run (single server serves frontend + API)
```sh
cd kolkata-fatafat-virtual/backend
node server.js
# open http://localhost:8100
```
Requires Node.js 22+.

## Default admin account
- Username: `admin`
- Password: `admin123`
Login via the "Admin login" tab on the login page.

## Folder Structure
```
kolkata-fatafat-virtual/
  backend/        Node.js API server (server.js, db.js, package.json)
  frontend/       Static frontend (index.html, css/, js/, manifest.json)
  database/       schema.sql (SQLite), supabase-schema.sql (PostgreSQL + RLS)
  README.md, INSTALL.md, ADMIN_GUIDE.md, DB_SETUP.md
```

## Safety Notice
Virtual points only. This application is for entertainment and practice purposes. Virtual points have no monetary value.