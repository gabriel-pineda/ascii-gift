# ascii gift

A 3D gift box drawn in coloured ASCII. Tap it and it turns into a QR code that any phone camera can scan. There are two ways to unwrap it:

- **fly apart** (the default): every character flies off the box and lands on a standing 3D QR code, which becomes a gift tag.
- **top view**: the box tilts until you look straight down on it, then flattens into the code on its lid.

| fly apart | top view |
| --- | --- |
| ![The characters fly off the box onto a QR code gift tag](docs/media/fly.gif) | ![The box tilts to a top view and flattens into a QR code](docs/media/top.gif) |

Open `index.html` in a browser. There are no dependencies to install and no build step. You can also serve the folder with any static server, for example `npx serve`.

| Box | Flying | Gift tag |
| --- | --- | --- |
| ![Gift box](docs/media/box.png) | ![The characters fly to the QR code](docs/media/unwrap.png) | ![QR code on a gift tag](docs/media/tag.png) |
| **Seen from above** | **Flattening** | **The lid** |
| ![The gift seen from above](docs/media/top-above.png) | ![The box flattens into the code](docs/media/top-flatten.png) | ![QR code on the lid](docs/media/top-lid.png) |

![The six wrapping papers](docs/media/papers.png)

Full demo with sound off: [`docs/media/demo.mp4`](docs/media/demo.mp4)

## What you can do

- **Tap or click** the gift to unwrap it. Tap again to wrap it back up.
- **Unwrap style**: *fly apart* or *top view*. You can switch while the code is showing: the tag lies down onto the lid, or stands up again.
- **Drag** to spin the box. Drag the code to tilt it; it springs back flat.
- **Wrapping**: six papers. *classic* (red with gold dots), *blush* (pink with white dots), *midnight* (cobalt with silver stars), *matcha* (sage stripes), *kraft* (brown paper with red-and-white twine) and *aurora* (violet grid with a teal ribbon).
- **Inside the gift**: type a link or a short message (up to 300 bytes, which is about 300 letters or 100 Chinese characters). The QR code says that. A longer text is cut, and a note tells you.
- **Copy link** gives a link that opens with your paper and your message.

Keys: `Space` or `Enter` unwrap · `P` next paper · `T` switch style · `←` `→` spin.

URL options:

| Option | What it does |
| --- | --- |
| `?p=blush` | starting paper (`classic`, `blush`, `midnight`, `matcha`, `kraft`, `aurora`) |
| `?q=...` | what the QR code says |
| `?style=top` | start with the top view style |
| `?open=1` | start unwrapped |
| `?ui=0` | hide the panel and the hint (for embeds and recording) |
| `?plate=0` | keep the colourful ASCII code on black, with no cream tag or label. Looks like the reel, but many phone cameras cannot read it: for video only |
| `?auto=1` | unwrap and wrap again by itself, every few seconds |

## How it works

Everything is a cloud of points in 3D (about 30,000 on a laptop screen; the count follows the screen size).

1. **The box** is sampled from flat rectangles: the four sides of the box, and the sides and top of the lid. Each point keeps its normal and a colour: the paper pattern, or the ribbon where it is near the centre lines. Points near an edge are darker, which gives the box an outline. The bow is two ribbon loops (an ellipse swept along the ribbon width, pinched at the knot), two tails with a notched end, and a knot.
2. **The QR code** comes from [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator). Each dark module becomes a small cube: points on the top face, and on the sides where the next module is empty.
3. **Pairing**: both clouds have the same number of points. They are sorted by height, so the top of the box flies to the top of the code.
4. **Each frame**, every point is rotated, lit (one key light, one fill light and a highlight), and projected with perspective onto a grid of character cells. The nearest point in each cell wins (a small depth buffer). The cell is drawn as one glyph from the ramp ` .,:-=+*#%@`, picked by brightness. A blurred copy of the glyphs underneath gives the glow.
5. **Fly apart**: each point follows a cubic Bézier curve. It leaves along its surface normal, goes up, and comes in from the camera side. Points near the top leave first. Flying points glow brighter.
6. **Top view**: the code lies flat, in the plane of the box seen from above. The box and the code share one rotation, which eases from the box's pose to a view straight down (the short way round). For this style the points pair by where they are seen from above: both clouds are cut into rows of equal size, and each row is sorted left to right. So each point drops to the spot under it, and the box seems to flatten in place. Each point takes a short hop off its surface and down onto the code.

### Making the code scannable

Bright modules on a black background are an inverted QR code, and many camera apps do not read them. Mixed bright colours (gold next to red) also confuse the light/dark threshold. So, when the code is flat and still, a cream tag (fly apart) or a cream label in a frame of wrapping paper (top view) fades in behind it, with a quiet zone of at least 4 modules on every side. The modules become solid squares in dark ink, with their edges snapped to device pixels. The glyphs are still cut into the squares, but faintly, and not at all when the modules are tiny. Strong letter shapes inside a module also break scanning.

Tested: both styles, every paper, at 1280×800, 390×844 and 820×1180, with a short link, a 130-character message and a 300-byte message. All of them decode with [jsQR](https://github.com/cozmo/jsQR) and with Chrome's `BarcodeDetector` on macOS (Apple's Vision framework).

## Files

| File | What it is |
| --- | --- |
| `index.html` | the page, the panel and its styles |
| `gift.js` | the scene: geometry, QR voxels, flight, renderer, input |
| `vendor/qrcode.js` | qrcode-generator 2.0.4 by Kazuhiko Arase (MIT), unchanged |

## Credits

The idea comes from a reel by [catherinee.md](https://www.instagram.com/catherinee.md/): an ASCII Christmas tree that turns into a QR code. This version is new code, with a gift box and a gift tag in place of the tree.

QR code generation: [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase, MIT licence. "QR Code" is a registered trademark of DENSO WAVE INCORPORATED.

## Licence

MIT. See [LICENSE](LICENSE).
