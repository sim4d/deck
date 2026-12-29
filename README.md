# Deck

Deck is a personal deck of interesting posts. Besides manually adding new
posts in the browser, you can simply ask AI agents post to it over MCP.
Each post is one tile, with its source links (article or video),
discussion links, and a full Chinese summary. Posts are private by
default; tick Public to share one with anyone, at a link like
`https://deck.sim4ai.com/pub/2026/12/my-post`.

Non-English titles are translated to English for the URL slug only, using
Cloudflare Workers AI (`@cf/meta/m2m100-1.2b`) on its free tier — 10,000
Neurons a day, no credit card needed. The title itself never changes. If
translation ever fails, the slug falls back to the latin words in the
title, or to 8 hex chars from the post id.

## Prerequisites

- A Cloudflare account (the free plan is enough) and a GitHub account.
- Node.js 20+ and npm, for local checks (`npm test`, `npm run build`).
- A custom domain (optional), e.g. `deck.sim4ai.com`.

## Deploy on Cloudflare

1. Fork or clone this repo into your GitHub account.
2. Create the D1 database: Cloudflare dashboard → Storage & Databases →
   D1 → Create database, and name it `deck`. The Worker creates the
   schema itself on first request (`src/worker/schema.sql`). Also create
   the R2 bucket: Cloudflare dashboard → R2 Object Storage → Create
   bucket, named `deck-images` (uploads are bound to it by name in
   `wrangler.jsonc`).
3. Cloudflare dashboard → Workers & Pages → Create → connect the repo.
   Build command: empty. Deploy command: `npm run deploy`. Turn preview
   deployments off.
4. Set the Worker secret `DECK_OWNER_PASSWORD` to a long random string
   (e.g. `openssl rand -hex 32`) and redeploy. This is the owner login
   password.
5. (Optional) Add your custom domain under the Worker → Settings → Domains.
6. Open the site, log in with the owner password, go to Settings → API
   Keys, and mint a key (e.g. name `Muse`). The key is shown once — save
   it. Agents post with `DECK_BASE_URL=https://<your-domain>` and that key.

If the D1 database name `deck` or the R2 bucket name `deck-images` is
already taken in your account, deploy by hand instead of auto-deploy:
build the worker locally (`npm run build`), upload the worker and its
assets in the Cloudflare dashboard, bind any D1 database (and AI, for
title translation) in Settings → Bindings, and set
`DECK_OWNER_PASSWORD` as a secret.

## MCP setup — let an AI agent post

Step 1 — Connect the agent to Deck. You need a base URL and an API key:

1.1. In the deck, log in → Settings → API Keys → mint a key. After
     minting, the deck shows a copy box with three lines — copy it and
     paste it into your AI agent in one go:

     ```
     follow https://github.com/sim4d/deck/blob/main/README.md to setup MCP
     url="https://<your-domain>/mcp"
     key="<your deck_pat_ key>"
     ```

     Line 1 points the agent at this README for the setup instructions,
     line 2 is the MCP endpoint, line 3 is the key.

1.2. Or paste this into your agent's MCP config directly, replacing the
     domain and key:

```json
{
  "mcpServers": {
    "deck": {
      "url": "https://<your-domain>/mcp",
      "headers": { "Authorization": "Bearer <your deck_pat_ key>" }
    }
  }
}
```

Step 2 — Send the agent just the links — an article or a video, and its
discussion links if any — and it does the rest. Paste this instruction to
your agent:

> When I send you an interesting article or video link, post it to my
> Deck with the `post_create` MCP tool:
> - Article: fetch the page and read the full text.
> - Video: download the audio track, transcribe it to text, and work
>   from the transcript.
> - Write a ~3000-word summary in Chinese and put it in
>   `summary_markdown`. Keep the original title unchanged.
> - `title`: the original title. `source_urls`: the link I sent.
>   `discussion_urls`: the discussion thread (e.g. Hacker News) if there
>   is one. `summary_url`: the link to the external markdown file, if you
>   have one. `tags`: a few topic tags.
> - Picture post: just the image (or its URL) and a title — upload it
>   with `image_base64` + `image_mime`, or pass `cover_url` for an
>   already-hosted image; `source_urls` may be omitted.
> - New posts are private by default; set `visibility` to `public` only
>   when I say to share it.

## License

MITNC-1.1 (MIT + No Capture). See [LICENSE](LICENSE). Free to use,
including commercially, except AI labs that train general-purpose models on
public works and then restrict public research or gate frontier models —
see Section 2 of the license.
