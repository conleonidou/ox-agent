# OX on iPhone: a guide to the app

What each screen does and where it gets its information, as of `main` after PR #43 (2 November 2026). The screenshots were taken on an iPhone 16 Pro running the Release build. Home and Chat show the owner's own memory; the place detail and subscription screens use the fictional Coffee Lab example.

**How it looks.** The app follows the iPhone's own grouped style, in black, white and greys only: a light grey page (black in Dark Mode) with white content cards (raised greys in Dark Mode) with large rounded corners. Top-level screens have a large title that shrinks as you scroll. Navigation buttons are round glass buttons in the bar at the top; each sheet closes with the **✕** at its top left, or by swiping it down. The main action on a screen is a solid black capsule (white in Dark Mode), other actions are grey capsules, and anything that opens something else ends in a chevron (›). The screenshots below predate this look.

OX learns your purchase routines from Apple Pay, and optionally from your bank's text messages and the places you visit. Every conclusion comes from fixed rules over records kept on the iPhone. OX's on-device language model only puts those conclusions into words, and everything it writes is checked before it is shown.

## Welcome

On a fresh install, before any purchase or visit, four pages cover home once (`docs/welcome-setup-design.md`). Each has an illustration made of the app's own cards with fictional places, a large title and one grey line:

1. **OX learns your routines** · From the places you pay at with Apple Pay.
2. **It tells you when one changes** · Ask OX about any of your places, any time. (The OX card with a routine change, and the orb with its red badge.)
3. **It stays on this iPhone** · No account, and no OX server. Your purchases and places are kept here.
4. **Two steps to start** · About two minutes. OX checks each one works. (The Apple Pay and Visits rows, both **Not working yet**.)

Swipe between pages or tap **Continue**; the round **‹** at the top left goes back. **Set Up OX** on the last page opens the guided setup. **Skip**, at the top right of every page, closes the welcome and leaves home with its **Set up OX** card. Either one marks the welcome as seen on this iPhone, so it never shows again; deleting the app resets it with the memory. Nothing is asked of iOS on these pages.

For VoiceOver, each page's title is read first, the illustrations are skipped, and the page dots are one control ("Page, 2 of 4") that moves pages with a swipe up or down. At the largest text sizes the illustrations are left out. With Reduce Motion, pages cross-fade instead of sliding when a button moves them.

## Guided setup

One step per page: Apple Pay, Visits, Notifications, then Done. Each step starts with the goal, "OX is ready when Apple Pay and visits are working.", and "1 of 2 working" over a progress bar; notifications are offered but don't count. A card shows the step's state (**Working**, **Not working yet** or **Not working**) with one line saying why, and the capsule at the bottom is its one fix. The pages move by buttons, not by swiping. Each state is read again when you come back to OX and when a purchase arrives.

- **Apple Pay** (*Record Apple Pay purchases*): the Shortcuts steps of the Apple Pay sheet. OX can't see the automation, so only a recorded purchase proves it works: "Pay once with Apple Pay to check it works." until then, with **Open Shortcuts** (or **Add the Shortcut** when the ready-made shortcut is set). A purchase OX couldn't read turns it to **Not working** with its reason, and "In the OX action, set Merchant and Amount to Shortcut Input." when the fields arrived empty. Once a purchase is recorded it reads "First purchase: Coral - Ps54 · €20.00 · today at 13:05", with a light haptic, and the capsule becomes **Next**. **Skip** at the top right moves on.
- **Visits** (*Learn where your places are*): **Continue** shows the iOS location requests (choose Always the second time), then turns recording on. Until iOS has asked, Continue is the only way on, as Apple asks of a screen before a permission alert; afterwards **Open Settings** fixes While Using, imprecise or blocked location, and **Next** moves on. Recording reads "Last stop recorded: today at 13:05" or "No stop recorded yet". A small line says that OX also asks Apple Maps to name the shops near each stop, and that Visit recording turns this off.
- **Notifications** (*Hear when a routine changes*): **Continue** shows the iOS request and, if allowed, posts OX's welcome. Like visits, it has no other way on until iOS has asked; turned off in Settings, it offers **Open Settings** and **Next**.
- **Done**: "OX is ready" when Apple Pay and visits work, otherwise "Almost ready", then the three steps with their state; one that isn't working opens its page. **Done** returns to home.

## Home

<img src="screenshots/app/home.png" width="300" alt="Home: the OX briefing card with places, routines and purchases, and the list of places">

- **The OX card** is the briefing. In order of preference it shows:
  - the latest routine change, marked with a plain "Routine change" line above it, when there is one;
  - otherwise OX's summary of your places, written by the on-device model from the same facts as a chat answer and checked the same way;
  - on day one, while exactly one purchase is recorded and no place is confirmed, a fixed line about it: "Your first purchase reached OX: Coral - Ps54, €20.00. Confirm the place below. I learn its routine after about 4 purchases there.";
  - otherwise a fixed one-line introduction, such as "I learn your routines from Apple Pay and tell you when one changes."

  Below it are three totals: places, routines and purchases.
- **Set up OX** (shown until Apple Pay and visits both work) reads "1 of 2 working" over a progress bar, then a row for Apple Pay and one for Visits, each with its state as a symbol and a word: **Working**, **Not working yet** or **Not working**, and one short line. A row that isn't working opens its step in the [guided setup](#guided-setup); a working row opens its sheet to review. **Continue setup** opens the guided setup at the first step that isn't working.
  - **Apple Pay gone quiet:** after Apple Pay has worked, if no purchase has reached OX for at least 14 days and for more than twice the longest gap between purchases OX has seen, the card comes back as **Check Apple Pay** with one row, "No purchase has reached OX in 16 days." **I haven't paid** hides it until the next purchase arrives.
- **Places** is a map over one list.
  - **The map** shows the places OX knows the position of: one pin per place, and a tap on a pin opens it. A place gets a grey pin once you've paid there with Apple Pay during a recorded visit, marked approximate on its page, and a black pin once a second visit confirms where it is. A pin you placed yourself on the place's page is black too. A key place shows as a soft ring around its landmark with its places' pins inside, while OX asks about it and after a Yes; a tap on the ring's name opens it. The map loads map images from Apple for the area on screen; your places are pinned on the iPhone. Without any pinned place, or with **Show the map** turned off in Visit recording, home is the list alone.
  - **The list** holds every place, on the map or not, as rows in one card: places with a learned routine first, then the most recent purchase first. Home shows the first five; with more than five, the last row is **All places** with the count ("All places 13"), which opens the full list on its own screen, **Places**.
  - **A row** shows the place's letter in a circle, its name and one line: when you last paid there, in words and without the amount ("Today", "Yesterday", "3 days ago", then the date, "28 Oct"). Once OX has learned the routine, the line leads with it: "About every 7 days · 3 days ago". Once you've told OX what a place is, the circle shows the kind's symbol instead of the letter (a fuel pump for a petrol station, a cup for a café), and a name you gave it ("Shell") becomes the row's title.
  - **The ring around the circle** is how far OX is toward a routine: a quarter for 1 of about 4 purchases, and closed once the routine is learned. With enough purchases but no steady pace yet, it stops just short of closed.
  - **A small grey pin** at the end of a row means the place is on the map. Why a place isn't on the map yet is on its own page, not on home.
  - **VoiceOver** reads a row in full: "Shell. Petrol station. Last purchase yesterday. Learning, 1 of about 4 purchases. On the map."
  - **At the largest text sizes** (the accessibility sizes) a row's text moves under its circle and uses the row's full width; at every size the row grows with the text, and a long name wraps to two lines.
  - **A place seen for the first time** waits for you to confirm it:
    - **I shop here** starts learning it;
    - **Not mine** deletes its purchases;
    - **slide the row left, then tap Dismiss** for a purchase that is yours but not a place to follow, such as a vending machine. The purchase is kept, and OX asks again only after your next purchase there.
  - Tap a place to open its detail page.
- **Before any place appears,** home says "No places yet · Places appear after a few purchases." and offers **Explore a fictional example**.
- **The More button (•••)** at the top right, next to the hand, opens a menu with Apple Pay recording, Visit recording and the fictional example.
- **At the end of home** is one row, **How OX works**, which shows the welcome's first three pages again.
- **The OX orb**, a round glass OX control floating at the bottom centre, opens the chat. It has a soft glow, grey in light mode and white in dark, that breathes slowly at rest and brightens when pressed; with Reduce Motion it holds still. While OX has a question for you, Apple's red notification badge with the number of questions sits on its top-trailing edge, and VoiceOver reads "Ask OX, OX has a question". The badge is the one colour in the app outside black, white and grey (owner decision, 6 November 2026).
- **The hand button** at the top right opens the Privacy Center.

## A place

<img src="screenshots/app/place.png" width="300" alt="Place detail for the fictional Coffee Lab: usual gap, days since the last purchase, confidence and why OX thinks so">

- **The header** shows the place's letter in a ring, its name and the conclusion in a few words ("Seems you stopped going"; in the fictional example, "Fictional example · …"). Once you've told OX what the place is, the ring shows the kind's symbol and the line starts with the kind, "Petrol station · …"; a name you gave it becomes the title, with "Coral - Ps54 on your card" under it. "Probably a petrol station" would appear only for a guess OX is allowed to show unasked, and none is until its accuracy has been measured, so for now OX always asks. **Use the card name** (after you gave a name) goes back to the name on your card, and **Forget this** deletes what you told OX about the place; OX may ask again after newer purchases. While OX's question about the place is open, "OX asked about this in the chat ›" opens the chat. For a place near a landmark, a quiet line follows, "Near University of Cyprus" (", a place you spend time" after a Yes); when the landmark is a key place, the line ends in › and opens it. Then a card with the usual gap between purchases, days since the last one, and how confident OX is.
- **Why OX thinks so** says it in one line ("Based on 8 purchases, about every 7 days.", or "No purchase in 35 days. OX thinks you stopped going."). When the conclusion rests on a purchase not being seen (overdue, lapsed, inactive or a missed purchase), it adds in view that a missing record doesn't prove no purchase.
- **Dates and counts** (a disclosure row under it) opens a few labelled rows in the iPhone's time zone, like iOS Settings: first purchase, last purchase (when it differs), purchases in the last 30 days and in the last 12 months (when it differs). Below them, in plain words: when OX would call the routine overdue or stopped (once one is learned and the line above doesn't already say it), what would make OX more sure ("OX is more sure after a few more purchases here."), and the missing-record caveat when it isn't already in view. Nothing already on screen is repeated, and nothing that doesn't exist yet is listed.
- **On the map** says where the place's pin comes from in one short line: "Set by you", "Placed by OX", or "Approximate · One paid visit" while it rests on a single paid visit. A place without a pin shows **Not on the map yet** with one line saying why. **Move pin** (**Add pin** for a place without one) opens a map: drag it until the marker sits on the place, then **Done**; **Cancel** leaves the pin as it was. **Search for a place**, above the map, finds it faster: type a name or address and tap **Search** on the keyboard, then tap a result to move the map there and drag to the exact spot. OX searches only on that tap: the words and the rough area the map shows go to Apple Maps, and OX keeps neither them nor the results. The pin you set is exact and stays on this iPhone. **Use OX's pin** removes yours, and the place goes back to OX's pin or to none; it asks first only when it is the last pin on the map. The buttons need the map on and at least one place already pinned, because the map opens on your places, never on where the iPhone is. With the map turned off the card is titled **Location** and a place without a pin has no card.
- **Visits** appears once OX knows where the place is: after two Apple Pay purchases there were made during visits close together. Its line reads like "Seen here 6 times in 30 days · 4 with Apple Pay", then the last 10 visits, each "Paid with Apple Pay" or "No purchase recorded". **Not me** deletes a visit, and the counts follow. Visits never change the routine.
- **Purchases** lists the purchases behind the conclusion. **Not mine** removes one and recalculates everything derived from it, including any of OX's messages that relied on it.
- **Offers from …** appears only for a partner in the signed partner catalog (see [Subscribe](#subscribe-to-a-partner)).
- **Same place as…**, a button at the bottom under "For a shop named two ways.", joins a place that Apple Pay or a bank named in two ways. It opens a sheet listing your other places, each with its letter and name, with a search field at the top. You pick the other place and confirm; this place's purchases and names move there, OX recalculates it, and later purchases under either name go there too. OX never joins places by itself. Not shown in the fictional example.

## Key places

A key place is a university, airport, stadium or convention centre that several of your places, or one place you buy at often, are near (`docs/key-places-design.md`). OX finds them only with **Find key places** on.

- **The page** shows the landmark's letter in a ring and its name, then what you said ("A place you spend time", "You said you don't spend time here") or, unanswered, "Near 2 of your places · 14 purchases".
- **OX asks in the chat:** "You often buy near University of Cyprus. Do you spend time there?" You reply with one tap on "Yes, I do", "No" or "Not now", waiting on your side of the conversation; your reply becomes your message and OX acknowledges it. Nothing is typed, and the answer is recorded by fixed rules, never the model. While the question is open, the page shows "OX asked about this in the chat ›".
- **The places near it** are listed, each opening its own page.
- **Forget this** deletes your answer, its messages in the chat, and anything derived from it. OX asks again in the chat only after your next purchase at one of its places.

## Chat with OX

<img src="screenshots/app/chat.png" width="300" alt="Chat: questions about places and OX's answers">

- **What you can ask:** anything about your places, by name. OX answers in at most three short sentences.
- **Where the answer comes from:** the facts the fixed rules worked out, such as each place's state, usual gap, last purchase and counts. The on-device model writes the reply.
- **Places still being learned:** OX answers about them in its own words too, from what it has so far ("still learning, 2 purchases recorded so far"). It may not say how often you go there or call it a routine until the fixed rules have learned one.
- **How it's checked:** every number and place name must appear in those facts, links and addresses are refused, and a reply that claims a routine for a place still being learned is refused. If a reply fails, OX uses its standard answer, such as "I don't have enough reliable evidence about this place yet." Without the model, OX always answers with fixed sentences.
- **Answers are deleted with their evidence:** each answer is tied to the purchases it relied on.
- **OX asks what a place is,** one place at a time and only in the chat (`docs/place-kinds-design.md`): "I think Coral - Ps54 is a petrol station. Is it?", with one-tap replies **Yes**, **No, it's…** and **Not sure** on your side. **No, it's…** opens the other choices beside it, "a supermarket", "a café", "a pharmacy" and "something else"; tap it again to close them. **something else** opens every other kind OX has a word for, ending with "none of these". When OX has no guess it asks "What kind of place is Coral - Ps54?" and shows the choices at once. If OX has a name in mind, it then asks "What's it called on the sign?", with that name, the card name, **Skip** and **Something else**; only **Something else** asks you to type, in the message field, which then reads "Name on the sign" and takes up to 40 letters, digits and spaces. Each reply becomes your message, and your answer is recorded by fixed rules, never the model. You can also just type it: "Coral - Ps54 is a petrol station", or "it's a kindergarten" while OX is asking about a place. Fixed rules read the sentence, record the kind like a tapped reply (replacing what you said before) and OX answers "Thanks. I'll remember … as …". If you name a kind OX has no word for, it says so and shows its list to pick from. OX never says a place is a kind you haven't recorded. The red badge on the orb counts this question too.
- **Suggestions above the field** send a question about one of your places. While OX waits for your reply to its own question, its suggested replies show instead, and the chat opens without the keyboard.
- **The ↑ button** beside the field sends your message.

## Apple Pay recording

<img src="screenshots/app/wallet.png" width="300" alt="Apple Pay recording sheet: the steps to create a Shortcuts Wallet automation">

iOS lets no app read your past purchases, so OX records them through a Shortcuts automation you create once:

1. **Create a Wallet automation:** a Transaction trigger, set to Run Immediately.
2. **Pass the purchase to OX:** add OX's "Record Apple Pay purchase" action and give it the merchant and amount.

From then on, each Apple Pay purchase reaches OX on the iPhone. The card name is never requested. A ready-made shortcut is also offered: tapping it opens Apple's iCloud link in the Shortcuts app ([docs/apple-pay-shortcut.md](apple-pay-shortcut.md)).

**Bank text messages** (optional, on the same sheet) work the same way through a Message automation for your bank's sender. OX's on-device model reads each message and proposes a purchase. OX keeps it only if the merchant, amount and currency all appear in the message and nothing suggests a refund or a pending payment. It is stored at lower confidence than Apple Pay.

## Visit recording

<img src="screenshots/app/visits.png" width="300" alt="Visit recording sheet: Learn the places you go, recording on, last visit received">

- **When a visit is recorded:** iOS reports one whenever you stay somewhere for a few minutes, whether or not you pay. OX needs Always and Precise location for this.
- **What is kept:** visits from 3 minutes to 16 hours long, accurate to 100 m or better, at the position iOS reports. A visit near none of your places and made during no purchase is deleted after 30 days; every other visit after a year, or when you delete it.
- **Recent visits** lists the last 20, each with a Delete button. Each shows the shop line, the day, and how long you stayed:
  - **"At *shop* · paid there with Apple Pay"** when an Apple Pay purchase during the visit (with 10 minutes either side) matches exactly one nearby shop;
  - **"Near *A*, *B* · about *N* m"** otherwise;
  - **"Position within about *N* m"** before the shops have been looked up.
- **Name nearby shops** (a switch, on by default): OX sends each new visit's position, and nothing else, to Apple Maps to find the shops nearby. Apple can see the iPhone was near that point, but not when, for how long or what was bought.
  - **The check before each lookup** is deterministic and audited: at most 50 a day, at least 10 seconds apart, and a place looked up in the last 30 days is not looked up again.
  - **Turning it off** stops every lookup at once.
- **Show the map** (a switch): one line under it (map images from Apple for the area on screen; your places' names and visits are never sent).
- **Find key places** (a switch, off until you turn it on): "Sends each place's rounded position, once, to Apple Maps to find a university, airport, stadium or convention centre nearby. Never when, how long or what you bought." **Delete key places**, shown once it is on or OX has found one, deletes every landmark found and every answer, after asking.
- **Record visits** (a switch) turns recording on or off; turning it off asks first and keeps recorded visits. With While Using only, **Continue** asks iOS for Always, and **Open Settings** fixes a blocked or imprecise permission.
- **Each card leads with its state and one line;** what Apple can see, what OX keeps and how long are under **What Apple sees, what OX keeps** and **What Apple sees**. When iOS has given only While Using, **Continue** shows the iOS request for Always.
- **Does not change:** routines, missed-purchase detection or place matching.

The design is in [docs/visits-design.md](visits-design.md) and [docs/place-lookup-design.md](place-lookup-design.md).

## Privacy Center

<img src="screenshots/app/privacy.png" width="300" alt="Privacy Center: OX's own words, notifications from OX, and the other sections">

It states only what is true of the installed build, one line per fact, with the longer explanation behind a disclosure row (›) in each card:

- **Stays on this iPhone:** memory (sent to no one), backups (excluded from iCloud and computer backups), conclusions (fixed rules, never a language model) and the fictional example (stored apart).
- **What goes where:**
  - **Visits:** on or off and how many are recorded, then **Name nearby shops** (one position per visit, and nothing else, to Apple Maps; never when, how long or what you bought), **Show the map** (map images from Apple for the area on screen; places pinned on the iPhone) and **Find key places** (each place's rounded position, once, to Apple Maps to find a university, airport, stadium or convention centre nearby; never when, how long or what you bought; off until you turn it on), each a switch. **Delete key places** deletes every landmark found and every answer, after asking. **What Apple sees, what OX keeps** has what Apple can infer, the location permission, the anchor rule and retention.
  - **Purchases:** Apple Pay (merchant and amount, never the card name), the ready-made shortcut (Apple's iCloud link, opened in Shortcuts; OX sends nothing) and bank text messages (read on the iPhone, then removed).
  - **Partner offers:** nothing is sent; any future delivery asks you to approve the exact text.
- **OX:** whether OX's own words are on (or why not), with how answers are checked behind a disclosure, and **Notifications from OX**: posted by the iPhone itself, never through a push server, as a switch row; when iOS blocks them, the line says so and **Open Settings** appears.

## Fictional example

<img src="screenshots/app/example.png" width="300" alt="Fictional example: Coffee Lab with one routine and eight purchases">

Coffee Lab is a fictional café with eight purchases and a routine that lapsed. After you answer OX's question about the key place near it, OX asks whether Coffee Lab is a café, and then what it's called on the sign. It lives in a separate store, so exploring it never touches your memory. It shows every part of the app before you have enough purchases of your own.

## Subscribe to a partner

<img src="screenshots/app/subscribe.png" width="300" alt="Subscribe sheet: the exact text you would share with Coffee Lab, and Nothing is sent">

- **Who appears:** only places in the signed partner catalog.
- **What you see:** the exact text you would share, which you can edit. It contains no amounts, dates, purchase counts or identity.
- **What subscribing does:** saves your choice, encrypted, on the iPhone. **Nothing is sent:** delivery isn't connected, and any future delivery asks you again for the exact text ([docs/lead-delivery-plan.md](lead-delivery-plan.md)).

## Where to go next

- [README](../README.md): building, checks and status.
- [AGENTS.md](../AGENTS.md): the permanent privacy and architecture guardrails.
- [docs/reports/](reports/): what each delivery slice built and how it was verified.
