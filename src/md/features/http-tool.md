# Feature: HTTP Tool

The agent can send HTTP requests, for example to read docs or to test a local server. The code is in `src/catchat/http.ts`.

## Behavior

- Parameters: `url` (necessary), `method` (default `GET`), `headers`, `body`, and `raw`.
- The result has the method, the final URL, the status, the content type, and the body.
- The body is cut at 50,000 characters. The timeout is 30 seconds.
- The tool follows redirects.
- The permission rules in [modes.md](modes.md) apply. In plan mode and with `ta`, the tool sends only GET and HEAD requests.

## Decisions

- CatChat CLI changes HTML to plain text, so a web page does not fill the context with markup. It removes `script`, `style`, `noscript`, and `svg`. With `raw: true`, the tool returns the HTML.
- CatChat CLI blocks link-local addresses (169.254.x.x and fe80::) in all modes, because these addresses include cloud metadata services. The check uses the host of the `url` parameter (`LINK_LOCAL`).
