# Repository conventions

- Use descriptive `feat/`, `fix/`, or `maintenance/` branch names.
- Commit messages describe the change without tool branding or automated attribution trailers.
- Treat each plugin as an independent update partition. One failing source must not stop the others from advancing.
- Never modify developer source checkouts during a background update. Fetch the registered remote branch into worker-owned storage.
- Preserve last-good datasets when extraction, validation, fetching, or publication fails.
- Never publish source caches, credentials, or restricted datasets through the public wiki.
