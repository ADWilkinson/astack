// Git sets GIT_DIR for hooks and for `rebase --exec`. Left in place, the git commands a test runs in its own folder write
// to the real repository, and can push from it. ASTACK_ variables hold the daily host's own commands.
// CLAUDE_CONFIG_DIR would send a global install to the real account's folder.
// Bun starts a command with the variables this process began with unless it is given `env: process.env`.
for (const name of Object.keys(process.env)) if (/^(GIT|ASTACK)_|^CLAUDE_CONFIG_DIR$/.test(name)) delete process.env[name];
