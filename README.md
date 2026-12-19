# Ethio Concept Center — Enterprise Admin Dashboard (PWA)

Mobile-first, desktop-responsive **Progressive Web App (PWA)** admin dashboard for **Ethio Concept Center**, ready for one-click **GitHub → Vercel** deployment.

> **Sample Data Mode Included:** When Supabase secrets (`SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY`) are not yet configured, the dashboard automatically loads realistic **sample Ethiopian student, payment, curriculum, leaderboard, and feedback data** so you can test every feature immediately.

---

## Features
- **Operations Overview:** KPI cards, overdue payment (>12h) warning banner, 7-day revenue & signup chart, and active curriculum summary.
- **Payment & Receipt Verification:** Dual-source proxy (`telegram_file_id` & legacy HTTPS storage URLs), pinch/zoom/pan/rotate receipt inspector, duration presets (2h / 7d / 30d / 1y / custom), approve/reject workflows, and CSV export.
- **Student Accounts & Device Locks:** Search by Ethiopian phone (`09...` / `07...`), filter by grade/stream/status, 1-click device lock reset, promotional package grants, suspend/reactivate, and CSV export.
- **Content Health Matrix:** Highlights missing Unit Short Notes across Grades 9–12, parses question breakdowns (`50 questions: 45 practice, 5 exam`), and supports full CRUD.
- **Grade 12 National Exam Leaderboard:** Rankings filtered by stream (`Natural` / `Social`) and subject, with score % and completion time.
- **Feedback & Bug Reports:** Triage queue (`Open` → `In Review` → `Resolved`).
- **Team & Work Distribution (RBAC):** Assign `Super Admin`, `Code Admin`, `Finance Admin`, and `Support Admin` roles with customizable module permissions and email invitation links (`/?invite=<TOKEN>`).
- **Installable PWA:** Includes Web App Manifest, Workbox service worker, `192x192` / `512x512` / maskable / iOS icons, offline banner, and an auto-open install modal shown on launch.

---

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. Without `.env` secrets, you can click **Try Demo Mode** (or claim a password) to explore all modules using sample data.

---

## Vercel Hosting Guide (GitHub → Vercel)

### Step 1: Push to GitHub
```bash
git init
git add .
git commit -m "Initial Ethio Concept Admin PWA"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/ethio-concept-admin.git
git push -u origin main
```
*(Your `.gitignore` automatically protects `.env`, `node_modules/`, and `dist/` from being committed.)*

### Step 2: Import into Vercel
1. Go to [vercel.com/new](https://vercel.com/new) and sign in with GitHub.
2. Select your `ethio-concept-admin` repository and click **Import**.
3. Confirm settings (auto-detected from `vercel.json`):
   - **Framework Preset:** `Vite`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
4. Click **Deploy**. Even before adding API keys, the live site works immediately in **Sample Data Mode**.

### Step 3: Add Production Environment Variables (When Ready)
In **Vercel Project → Settings → Environment Variables**, add:

| Variable | Required for Live Mode | Description |
| :--- | :---: | :--- |
| `ADMIN_SECRET_PASSWORD` | Yes | Strong master passcode to unlock the dashboard |
| `JWT_SECRET` | Yes | Long random string used to sign admin bearer tokens |
| `SUPABASE_URL` | Yes | Your Supabase project URL (`https://xxxx.supabase.co`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Supabase `service_role` private key (server-side only) |
| `TELEGRAM_BOT_TOKEN` | Recommended | Bot token for streaming receipt photos via `telegram_file_id` |
| `HF_TOKEN` | Optional | Hugging Face token for private dataset verification |
| `RESEND_API_KEY` | Optional | Enables automatic email delivery for admin invite links |
| `INVITE_FROM_EMAIL` | Optional | Verified sender address for invite emails (e.g. `Ethio Concept <admin@yourdomain.com>`) |

To persist invited team accounts and roles in Supabase permanently, run **`supabase_admin_team.sql`** once in your **Supabase SQL Editor**.

After adding variables, click **Deployments → Redeploy** on Vercel to switch automatically from **Sample Data Mode** to **Live Production Mode**.

---

## የ Vercel አጫጫን እና አጠቃቀም መመሪያ (በአማርኛ)
1. **ወደ GitHub መጫን:** `git init` ፣ `git add .` ፣ `git commit` እና `git push` በማድረግ ኮዱን ወደ GitHub ያስገቡ (`.env` እና `node_modules/` በ `.gitignore` ተከልክለዋል)።
2. **በ Vercel ማገናኘት:** [vercel.com](https://vercel.com) ላይ ገብተው **Add New → Project** ይበሉ እና GitHub repository ይምረጡ። `vercel.json` ስለተካተተ **Deploy** ብቻ መጫን በቂ ነው።
3. **Sample Data እና API:** ምንም API ቁልፍ ሳያስገቡ ወዲያውኑ በ **Sample Data (Demo Mode)** ሁሉንም ገጾች መሞከር ይችላሉ። ዋናውን ዳታ ለማገናኘት በ Vercel **Settings → Environment Variables** ላይ `ADMIN_SECRET_PASSWORD`, `JWT_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, እና `TELEGRAM_BOT_TOKEN` አስገብተው **Redeploy** ያድርጉ።
4. **PWA Install:** ዌብሳይቱን በስልክ ወይም በኮምፒውተር ሲከፍቱ **Install App** የሚል መልዕክት ይመጣል። በ Android/Chrome ላይ **Install** ይጫኑ፤ በ iPhone Safari ላይ **Share → Add to Home Screen** ይምረጡ።
5. **የስራ ክፍፍል እና Email Invite:** ከ Super Admin ገብተው **Team** የሚለውን በመክፈት ሰዎችን በ email መጋበዝ (`Code Admin`, `Finance Admin`, `Support Admin`) እና የሚያዩትን ገጾች መወሰን ይችላሉ። የቋሚ ዳታቤዝ ማከማቻ ለመጠቀም `supabase_admin_team.sql` ን በ Supabase SQL Editor ውስጥ አንድ ጊዜ ያስኪዱ። ራስ-ሰር email እንዲላክ `RESEND_API_KEY` እና `INVITE_FROM_EMAIL` ያስገቡ (ባያስገቡም Copy የሚደረግ one-time invite link ይሰጣል)።
