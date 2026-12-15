# CatChat Desktop updater

Card 36 chose a custom updater with Node built-ins and a release key controlled by UIT. Desktop checks a configurable HTTPS feed after startup and every 24 hours. The update build and signing instructions live in the [Desktop release procedure](../infrastructure/desktop-release.md).

- Each target has an artifact URL, size, SHA-256, and an Ed25519 signature. The signature binds those fields to the release version and platform. Desktop pins the public key and checks the metadata before requesting the artifact. [Node.js cryptography](https://nodejs.org/api/crypto.html)
- Use final URLs on the update host. Reject HTTP, redirects, malformed metadata, downgrades, and mismatched signatures or contents. Verify the artifact as a stream and discard the bytes.
- Show the version and **Open download in browser** once verification passes. The user installs through the normal OS process. This works for approved releases without requiring a writable app directory or an in-app restart, and lets the user keep working during the update check. [Apple Gatekeeper](https://support.apple.com/guide/security/gatekeeper-and-runtime-protection-sec5599b66df/web) · [Microsoft SmartScreen](https://learn.microsoft.com/windows/security/operating-system-security/virus-and-threat-protection/microsoft-defender-smartscreen/)
- UIT supplies the production feed URL and Ed25519 public key. Run a local fixture check before activating a feed and confirm that the browser and OS present their normal install experience on the supported platforms.
