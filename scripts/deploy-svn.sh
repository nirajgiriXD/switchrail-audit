#!/usr/bin/env bash
#
# Deploys dist/switchrail-audit-<version>.zip to the WordPress.org Plugin
# Directory.
#
#   SVN_USERNAME=... SVN_PASSWORD=... bash scripts/deploy-svn.sh 1.2.3
#   bash scripts/deploy-svn.sh 1.2.3 --dry-run    everything but the commit
#
# trunk/ is replaced with exactly what the ZIP holds and tags/<version>/ is
# copied from it, so WordPress.org ships the same files as the GitHub release.
# The directory images in assets/ (banner, icons, screenshots) replace the SVN
# assets/ folder. trunk, the tag and the images go up in one commit.
#
# If tags/<version> already exists it does nothing, so a re-run of a release
# whose SVN commit already went through is safe.
#
# Run by .github/workflows/release.yml. Needs svn and unzip.

set -euo pipefail

SLUG=switchrail-audit
SVN_URL="https://plugins.svn.wordpress.org/$SLUG"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

fail() {
	echo "Error: $*" >&2
	exit 1
}

version="${1:-}"
dry_run=false
[ "${2:-}" = "--dry-run" ] && dry_run=true

[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "usage: deploy-svn.sh <x.y.z> [--dry-run]"

zip="$ROOT/dist/$SLUG-$version.zip"
[ -f "$zip" ] || fail "$zip not found. Run npm run zip first."

if ! $dry_run; then
	[ -n "${SVN_USERNAME:-}" ] || fail "SVN_USERNAME is not set."
	[ -n "${SVN_PASSWORD:-}" ] || fail "SVN_PASSWORD is not set."
fi

if svn info "$SVN_URL/tags/$version" > /dev/null 2>&1; then
	echo "tags/$version is already on WordPress.org. Nothing to deploy."
	exit 0
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

echo "Checking out $SVN_URL"
svn checkout --quiet --depth immediates "$SVN_URL" "$work/svn"
svn update --quiet --set-depth infinity "$work/svn/trunk" "$work/svn/assets"

unzip -q "$zip" -d "$work/build"
[ -f "$work/build/$SLUG/$SLUG.php" ] || fail "the ZIP has no $SLUG/$SLUG.php."

cd "$work/svn"

# Only the checkout root has a .svn folder, so emptying trunk and assets loses
# no SVN metadata: files that come back unchanged show no change.
find trunk -mindepth 1 -delete
cp -R "$work/build/$SLUG/." trunk/

find assets -mindepth 1 -delete
for file in "$ROOT"/assets/banner-* "$ROOT"/assets/icon-* "$ROOT"/assets/icon.svg "$ROOT"/assets/screenshot-*; do
	if [ -f "$file" ]; then
		cp "$file" assets/
	fi
done

svn add --quiet --force --no-ignore trunk assets
svn status | { grep '^!' || true; } | cut -c9- | while IFS= read -r missing; do
	svn delete --quiet "$missing@"
done

# Served as images rather than downloads. Without this, svn stores them as
# application/octet-stream. Set only when it differs, because svn warns every
# time an SVG, being text, gets a binary type; the Plugin Directory wants it.
for file in assets/*; do
	case "$file" in
		*.png) type=image/png ;;
		*.jpg | *.jpeg) type=image/jpeg ;;
		*.gif) type=image/gif ;;
		*.svg) type=image/svg+xml ;;
		*) continue ;;
	esac
	if [ "$(svn propget svn:mime-type "$file" 2> /dev/null || true)" != "$type" ]; then
		svn propset --quiet --force svn:mime-type "$type" "$file"
	fi
done

svn copy --quiet trunk "tags/$version"

echo "Changes:"
svn status --depth immediates . trunk assets tags
echo "$(svn status | wc -l | tr -d ' ') paths in total."

if $dry_run; then
	echo "Dry run: nothing was committed."
	exit 0
fi

printf '%s' "$SVN_PASSWORD" | svn commit --quiet --non-interactive --no-auth-cache \
	--username "$SVN_USERNAME" --password-from-stdin \
	--message "Release $version"

echo "Released $version to $SVN_URL"
