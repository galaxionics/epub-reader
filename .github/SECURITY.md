# Security & Privacy Policy

## Local-First Privacy Model

- **Books & Reading Data**: All imported `.epub` / `.pdf` files, cover thumbnails, reading progress, and appearance preferences stay strictly on your local machine under `%APPDATA%\com.local.epub-reader\` and `%LOCALAPPDATA%`.
- **No Telemetry**: EPUB Reader contains no analytics, crash-reporting beacons, or cloud sync services.
- **AI Feature Network Boundary**: Network requests are made **only** when you explicitly configure an AI provider and trigger a balance check, translation, or question. Your API key is stored locally in SQLite and transmitted solely to your configured endpoint (e.g. `https://api.deepseek.com` or your local Ollama host).

## Supported Versions

Security fixes are provided for the latest released version on the `main` branch.

## Reporting a Vulnerability

If you discover a security vulnerability (for example, XSS inside EPUB/PDF rendering, unsafe file-path handling, or CSP bypass):

1. Please **do not** disclose exploit details in a public Issue before a fix is available.
2. Open a private security advisory via GitHub's **Security → Advisories → Report a vulnerability** page on this repository, or contact the maintainer with reproduction steps and affected version.
