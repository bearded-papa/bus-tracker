# Rules for Claude in this repo
- Only edit files under `site/` and `deploy/`. The site is plain HTML/JS with no build step.
- Never commit an API key. The key lives only in the stack's `BODS_API_KEY` variable.
- Push to a `claude/...` branch and open a pull request. Never push to main.
