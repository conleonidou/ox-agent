# Welcome and setup: design proposal

Status: **Approved by the owner, 10 November 2026** (decisions W1–W12 as written, section 8; the open questions of section 9 keep the note's assumptions: notifications are offered in setup but not counted, no check action, bank messages stay out of setup). Not built yet.

Written against: `main` at `80e8cd4` (after PR #77).

## 1. What the owner asked for

On 10 November 2026 the owner asked to make OX easy for an average person to start.

Today a new person lands on home. Setup is two optional sheets, and both are hard:

- **Apple Pay recording** means building a Shortcuts Wallet automation by hand, or adding the ready-made iCloud shortcut and then building the automation around it.
- **Visit recording** needs Always and Precise location, and the sheet has four switches.

OX also takes days to be useful ("Learning · 1 of about 4 purchases"), and when something goes wrong it says nothing:

- A 10-minute fuel stop never becomes a visit. The purchase there gets no pin on the map, and nothing explains why.
- A Shortcuts automation that stops running looks exactly like a person who hasn't bought anything.

This note designs three things, and nothing beyond them:

1. **Welcome screens** before first use (section 3).
2. **Guided setup with a clear goal**, where each step is checked and says whether it works (section 4).
3. **Value on day one, and explained gaps** (sections 5 and 6).

## 2. What exists and is reused

| Today | Where | Reused as |
| --- | --- | --- |
| `setupSteps()`: Apple Pay done once a purchase reached OX, visits done when recording is on with Always and Precise | `mobile/src/core/setup/steps.ts` | The source of every step's state, extended in W6 |
| **Set up OX** card on home: two rows, Set up / Review / Fix, "1 of 2 done", a progress bar | `mobile/src/components/setup-card.tsx` | Kept. It opens the guided setup at the first step that isn't working (W9) |
| Apple Pay sheet: ready-made steps when `SHORTCUT_LINK` is set, manual steps otherwise, **Add the shortcut** and **Open Shortcuts** | `mobile/src/app/wallet-setup.tsx` | The step texts and both buttons move into the setup page unchanged. The sheet stays as the place to review it |
| Visit sheet: `stepOf()` states (start, needsAlways, needsPrecise, blocked, ready, recording), **Continue** asks iOS for Always, **Open Settings**, "Last visit" | `mobile/src/app/visit-setup.tsx` | The same states and fixes on the setup page. The sheet keeps the switches and the visit list |
| Notifications: off until turned on, `setNotifications(true)` asks iOS, then posts OX's welcome | `mobile/src/state/life-graph.tsx`, Privacy Center | The third setup step calls the same function |
| Unread Apple Pay purchases with their reason | `UnreadPurchasesCard`, `unreadPurchases()` | Names the fix when the shortcut passes empty fields (W6) |
| Approximate pin after one paid visit (G6), anchor reasons `NOT_ENOUGH_PURCHASES`, `SCATTERED`, `AMBIGUOUS`, visit reasons `TOO_SHORT`, `INACCURATE` | `mobile/src/core/visits/` | The explained gaps of section 6 |

Nothing in this design sends anything, adds a dependency or opens a URL other than the reviewed iCloud shortcut link and `shortcuts://` (already used). Pages scroll with React Native's own paging `ScrollView`, so no pager library is needed.

## 3. Welcome screens

### 3.1 What Apple's guidelines say, and how this applies them

The apple-hig skill (release 2026-09-27, Apple snapshot 2026-09-12) was loaded for onboarding, privacy, page controls, writing, feedback, buttons and accessibility. The rules this note relies on:

| Apple rule (quoted) | Applied here |
| --- | --- |
| Onboarding: "If needed, make onboarding fast, fun, and optional; it follows launching" | Four pages, each one sentence. Skip on every page that isn't a permission request (W2) |
| Onboarding: "If skipped initially, don't show it on later launches; keep it easy to find in help, account, or settings." | Shown once, then reachable from a **How OX works** row (W3) |
| Onboarding: "Postpone nonessential setup/customization and provide reasonable defaults." | Setup asks only for Apple Pay, visits and notifications. **Name nearby shops**, **Show the map** and **Find key places** keep their defaults and stay in the visit sheet (W8) |
| Onboarding: "If private data/resources are required before the app functions, consider integrating the permission request into onboarding so you can explain why and the benefit of granting it; otherwise present it when the person first accesses the dependent feature." | No permission is requested on the welcome pages. Location and notifications are asked for only on their own setup page, after it explains the benefit (W7) |
| Privacy: "Request permission only when your app clearly needs access." and "Avoid requesting permission at launch unless your app can't function without it" | Nothing is asked at launch. Each request follows a tap on that step's **Continue** |
| Privacy, pre-alert screens: "Include only one button, clearly opening the system alert. Title it with a term like "Continue" or "Next", not "Allow"" and "Don't include additional actions" | The visits and notifications pages have one button, **Continue**, and no Skip (W7) |
| Page controls: "Use for movement through an ordered list of pages" and "Center it horizontally near the bottom of the view or window." | Page dots centred above the primary button |
| Writing: "Begin with language like "Get Started", consistently use next-step hints or "Continue"/"Next", and end with language like "Done"." | **Continue** on each page, **Set Up OX** on the last welcome page, **Done** at the end of setup |
| Feedback: "Confirm significant completed tasks when useful (such as a successful Apple Pay transaction)" | The Apple Pay step turns to **Working** with the purchase that proved it (W6) |
| Apple Pay: "Use the Apple Pay mark only to communicate acceptance [...] never use or position it as a button." | The pages say "Apple Pay" in text and draw `creditcard`, never the Apple Pay mark |
| Accessibility: minimum touch target "44×44 pt" on iOS; with Reduce Motion, "replacing axis transitions with fades" | Skip, Back and the dots are 44 pt targets; pages fade instead of slide with Reduce Motion (W4) |

### 3.2 Layout

Each page, top to bottom (the owner's reference: a habit app's onboarding):

- **Top bar:** a round glass **Back** (`chevron.left`) at the top left from page 2, and a **Skip** capsule (grey) at the top right. Both 44 pt high.
- **Card stack:** two or three real cards built from `Card`, `Item`, `Monogram`/`GlyphRing` and SF Symbols, slightly overlapped and offset, with fictional content. It illustrates; it isn't interactive. VoiceOver skips it (the title and line say the same thing).
- **Large title**, then **one line of grey text** (`Text variant="muted"`).
- **Page dots**, centred.
- **Primary button:** a full-width black capsule (white in Dark Mode), `Button` default variant.

The welcome is a full-screen modal over home, so home is already loaded behind it. Its colours are the theme's only: black, white and greys. The red badge appears on page 2 only, on the OX orb, where it appears in the app.

### 3.3 The pages

| # | Card stack | Title | Grey line | Button |
| --- | --- | --- | --- | --- |
| 1 | Three place rows, each with a letter in a ring: "Coffee Lab · About every 7 days", "Village Bakery · About every 3 days", "Rose Pharmacy · Learning · 2 of about 4 purchases" | OX learns your routines | From the places you pay at with Apple Pay. | Continue |
| 2 | The OX card with "Routine change" above "You usually go to Coffee Lab every 7 days. It's been 12.", and below it the OX orb with its red badge | It tells you when one changes | Ask OX about any of your places, any time. | Continue |
| 3 | A card with `lock.fill` and three rows: "Memory · on this iPhone", "Conclusions · fixed rules", "Account · none" | It stays on this iPhone | No account, and no OX server. Your purchases and places are kept here. | Continue |
| 4 | Two setup rows, each with a symbol and a state: `creditcard` "Apple Pay · Not working yet", `location` "Visits · Not working yet" | Two steps to start | About two minutes. OX checks each one works. | Set Up OX |

Notes on the copy:

- Every name is fictional, from or next to the fictional example. No real merchant appears.
- Page 3 says only what is true of every build. Shop naming, the map and key places do send positions or map requests to Apple; they're explained where they're switched on, so page 3 makes no claim about them ("no OX server" is true; "nothing ever leaves" would not be).
- Page 4's rows are the real setup rows in their real starting state, so the next screen looks like what was promised.

**Set Up OX** opens the guided setup (section 4) in place of the welcome. **Skip** closes the welcome and shows home, where the **Set up OX** card is waiting (W2).

## 4. Guided setup

### 4.1 The goal

The setup has one goal, stated at the top of every step: **OX is ready when Apple Pay and visits are working.** A thin `Progress` under it reads "1 of 2 working". Notifications are offered as a third step but don't count toward the goal, since OX works without them (W5).

Each step shows one of three states. Each state has a symbol, a word and at most one fix. Every state is computed from records on the iPhone and is never stored:

| State | Symbol | Word |
| --- | --- | --- |
| Working | `checkmark.circle.fill` (ink) | **Working** |
| Not working yet | `circle.dashed` (grey) | **Not working yet** |
| Needs a fix | `exclamationmark.circle` (ink) | **Not working** |

The word is always shown, so the state never depends on the symbol alone.

### 4.2 Shape

The setup uses the same paged layout as the welcome: one step per page, with the same top bar, large title, grey line and black capsule. In place of the card stack, each page has one status card: the step's state, one line saying why, and its fix. Then:

1. Apple Pay
2. Visits
3. Notifications
4. Done

Apple Pay comes first because OX learns nothing without purchases. The person can move forward without finishing a step (Next or Skip on the Apple Pay page; the iOS alert's own decline on the permission pages), so nothing traps them. Opening the setup later (from the home card) starts at the first step that isn't working.

### 4.3 Step 1: Apple Pay

**Title:** Record Apple Pay purchases. **Grey line:** A Shortcuts automation hands OX each purchase's merchant and amount. Never the card name.

Below, the numbered steps of `wallet-setup.tsx`, unchanged (ready-made when `SHORTCUT_LINK` is set, manual otherwise), in the same rail of numbered circles.

OX cannot see whether an automation exists. The only proof that it works is a purchase reaching OX. So the status card reads:

| What OX has | State | Line | Fix |
| --- | --- | --- | --- |
| No purchase has reached OX | Not working yet | Pay once with Apple Pay to check it works. Any small purchase will do. | **Add the Shortcut** (ready-made) or **Open Shortcuts** (manual) |
| Only unread purchases: they reached OX but couldn't be read, most often because the merchant or amount arrived empty | Not working | A purchase reached OX, but OX couldn't read it: the unread purchase's own reason. For empty fields: "In the OX action, set Merchant and Amount to Shortcut Input." | **Open Shortcuts** |
| A purchase was recorded | Working | First purchase: Coral - Ps54 · €20.00 · today at 13:05 | none |
| Working before, but nothing for a while (W10) | Not working | No purchase has reached OX in 16 days. If you've paid with Apple Pay since, check the OX automation in Shortcuts. | **Open Shortcuts**, and **I haven't paid** |

The page reads the state again whenever the app comes back to the foreground (the person returns from Shortcuts or from paying), and when the App Intent reports a purchase while the app is open (`onPurchase`). The change to Working plays the success haptic (`haptic.commit`) and the row's symbol cross-fades.

**Primary button:** Add the Shortcut or Open Shortcuts while not working; **Next** once working. **Skip** (top right) moves to the next step and leaves this one Not working yet.

**A test without paying (W6):** none is proposed. Running the shortcut by hand in Shortcuts would ask for a merchant and amount and record a made-up purchase in memory. A dedicated "check" action would prove only that the action exists, not that the Wallet trigger fires, and the trigger is what stops working. A real purchase proves the whole path. Section 9 keeps the question open.

### 4.4 Step 2: Visits

**Title:** Learn where your places are. **Grey line:** iOS tells OX when you stay somewhere for a few minutes. Visits stay on this iPhone.

The status card uses `stepOf()` from the visit sheet:

| `stepOf` | State | Line | The one button |
| --- | --- | --- | --- |
| `start` | Not working yet | iOS asks twice. Choose Always the second time. | **Continue** (shows the iOS request) |
| `needsAlways` | Not working | OX needs Always. Without it, iOS can't report visits. | **Continue** (shows the iOS request for Always) |
| `needsPrecise` | Not working | Turn on Precise Location. Without it, visits are too rough to tell shops apart. | **Open Settings** |
| `blocked` | Not working | Location is off for OX. Settings › Location › Always, with Precise Location. | **Open Settings** |
| `ready` | Not working yet | Location is set up. | **Continue** (turns recording on) |
| `recording` | Working | Last stop recorded: today at 13:05 (or "No stop recorded yet") | **Next** |

Under the card, one quiet line, because **Name nearby shops** is on by default and sends data: "OX also asks Apple Maps to name the shops near each stop. You can turn this off in Visit recording." The other switches aren't shown (W8).

Before iOS has asked, this page is a pre-alert screen under Apple's rule: one button, **Continue**, and no Skip (W7). A person who doesn't want visits declines in the iOS alert itself; the page then shows Not working with **Open Settings** as its fix, and **Next** below it to move on.

### 4.5 Step 3: Notifications

**Title:** Hear when a routine changes. **Grey line:** Posted by this iPhone, never through a server.

**Card stack:** one notification-shaped card, OX's glyph and "OX", "Coffee Lab: it's been 12 days. You usually go every 7." (fictional).

| iOS state | State | Button |
| --- | --- | --- |
| Not asked yet | Not working yet | **Continue**: calls `setNotifications(true)`, which shows the iOS request and, if allowed, OX's welcome |
| Allowed | Working | **Next** |
| Denied | Not working: "Notifications are off for OX in Settings." | **Open Settings**, then **Next** |

Like visits, it has no Skip before the iOS alert (W7).

### 4.6 Step 4: Done

**Title:** "OX is ready" when both goal steps work, otherwise "Almost ready". **Grey line:** "Pay as usual. Places appear on home after your first purchase."

Then the three steps as rows with their states, each opening its page if it isn't working. **Primary button:** **Done**, back to home.

## 5. Day one

What home shows once the first purchase arrives. Everything here is fixed text over records, never the model.

1. **Apple Pay is Working** on the setup card, with the purchase that proved it (section 4.3). With visits also working, the **Set up OX** card leaves home, as today.
2. **The new place waits for one tap:** the existing "Needs you" card, **I shop here** or **Not mine**. Nothing new.
3. **The OX card says what just happened** (W11). It takes this fixed line ahead of the generic introduction, until the person has confirmed a place or a second purchase arrives:
   > Your first purchase reached OX: Coral - Ps54, €20.00. Confirm the place below. I learn its routine after about 4 purchases there.
4. **A pin on the map right away**, when a visit was recorded during the purchase: the approximate grey pin of decision G6. The visit sheet's line names the shop ("At Coral · paid there with Apple Pay") once Apple Maps has named it.
5. **OX's first question** in the chat: what kind of place this is (`docs/place-kinds-design.md`), with the red badge on the orb. Nothing new.

## 6. Explained gaps

When OX can't do something the person might expect, it says why in one line, next to the thing that's missing (Apple's feedback rule: "If a command can't be carried out, say so and explain why"). Each line states only what the records show (guardrail 7), never a guess about why iOS did or didn't do something.

### 6.1 Not on the map yet

Each row under **Not on the map yet**, and the place page's location card, gets the first line that applies (W12). A pure function in `mobile/src/core/visits/` computes it from the place's purchases, the visits and the recording history:

| Records show | Line |
| --- | --- |
| Visit recording was off at every purchase here | Visit recording was off when you paid here. |
| A stop iOS reported during a purchase here was under 3 minutes (`TOO_SHORT`) | This stop was too short to record. |
| A stop iOS reported during a purchase here was rougher than 100 m (`INACCURATE`) | iOS couldn't place this stop closely enough. |
| Recording was on, and no stop was reported during any purchase here | No stop was recorded when you paid here. iOS records one only when you stay a few minutes. |
| No stop matched any purchase here, and it isn't known whether recording was on (purchases from before OX kept that history) | No stop was recorded when you paid here. |
| Paid visits here disagree (`SCATTERED`, `AMBIGUOUS`, or two single visits far apart) | Your stops when paying here are too far apart to pin. |

The 10-minute fuel stop of section 1 gets the fourth line, unless iOS reported the stop and OX rejected it, when it gets the second.

Two of these need records OX doesn't keep today (W12):

- **When recording was on.** `OxLocation` keeps an on/off flag, not since when. It would keep `enabledSince`, as notifications already do.
- **Stops OX rejected.** A rejected visit isn't stored today. To say "too short", OX would keep, for a rejected `TOO_SHORT` or `INACCURATE` visit, only its arrival, departure and reason, with no position, deleted after 30 days like an unmatched visit, and by **Delete all visits**.

### 6.2 Apple Pay gone quiet

After Apple Pay has worked, OX can't tell a broken automation from a quiet week. So it says only what it knows, and only after an unusually long gap (W10): no purchase in at least 14 days, and longer than twice the longest gap between purchases OX has ever recorded. Then the **Set up OX** card comes back to home with one row, "Apple Pay · No purchase has reached OX in 16 days", opening step 1. **I haven't paid** hides it until the next purchase arrives.

### 6.3 Already explained today

These need nothing new: unread purchases name their reason; a place still learning shows "Learning · 1 of about 4 purchases", and its page says what would make OX more sure; a visit permission taken away in Settings shows **Fix** on the setup card.

## 7. Welcome state and accessibility

### 7.1 When the welcome shows

- **Shown** at launch only when the welcome-done flag is absent and personal memory is empty: no purchase, no unread purchase, visit recording never turned on. So people already using OX never see it after an update.
- **Set** when the person reaches **Set Up OX** or taps **Skip**, whichever comes first. Leaving the setup halfway doesn't bring the welcome back; the home card takes over.
- **Stored** as a timestamp in `UserDefaults` through `ox-storage`, the same way `OxNotifications.enabledSince` and the visit flag are kept. Deleting the app deletes it, along with the memory, so a reinstall starts fresh.
- **Found again** from a **How OX works** row at the end of home, which opens pages 1 to 3 without the setup.

### 7.2 VoiceOver, Dynamic Type and motion

- Each page's title is a header and is focused when the page appears. The card stack is hidden from VoiceOver.
- The page dots are one adjustable element: "Page 2 of 4", and swiping up or down moves pages. Swiping between pages also has the buttons as an alternative, so no step needs the gesture.
- Every control is at least 44 by 44 pt.
- At the largest text sizes the card stack is left out, and the title and line wrap; the page scrolls rather than truncating.
- Pages slide horizontally with the finger (paging `ScrollView`). Each card stack fades and rises 8 pt once, 200 ms, `EASE_OUT`, on the UI thread with Reanimated. With Reduce Motion, pages cross-fade and the cards appear without moving.

## 8. Decisions for the owner

| # | Decision | Recommendation |
| --- | --- | --- |
| W1 | Four welcome pages before first use: routines, changes, on this iPhone, two steps (section 3.3), in the owner's habit-app style | Yes |
| W2 | **Skip** closes the welcome and shows home with the **Set up OX** card | Yes; onboarding stays optional |
| W3 | The welcome shows once, only on an empty memory, is stored locally as a `UserDefaults` timestamp, and stays findable from **How OX works** (section 7.1) | Yes |
| W4 | Card stacks built from the app's own components and SF Symbols, fictional content, hidden from VoiceOver, fading with Reduce Motion | Yes |
| W5 | One goal, "OX is ready when Apple Pay and visits are working", with notifications offered but not counted | Yes |
| W6 | Apple Pay is **Working** only once a purchase has been recorded. An unread purchase (empty fields) is **Not working** with its fix, and no longer counts as done, as it does in `setupSteps()` today. No test purchase or check action | Yes; only a real purchase proves the trigger fires |
| W7 | The visits and notifications pages follow Apple's pre-alert rule: one **Continue**, no Skip before the iOS alert | Yes. This departs from the owner's "Skip on every page" for those two pages only |
| W8 | Setup asks only for recording. **Name nearby shops** keeps its default (on) with one disclosure line; **Show the map** and **Find key places** stay in the visit sheet | Yes |
| W9 | The home **Set up OX** card opens the guided setup at the first step that isn't working, and the existing sheets stay as the places to review each step | Yes |
| W10 | "Gone quiet": the home card returns after at least 14 days without a purchase and more than twice the longest gap seen, with **I haven't paid** | Yes |
| W11 | A fixed first-purchase line in the OX card until a place is confirmed or a second purchase arrives (section 5) | Yes |
| W12 | One plain line for why a place isn't on the map (section 6.1). This needs visit recording's on-since time and, for rejected stops, arrival, departure and reason only, with no position, kept 30 days | Yes; it is local and keeps less than a visit does |

### Where this departs from Apple's guidelines or the owner's request

- **Skip on permission pages (W7).** The owner asked for Skip at the top of each page. Apple's pre-alert rule says "Don't include additional actions; for example, no close or cancel option that leaves without showing the alert." This note follows Apple on the two pages that lead to an iOS alert. **Back** stays, because it moves within setup rather than leaving it; strictly read, the rule could exclude it too.
- **The black primary capsule.** Apple says to "use a prominent style (accent-color background) for the most likely action" and to "avoid custom buttons with a white fill and black content; that style means toggled". OX's monochrome rule makes the primary button black, and white with black text in Dark Mode. That is an existing OX decision, and the welcome keeps it.

## 9. Not decided

1. **A check without paying.** Should OX add a local "Check OX" action that the person runs once in Shortcuts, shown as "The OX action works; pay once to check the automation"? It proves less than a purchase, and it needs a new App Intent (native, no networking).
2. **The ready-made shortcut.** `SHORTCUT_LINK` is still unset, so step 1 shows the manual steps. A link would make step 1 much shorter for an average person; the device test in `docs/apple-pay-shortcut.md` is still open.
3. **Notifications in setup at all.** Apple prefers asking "when people use a feature that requires it". A stricter choice would leave notifications out of setup and offer them on home once OX has learned the first routine.
4. **The quiet threshold.** Is 14 days, and twice the longest gap, right for the owner's own pattern?
5. **Bank text messages.** Are they left out of guided setup, staying optional in the Apple Pay sheet as today? This note assumes yes.

## 10. Phases

- **W-1 (backend):** `setupSteps()` with the states of section 4 and the W6 change; the first-purchase and quiet facts; the welcome flag in `ox-storage`; visit recording's `enabledSince`; the rejected-stop windows, their 30-day deletion and **Delete all visits**; the map-gap function of section 6.1, with tests.
- **W-2 (frontend):** the welcome pages, the guided setup pages, the home card changes, **How OX works**, and `docs/app-guide.md`.
- **In the Simulator, then on the iPhone:** a fresh install shows the welcome once; Skip leads to home with the card; each step changes state when its condition changes; a purchase without a visit shows its map-gap line.
