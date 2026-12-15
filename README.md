# Claude Code Token Counter

A tiny Claude Code mod that keeps three numbers next to the prompt box: how many tokens are in the context window, how many model requests the session has made, and what the session has cost so far.

![The status line above the prompt box reads "tokens plugin: 142k - 34t - $3.91"](screenshot.png)

`142k - 34t - $3.91` means the last reply was answered over 142,000 tokens of context, the conversation has made 34 requests to the model so far, and the session comes to an estimated $3.91 at API prices.

It was written for the Claude Code VS Code extension, which shows context only as a percentage ring and otherwise needs `/context` for the real number.

## Install

From a shell:

```
claude plugin install tokens --marketplace Shadetail/ClaudeCodeTokenCounter
```

Or at the prompt of a Claude Code terminal session:

```
/plugin install tokens --marketplace Shadetail/ClaudeCodeTokenCounter
```

Answer `y` to add the marketplace, then press Enter to pick the user scope. New sessions show the numbers from then on. In a session that is already open, type `/reload-plugins`.

If you only use the VS Code extension and have no `claude` command, the extension ships one. Run the same `plugin install` line with it:

- Windows: `%USERPROFILE%\.vscode\extensions\anthropic.claude-code-<version>-win32-x64\resources\native-binary\claude.exe`
- macOS and Linux: `~/.vscode/extensions/anthropic.claude-code-<version>-<platform>/resources/native-binary/claude`

Or paste this repository's link to Claude and ask it to install the plugin for you.

### If the install line fails

Clone the repository into your Claude skills folder instead. Claude Code loads a plugin it finds there by itself, from the next session on.

macOS, Linux and Git Bash:

```
git clone https://github.com/Shadetail/ClaudeCodeTokenCounter ~/.claude/skills/tokens
```

Windows PowerShell:

```
git clone https://github.com/Shadetail/ClaudeCodeTokenCounter "$env:USERPROFILE\.claude\skills\tokens"
```

To update a copy installed this way, run `git pull` in that folder. To remove it, delete the folder.

## What the numbers mean

**Tokens** (`142k`) is the input the last reply was answered over: everything in the context window, cached or not. It is the same figure the terminal status line gets. It is blank in a new or just-compacted session until the first reply arrives.

**Requests** (`34t`) is the number of requests the main conversation has sent to the model in this session. Each request reads the whole context again, so this is the number that drives cost:

- A reply that starts several tool calls at once counts as one request.
- Each time Claude continues after tool results, that is one more.
- Requests made by subagents are not counted. They run on their own context, not the one the token figure describes.

The count is read from the session's transcript file, so it covers the whole session, including requests made before the mod was installed and after a restart.

**Cost** (`$3.91`) is Claude Code's own estimate of what the session has cost, the same total `/cost` shows. The mod only displays it, so the prices are the ones built into your Claude Code version and stay current as it updates.

- It is an estimate at API list prices, not a bill. On a subscription, usage inside the plan is not charged in dollars, so read it as what the session would have cost on the API.
- It covers every priced request of the session, including subagents and compactions, so it counts more than the request figure does.
- A leading `~` (`~$3.91`) means the session used a model your Claude Code version has no price for, which it then prices at another model's rates.
- It is hidden until the session has cost at least a cent.

All three numbers update after every reply and around each tool call during a long turn.

## Good to know

- The `tokens plugin:` label is added by Claude Code to anything a plugin draws. A mod cannot remove it.
- Tested in the VS Code extension only, on Claude Code 2.1.347. It needs a Claude Code version that supports mods (plugins with a hooks module).
- VS Code tip: set `"claudeCode.contextUsageThreshold": 0` in your user settings to show the built-in context ring from the first reply. Clicking the ring opens the usage breakdown.

## Uninstall

```
claude plugin uninstall tokens
```

## Development

The whole mod is `hooks/register.tsx`. To check a change:

```
claude plugin validate .
claude plugin test .
```

## License

MIT
