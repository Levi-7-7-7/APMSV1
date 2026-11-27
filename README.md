# APMS: Activity Points Management System

A full-stack web application for MTI that tracks student **activity points** under the SBTE Kerala rules. Students upload certificates, tutors verify and award points, and admins manage the whole system.

This README covers the **web application** in this repository: a React (Vite) frontend and a Node.js/Express/MongoDB backend.

---

## Table of contents

1. [How the system works](#1-how-the-system-works)
2. [Who can do what](#2-who-can-do-what)
3. [Tech stack](#3-tech-stack)
4. [Project structure](#4-project-structure)
5. [Before you start: accounts you need](#5-before-you-start-accounts-you-need)
6. [Setup from the ZIP](#6-setup-from-the-zip)
7. [First-time system setup (do this once)](#7-first-time-system-setup-do-this-once)
8. [User guide: Admin](#8-user-guide-admin)
9. [User guide: Tutor, HOD and Principal](#9-user-guide-tutor-hod-and-principal)
10. [User guide: Student](#10-user-guide-student)
11. [Points rules](#11-points-rules)
12. [CSV file formats](#12-csv-file-formats)
13. [Login, passwords and sessions](#13-login-passwords-and-sessions)
14. [Notifications, offline use and PWA](#14-notifications-offline-use-and-pwa)
15. [Deployment](#15-deployment)
16. [Security checklist](#16-security-checklist)
17. [Troubleshooting](#17-troubleshooting)
18. [API overview](#18-api-overview)

---

## 1. How the system works

```
 ADMIN                         TUTOR                          STUDENT
   |                             |                              |
   | creates batches,            |                              |
   | branches, categories        |                              |
   | creates tutor accounts ---> |                              |
   |                             | adds students (one by one    |
   |                             | or by CSV) ----------------> | receives welcome email
   |                             |                              | with register no. + password
   |                             |                              |
   |                             |                              | logs in, uploads certificate
   |                             | <--- certificate appears --- | (status: pending)
   |                             |                              |
   |                             | approves / rejects /         |
   |                             | reassigns category --------> | gets a push notification;
   |                             |                              | points update automatically
   |                             |                              |
   | <------ ticket forwarded -- | <--- raises support ticket - |
   | resolves tickets,           |                              |
   | views activity log          |                              |
```

**In short:**

1. An **admin** sets up the college data (batches, branches, activity categories) and creates tutor accounts.
2. A **tutor** adds the students of their class. Each student gets a random password by email.
3. A **student** logs in and uploads certificates (image or PDF) for activities.
4. The **tutor** reviews each certificate and approves it (awarding points), rejects it, or moves it to the correct category.
5. The system **recalculates the student's total** using the SBTE Kerala caps (see [Points rules](#11-points-rules)).
6. Anyone can raise a **support ticket**. Student tickets go to the tutor, and the tutor can forward them to the admin.

---

## 2. Who can do what

| Capability | Student | Tutor | HOD | Principal | Admin |
|---|:--:|:--:|:--:|:--:|:--:|
| Log in with | Register no. + password | Email + password | Email + password | Email + password | Email + password |
| Upload / cancel / re-upload own certificates | Yes | | | | |
| See own points and progress | Yes | | | | |
| View students in scope | | Own batch + branch | Whole branch | Whole college | All |
| Add students (single / CSV) | | Yes | View only | View only | Yes |
| Delete students | | Yes (own class) | No | No | Yes |
| Approve / reject / reassign / revert certificates | | Yes (own class) | View only | View only | |
| Raise support tickets | Yes | Yes (to admin) | | | |
| Resolve / forward tickets | | Yes | | | Yes |
| Manage batches, branches, categories | | | | | Yes |
| Create tutor / HOD / principal accounts | | | | | Yes |
| Create other admins | | | | | Yes |
| View and export activity log | | | | | Yes |
| Profile photo, theme (Light / Dark / Teal) | Yes | Yes | Yes | Yes | Yes |

**Tutor-side account types** (all log in through the same screen under "Tutor"):

| Role | Batch | Branch | Access |
|---|---|---|---|
| `tutor` | required | required | One class (one batch in one branch). Can modify records. |
| `hod` | must be blank | required | Every batch of one branch. **View-only.** |
| `principal` | must be blank | must be blank | Whole college. **View-only.** |

The backend rejects any other combination, so an account can never end up half-configured.

---

## 3. Tech stack

**Backend** (`activity-points-backend`)
- Node.js 20 or newer (22 recommended), Express 5, MongoDB with Mongoose
- JWT authentication, bcryptjs password hashing
- Multer (uploads), csv-parser (CSV import)
- ImageKit (certificate and photo storage)
- Firebase Admin (push notifications)
- Brevo / Sendinblue (emails)
- Helmet, CORS, express-rate-limit, Morgan

**Frontend** (`activity-points-frontend`)
- React 19, Vite, React Router 6, Axios
- Firebase Web SDK (push), Material UI, Framer Motion, Lucide icons
- ExcelJS / XLSX, jsPDF + AutoTable, html2canvas (exports)
- Installable PWA with offline caching

---

## 4. Project structure

```
APMSV1-main/
├── activity-points-backend/
│   ├── index.js                 # Express app entry point
│   ├── config/db.js             # MongoDB connection (uses MONGO_URI)
│   ├── models/                  # Student, Tutor, Admin, Batch, Branch,
│   │                            # Category, Certificate, Ticket, ActivityLog
│   ├── routes/                  # API routes (see section 18)
│   ├── controllers/             # auth, upload, certificate logic
│   ├── middleware/              # auth.js (student), tutorAuth.js, adminAuth.js
│   ├── utils/                   # calcPoints.js, tutorRoleRules.js, emails,
│   │                            # ImageKit, FCM push, activity log
│   ├── createAdmin.js           # break-glass script to create an admin
│   ├── seedCategories.js        # loads the SBTE Kerala points table
│   ├── seedData.js              # sample batches/branches (optional)
│   ├── scripts/                 # one-off data migration scripts
│   └── .env.example
└── activity-points-frontend/
    ├── src/
    │   ├── App.jsx              # all routes
    │   ├── pages/               # Login, Dashboard, AdminPanel, TutorDashboard...
    │   ├── layouts/StudentLayout.jsx
    │   ├── components/          # route guards, ConfirmDialog, modals...
    │   ├── context/             # Auth and Theme providers
    │   └── css/                 # theme.css holds the shared design tokens
    ├── public/                  # service worker, icons, manifest, _redirects
    └── .env.example
```

---

## 5. Before you start: accounts you need

The app depends on four free-tier services. Create these first and keep the keys handy.

| Service | Used for | What you need from it |
|---|---|---|
| **MongoDB Atlas** | Database | A connection string (`MONGO_URI`). Under *Network Access* allow your IP (and `0.0.0.0/0` when hosting on Render). |
| **ImageKit** | Storing certificates and profile photos | Public key, private key, URL endpoint |
| **Brevo** (Sendinblue) | Welcome emails and password-reset OTPs | An API key and a **verified sender email** |
| **Firebase** | Push notifications | A service-account JSON (backend) and a Web App config plus VAPID key (frontend), both from the **same Firebase project** |

Also install **Node.js 20+** and **Git** on your computer.

---

## 6. Setup from the ZIP

### Step 1: Unzip

```bash
unzip APMSV1-main.zip
cd APMSV1-main
```

### Step 2: Backend

```bash
cd activity-points-backend
npm install
cp .env.example .env        # on Windows: copy .env.example .env
```

Open `.env` and fill it in:

```env
PORT=5000
MONGO_URI=mongodb+srv://<user>:<password>@<cluster>/<dbname>
JWT_SECRET=<a long random string, 32+ characters>
FRONTEND_URL=http://localhost:5173

BREVO_API_KEY=<your brevo key>
FROM_EMAIL=<verified sender email>
FROM_NAME=Activity Points System

IMAGEKIT_PUBLIC_KEY=<...>
IMAGEKIT_PRIVATE_KEY=<...>
IMAGEKIT_URL_ENDPOINT=https://ik.imagekit.io/<your_id>

# The ENTIRE Firebase service-account JSON pasted as ONE line
FIREBASE_SERVICE_ACCOUNT_JSON={"type":"service_account", ...}
```

> Generate a strong secret with: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`

Start the backend:

```bash
npm run dev      # development (auto-restart)
# or
npm start        # production style
```

You should see:

```
[FCM] Firebase Admin initialised OK.
Server running on port 5000
✅ MongoDB Connected
```

Open `http://localhost:5000` and you should see `{"message":"Activity Points API is running"}`.

### Step 3: Frontend

In a second terminal:

```bash
cd activity-points-frontend
npm install
cp .env.example .env
```

Fill in `.env`:

```env
VITE_API_URL=http://localhost:5000/api

VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
VITE_FIREBASE_VAPID_KEY=
```

Where to find the Firebase values:
- **Web App config:** Firebase Console, then Project Settings, then General, then *Your apps*, then the Web app (`</>`).
- **VAPID key:** Project Settings, then Cloud Messaging, then *Web configuration*, then *Generate key pair*. It is public and safe to ship to the browser.

Start the frontend:

```bash
npm run dev
```

Open **http://localhost:5173**.

Other frontend commands: `npm run build` (production build), `npm run preview` (test the build), `npm run lint`.

> If you skip the Firebase values, the app still works. Only push notifications are disabled.

---

## 7. First-time system setup (do this once)

Do these in order. Each step depends on the one before it.

### 7.1 Create the first admin

**Option A: script (recommended).** From `activity-points-backend`:

```bash
ADMIN_EMAIL=you@college.edu ADMIN_PASSWORD='choose-a-strong-password' node createAdmin.js
```

On Windows PowerShell:

```powershell
$env:ADMIN_EMAIL="you@college.edu"; $env:ADMIN_PASSWORD="choose-a-strong-password"; node createAdmin.js
```

**Option B: API.** `POST /api/admin/auth/register` with `{ "email": "...", "password": "..." }`. This works **without a login only when no admin exists yet**. After that it requires an admin token.

> **Important:** if you deploy an empty database to a public URL, create the first admin immediately. Until one exists, anyone who finds the endpoint could register themselves as admin.

### 7.2 Load the activity categories

The SBTE Kerala points table lives in `seedCategories.js`:

```bash
node seedCategories.js
```

> **Warning:** this script runs `Category.deleteMany({})` first, so it **wipes all existing categories** before inserting. Run it only on a fresh database. After that, adjust categories from the Admin panel.

### 7.3 Create batches and branches

Log in as admin and create these in the Admin panel:
- **Batches**, for example `2024-2027`
- **Branches**, for example `Computer Engineering`

Use the Admin panel rather than `seedData.js`. That script contains sample data only and does not load your `.env` file.

### 7.4 Create tutor accounts

In the Admin panel, add tutors one by one or by CSV (see [CSV formats](#12-csv-file-formats)). Remember the role rules: a `tutor` needs a batch and a branch, an `hod` needs only a branch, and a `principal` needs neither.

### 7.5 Tutors add students, then students log in

Tutors add their students. Each student receives a welcome email with their **register number** and a **random 10-character password**. They can change it any time (see [section 13](#13-login-passwords-and-sessions)).

---

## 8. User guide: Admin

**Log in:** open the site, choose **Admin**, and enter your email and password.

The Admin panel (`/admin`) lets you:

- **Tutors:** create tutor / HOD / principal accounts (single or CSV), reassign their role, batch and branch, and delete them.
- **Students:** list, create (needs batch and branch), edit and delete students. Deleting a student also removes their certificate files and profile photo from ImageKit.
- **Batches and branches:** create and delete. Deleting a batch or branch removes only that record. To clear out a passed-out batch, use **delete batch students**: it removes every student in the batch (optionally only one branch), along with their certificates, profile photos and the batch's certificate folder on ImageKit. This cannot be undone.
- **Categories:** add or edit categories, subcategories and levels, with their fixed points, prize-based points and maximums.
- **Admins:** create other admin accounts and delete them. If you delete your own account you are logged out.
- **Tickets:** see tickets forwarded by tutors or raised by tutors, and resolve them.
- **Activity log:** a read-only history of who did what (logins, student created, certificates approved and so on). You can filter by who acted (student, tutor, admin), by action, by text search and by date range, and export the result to CSV.
- **Profile and appearance:** profile photo and theme.

Logging out shows a confirmation dialog.

---

## 9. User guide: Tutor, HOD and Principal

**Log in:** open the site, choose **Tutor**, and enter your email and password.

If you see *"Your account isn't fully set up"*, your batch or branch is missing for your role. Ask an admin to fix it.

### Tutor (one class, full access)

- **Students tab:** the list of students in your batch and branch, with search by name and register number, sorting, and PDF and Excel export. Open a student to see their certificates and points.
- **Add student:** enter name, register number, email and whether they are a lateral-entry student. The system creates the account, emails the password, and also shows the password to you once in case the email fails.
- **Upload CSV:** add many students at once (see [CSV formats](#12-csv-file-formats)). You get a summary with created accounts, emails sent and any failed rows.
- **Pending certificates:** review each uploaded certificate:
  - **Approve:** points are calculated from the category, subcategory, level and prize.
  - **Reject:** the student sees it as rejected and can re-upload the file.
  - **Reassign:** move it to the correct category or subcategory (for example when a student picked "Others"). Certificates in "Others" must be reassigned before they can be approved.
  - **Revert to pending:** undo an earlier approval or rejection.
- **Approved certificates:** history of what you approved.
- **Tickets:** resolve student tickets, or **forward** them to the admin. You can also raise your own request to the admin.
- **Delete student:** removes the student and their files (only within your own class).

### HOD and Principal (view-only)

The same screens, but **read-only**. Any attempt to add, delete, approve or reject returns *"HOD and Principal accounts have view-only access"*. An HOD sees the whole branch and a Principal sees the whole college.

---

## 10. User guide: Student

**Log in:** open the site, keep **Student** selected, and enter your **register number** and password (the one from the welcome email).

- **Dashboard:** your total points and your progress toward the pass mark (60 points for regular entry, 40 for lateral entry).
- **Upload certificate:** choose the category and subcategory, then (for competitions) the level and prize type, add the event name and dates, and attach the file.
  - Allowed files: **image or PDF, up to 5 MB**.
  - The points you would get are shown before approval, but they are only final after the tutor approves.
- **My certificates:** see each certificate's status (`pending`, `approved`, `rejected`).
  - You can **cancel** a certificate while it is pending.
  - If it was **rejected**, you can **re-upload** a new file on the same record.
- **Tickets:** raise a support ticket (optionally with a photo). It goes to your tutor, who may forward it to the admin.
- **Profile:** upload or remove your photo, see your tutor and staff.
- **Points explained:** an in-app summary of the rules.
- **Appearance:** switch between Light, Dark and Teal themes.
- **Forgot password:** from the login page, choose *Reset / Forgot Password*. An OTP is emailed to you (valid for 10 minutes).

---

## 11. Points rules

Implemented in `activity-points-backend/utils/calcPoints.js` (SBTE Kerala, Annexure 1):

| Rule | Regular student | Lateral entry |
|---|---|---|
| Points needed to pass | **60** | **40** |
| Maximum from any one category | **40** | **30** |

**Exceptions and special cases**
- Categories with their own ceiling in the SBTE table override the generic 40. For example **NCC and NSS cap at 50** for regular students. For lateral-entry students the cap is the lower of the category cap and 30.
- **Arts, Sports and Games:** participation and position awards are **not added together**. Only the **highest single award** in that category counts.
- Totals are recalculated from scratch after every approve, reject, reassign or revert, so they cannot drift.

The categories, subcategories and their points come from the database (seeded from `seedCategories.js` and editable by the admin).

---

## 12. CSV file formats

The first row must be the header, spelled exactly as shown. Use UTF-8 text files.

### Students (uploaded by a tutor)

```csv
name,registerNumber,email,isLateralEntry
Anu Joseph,2201001,anu@example.com,false
Rahul K,2201002,rahul@example.com,true
```

- `name`, `registerNumber` and `email` are required.
- `isLateralEntry` accepts `true`, `yes` or `1` (any case). Anything else means a regular student.
- All students are placed in the tutor's own batch and branch.
- Register numbers and emails must be unique. Duplicates are skipped and reported by row number.

### Tutors (uploaded by an admin)

```csv
name,email,password,role,batch,branch
Asha M,asha@college.edu,Temp#1234,tutor,2024-2027,Computer Engineering
Dr Ravi,ravi@college.edu,Temp#5678,hod,,Computer Engineering
Principal Name,principal@college.edu,Temp#9999,principal,,
```

- `batch` and `branch` are matched by **name** (not case sensitive) against existing records, so create them first.
- Rows that break the role rules are skipped and listed in the result. Nothing is created half-configured.

---

## 13. Login, passwords and sessions

| Role | Login ID | Reset method |
|---|---|---|
| Student | Register number | OTP emailed (10 minutes) |
| Tutor / HOD / Principal | Email | OTP emailed (10 minutes) |
| Admin | Email | Admin forgot-password flow |

- Passwords are hashed with bcrypt. New passwords must be at least 8 characters.
- New students get a random 10-character password (letters and digits, without look-alike characters).
- Sessions use a JWT stored in the browser: `token` (student), `tutorToken` (tutor) and `adminToken` (admin).
- **Tokens do not expire.** A user stays signed in until they press **Logout** (or clear browser data). To force every user to sign in again, change `JWT_SECRET` and restart the backend.
- Logout asks for confirmation, clears the push token, local data and offline caches, then returns to the login page.

---

## 14. Notifications, offline use and PWA

- **Push notifications** (certificate approved or rejected, new certificate uploaded, ticket updates) use Firebase Cloud Messaging. Only the **most recently logged-in device** of an account receives pushes.
- The backend service account and the frontend web config must belong to the **same Firebase project**, otherwise sending fails with `messaging/mismatched-credential`.
- The app registers one service worker (`public/firebase-messaging-sw.js`) that handles push and **offline caching**, so the app can open and show last-known data without a connection.
- The site is installable as a PWA (manifest and icons are in `public/`).

---

## 15. Deployment

### Backend (example: Render Web Service)

| Setting | Value |
|---|---|
| Root directory | `activity-points-backend` |
| Build command | `npm ci` |
| Start command | `npm start` |
| Node version | 22 (set `NODE_VERSION` if needed) |
| Environment | every variable from `.env`, set in the Render dashboard |

Use `npm ci`, **not** `yarn`. The project has a `package-lock.json` and no `yarn.lock`, so yarn ignores the lockfile and installs newer package versions that need a newer Node version, which fails the build.

Set `FRONTEND_URL` to your deployed frontend address. On the free plan the server sleeps when idle, so the first request after a break can take 30 to 60 seconds. Put the database and server in nearby regions for speed.

### Frontend (Netlify, Render Static Site, Vercel and others)

1. Set the environment variable `VITE_API_URL` to `https://<your-backend-host>/api` and the `VITE_FIREBASE_*` variables.
2. Build command: `npm run build`. Publish directory: `dist`.
3. Single-page-app routing: `public/_redirects` (`/* /index.html 200`) already handles this on Netlify and Render. On Vercel add a rewrite of all paths to `/index.html`.

> `VITE_*` values are baked in at build time. After changing them, rebuild and redeploy the frontend.

---

## 16. Security checklist

Do these before real students use the system:

- [ ] Use a long random `JWT_SECRET` and never commit `.env` or Firebase key files (they are already in `.gitignore`).
- [ ] Create the first admin immediately after deploying (see 7.1).
- [ ] **Restrict CORS.** The backend currently allows every origin (`app.use(cors())` in `index.js`). Limit it to your frontend URL.
- [ ] **Add a stricter rate limit on login and password-reset routes.** Right now only a general 200 requests per 15 minutes applies.
- [ ] Delete leftover files in `activity-points-backend/uploads/` (temporary CSVs) and add `uploads/` to `.gitignore`.
- [ ] Keep regular MongoDB backups.
- [ ] Remember that non-expiring tokens stay valid if stolen. Rotate `JWT_SECRET` if a device is lost.
- [ ] Do not run `npm audit fix --force`. It can upgrade packages to breaking versions.

---

## 17. Troubleshooting

| Problem | Likely cause and fix |
|---|---|
| Build fails on Render with `engine "node" is incompatible` | The build used yarn. Change the build command to `npm ci`. |
| `MongoDB connection failed` | Wrong `MONGO_URI`, or your IP is not allowed in Atlas *Network Access*. |
| Browser shows CORS or network errors | `VITE_API_URL` is wrong, the backend is asleep or down, or CORS was restricted to a different URL. |
| Student never got the welcome email | The `FROM_EMAIL` is not a verified sender in Brevo, or `BREVO_API_KEY` is wrong. The tutor still sees the password once after adding a single student. |
| No push notifications | Backend and frontend use different Firebase projects, `VITE_FIREBASE_*` is missing, the user denied notification permission, or they logged in on another device since. |
| Tutor sees "account isn't fully set up" | Their role/batch/branch combination is invalid. An admin must reassign it. |
| "HOD and Principal accounts have view-only access" | Expected. Those roles cannot change data. |
| CSV rows fail | Header names are misspelled, the batch or branch name does not exist, or the register number or email is a duplicate. Check the row messages in the result. |
| Certificate upload fails | The file is not an image or PDF, or it is larger than 5 MB. Check the ImageKit keys. |
| Frontend changes to `.env` do nothing | Restart `npm run dev`, or rebuild for production. |
| Everyone was logged out | `JWT_SECRET` was changed. This is expected. |

---

## 18. API overview

Base URL: `/api`. Student routes use the student token, tutor routes the tutor token, admin routes the admin token.

| Prefix | Purpose |
|---|---|
| `/api/auth` | Student login, forgot/reset/change password |
| `/api/students` | Student profile, photo, dropdown data, my tutor/staff, push token |
| `/api/tutors` | Tutor login, students (list/add/CSV/delete), certificates (list/approve/reject/reassign/revert), profile, push token, password reset |
| `/api/certificates` | Student upload, re-upload, list own, cancel |
| `/api/categories` | Categories, subcategories and levels (read) |
| `/api/meta` | Batches and branches (read) |
| `/api/admin/auth` | Admin login, register, admins list/delete, profile, password reset |
| `/api/admin` | Tutors, students, batches, branches and categories management, activity logs (`/logs`, `/logs/export`) |
| `/api/tickets` | Student, tutor and admin ticket flows, unread counts, notifications |

Health check: `GET /` returns `{"message":"Activity Points API is running"}`.

---

*This README was written from the code in the ZIP. If you change the code (routes, roles, rules), update the matching section.*
