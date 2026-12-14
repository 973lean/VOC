# Working on this repo

- Commit and push every finished change straight to `main` (also push the session branch if one is required).
  The owner installs and updates from `main`, so work that is only on a side branch never reaches them.
- Bump the version with every change (`extension/manifest.json`, and the desktop app's `package.json` once it exists) so auto-update picks it up.
- Run `npm test` and `npm run test:e2e` before pushing.
