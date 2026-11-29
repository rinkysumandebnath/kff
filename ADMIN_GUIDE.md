# Admin Operating Guide

Login as Admin (username `admin`, password `admin123`) via the "Admin login" tab. Change the default password after first login from **Settings → Change Admin Password** in the admin panel.

## Admin Dashboard
Shows totals: users, active, blocked, plays, pending, won, lost, total points, total staked, total payout, rounds, drawn.

## Create a User
1. Go to **Users** → click **+ Create User**.
2. Enter Display Name, Starting Virtual Points (default 1000), Status (Active/Blocked).
3. Click Confirm. A popup shows the generated **User ID** and **Password** — share these with the user. The password is shown only once.

## Search Users
Use the search box on the Users page (by User ID or display name).

## Add / Deduct Virtual Points
1. Users → click **Points** on a user.
2. Choose Add or Deduct, enter Amount, add an Admin Note (optional).
3. Confirm. Balance updates and a transaction log entry is created.

## Block / Unblock a User
Click **Block** (or **Unblock**) on the user row. Blocked users cannot log in.

## Reset a Password
Click **Reset PW** on the user row. Enter a new password or leave blank (auto-generate is not supported in UI; enter a password manually).

## View a User's History
Click **View** on the user row to see profile, recent plays and transactions.

## Publish a Game Result
1. Go to **Rounds & Results**.
2. For an open round, enter **Single** (one digit 0-9) and **Patti** (three digits 000-999).
3. Click **Publish Result**. All pending plays for that round are settled:
   - Single match → 9x stake payout.
   - Patti match → 100x stake payout.
   - Otherwise lost (no payout).
   - Wallets and transaction logs updated automatically.

## Edit Game Schedules
On the Rounds page, edit the time field and click **Save Time**. Use **Rename** to change the round name.

## Add or Remove a Bazi
- **Add**: at the top of **Rounds & Results**, fill **Code**, **Name** (optional) and **Time**, then click **+ Add Bazi**.
- **Remove**: click **Remove** on a Bazi card (confirm). Its plays/results are deleted too.
- All Bazis open automatically every day. Bazis you add or remove stay added/removed on the following days.

## View All Plays
Go to **All Plays** for a full list of every user's plays.

## View Transactions
Go to **Transactions** for the complete points transaction log.

## Export Reports
Go to **Export CSV** and download Users / Plays / Transactions CSV files.

## Important Rules
- Only Admin can create users or change points.
- Results are never auto-generated — Admin publishes them manually.
- Virtual points have no monetary value. Never promise cash rewards.