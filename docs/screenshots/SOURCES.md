# Screenshot sources

Every document shown in these screenshots and clips is a mock made for this repository. No document from the web or from anyone's computer was used, so no third-party licence or attribution applies. All names, numbers and addresses are made up. The mock files themselves are not committed.

| Mock file | What it is | How it was made | Licence |
|---|---|---|---|
| `invoice-sample.pdf` | One-page invoice from "Northwind Example Co." to "Sample Customer Pvt. Ltd." | Drawn with `@cantoo/pdf-lib` (the project's own PDF library), standard Helvetica fonts | Made for this repo, MIT |
| `invoice-sample-2.pdf` | Same invoice, two pages | Same script | Made for this repo, MIT |
| `letter-scan.pdf` | A fake scanned letter from "Harbor Light Community Library" to "Sample Member" | A letter laid out in HTML and rendered to an image in the browser, then given paper tone, noise, a 1.3 degree tilt and blur with ImageMagick, and embedded as one JPEG page with pdf-lib | Made for this repo, MIT |
| `invoice-photo.jpg` | A fake phone photo of a linen-service invoice from "Northwind Example Co." to "Sample Ranch", with a handwritten school name and PO number. Its layout follows a typical rental-service invoice; every name, address, number and amount is made up (phone numbers are 555 numbers) | Laid out in HTML and rendered with headless Chromium, then given paper tone, uneven light, noise, perspective, a 3 degree turn and a desk background with ImageMagick (2480 x 3320 px) | Made for this repo, MIT |
| `letter-scan-hires.pdf` | The same letter at twice the size and high JPEG quality (about 2.7 MB), used to show Compress | ImageMagick resize of the image above | Made for this repo, MIT |
| `library-notice.pdf` | One text page of made-up library news, used for the extractive summary | Drawn with pdf-lib, standard Times fonts | Made for this repo, MIT |

The Clean Up Scan step-by-step shots (`clean-up-scan-*.png`, except `clean-up-scan-drawing-page.png`) use `invoice-photo.jpg`.

The Markdown shown in the Markdown to PDF shot and the text typed into the GST Invoice and whiteboard shots were typed by hand for the shots.

## Screenshots and clips

PNG files are 1280 px wide (light theme unless the name says dark), 390 px wide for `phone-*`, quantised to 160 colours. The `demo-*.gif` files are looping frame sequences captured with Playwright from `npm run dev` and encoded with ffmpeg.
