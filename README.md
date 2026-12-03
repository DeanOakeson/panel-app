# Panel App

🔗 https://panel-app-tawny.vercel.app/


---

## Tech Stack

- Next.js
- TypeScript
- Firebase Authentication
- Firebase Admin SDK
- Cloud Firestore
- Supabase Storage (file uploads)
- Tailwind CSS
- Vercel

---

## Getting Started

The quickest way to run the app is against the Firebase emulators. They run Auth and Firestore on your machine, so you don't need real keys and nothing touches the production project.

### 1. Install the prerequisites

* Node.js 20.9 or newer
* Java 21 or newer, which the Firestore emulator needs

```bash
winget install Microsoft.OpenJDK.21      # Windows
brew install openjdk@21                  # macOS
sudo apt install openjdk-21-jdk          # Debian/Ubuntu
```

Open a new terminal afterward and check it with `java -version`.

### 2. Clone the repository and install dependencies

```bash
git clone https://github.com/CS-6300-team-1/panel-app.git
cd panel-app
npm install
```

The Firebase CLI is a dev dependency, so `npm install` covers it too.

### 3. Create `.env.local`

Create `.env.local` in the repo root with these values. Don't use the ones in `.env.example` here:

```env
NEXT_PUBLIC_USE_EMULATORS=true
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080

FIREBASE_PROJECT_ID=demo-panel-app
NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-panel-app
NEXT_PUBLIC_FIREBASE_API_KEY=fake-api-key
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=demo-panel-app.firebaseapp.com

# File uploads go to the local storage stub (see step 4)
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_SECRET_KEY=e2e-stub-key
```

The `demo-` prefix keeps the CLI fully offline. The API key can be any string.

### 4. Start the emulators, the storage stub and the app

Run each in its own terminal:

```bash
npm run emulators                                # Auth on 9099, Firestore on 8080, Emulator UI on 4000
node e2e/support/supabase-stub.mjs --port 54321  # file storage for uploads
npm run dev                                      # app on http://localhost:3000
```

The storage stub stands in for Supabase Storage. It keeps uploaded files in memory, so they're gone when it stops. You can skip it if you don't need uploads or downloads.

### 5. Create users

To create an admin, run the seed script while the emulators are running:

```bash
ADMIN_EMAIL=admin@panel-app.test ADMIN_PASSWORD=demo1234 \
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 \
node scripts/seed-admin.mjs
```

It prints an `ADMIN_UID=...` line. Add that line to `.env.local`, so that the admin account can't be changed from the approvals page. `npm run dev` picks up the change by itself. The uid comes from the email, so it's the same on every machine.

Sign in at http://localhost:3000/login with that email and password. You land on the admin panel.

To create students and professors, choose **Sign up** on the login page. A new professor needs an admin's approval, under **Professor requests**, before they can use professor features.

Emulator data is saved to `.emulator-data` when you stop the emulators with Ctrl+C. It loads again on the next start. Delete the folder to start fresh. You'll need to seed the admin again after that.

---

## Running against the real Firebase project

Copy the example file:

```bash
cp .env.example .env.local
```

Then fill in the empty values: `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` (from a Firebase service account), `NEXT_PUBLIC_FIREBASE_API_KEY`, and `SUPABASE_SECRET_KEY`. Ask a teammate for them. Never commit `.env.local`.

Leave out the emulator variables, then run `npm run dev`. This setup reads and writes production data.

---

## Production build

```bash
npm run build
npm start        # serves the build on http://localhost:3000
```

---

## Tests

```bash
npm test         # run once
npm run test:watch
```

Tests use [Vitest](https://vitest.dev/) and need Java 21, like the emulators. `npm test` starts a fresh Auth and Firestore emulator, runs the tests, and shuts the emulators down. Your `.emulator-data` is never touched. Stop `npm run emulators` first, because both use the same ports.

API route tests live in `__tests__/api/` and call the route handler directly with a `Request`.

---

## Browser tests

The end-to-end tests in `e2e/` drive the real app in Chromium with [Playwright](https://playwright.dev/). They cover the professor's grading flow:

* viewing every student's submission, status and file
* grading a submission
* editing a saved grade, and what the student then sees

The `e2e/admin-*.spec.ts` files cover the admin console:

* who may open the admin pages
* the admin panel's counts and course table
* creating, editing and deleting users
* approving and rejecting professor sign-ups
* creating, editing and deleting courses, and changing their rosters
* opening and closing enrollment, and deciding enrollment requests
* the student directory and the course list

### Prerequisites

* Java 21 or newer, for the emulators
* Playwright's Chromium, installed once:

```bash
npx playwright install chromium
```

On a fresh Linux machine, `npx playwright install --with-deps chromium` also installs the system libraries Chromium needs.

### Run them

```bash
npm run test:e2e
```

This starts a fresh Auth and Firestore emulator, then Playwright starts two servers:

* a stub of the Supabase Storage API on port 54321, in `e2e/support/supabase-stub.mjs`, which holds uploaded files in memory
* the app with `next dev` on http://127.0.0.1:3000, pointed at the emulators and the stub

Every variable the app needs is set in `playwright.config.ts`, so `.env.local` is not needed. Before each test, the emulators and the stub are reset and a small course is seeded through the app's own API. Each test then signs in through `/login`.

The command needs ports 3000, 4000, 8080, 9099 and 54321. Stop `npm run dev` and `npm run emulators` first. `npm test` uses the same emulator ports, so don't run both at once.

`npm run test:e2e` doesn't pass extra arguments through to Playwright. To run some of the tests, call the emulators directly:

```bash
npx firebase emulators:exec --project demo-panel-app --only auth,firestore "playwright test -g 'edits a saved grade'"
```

A failed test keeps a screenshot and a trace in `test-results/`. Open the trace with `npx playwright show-trace <path>`, or the report with `npx playwright show-report`.

### How it differs from `npm test`

* `npm test` runs Vitest. It calls API route handlers and library functions directly, with no server and no browser.
* `npm run test:e2e` runs the whole app in a browser, so it also covers pages, components and sign-in. A full run takes about four minutes.

### In CI

The `e2e` job in `.github/workflows/checks.yml` runs these tests on every pull request to `dev` or `main`, beside the lint, build and Vitest job. When it fails, the Playwright report and traces are attached to the run as the `playwright-report` artifact.

---

## Gradebook load test

`npm run test:load` checks that the gradebook API answers in under 2 seconds at a representative size. It runs `scripts/gradebook-load-test.mjs`, which seeds LOAD 2000 through the app's own API:

* 40 students and 20 assignments, with 14 closed, 5 open and 1 with no due date
* a fixed mix of cells that covers every grading state
* one student who leaves the class

The professor then loads `GET /api/classes/{id}/gradebook` once to warm up and 20 more times. The script prints the median, p95 and max, and fails when p95 reaches 2000 ms.

Time a production build, since `next dev` compiles routes on demand. Uploads need storage, so point the app at the e2e storage stub. Run each command in its own terminal:

```bash
npm run build
npx firebase emulators:start --project demo-panel-app --only auth,firestore
node e2e/support/supabase-stub.mjs --port 54321
FIREBASE_PROJECT_ID=demo-panel-app FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SECRET_KEY=e2e-stub-key npx next start --hostname 127.0.0.1
```

These emulators start empty and keep nothing. Create the admin, then run the test:

```bash
ADMIN_EMAIL=admin@panel-app.test ADMIN_PASSWORD=demo1234 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/seed-admin.mjs
npm run test:load
```

Running it again adds only what is missing. `LOAD_TEST_SKIP_SEED=1 npm run test:load` only times the course that is already there.

The load test's servers use ports 3000, 4000, 8080, 9099 and 54321, the same as `npm test` and `npm run test:e2e`. Stop them before running those.

To test a deployed app, see the comment at the top of the script. It covers the environment variables and the production guard.

---

## Backfilling first submissions

Each submission doc stores `firstSubmittedAt` and `firstSubmissionLate`, which record the student's first attempt. A resubmit never changes them. Docs saved before these fields existed lack them.

`POST /api/admin/backfill/first-submissions` fills them in:

* It reads every submission doc and writes the two fields where they are missing.
* It takes them from the oldest attempt in `submissionHistory`, or from the doc's own attempt when there is no history.
* An attempt without a stored `isLate` is measured against the assignment's due date.
* It never changes a doc that already has the fields, so it is safe to run again.

Only an admin can call it. Send an admin's Firebase ID token:

```bash
curl -X POST -H "Authorization: Bearer $ADMIN_ID_TOKEN" https://panel-app-tawny.vercel.app/api/admin/backfill/first-submissions
```

It returns counts, for example `{ "scanned": 120, "updated": 37, "alreadySet": 83, "skipped": 0 }`. `skipped` counts docs with no attempt and docs whose assignment no longer exists.
