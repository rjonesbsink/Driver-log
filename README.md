# Driver Log

A roadside service driver's daily log sheet for your phone: the form you fill out each shift and turn in. No account, no sign-in, no server. Your logs are saved only on your own device and the app works with no signal.

**Open it:** https://rjonesbsink.github.io/Driver-log/

## Install
1. Open the link while online.
2. **iPhone / iPad (Safari):** Share → **Add to Home Screen**. Do this: Safari can erase a website's saved data if the site isn't opened for 7 days, but apps on the Home Screen are kept.
   **Android (Chrome):** ⋮ → **Install app** (or **Add to Home screen**).
   **Computer (Chrome / Edge):** the install icon in the address bar. Firefox and Safari on a computer work fine in a normal tab.
3. Open it once from the new icon while still online. After that it works offline.

## Using it
- **One sheet per day.** Use ‹ › or the date box to move between days. Name, driver number and shift fill in from your defaults.
- **+ Add call** (bottom of the screen) opens a big form for one call. Service Code and Resolution are drop-downs built from your own lists (with "Other (type it)…" for anything not on the list). Tap a chip to pick a payment type or battery, or just type. **Now** fills in the current time for CC Time. Everything saves as you type; tap **Done** when finished.
- **Edit or delete** a call: tap its row.
- **Change the order** of calls: tap **⇅ Put calls in order** under the table, then use ▲ / ▼ to move a call up or down one line.
- **Totals** (calls, enroute miles, tow miles) show under the table and on the printout.
- **Print / PDF** makes a letter-size, landscape form with the same columns as the screen.
  - **On a phone or tablet** it makes a PDF file and opens the share sheet: choose **Print**, **Save to Files**, Mail, etc. (Home Screen apps on iPhone can't use the browser's print command, so the app builds the PDF itself.)
  - **On a computer** it opens the browser's print window; pick "Save as PDF" there for a file. **⋯ More → Save as PDF file** makes the PDF file directly on any device.
- **Paid by check:** when the Payment is a check, the CC Time box turns into **Check #**. The check number prints in the CC Time column as "Ck #1234". (Any payment type with the word "check" in it does this.)
- **✉ Email** sends the day's log through your own email app (nothing goes through a server):
  - **Email with the PDF attached:** on a phone it opens the share sheet; pick Mail, Gmail or Outlook. On a computer it saves the PDF and opens a new email so you can attach it.
  - **Email as text:** opens a new email with the log typed in. Set **Email logs to** in Settings and the address is filled in for you.
- **CSV** exports one day, or a date range from History, for Excel / Numbers / Google Sheets.
- **History** lists past days. Search finds any call number, address, vehicle or comment.
- **Copy header from previous day** copies name, driver number and shift from your last sheet.
- **⋯ More** on a day: switch that day between Light service and Tow, move it to another date, or delete it.

### Log types (Settings)
- **Light service:** Call #, Service Code, Vehicle, Address, Resolution, Invoice, Payment, CC Time, Battery, Enroute Miles.
- **Tow:** Call #, Service Code, Vehicle, Address, Tow Destination, Resolution, Invoice, Payment, CC Time, Enroute Miles, Tow Miles. The printed tow sheet adds: *"NOTE: Include town in location and/or tow destination columns if out of our zone."*

### Settings
- Your defaults: name, driver number, usual shift, log type, an optional company name for the top of the printout (blank by default), and an optional address to email logs to.
- Pick lists for service codes, resolutions, payment types and battery / part numbers, one per line, in the order you want them to appear. Service codes and resolutions become the drop-downs on each call. The starter lists are generic; change them to match the motor club's codes or your shop's parts.

## Backups — please read
Your logs live **only in this browser on this device**. If the phone is lost, reset, or the site's data is cleared, they're gone unless you have a backup.

- **Settings → Export everything** makes one `.json` file with every day and your settings. On a phone it opens the share sheet: save it to Files, iCloud Drive or Google Drive, or email it to yourself.
- **Settings → Import / restore** reads that file back. It merges by day: days you don't have are added, and calls you already have are skipped, so importing the same file twice doesn't make duplicates.
- The app reminds you when your last backup is more than 7 days old.
- **On a computer with Chrome or Edge** you can also pick an **auto-saved backup file** (for example in a OneDrive / Dropbox / Google Drive folder). The app rewrites it a few seconds after each change while it's open.
- The app asks the browser for **permanent storage**; Settings shows whether it was granted.

## Privacy
No accounts, no tracking, no analytics, no outside servers. Fonts and icons are included in the app, so nothing is loaded from other sites. A Content-Security-Policy blocks the page from contacting any other address.

## For maintainers
Plain HTML, CSS and JavaScript with no build step. GitHub Pages serves the `main` branch as is.

| File | What it is |
|---|---|
| `index.html` | Page layout |
| `app.css` | Styles, including the print layout |
| `app.js` | Everything else: storage, sheet, history, settings, backup, CSV, print |
| `sw.js` | Service worker: saves every file for offline use |
| `manifest.webmanifest`, `icon-*.png`, `favicon-32.png` | Install / Home Screen icons |
| `fonts/` | Inter font (SIL Open Font License, see `fonts/OFL.txt`) |
| `lib/jspdf.umd.min.js` | jsPDF, used to build the PDF on the device (MIT License, see `lib/jspdf-LICENSE.txt`) |

**Releasing a change:** edit the files, then bump `VERSION` at the top of `sw.js` (for example `1.0.0` → `1.0.1`). Without that bump, installed copies keep the old files. With it, people see **"Update ready — tap to reload"**. If you add a new file, also add it to the `FILES` list in `sw.js`.

Column widths for both layouts are set once in `LAYOUTS` at the top of `app.js` (percentages that add up to 100). The same widths are used on screen and on paper.

Data is stored in IndexedDB (database `driver-log`; stores `logs` keyed by date and `kv` for settings). If IndexedDB isn't available, it falls back to localStorage.
