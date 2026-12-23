<h1><img src="assets/logo.png" alt="CatChat CLI logo" width="90" align="middle"> CatChat CLI</h1>

A command line agent harness for MSU students

CatChat CLI is the Montana State Command Line Agent.

It is an AI coding agent that runs in your terminal that uses the free (for MSU students & faculty) MSU CatChat AI
models.

CatChat CLI is built as an extension on top of the excellent [pi harness](https://pi.dev).

Like all coding agents, CatChat CLI can read your code, run commands, and write code for you.

By default CatChat CLI runs in `ask` mode and will ask before making any changes. You can also run in `plan`, where it will
write a plan to `PLAN.md` and make no other changes. Turn off `plan` to carry out the plan. In `auto` mode, it will
ask only when an action can do damage, and a safety check decides. In `accept-edits` mode, it will change files in
the project without asking, but it will ask before commands and http requests.

There is a `ta` option, which works in any mode, that will have the agent teach you and offer hints, rather than writing code for you. We suggest
you use this option frequently.

There is a very simple sandbox mechanism that will prevent the agent from reading or modifying files outside of the directory you
run the harness in. This is a defeatable sandbox by a determined agent.

Finally, the default of the agent is to use [Simplified Technical English](https://www.asd-ste100.org/). This keeps the annoying
chattiness of many AI models down. You may turn this off if you don't like the clipped responses it generates.

All of the above can be configured with the `/mode` command.

## What you need

> [!IMPORTANT]
> CatChat CLI requires learning the command line. If you are unfamiliar with it, please see this
> [Mozilla command line tutorial](https://developer.mozilla.org/en-US/docs/Learn_web_development/Getting_started/Environment_setup/Command_line).

- An MSU account.
- A connection to the MSU network to make a key. If you are not on campus, connect to the MSU VPN.

## Install

> [!NOTE]
> CatChat CLI does not have its own installer yet. The commands below install the old catatui program. See
> `src/md/infrastructure/distribution.md`.

On macOS or Linux, run this in your terminal:

```
curl -fsSL https://catatui.cs.montana.edu/install.sh | sh
```

On Windows, run this in PowerShell:

```
irm https://catatui.cs.montana.edu/install.ps1 | iex
```

The installer puts the program and its own copy of Node.js in the `~/.catatui/app` folder. It adds the command to
your PATH. It does not change the Node.js that you use for other work.

After the install, open a new terminal.

To see your version and check for a newer version, run `catchat --version`.

To update CatChat CLI, run `catchat --update`. On Windows, this command shows the install command. Close CatChat CLI, then run
the install command.

If you use the fish shell, add `~/.catatui/app/bin` to your PATH yourself.

### Install with npm

If you have Node.js 22 or later and git, you can use npm:

- To run CatChat CLI without an install, run `npx github:msu/catatui#fall-2026`.
- To install the `catchat` command, run `npm install -g github:msu/catatui#fall-2026`.

## First use

1. Go to your project folder in the terminal.
2. Run `catchat`.
3. CatChat CLI opens the CatChat sign-in page in your browser. Sign in with your MSU account, then click Approve.
4. CatChat CLI gets the key and saves it.
5. Type your question or task, then press Enter.

When the key expires, CatChat CLI tells you to sign in again.

If the browser sign-in does not work, make a key on the CatChat dashboard and paste it in CatChat CLI. The steps are at https://www.montana.edu/catchat/api-access.html.

If you close the sign-in with Escape, press Enter to open it again.

CatChat CLI selects the model `Qwen3.8-27B`. To pick a different model, type `/model`.

To see the available models, run `catchat --list-models`. To see all command line options, run `catchat --help`.

## Models

These are the CatChat models. Type `/model` to pick one. The full list is at https://catchat-api.msu.montana.edu/models.

| Model               | What it is                                                                            |
|---------------------|---------------------------------------------------------------------------------------|
| `Qwen3.8-27B`       | Alibaba. General and coding model, with thinking. The default and our recommendation. |
| `gpt-oss:120b`      | OpenAI open-weight model, with thinking. Good for coding. The fastest model.          |
| `gemma4-31B-it`     | Google. General model with a long context. Good for coding.                           |
| `muse-glimmer:30b`  | Unknown Model. Very slow.                                                             |
| `nimble:9b`         | Unknown Model.                                                                        |
| `mistral-small:24b` | Mistral. General chat model. Weak at file edits.                                      |
| `llama3.1:8b`       | Meta. Small general model.                                                            |
| `codegemma:7b`      | Google. Code completion model. Not for agent work.                                    |
| `medgemma:4b`       | Google. Medical model for text and images. Not for coding.                            |
| `Goedel-Prover-V2`  | Theorem prover (Lean). Not for general coding.                                        |

CatChat can add or remove models. To see the current list, run `catchat --list-models`.

## Tools

In addition to the pi tools (read, write, edit, bash, grep, find, ls), the agent has these tools:

| Tool                        | Use                                                                            |
|-----------------------------|--------------------------------------------------------------------------------|
| `http`                      | Send HTTP requests, for example to read docs or test a server                  |
| `excel_read`, `excel_write` | Read and write Excel `.xlsx` files. Python is not necessary.                   |
| `pdf_read`, `pdf_write`     | Read PDF files, and write accessible (tagged, PDF/UA) PDF files                |
| `docx_read`, `docx_write`   | Read and write accessible Word `.docx` files. Python is not necessary.         |
| `a11y_check`                | Find accessibility problems in PDF, Word, and HTML files                       |
| `show_page`                 | Show a quiz, form, or chart in your browser and send your answers to the agent |
| `server`                    | Start and stop your dev server in the background, so the agent can test it     |
| `run`                       | Run a program with arguments and no shell, for example `python main.py`        |
| `move`, `copy`, `delete`, `mkdir` | Move, copy, and delete files and folders. `/undo` puts them back.        |
| `git_status`, `git_diff`, `git_log` | Show the git status, the changes, and the commits                      |
| `git_init`, `git_commit`, `git_restore` | Make a repository, commit, and put files back to the last commit   |
| `git_clone`, `git_pull`, `git_push` | Get and send commits on GitHub (with `/github login`)                  |

The write tools, `run`, `server`, and the git change tools ask before they run, in the same way as `write` and `bash`.
`git_clone`, `git_pull`, and `git_push` always ask, in all modes.

CatChat CLI comes with its own git, so you do not need to install git. The git tools do not run git hooks, and they do not
use your SSH keys or your other GitHub sign-ins. To push to GitHub, make a token for CatChat CLI with `/github login`.
A GitHub address that starts with `git@github.com:` works too. Other SSH servers do not work in CatChat CLI.

On Windows, the agent uses PowerShell, not bash, so you do not need Git for Windows.

## Commands

| Command           | Use                                                                                              |
|-------------------|--------------------------------------------------------------------------------------------------|
| `/help`           | Show what CatChat CLI can do, with example prompts                                                   |
| `/mode`           | Pick the mode. Turn teaching assistant, the sandbox, and Simplified Technical English on or off. |
| `/undo`           | Put back the files that the agent changed for your last request                                  |
| `/model`          | Pick a CatChat model                                                                             |
| `/context`        | Show what uses the context window of the model                                                   |
| `/suggest`        | Turn the suggestions in the message box on or off. Tab accepts a suggestion.                     |
| `/catchat`        | Show your sign-in status and get the model list again                                            |
| `/catchat login`  | Sign in to CatChat and get a new key                                                             |
| `/catchat logout` | Sign out of CatChat and stop CatChat CLI                                                             |
| `/github`         | Show your GitHub sign-in for the git tools                                                       |
| `/github login`   | Make a GitHub token for CatChat CLI and paste it                                                     |
| `/github logout`  | Remove the GitHub token from CatChat CLI                                                             |
| `/hotkeys`        | Show the keyboard keys                                                                           |

To stop the agent while it works, press Escape.

## Modes

The mode controls what the agent can do. The bottom line of the screen shows the mode.

To change the mode or an option, type `/mode`. Use the up and down arrows to move. Press Space or Enter to change the
line. Press Escape to close.

| Mode   | What the agent does                                                                                |
|--------|----------------------------------------------------------------------------------------------------|
| `ask`  | The agent will ask before each file change, command and http request. CatChat CLI starts in this mode. |
| `plan` | Planning mode. The model will write a plan file (`PLAN.md`) for work but make no changes.          |
| `auto` | The agent will ask only when an action can do damage. A safety check decides. Needs the sandbox.   |
| `accept-edits` | The agent will change files in the project without asking. It will ask before commands and http requests. |

| Option    | What it does                                                                                  | Start value |
|-----------|-----------------------------------------------------------------------------------------------|-------------|
| `ta`      | Teaching assistant. The agent explains concepts and gives hints. It does not write your code. | off         |
| `sandbox` | The agent can use only the files in the project folder.                                       | on          |
| `ste`     | Simplified Technical English. The agent writes short, clear sentences.                        | on          |

`ta` works in all modes. When `ta` is on, the agent cannot change files, in all modes.

In `ask` mode, you can select "do not ask again" for some actions. This choice lasts until CatChat CLI stops.

Some commands always ask, for example `rm`, `sudo`, `git push`, `npx`, and commands with `&&`, `;`, or `|`.

## Sandbox

The agent can use only the files in the folder where you start CatChat CLI. This is the sandbox.

To let the agent use other folders, do one of these steps:

- Type `/mode`, then turn off `sandbox`.
- Start CatChat CLI with `catchat --no-sandbox`.

The sandbox is not complete protection. A command can get around it. Read each command before you allow it.

## Simplified Technical English

The agent writes in Simplified Technical English. It uses short sentences and simple words. This makes the answers
easier to read, also for non-native English speakers.

To turn it off, type `/mode`, then turn off `ste`. CatChat CLI keeps this choice for the next start.

## Undo

If you do not like the agent's changes, type `/undo`. CatChat CLI shows the files that it will put back, then asks you to
confirm.

Each `/undo` goes back one request.

`/undo` has these limits:

- It does not undo changes from commands, for example `npm install` or `rm`, or from the git tools.
- It works only until CatChat CLI stops.

Use git to keep your work safe. Ask the agent to commit your work.

## Problems

| Problem                             | Cause                                       | Fix                                                                              |
|-------------------------------------|---------------------------------------------|----------------------------------------------------------------------------------|
| The CatChat key page does not load. | The key page works only on the MSU network. | Connect to the MSU VPN, then try again.                                          |
| CatChat CLI cannot connect to CatChat.  | A network problem, or CatChat is down.      | Check your network connection. If the problem continues, connect to the MSU VPN. |
| The agent gives a bad answer.       | Some models are weaker.                     | Type `/model` and pick `Qwen3.8-27B`.                                            |
| You want to sign in again.          | Your key is old or wrong.                   | Type `/catchat login`.                                                           |

CatChat CLI keeps its settings and sessions in the `~/.catchat` folder.
