source "https://rubygems.org"

# Same Jekyll + plugin versions GitHub Pages uses in production
gem "github-pages", group: :jekyll_plugins

group :jekyll_plugins do
  gem "jekyll-feed"
  gem "jekyll-sitemap"
  gem "jekyll-seo-tag"
  gem "jekyll-redirect-from"
end

# Windows / JRuby do not ship zoneinfo files
platforms :windows, :jruby do
  gem "tzinfo", ">= 1", "< 3"
  gem "tzinfo-data"
end

platforms :windows do
  gem "wdm", "~> 0.1"
  # Match the openssl version bundled with Ruby 3.3 (needs MSYS2 openssl headers:
  # `ridk exec pacman -S mingw-w64-ucrt-x86_64-openssl`)
  gem "openssl", "~> 3.2.0"
end
gem "webrick", "~> 1.8"
