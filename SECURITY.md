# Security policy

## Supported versions

Only the newest release candidate gets fixes. At present that is **0.1.0-rc.11**.

## Reporting a vulnerability

Please report privately, not in a public issue: on GitHub, open the **Security** tab of this repository and choose **Report a vulnerability**. Include the MDEdit version (Help > About), the steps, and a sample file if one is needed.

You will get an answer within a week. A confirmed issue is fixed through the same process as every other change: a tracker item in [`7-changes/`](7-changes/), a test that fails on the old code, an independent review, and a new release candidate. The report is credited in the tracker item unless you ask otherwise.

## What is in scope

The app, `mdedit.exe`, and its source in [`mdedit/`](mdedit/). The areas that matter most:

- opening untrusted Markdown: HTML sanitizing, the Content Security Policy, links and remote images;
- saving: atomic writes, encodings, crash recovery files;
- the optional per-user registration for `.md` files (registry entries under the current user only);
- exports to HTML, PDF and DOCX.

The process documents in the other folders are records, not software, and are out of scope.

## Before you run the exe

The exe is not code-signed. Compare its SHA-256 with the one published in the release (PowerShell: `Get-FileHash mdedit.exe`), or build it from source as described in the [README](README.md#download-and-build).
