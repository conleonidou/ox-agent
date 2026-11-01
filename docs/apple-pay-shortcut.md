# The pre-built Apple Pay shortcut (iCloud link)

Owner decision, 1 November 2026: the Apple Pay setup may hand people a ready-made shortcut through an iCloud link, as the one exception to "nothing remote". The app never fetches the link: a tap hands the URL to iOS, which opens it in the Shortcuts app. Apple hosts the shortcut. It contains no personal data, only the steps.

Until the link exists, the setup screen shows the manual steps. Only the owner can create the link, because it is shared from their Apple ID.

## Create the shortcut (once, on an iPhone with the OX Agent development build)

1. Open **Shortcuts** and tap **+** to create a shortcut. Name it **OX Agent: Record Apple Pay**.
2. Open the shortcut's details (ⓘ) and turn on **Receive input from Shortcuts**, accepting **Wallet transactions** (or any input).
3. Add the action **Record Apple Pay purchase** (under OX Agent).
4. Tap **Amount** and choose **Shortcut Input**, then pick its **Amount** property. Tap **Merchant** and choose **Shortcut Input › Merchant**.
5. **Test before sharing:**
   - create the Transaction automation described in the app ("Run Shortcut › OX Agent: Record Apple Pay", passing Shortcut Input);
   - make one real Apple Pay purchase;
   - check that it appears in OX Agent under "Building your memory".

   Whether Shortcuts passes the Wallet transaction's fields through **Run Shortcut** this way has not been verified on a device yet. If the fields arrive empty, report it, and the app keeps the manual steps.
6. Share the shortcut: **Share › Copy iCloud Link**. It looks like `https://www.icloud.com/shortcuts/` followed by 32 hexadecimal characters.

## Put the link in the app

Set `LINK` in [`mobile/src/platform/shortcut-link.ts`](../mobile/src/platform/shortcut-link.ts) to the copied URL, in its own PR. The app accepts only an exact iCloud shortcut link (`isICloudShortcutLink`). `scripts/check_mobile.py` fails on any other remote URL in the app's sources.

If the shortcut ever changes, share it again and replace the link: an iCloud link points to the version that was shared.
