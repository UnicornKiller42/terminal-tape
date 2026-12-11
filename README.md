# Terminal Tape

Terminal Tape is a live ASCII market board. It shows Coinbase spot prices for Bitcoin and Ether, and a foreign-exchange board from the Frankfurter API (European Central Bank reference rates).

Open `index.html` on GitHub Pages, or serve this folder with any static file server. The page loads `app.js` directly. No install step is required to view it.

## Data sources

Coinbase public spot prices, polled every 10 seconds:

- `https://api.coinbase.com/v2/prices/BTC-USD/spot`
- `https://api.coinbase.com/v2/prices/ETH-USD/spot`
- `https://api.coinbase.com/v2/prices/BTC-EUR/spot`
- `https://api.coinbase.com/v2/prices/ETH-EUR/spot`

The spot payload has no trade timestamp. The board prints the `Last-Modified` response header exactly as returned.

Frankfurter public ECB rates:

- `https://api.frankfurter.dev/v1/latest?from=EUR` (the base currency can be switched)
- `https://api.frankfurter.dev/v1/{start}..{end}?from={base}&to={quote}` for the 30-day series

`api.frankfurter.app` redirects to `api.frankfurter.dev`. That redirect omits the browser access header, so the page requests `api.frankfurter.dev` directly. The board shows the JSON `date`, and the series `start_date` / `end_date`, unchanged.

A failed request leaves a status line and em dashes. Prices already on screen stay labeled stale. Nothing is filled in.

## Recompile

Requires Node.js.

```bash
./build.sh
```

`build.sh` typechecks `src/*.ts` with TypeScript, then bundles them into `app.js` at the repository root.
