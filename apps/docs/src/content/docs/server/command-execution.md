---
title: Command execution
description: Let plugins run programs on the server.
---

Some plugins, such as [Obsidian Git](https://github.com/Vinzent03/obsidian-git), work by running third party programs on the host PC. With command execution enabled, those plugins run programs on the Ignis server. This feature is disabled by default and should only be enabled by experienced operators with full understanding of the risks outlined below.

:::danger
Command execution is not a secure feature in its current implementation. It is an experimental feature included for power users who understand the tradeoff it requires. Do NOT enable command execution unless you fully understand the risks stated here:

Command execution lets anyone who can reach your instance, and every installed community plugin, run allowed programs with any arguments as the server user. If you do not have an auth proxy in front of Ignis, this means anyone with the URL can run allowlisted programs.

Allowing git results in enabling arbitrary code execution. Anything that can edit files in a vault can write that vault's `.git/config` or a git hook, and git will run whatever commands are written there. Allowing an interpreter such as `node`, `python`, or `sh` is arbitrary code execution outright.

An allowed program can read and write everything the server user can: every vault, Ignis's data folder, and the Headless Sync token.
To enable command execution set the environment variable `EXPERIMENTAL_UNSAFE_CHILD_PROCESS` to `i-accept-remote-code-execution`.
:::

## Binaries

`EXPERIMENTAL_UNSAFE_CHILD_PROCESS_BINARIES` is a comma-separated list of binaries that plugins are allowed to run. An entry is either the name of a binary on the server's `PATH`, such as `git`, or an absolute path.

Ignis does not bundle third-party plugin dependencies. In order to provide third-party binaries, either install them into the container manually, or build a derivative Docker image containing the binaries you need.

Keep in mind that the allowlist only applies to the binary a plugin executes directly. Whatever that binary goes on to execute is not checked. Git, for example, runs `ssh` and the hooks of a repository. For the same reason, allowlisting a multi-call binary such as busybox allows every command it includes.

## Environment variables

Binaries are not executed with the container's environment. They only see a small base set (`PATH`, locale, temp directory, and proxy variables) and `exec-home/browser` in the data folder. Anything beyond that has to be configured:

- `EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ENV_<NAME>` sets the variable `<NAME>` for every executed binary, and makes it readable by plugins through `process.env`. Anyone with access to the instance can read these values, so avoid putting secrets in them.
- `EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ALLOWED_ENV` is a comma-separated list of the variables plugins are allowed to set themselves. If a plugin sets a variable that is not on the list, the command is refused.

Some variables such as `PATH` and `HOME` are locked and cannot be set or allowed.

:::caution
Some variables make a binary load code or execute another binary, such as `LD_PRELOAD`, `NODE_OPTIONS`, or `GIT_SSH_COMMAND`. Allowing one of these in `EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ALLOWED_ENV` lets any plugin execute anything on the server.
:::

## Limitations

Command execution is built for binaries that run, produce their output, and exit. Plugins that expect more than that from a child process will run into the following problems:

- A command is stopped if it runs for more than five minutes, and its output is limited to 16 MB.
- Output is delivered when the command finishes, so a plugin that reads output while a command is running sees nothing until then.
- Input can only be given when a command starts, which means interactive prompts cannot be answered.
- A plugin killing a command does not stop it on the server, where it keeps running until it finishes or reaches the five minute limit.
- Commands are not run through a shell, so pipes, redirects, `&&`, and other shell syntax are refused.
- `fork` is not supported.
