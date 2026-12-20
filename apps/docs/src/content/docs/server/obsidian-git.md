---
title: Obsidian Git
description: Set up Obsidian Git on an Ignis server.
---

:::danger
Using Obsidian Git in Ignis requires enabling Command Execution which has severe security implications. Please read the [warnings](/docs/server/command-execution/) for that feature closely so you fully understand the risks.
:::

To set up Ignis with support for [Obsidian Git](https://github.com/Vinzent03/obsidian-git), follow these steps (this setup is for an instance [deployed with Docker Compose](/docs/server/deploy/) and has been tested with Obsidian Git version 2.44.0):

## Add the necessary binaries

Ignis does not bundle third-party plugin dependencies. In order to provide third-party binaries, build a derivative Docker image that includes the binaries you want available. The following Dockerfile creates an image containing the binaries needed by Obsidian Git:

```dockerfile
FROM nobbe/ignis:latest

RUN apt-get update \
  && apt-get install -y --no-install-recommends git openssh-client \
  && rm -rf /var/lib/apt/lists/*
```

`openssh-client` is only needed if you connect to your remote over SSH.

## Enable command execution

Enabling command execution does not allow anything by itself. Every binary a plugin may execute has to be allowlisted, and so does every environment variable a plugin may set for it. To build the image above and allow what Obsidian Git needs, change your compose file as follows:

```yaml
services:
  ignis:
    build: .
    init: true
    environment:
      # the value is given in the warning on the Command execution page
      - EXPERIMENTAL_UNSAFE_CHILD_PROCESS=<value>
      - EXPERIMENTAL_UNSAFE_CHILD_PROCESS_BINARIES=git
      - EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ALLOWED_ENV=OBSIDIAN_GIT,GIT_TEST_DISALLOW_ABBREVIATED_OPTIONS
      - EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ENV_SSH_ASKPASS=/bin/false
```

This does the following:

- `init: true` adds an init process to the container, which cleans up the background processes git leaves behind.
- `EXPERIMENTAL_UNSAFE_CHILD_PROCESS_BINARIES` allowlists `git`.
- `EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ALLOWED_ENV` allows two variables that Obsidian Git sets on every git command. Without these variables the commands are refused.
- `EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ENV_SSH_ASKPASS` sets `SSH_ASKPASS`, which Obsidian Git requires in order to load. Password prompts for Obsidian Git cannot be answered in Ignis currently, so they are disabled by setting this variable to `/bin/false`.

## Set up access to the remote

Git commands are executed without a terminal, so a prompt for a password, a key passphrase, or a host key confirmation cannot be answered and the command fails. Credentials therefore need to be pre-configured. How you provide them depends on whether you connect to your remote over SSH or HTTPS.

### SSH

Git needs a key without a passphrase and a `known_hosts` file with an entry for your git host. Create a folder for them next to your compose file, and either generate a new key in it or copy in an existing one:

```bash
mkdir git-ssh
ssh-keygen -t ed25519 -N "" -f git-ssh/id_ed25519
ssh-keyscan github.com > git-ssh/known_hosts
```

The folder and the key must be owned by the `PUID` user, and the key must not be readable by anyone else, otherwise `ssh` refuses to use it. Add the public key, `git-ssh/id_ed25519.pub`, to your account on the git host.

Then mount the folder into the container and tell git to use the key and `known_hosts` file in it, by adding these lines to your compose file:

```yaml
    volumes:
      - ./git-ssh:/git-ssh:ro
    environment:
      - EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ENV_GIT_SSH_COMMAND=ssh -i /git-ssh/id_ed25519 -o UserKnownHostsFile=/git-ssh/known_hosts
```

### HTTPS

Over HTTPS, git authenticates with an access token included in the remote URL:

```
https://<user>:<token>@github.com/<user>/<repo>.git
```

Keep in mind that git stores this URL as plain text in the vault's `.git/config`, where anything with access to the vault can read the token.

## Add a repository

Obsidian Git's "Clone an existing remote repo" command does not currently work in Ignis, so an existing repository has to be cloned manually instead. Clone it into your vaults folder on the host and it will appear as a vault in the vault manager:

```bash
git clone git@github.com:<user>/<repo>.git "vaults/My Vault"
```

For an HTTPS remote, clone with the URL that includes the token, so that Obsidian Git uses the same URL. The repository folder must be owned by the `PUID` user, since git refuses to work in a repository that belongs to someone else.

To put an existing vault under version control instead, run "Git: Initialize a new repo" from the command palette in Obsidian once Ignis is running.

## Start the container

Build the image and recreate the container:

```bash
docker compose up -d --build
```

The startup log lists any binaries and variables that have been allowed.

## Set the commit author

Git on the server has no commit author configured, and commits fail until one is set. Install and enable Obsidian Git in the vault, then fill in "Repository author name" and "Repository author email" under Identity in its settings.

---

## Notes

### Timeouts

If Obsidian Git reports timeouts on larger pushes or pulls, set "Git inactivity timeout" to `0` in its settings. A command that Obsidian Git has given up on is not interrupted and still completes on the server. Ignis itself stops any command after five minutes.

### Updating

Because the image is built from your Dockerfile, `docker compose pull` does not update Ignis. To update, rebuild the image on the latest base image:

```bash
docker compose build --pull
docker compose up -d
```

### Troubleshooting

If a git command fails with a permission error (`EACCES`), Obsidian Git has set an environment variable that is not allowed. The browser console (F12) names the variable. Add it to `EXPERIMENTAL_UNSAFE_CHILD_PROCESS_ALLOWED_ENV` and restart the container.

If git reports `dubious ownership`, the vault folder is owned by a different user than the one Ignis runs as. Change the owner of the folder to the `PUID` user.

If git reports `could not read Username` or `Host key verification failed`, it tried to prompt for something. Check that the token is in the remote URL, or that the key and the `known_hosts` entry are in place.
