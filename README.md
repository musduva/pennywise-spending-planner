# Pennywise

A phone-friendly spending tracker. It stores an encrypted vault in the browser on each device and imports text-based statement PDFs locally.

## Use on an iPhone

1. Open the published HTTPS address in Safari.
2. The first time, choose a passphrase of at least eight characters. Keep it safe: there is no password reset or server-side recovery.
3. Use **Add expense** for manual entries, or **Import PDF** to select a Revolut statement.
4. Review the extracted rows, correct categories, and uncheck anything that is not spending before importing.
5. Use Safari's Share menu and choose **Add to Home Screen**.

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
- PDF parsing can misread statement layouts. Review the preview before importing. Duplicate matching uses date, amount, currency, and description.
- The imported PDF's raw text is not stored. Only rows you approve enter the encrypted vault.

## Libraries

The local PDF parser is Mozilla PDF.js `pdfjs-dist` 6.0.227. See `vendor/PDFJS-LICENSE.txt` for its Apache 2.0 license.
