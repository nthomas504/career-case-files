# Sync endpoint — one-time setup

The board works with no backend at all. This Worker is only needed if you want the same
data on your phone and your laptop. Skip it and everything still runs, local to each browser.

## What it is

A single Cloudflare Worker backed by a KV namespace. It stores **one JSON document per secret
key** — no accounts, no login screen, no user table. The key is the address.

The raw key is never written to KV. The storage key is its SHA-256, so a dump of the namespace
does not hand anyone a working credential.

## Cost

Cloudflare's free tier covers 100,000 Worker requests and 1,000 KV writes per day. This app
writes once per edit (debounced) and reads once per page load. One person's use is not close to
those limits. Expected cost: $0.

## Setup

You need a free Cloudflare account and Node installed.

```bash
cd worker
npx wrangler login
```

Create the KV namespace:

```bash
npx wrangler kv namespace create CASEFILES
```

That prints an `id`. Paste it into `wrangler.jsonc`, replacing
`REPLACE_WITH_YOUR_KV_NAMESPACE_ID`. Then deploy:

```bash
npx wrangler deploy
```

Wrangler prints the URL — something like
`https://career-case-files-sync.<your-subdomain>.workers.dev`. That is the **endpoint**.

## Connecting the board

1. Open the board, click **sync** in the footer.
2. Paste the endpoint.
3. Click **Generate a key**, then **Connect**. The first device pushes its data up.
4. On every other device: open the board, click **sync**, paste the *same* endpoint and the
   *same* key, click **Connect**. That device pulls the synced copy down.

Save the key somewhere durable — a password manager is the right place. It is the only
credential. Anyone holding it can read and write this data, and losing it means losing access to
the synced copy (the local copy on each device survives).

## Locking down CORS

`ALLOWED_ORIGIN` defaults to `*`, meaning any page can call the endpoint. The Bearer key is the
real gate, so this is not a hole by itself. Once the board has a fixed home, narrow it anyway:

```jsonc
"vars": { "ALLOWED_ORIGIN": "https://nthomas504.github.io" }
```

Then redeploy. Add a second origin as a comma-separated list if you also open the file locally
through a dev server.

## API

| Method | Path   | Notes                                                        |
| ------ | ------ | ------------------------------------------------------------ |
| GET    | `/doc` | `200 { rev, doc }`, or `404` when nothing is stored yet       |
| PUT    | `/doc` | `If-Match: <rev>` or `*`. `200 { rev }`, `409 { rev, doc }`   |
| DELETE | `/doc` | Wipes the document for that key                              |
| GET    | `/`    | Liveness check                                               |

`If-Match` carries the revision the client last saw. If the server has moved on, the write is
refused with `409` and the current server document comes back in the body — the board turns that
into a conflict banner and asks which copy to keep. Nothing is overwritten silently.

## Checking it by hand

```bash
curl -H "Authorization: Bearer $KEY" https://<your-worker>.workers.dev/doc
```
