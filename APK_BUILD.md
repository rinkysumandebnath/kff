# APK Build Guide (Android)

The app is a web app. To make an Android APK, wrap it with **Capacitor**.
You need Android Studio + Android SDK on your computer (Windows/Mac/Linux).

## Prerequisites
- Node.js 22+
- Android Studio (https://developer.android.com/studio) with Android SDK
- Java JDK 17 (bundled with Android Studio)
- A deployed backend URL (see DEPLOY.md) — the APK needs a live API.

## Steps

### 1. Deploy the backend first
Follow DEPLOY.md so you have a public URL like `https://kf-virtual.onrender.com`.

### 2. Point the frontend to your backend
Edit `frontend/index.html` and uncomment + set:
```html
<script>window.FATAFAT_API_BASE = 'https://kf-virtual.onrender.com';</script>
```
Place it BEFORE the api.js script tag.

### 3. Install Capacitor
```sh
cd "C:\Users\Suman\Documents\Default Project\kolkata-fatafat-virtual\frontend"
npm init -y
npm i @capacitor/core @capacitor/cli @capacitor/android
```

### 4. Initialize
```sh
npx cap init "Kolkata Fatafat Virtual" "com.kolkatafatafat.virtual" --web-dir=.
npx cap add android
```

### 5. Sync web assets
```sh
npx cap sync
```

### 6. Open in Android Studio & build APK
```sh
npx cap open android
```
In Android Studio: **Build → Build Bundle(s) / APK(s) → Build APK(s)**.
The APK will be at `android/app/build/outputs/apk/debug/app-debug.apk`.

### 7. Install on phone
Transfer the APK to your phone and install (enable "Install from unknown sources").

## Notes
- For a release (signed) APK, use Android Studio's Generate Signed Bundle/APK with a keystore.
- The app requires internet to reach the backend.
- If you change frontend code, run `npx cap sync` again before rebuilding.
- iOS: use `npx cap add ios` (requires macOS + Xcode).