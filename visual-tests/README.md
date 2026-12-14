# Electron UI screenshots

Run `npm run build` followed by `npm run test:visual` on Windows. Screenshots are written to `artifacts/ui-screenshots/`; Playwright traces and failure output go to `artifacts/playwright-results/`.

The `UI screenshots` GitHub Actions workflow runs on UI related pull requests and can also be started with **Actions → UI screenshots → Run workflow**. Download the `study-planner-ui-screenshots-*` artifact from the run page. The workflow uploads artifacts even after a failure so a launch or assertion problem can be inspected.

The capture uses Playwright's Electron integration. Electron documents this integration as experimental, so treat the workflow as a repeatable review aid and inspect the produced screenshots for design decisions. It captures first-run onboarding, both home views, the new-plan form and validation states, all seven settings panes (including scroll positions for long panes), both import entry screens, reminder window, expanded/quick-add/collapsed widget states, and the university image cropper in isolated temporary user profiles.
