# hamzaaitbamoh.github.io

Personal blog — write-ups on cybersecurity, exploitation, Active Directory, containers and Kubernetes.
Live at **https://hamzaaitbamoh.github.io**.

Built with [Jekyll](https://jekyllrb.com/) and deployed by GitHub Pages. Custom dark/terminal theme, no CSS framework or jQuery.

## Run locally

Requires Ruby 3.x + Bundler.

```bash
bundle install
bundle exec jekyll serve --livereload
# → http://127.0.0.1:4000
```

## Write a new post

Create `_posts/YYYY-MM-DD-my-post-slug.md`:

```yaml
---
title: "My Post Title"
subtitle: "One-line summary shown under the title"
date: 2026-12-04 10:00:00 +0000
tags: [docker, hardening]          # used for the filter on /posts
background: "/img/posts/cover.jpg" # optional cover image
---
```

Put the post's images in `img/posts/<post-name>/` and reference them as `/img/posts/<post-name>/file.png`.

## ASCII banner

The home page banner is `_includes/ascii-art.txt`, generated from `img/original.jpg`.
To regenerate it (or use another picture), on Windows PowerShell:

```powershell
.\tools\to-ascii.ps1 -Image (Resolve-Path img\original.jpg).Path -Out _includes\ascii-art.txt -Cols 200 -CropTop 0.2 -CropBottom 0.9 -CharAspect 0.6
```

## Layout

```
_config.yml       site settings, social links
_layouts/         default, home, page, post
_includes/        head, navbar, footer, post-row, icons, read time
_sass/            theme styles (_variables.scss holds colours & fonts)
assets/main.scss  stylesheet entry point
assets/js/main.js nav toggle, code copy buttons, tag filter
_posts/           blog posts (markdown)
img/              images
```
