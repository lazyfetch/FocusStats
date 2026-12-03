# Chrome Web Store listing: FocusStats

## Name
FocusStats: Browsing Insights

## Summary (max 132 characters)
See where your browsing time goes and get personal insights about your habits. Private: everything stays on your device.

## Category
Productivity

## Description

**Understand your browsing, not just count it.**

FocusStats turns your Chrome activity into plain-language insights, like a fitness tracker for your browser.

**What you get**
- **Your story at a glance:** how much of the year your current pace adds up to, your daily average, and your top site.
- **Where the time goes:** sites grouped by type (video, social, work, coding, news and more), with time and share for each.
- **Personal insights:** whether work hours stay work, how your mornings start, sites you check again and again, what cutting back would give you back, your longest rabbit-hole sessions, and routines you didn't know you had.
- **Calendar view:** hours for every day, hover for the exact number.
- **Forecast:** a 7-day projection based on your own weekday patterns.
- **Light and dark mode.**

**Start with your past browsing**
Optionally import your Chrome history so your stats begin with the past months. You are always asked first, in plain words, and you can remove it any time. Chrome doesn't record time spent on a page, so imported time is estimated and clearly marked with ~. Anything the extension measures live is exact.

**Private by design**
- Everything is stored on your computer. Nothing is uploaded, ever.
- No account, no analytics, no ads, no network requests.
- Reads only page addresses, titles and visit times. It never reads page contents or anything you type.
- Pause any time, ignore sites you don't want counted, export or delete your data in one click.

## Single purpose statement
FocusStats measures the user's browsing time and habits and shows them statistics and insights on a local dashboard.

## Permission justifications

| Permission | Justification |
|---|---|
| `history` | Lets the user optionally import their existing Chrome history so statistics start with past months. Read only after the user confirms in an import dialog, and processed locally. |
| `tabs` | Reads the URL and title of the active tab to attribute browsing time to the correct site. |
| `idle` | Detects when the user is away from the computer so idle time is not counted as browsing. |
| `alarms` | Writes progress of the current visit to local storage once a minute, and runs the hourly local history refresh. |
| `unlimitedStorage` | Keeps months of browsing statistics in local storage without hitting the default quota. |

No host permissions, content scripts or remote code are used.

## Privacy practices tab (Developer Dashboard)

- **Data collected:** Web history; User activity (tab focus and idle state).
- **Not collected:** personally identifiable information, health, financial, authentication, personal communications, location, website content.
- **Certifications (all true):** data is not sold to third parties; not used or transferred for purposes unrelated to the single purpose; not used for creditworthiness or lending.
- **Privacy policy URL:** publish `PRIVACY.md` somewhere public (for example GitHub Pages or the repository's raw page) and paste that URL. Fill in the contact email first.

## Assets to prepare
- Icon 128x128: `icons/icon128.png` (already in the package).
- Screenshots, 1280x800 (at least 1, up to 5), suggested:
  1. Overview with the hook number and top sites
  2. Insights tab with the three rings and insight feed
  3. Sites grouped by type
  4. Rhythm calendar with a hover tooltip
  5. The import dialog (shows the privacy message)
- Small promo tile 440x280 (recommended).

## Release checklist
1. Fill in the contact email in `PRIVACY.md` and host it.
2. `npm test`, then `npm run package`, which creates `dist/focusstats.zip`.
3. Load the unpacked folder in Chrome once more: fresh install, import, browse, check live tracking and the hourly refresh.
4. Upload `dist/focusstats.zip` in the Developer Dashboard (one-time $5 registration fee if you don't have an account).
5. Paste the text above, upload screenshots, add the privacy URL, submit for review. The `history` permission usually triggers a closer review, so the justification above matters.

## Additional fields (Store listing tab)
- **Official URL:** leave empty. It only lists domains verified in Google Search Console, and you don't need one.
- **Homepage URL:** `https://github.com/lazyfetch/FocusStats`
- **Support URL:** `https://github.com/lazyfetch/FocusStats/issues` (enable Issues in the repo settings; the repo must be public)
- **Mature content:** No.
- **Description:** paste the contents of `store/DESCRIPTION.txt` (plain text, about 2,700 of the 16,000 characters).
- **Small promo tile:** `store/promo-tile-440x280.png` (440x280, 24-bit PNG, no transparency).
- **Store icon:** `icons/icon128.png` (128x128).
