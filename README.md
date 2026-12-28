<img src="store/logo/cartavelina.svg" width="96" align="right" alt="">

# Cartavelina

**Your tabs, light as tissue paper. Text only, always up to date.**

[Italiano](README.it.md)

Cartavelina ("tissue paper" in Italian) is a Chrome extension that swaps heavy tabs for light, text-only pages. The light page is not a placeholder: it refreshes itself every minute and tells you what is new. The real site comes back only when you ask for it.

![Hacker News as a light page](docs/light-page.png)

## What it saves

Measured on 27 December 2026 on a Chrome in daily use with 14 tabs (mail, dashboards, shops): on, off, on, off again, five minutes each, one sample every 30 seconds.

| | All of Chrome, RAM | CPU (of one core) |
|---|---|---|
| Cartavelina off | 2,335 MB | 10.9% |
| Cartavelina on | 1,008 MB | 7.7% |
| Difference | **1,327 MB less (57%)** | about 30% less |

One computer, one set of tabs: your numbers will differ. The figures include the other extensions, which Cartavelina keeps off while it is on (7 of 9 here). The CPU figures were measured with the earlier version that reopened unchanged apps less often. CPU changes a lot from one minute to the next, so take that figure as an indication. Heavy sites save a lot, small ones little.

## How it works

- Automatic lightening waits at least five minutes from a new tab's first web address. After that, the tab goes light when you switch tabs or after one minute without touching it, even if it is in front. Those rules apply right away when you reopen a real site from its light copy. You can change the idle time or exclude sites in the popup.
- Every minute the light page reads the site again and keeps only the text. New lines collect in a box at the top until you press **Letto** (read), and the tab title shows how many there are.
- Pinned tabs become light too, and stay pinned.
- The copy uses the full window width: long text flows in columns, dashboard tiles become a row of figures, short sections and rankings sit side by side.
- Your other extensions stay off while Cartavelina is on, except the ones you tick in the panel (Claude is ticked at first). They come back when you turn Cartavelina off. Turn it off before removing Cartavelina, or re-enable them from `chrome://extensions`.
- Endless CSS animations in the visible page pause after 30 seconds without mouse or keyboard (5 when you are in another program) and resume at the first movement. Videos, canvas games and loading indicators are left alone.
- Web apps whose HTML has no text (chat, dashboards) are read in turn by a single muted, pinned worker tab, so there is one heavy page at a time. Images, media and fonts are blocked in that tab.
- Apps are reopened every minute too, within the time budget for each round. Failed reads are retried less often.
- Gmail is read through its Atom feed. Yahoo Mail and Aruba Webmail have a small reader of their own and share one mail layout. Every other site goes through the same generic path.
- If your login has expired, the real site comes back by itself.
- **Apri il sito vero** (open the real site) restores the original in the same place, with the form values you had typed.

The interface is in Italian for now.

## Install

1. Download this repository.
2. Open `chrome://extensions` and turn on developer mode.
3. Choose "Load unpacked" and select the `extension/` folder.

Chrome 121 or later. The manifest also has Firefox settings, but Firefox is not tested.

### Updating

Cartavelina does not tell you when a new version is out, so check this page now and then. Your version number is in `chrome://extensions`.

1. Download the project again and replace the files **in the same folder** as before. If you used `git clone`, run `git pull`.
2. Wait a few minutes: Cartavelina notices the new files, reloads itself and reopens the light pages.
3. Check in `chrome://extensions` that the number has changed. If it has not, press Cartavelina's reload button on that page.

Do not remove the extension to update it: you would lose your settings.

There is an optional Rust program for Linux that suspends idle tabs and moves cold browser memory to swap. The extension does not need it. See [docs/design.md](docs/design.md).

`python3 store/build.py` makes the Chrome Web Store package: same code, fewer permissions. That version stays off until you press the button on its welcome page, and leaves your other extensions alone unless you ask.

## Limits

- Light pages are read-only.
- Some sites refuse automatic reading or ask for a check. In that case the original comes back.
- Reading web apps every minute saves memory but uses processor time, battery and network. You can turn it off for each site.
- A new line counts as news only if it is still there at the next read, so it shows up about a minute later. On pages that shuffle their content at every load it takes one or two reads more, and now and then a shuffled line may still slip through. Mail and dashboards are not delayed.
- This is an early version.

## Privacy

Full text: [PRIVACY.md](PRIVACY.md).

There is no server and no tracking. Page text and form values stay in the browser's session memory and are never written to disk by the extension. Passwords, one-time codes and card data are never collected. Pages are refreshed from their own site, with the cookies you already have. The settings and the list of open light pages (address, title, position) are saved on disk.

## Tests

`node e2e/verify.js` and the other `e2e/verify-*.js` scripts need Google Chrome on Linux and run in temporary profiles. For the Rust program: `cargo test`.

## Licence

[MIT](LICENSE)
