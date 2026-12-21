# Setting up Closer

Everything here is free. It takes about 30–40 minutes the first time, and you only do it once. Do it on your MacBook.

You'll make three things:

1. **A Supabase project**: the database, photo storage and notification sender.
2. **A GitHub repository with GitHub Pages turned on**: this gives the app its web address.
3. **The app on both iPhones**, added to the Home Screen.

---

## 1. Create the Supabase project

1. Go to **supabase.com**, sign up (free, no card), and click **New project**.
2. Give it any name (e.g. `lockit`) and a database password (save it somewhere, though you won't need it day to day). For the **region**, pick one roughly between the two of you.
3. Wait a minute or two while it's created.

### 1a. Create the database

1. Left sidebar → **SQL Editor** → **New query**.
2. Open `supabase/schema.sql` from this project, copy all of it, paste it in, and click **Run**.
   You should see "Success. No rows returned".
3. Do the same with each game's file: `supabase/daily-word.sql` (Daily Word), `supabase/quiz.sql` (Quiz Battle), `supabase/doodle.sql` (Doodle Guess), `supabase/pool.sql` (Pool) and `supabase/daily.sql` (LockIt prompts, Words from the day, Getting to know you).
4. Last, run `supabase/together.sql`. It needs all the files above, so it has to go after them. It adds the Home tab, the red counts, turn reminders and leaving a pair.

### 1b. Turn off email confirmation

So you don't have to wait for confirmation emails:

- **Authentication → Sign In / Providers → Email**: switch **Confirm email** off, then save.

### 1c. Copy two values for later

- **Project Settings → Data API** (or **API**): copy the **Project URL**. It looks like `https://abcdxyz.supabase.co`.
  The part before `.supabase.co` is your **project ref**.
- **Project Settings → API Keys**: copy the **publishable** key (`sb_publishable_…`). On older projects it's called the **anon public** key. Either one works.

Never copy the *secret* or *service_role* key anywhere. The app doesn't need it.

---

## 2. Make your notification keys

1. In Finder, double-click `tools/keys.html` to open it in your browser.
2. Click **Generate keys**. Save the three values in a note on your Mac:
   - `VAPID_PUBLIC_KEY`
   - `VAPID_PRIVATE_KEY` (secret)
   - `CRON_SECRET` (secret)

Only do this once. If you make new keys later, both phones have to turn notifications on again.

---

## 3. Put the app on GitHub Pages

The code is already in your repository, **wpdexter/NoDistance**.

1. Make the repository public: **Settings → General**, scroll to **Danger Zone → Change visibility → Make public**.
   Free GitHub accounts can only use Pages on public repositories. The code has no secrets in it. Your photos and messages live in Supabase, behind your logins.
2. **Settings → Pages**. Under **Build and deployment**, choose **Deploy from a branch**, pick **main** and **/ (root)**, then click **Save**.
3. After a minute or two your app is live at **`https://wpdexter.github.io/NoDistance/`**. That's your **app address**. (The repository keeps its original name, so the address does too. That's fine: the app itself is called Closer.)

---

## 4. Deploy the server function

1. In Supabase: **Edge Functions → Deploy a new function → Via Editor**.
2. Name it exactly **`api`**.
3. Delete the sample code, paste in all of `supabase/functions/api/index.ts`, and click **Deploy**.
4. Open the function's **Details / Settings** and switch **Verify JWT** (also called "Enforce JWT verification") **off**, then save. The function does its own checks.
5. **Edge Functions → Secrets**: add four secrets:

   | Name | Value |
   |---|---|
   | `VAPID_PUBLIC_KEY` | from step 2 |
   | `VAPID_PRIVATE_KEY` | from step 2 |
   | `CRON_SECRET` | from step 2 |
   | `VAPID_SUBJECT` | your app address: `https://wpdexter.github.io/NoDistance/` |

6. Check it: open `https://YOUR-PROJECT-REF.supabase.co/functions/v1/api` in your browser. You should see
   `{"ok":true,"hello":"Closer server is running"}` (or an older name like "LockIt" or "NoDistance" if you deployed before the app was renamed; that's fine).

*(Using the terminal instead? Run `npx supabase login`, then `npx supabase functions deploy api --no-verify-jwt --project-ref YOUR-PROJECT-REF`.)*

---

## 5. Turn on the daily random LockIt

1. Open `supabase/cron.sql` and replace `YOUR-PROJECT-REF` and `YOUR-CRON-SECRET` with your values.
2. Paste it into the **SQL Editor** and click **Run**.
3. Don't commit your edited copy to GitHub, because it contains the cron secret.

This calls the server every 5 minutes. Each day it picks a secret random time (9am–10pm by default, preferring times when you're both awake) and sends both of you the "📸 Time to LockIt!" notification.

---

## 6. Connect the app to Supabase

Edit `config.js` and fill in:

```js
supabaseUrl: "https://YOUR-PROJECT-REF.supabase.co",
supabaseKey: "sb_publishable_...",       // from 1c
vapidPublicKey: "B...",                  // VAPID_PUBLIC_KEY from step 2
```

Upload or commit the change to GitHub. Pages updates within a minute.

---

## 7. Install it on your iPhones

On **your** iPhone:

1. Open your app address in **Safari**.
2. Tap **Share**, then **Add to Home Screen**, then **Add**.
3. Open **Closer from the Home Screen** (not from Safari) and create your account.
4. Tap **Create our space**, then **Send the code** to her.

On **her** iPhone: the same steps, but she taps **Join with a code** and types it in.

Then **each of you**:

5. Go to the **Us** tab, tap **Turn on notifications**, then tap **Allow**.
6. Tap **Send me a test**. A notification should appear within a few seconds.

---

## 8. Lock the door

Once you've both signed up:

- **Authentication → Sign In / Providers**: switch **Allow new users to sign up** off.

Nobody else can make an account after that. Even before you do this, strangers couldn't see your photos (each space is private to its two people), but there's no reason to leave the door open.

---

## 9. (Optional) The Home Screen widget

Each of you, on your own phone:

1. Install **Scriptable** from the App Store (free).
2. In Closer, go to the **Us** tab and tap **Copy widget script**.
3. In Scriptable, tap **+**, paste the script, and name it **LockIt** (tap the title at the top to rename it).
4. Long-press your Home Screen and tap **Edit → Add Widget → Scriptable**. Pick a size, add it, then tap the widget and set **Script** to **LockIt**.

The widget shows your person's latest LockIt and refreshes about every 15 minutes. iOS decides exactly when.

---

## Troubleshooting

**"Send me a test" says the server couldn't reach this phone.**
Tap **Re-connect this phone**. Make sure you opened Closer from the Home Screen icon, not from Safari.

**No notifications at all.**
- Check **iPhone Settings → Notifications → Closer**: it must be allowed.
- Focus modes can hide them.
- If the test returns an error mentioning VAPID, check that the four secrets in step 4 are spelled exactly right, and that the public key in `config.js` matches `VAPID_PUBLIC_KEY`.

**The daily LockIt never arrives.**
Run this in the SQL Editor:
```sql
select status_code, content, created from net._http_response order by created desc limit 5;
```
- `401` means `CRON_SECRET` doesn't match between `cron.sql` and the function's secrets.
- `404` means the function isn't named `api`.
- `{"ok":true,...}` means the timer works. The LockIt only gets scheduled once **both** of you have joined.

**"Couldn't load" on opening the app.**
Re-check the URL and key in `config.js`, and that `schema.sql` ran without errors.

**The Supabase project got paused.**
Free projects pause after about a week with no use. Daily use keeps it awake. If it does pause, click **Restore** in the dashboard. Your data is kept.

---

## Adding a new feature later

When a new feature arrives (like a new game), its notes will say if you need to:
- **run a new `.sql` file** from the `supabase` folder in the SQL Editor, and/or
- **redeploy the server function**: Edge Functions → **api** → **Code**, replace everything with the new `supabase/functions/api/index.ts`, and click **Deploy**. Your secrets and settings stay as they are.

Everything else updates on its own, because the app reloads from GitHub Pages.
