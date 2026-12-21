# Denver Boys Trip planner

A shared web app for planning one group trip: chat, itinerary, to-dos, stay details, and ideas with voting.
Plain HTML/CSS/JS, no build step. Data is shared through Firebase (Cloud Firestore, free Spark plan).

## Demo mode
With `config.js` left empty the app stores data in the current browser only. Run locally with:

    python3 -m http.server 8000

## Going live (one-time setup)
1. Go to https://console.firebase.google.com, create a project (no billing needed; Analytics can be off).
2. Build > Authentication > Get started > Sign-in method > enable **Anonymous**.
3. Build > Firestore Database > Create database (Standard edition, production mode).
4. Firestore > Rules: paste the contents of `firestore.rules` and Publish.
5. Project settings > Your apps > add a **Web** app; copy `apiKey`, `authDomain`, `projectId`, `appId` into `config.js`.
6. Host the folder on any static host (GitHub Pages, Netlify, Firebase Hosting).
7. Authentication > Settings > Authorized domains: add the site's domain.

## How access works
Each trip has a random 10-character code. Anyone with the invite link (which contains the code) can read and
edit that trip. There are no passwords, so don't store anything sensitive (door codes are a judgement call).
The Firebase web config is public by design; the rules in `firestore.rules` are what protect the data.
