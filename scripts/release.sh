#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf '%s\n' 'Usage: scripts/release.sh vMAJOR.MINOR.PATCH [--run-id RUN_ID]' \
    'Starts the GitHub build, signs the macOS build locally, and publishes the completed draft.' \
    'Requires macOS and an authenticated GitHub CLI.' \
    'Set GH_BIN for a custom gh executable or KUROFUFU_SIGNING_DIR for a custom key directory.' \
    'Set KUROFUFU_MACOS_RUNNER=macos-15-intel to use the alternate GitHub runner.'
}

die() { printf 'error: %s\n' "$*" >&2; exit 1; }

case "${1:-}" in
  -h|--help) usage; exit 0 ;;
esac
[[ $# == 1 || ( $# == 3 && $2 == --run-id && $3 =~ ^[0-9]+$ ) ]] || { usage >&2; exit 2; }
tag=$1
run_id=${3:-}
[[ "$tag" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || die "invalid version tag: $tag"
[[ "$(uname -s)" == Darwin ]] || die 'run this script on the Mac that holds the signing certificate'

repo_root="$(cd "$(dirname "$0")/.." && pwd -P)"
cd "$repo_root"
repo=hls333555/kurofufu
gh_bin=${GH_BIN:-gh}
command -v "$gh_bin" >/dev/null || die 'GitHub CLI (gh) is required'
signer="$repo_root/scripts/macos-codesign.sh"
signing_dir=${KUROFUFU_SIGNING_DIR:-"$repo_root/../.kurofufu-signing"}
bundle_id=com.kurofufu.pet
version=${tag#v}
[[ -s "$signing_dir/kurofufu-signing.p12" && -s "$signing_dir/kurofufu-signing.password" ]] ||
  die "saved signing identity is missing from $signing_dir"
expected_requirement="$("$signer" local-requirement "$bundle_id" "$signing_dir")"
commit=$(git rev-parse HEAD)
[[ "$tag" == "v$(git show "$commit:package.json" | node -p 'JSON.parse(require("node:fs").readFileSync(0)).version')" ]] ||
  die "the committed package version does not match $tag"
git cat-file -e "$commit:.github/release-notes/$tag.md" || die "commit the release notes for $tag first"

api() {
  local path=$1
  shift
  "$gh_bin" api -H 'X-GitHub-Api-Version: 2026-03-10' "repos/$repo/$path" "$@"
}

check_tag() {
  local matches tagged_commit
  matches=$(api "git/matching-refs/tags/$tag" --jq ".[] | select(.ref == \"refs/tags/$tag\") | .object.sha")
  if [[ -n "$matches" ]]; then
    tagged_commit=$(api "commits/refs/tags/$tag" --jq .sha)
    [[ "$tagged_commit" == "$commit" ]] || die "$tag already points to a different commit"
  fi
}

if [[ -z "$run_id" ]]; then
  macos_runner=${KUROFUFU_MACOS_RUNNER:-macos-latest}
  [[ "$macos_runner" == macos-latest || "$macos_runner" == macos-15-intel ]] || die 'unsupported macOS runner'
  existing=$(api 'releases?per_page=100' --paginate --jq ".[] | select(.tag_name == \"$tag\") | .id")
  [[ -z "$existing" ]] || die "$tag already has a Release. For an unfinished draft, use --run-id with its build run."
  check_tag
  ref=$(git symbolic-ref --quiet --short HEAD) || die 'check out the branch to release first'
  pushed_commit=$(api commits -X GET -f "sha=$ref" -F per_page=1 --jq '.[0].sha')
  [[ "$pushed_commit" == "$commit" ]] || die "push commit $commit to $repo before starting the release"
  run_id=$(api actions/workflows/release.yml/dispatches -X POST -f "ref=$ref" \
    -f "inputs[release_tag]=$tag" -F 'inputs[prepare_release]=true' \
    -f "inputs[expected_commit]=$commit" -f "inputs[macos_runner]=$macos_runner" --jq .workflow_run_id)
fi
[[ "$run_id" =~ ^[0-9]+$ ]] || die 'GitHub did not return a build run ID'
printf 'Build run %s. To resume, run: scripts/release.sh %s --run-id %s\n' "$run_id" "$tag" "$run_id"
run_info=$(api "actions/runs/$run_id" --jq '[.head_sha, .event, .path] | @tsv')
IFS=$'\t' read -r run_commit run_event run_path <<< "$run_info"
[[ "$run_commit" == "$commit" && "$run_event" == workflow_dispatch ]] || die 'build run is for a different commit or event'
[[ "$run_path" == .github/workflows/release.yml || "$run_path" == .github/workflows/release.yml@* ]] ||
  die 'build run belongs to a different workflow'
"$gh_bin" run watch "$run_id" --repo "$repo" --exit-status

marker="<!-- KuroFufu build: $run_id $commit -->"
check_draft() {
  local draft_info is_draft draft_target has_marker
  draft_info=$(api 'releases?per_page=100' --paginate --jq ".[] | select(.tag_name == \"$tag\") | [.id, .draft, .target_commitish, ((.body // \"\") | contains(\"$marker\"))] | @tsv")
  IFS=$'\t' read -r release_id is_draft draft_target has_marker <<< "$draft_info"
  [[ "$release_id" =~ ^[0-9]+$ && "$is_draft" == true && "$draft_target" == "$commit" && "$has_marker" == true ]] ||
    die 'the expected unpublished draft for this build was not found'
}
release_assets() {
  api "releases/$release_id/assets?per_page=100" --paginate \
    --jq '.[] | select(.state == "uploaded" and .size > 0) | [.name, (.digest // "missing")] | @tsv'
}
check_platform_assets() {
  local assets="$1" file
  for file in "KuroFufu-$version-x64-setup.exe" "KuroFufu-$tag-linux-amd64.deb" "KuroFufu-$tag-linux-arm64.deb"; do
    awk -F '\t' -v name="$file" '$1 == name { found=1 } END { exit !found }' <<< "$assets" || die "draft is missing $file"
  done
}
check_draft
check_platform_assets "$(release_assets)"

umask 077
cache_root="${TMPDIR:-/tmp}/kurofufu-release-$UID"
mkdir -p "$cache_root"
[[ -O "$cache_root" && ! -L "$cache_root" ]] || die "unsafe local release directory: $cache_root"
work_dir="$cache_root/$tag-$run_id"
mkdir -p "$work_dir"
[[ -O "$work_dir" && ! -L "$work_dir" ]] || die "unsafe local release directory: $work_dir"
lock="$work_dir/lock"
mkdir "$lock" || die "another release process is using $work_dir"
success=false
cleanup() {
  rmdir "$lock"
  if [[ "$success" == true ]]; then
    rm -rf "$work_dir"
  else
    printf 'Local release files kept at %s\n' "$work_dir" >&2
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

dmg="KuroFufu-$tag-macos-arm64.dmg"
archive="KuroFufu-$tag-macos-arm64.app.tar.gz"
if [[ ! -s "$work_dir/$dmg" || ! -s "$work_dir/$archive" ]]; then
  stage=$(mktemp -d "$work_dir/build.XXXXXX")
  "$gh_bin" run download "$run_id" --repo "$repo" --name kurofufu-macos-build --dir "$stage"
  tar -xzf "$stage/KuroFufu-macos-build.app.tar.gz" -C "$stage"
  app="$stage/KuroFufu.app"
  plist="$app/Contents/Info.plist"
  [[ -d "$app" && ! -L "$app" ]] || die 'missing macOS application bundle'
  [[ $(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist") == "$bundle_id" ]] || die 'unexpected application identity'
  [[ $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist") == "$version" ]] || die 'unexpected macOS build version'
  [[ $(lipo -archs "$app/Contents/MacOS/KuroFufu") == arm64 ]] || die 'the macOS build is not Apple Silicon'
  "$signer" sign-local "$app" "$signing_dir"
  mkdir "$stage/dmg"
  ditto "$app" "$stage/dmg/KuroFufu.app"
  ln -s /Applications "$stage/dmg/Applications"
  hdiutil create -volname KuroFufu -srcfolder "$stage/dmg" -format UDZO "$stage/$dmg"
  tar -czf "$stage/$archive" -C "$stage" KuroFufu.app
  mv "$stage/$dmg" "$stage/$archive" "$work_dir/"
fi
"$signer" verify-artifact "$work_dir/$dmg" "$expected_requirement"
"$signer" verify-artifact "$work_dir/$archive" "$expected_requirement"

check_draft
assets=$(release_assets)
for file in "$dmg" "$archive"; do
  digest=$(awk -F '\t' -v name="$file" '$1 == name { print $2 }' <<< "$assets")
  if [[ -z "$digest" ]]; then
    "$gh_bin" release upload "$tag" "$work_dir/$file" --repo "$repo"
  elif [[ "$digest" != "sha256:$(shasum -a 256 "$work_dir/$file" | cut -d' ' -f1)" ]]; then
    die "draft asset $file differs from the verified local file"
  fi
done

assets=$(release_assets)
check_platform_assets "$assets"
for file in "$dmg" "$archive"; do
  digest=$(awk -F '\t' -v name="$file" '$1 == name { print $2 }' <<< "$assets")
  [[ "$digest" == "sha256:$(shasum -a 256 "$work_dir/$file" | cut -d' ' -f1)" ]] || die "uploaded checksum mismatch for $file"
done
check_tag
check_draft
"$gh_bin" release edit "$tag" --draft=false --latest --repo "$repo"
success=true
