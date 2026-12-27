# Pennywise

A phone-friendly spending tracker. It stores an encrypted vault in the browser on each device and imports text-based statement PDFs locally.

## Use on an iPhone

1. Open the published HTTPS address in Safari.
2. The first time, choose a passphrase of at least eight characters. Keep it safe: there is no password reset or server-side recovery.
3. Use **Add expense** for manual entries, or **Import PDF** to select a Revolut statement.
4. Pennywise reads the PDF on this device and imports detected expense transactions automatically. Duplicate rows and likely incoming payments are skipped.
5. Amounts of 100,000 or more (in the statement currency) are held out of automatic import for manual checking. Use **Delete all** in Recent expenses to clear expense records; savings goals stay intact.
6. Use Safari's Share menu and choose **Add to Home Screen**.

## Privacy and storage

- The app has no server-side data store, accounts, analytics, or bank connection.
- A selected PDF is read in the browser, then its file reference is released. The original PDF is not saved by Pennywise or uploaded to GitHub.
- Approved transactions and goals are encrypted with AES-GCM using a key derived from the passphrase with PBKDF2, then stored in this browser on this device. The passphrase is not stored.
- The app locks after five minutes idle and when it has been in the background for 30 seconds. You can also lock it with the lock button.
- The page policy allows scripts, workers, and connections only from this site. PDF.js is bundled locally; the app does not load it from a CDN.
- The encrypted backup is a ciphertext file. Keep it somewhere private. It cannot be opened without the passphrase.
- Pennywise does not sync data to friends or other devices. Browser/device backup behavior is outside the app's control. Someone with access to the unlocked phone and the passphrase can view the data.
- If a PDF is scanned rather than text-based, this version cannot extract it. It does not use cloud OCR.

## Currency and statements

- Currency choices start with USD, EUR, PLN, and TRY; you can type another supported three-letter currency code.
- Each expense and goal retains its own currency. Monthly totals and comparisons show one currency at a time; the app does not convert currencies.
- PDF parsing supports numeric and named-month dates. If text is found but the layout cannot be mapped, the app shows a temporary on-device text preview to help diagnose the format.
- Duplicate matching uses date, amount, currency, and description. Likely incoming payments are skipped; detected expense rows are saved in the encrypted vault automatically.
- Statement summary and balance rows are filtered. Unusually large detected amounts (100,000+) are not automatically imported, to reduce the chance that a balance or malformed row distorts spending totals.
- Expense categories are Groceries, Transport, Restaurant, Shopping, Health, Services, Travel, Utilities, Entertainment, and Other. Known merchants and English or Polish transaction descriptions are matched on-device; existing saved expenses are recategorized when the vault is unlocked.
- The spending pie chart can show the last week, one, three, or six months, one year, all history, or a custom date range. Select a category to inspect its transactions. Selected transactions can be moved by themselves or together with every matching vendor transaction.

## Libraries

The local PDF parser is Mozilla PDF.js `pdfjs-dist` 6.0.227. See `vendor/PDFJS-LICENSE.txt` for its Apache 2.0 license.
