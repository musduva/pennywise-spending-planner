# Pennywise

A small, phone-friendly spending tracker prototype. It runs in a browser and stores expenses and goals in that browser's local storage.

## Try it on a computer

Open `index.html` in a recent browser. The app works without a build step.

## Put it on an iPhone

1. Publish these files to a static HTTPS host (for example, GitHub Pages or Netlify).
2. Open the published address in Safari on the iPhone.
3. Use Safari's Share menu and choose **Add to Home Screen**.
4. Open Pennywise from the Home Screen. Enter an expense or tap **Or preview with sample data**.
5. To try it with friends, share the URL. Each person's browser has its own separate local data.

The first version is a web app, not an App Store app. Each person keeps their own data on their device. Data is not synced between devices or backed up automatically. The Settings menu can download a JSON backup.

## Future App Store route

The current web version is a practical prototype and can be shared by URL. To submit an iPhone app to Apple's App Store, the next phase would package the app for iOS, test it on real iPhones, and use Apple's distribution workflow. That normally needs access to a Mac with Xcode (directly or through a hosted Mac build service), an Apple developer account, app privacy details, screenshots, and App Review. We would also need to choose how data sync and account deletion work before collecting or syncing anyone's financial data.

## First-version boundaries

- Expenses are entered manually; there is no bank connection.
- Insights compare recorded totals and categories. They are descriptive estimates, not financial advice.
- Investment goals estimate contributions toward a target and assume no investment return.
- Currency formatting is selectable; the app does not convert between currencies.
- The currency picker starts with USD, EUR, PLN, and TRY. Type another supported three-letter currency code to add it to this device's choices.
- Local browser storage is suitable for trying the prototype, not as the only copy of important financial records.
