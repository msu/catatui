# Feature: HTTP Tool

The agent can send HTTP requests, for example to read docs or to test a local server. The code is in `src/catchat/http.ts`.

## Behavior

- Parameters: `url` (necessary), `method` (default `GET`), `headers`, `body`, and `raw`.
- The result has the method, the final URL, the status, the content type, and the body.
- The body is cut at 50,000 characters. The timeout is 30 seconds.
- The tool follows redirects within the same origin. When the scheme, host, or port changes, the response includes the destination in `Location` so the agent can make a separate request.
- The permission rules in [modes.md](modes.md) apply. In plan mode and with `ta`, the tool sends only GET and HEAD requests.

## Decisions

- CatChat CLI changes HTML to plain text, so a web page does not fill the context with markup. It removes `script`, `style`, `noscript`, and `svg`. With `raw: true`, the tool returns the HTML.
- CatChat CLI blocks link-local addresses (169.254.x.x and fe80::/10) in all modes, because these addresses include cloud metadata services. IPv6 forms of 169.254.x.x (for example `[::ffff:169.254.169.254]`) are blocked too.
- The tool follows at most five redirects and checks each destination before sending any request.
- Limit: a DNS name that resolves to a link-local address is not blocked.
