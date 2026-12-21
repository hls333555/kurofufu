#!/usr/bin/env bash
set -euo pipefail

usage() {
  printf '%s\n' 'Usage: scripts/release.sh vMAJOR.MINOR.PATCH [--background] [--run-id RUN_ID]' \
    'Starts the GitHub build, signs the macOS build locally, and publishes the completed draft.' \
    'Shows build and release progress in the terminal. Use --background for unattended releases.' \
    'Background mode prints the log path. Keep the Mac logged in and online.' \
    'Requires macOS and an authenticated GitHub CLI.' \
    'Set GH_BIN for a custom gh executable or KUROFUFU_SIGNING_DIR for a custom key directory.' \
    'Set KUROFUFU_MACOS_RUNNER=macos-15-intel to use the alternate GitHub runner.'
}

die() { printf 'error: %s\n' "$*" >&2; exit 1; }

case "${1:-}" in
  -h|--help) usage; exit 0 ;;
esac
tag=${1:-}
[[ "$tag" =~ ^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || die "invalid version tag: $tag"
shift
background=false
run_id=
while [[ $# -gt 0 ]]; do
  case "$1" in
    --background) background=true; shift ;;
    --run-id)
      [[ -z "$run_id" && "${2:-}" =~ ^[0-9]+$ ]] || die '--run-id requires one numeric run ID'
      run_id=$2
      shift 2 ;;
    *) usage >&2; exit 2 ;;
  esac
done
[[ "$(uname -s)" == Darwin ]] || die 'run this script on the Mac that holds the signing certificate'

repo_root="$(cd "$(dirname "$0")/.." && pwd -P)"
cd "$repo_root"
repo=hls333555/kurofufu
gh_bin=${GH_BIN:-gh}
gh_bin=$(type -P "$gh_bin") || die 'GitHub CLI (gh) is required'
export GH_PROMPT_DISABLED=1
signer="$repo_root/scripts/macos-codesign.sh"
signing_dir=${KUROFUFU_SIGNING_DIR:-"$repo_root/../.kurofufu-signing"}
bundle_id=com.kurofufu.pet
version=${tag#v}
[[ -s "$signing_dir/kurofufu-signing.p12" && -s "$signing_dir/kurofufu-signing.password" ]] ||
  die "saved signing identity is missing from $signing_dir"
commit=$(git rev-parse HEAD)
[[ "$commit" == "${KUROFUFU_RELEASE_COMMIT:-$commit}" ]] || die 'the checked-out commit changed before the release started'
[[ "$tag" == "v$(git show "$commit:package.json" | node -p 'JSON.parse(require("node:fs").readFileSync(0)).version')" ]] ||
  die "the committed package version does not match $tag"
git cat-file -e "$commit:.github/release-notes/$tag.md" || die "commit the release notes for $tag first"
expected_requirement="$("$signer" local-requirement "$bundle_id" "$signing_dir")"
macos_runner=${KUROFUFU_MACOS_RUNNER:-macos-latest}
[[ "$macos_runner" == macos-latest || "$macos_runner" == macos-15-intel ]] || die 'unsupported macOS runner'

if [[ "$background" == true ]]; then
  # launchd reads the saved CLI login, so tokens never need to be job arguments.
  /usr/bin/env -u GH_TOKEN -u GITHUB_TOKEN "$gh_bin" auth token --hostname github.com >/dev/null ||
    die 'save a GitHub CLI login with gh auth login before starting a background release'
  umask 077
  log_dir="$HOME/Library/Logs/KuroFufu"
  mkdir -p "$log_dir"
  log=$(mktemp "$log_dir/release-$tag.XXXXXX")
  label="com.kurofufu.release.$tag.${log##*.}"
  plist="$log.plist"
  args=("$tag")
  if [[ -n "$run_id" ]]; then
    args+=(--run-id "$run_id")
  fi
  node - "$label" "$log" /usr/bin/env "PATH=$PATH" "GH_BIN=$gh_bin" \
    "GH_CONFIG_DIR=${GH_CONFIG_DIR:-}" "GODEBUG=${GODEBUG:-}" "KUROFUFU_SIGNING_DIR=$signing_dir" \
    "KUROFUFU_MACOS_RUNNER=$macos_runner" "KUROFUFU_RELEASE_COMMIT=$commit" \
    /usr/bin/caffeinate -i /bin/bash "$repo_root/scripts/release.sh" "${args[@]}" <<'JS' |
const [label, log, ...command] = process.argv.slice(2);
console.log(JSON.stringify({
  Label: label,
  ProgramArguments: command,
  RunAtLoad: true,
  KeepAlive: false,
  StandardOutPath: log,
  StandardErrorPath: log,
}));
JS
    /usr/bin/plutil -convert xml1 -o "$plist" -- -
  /bin/launchctl bootstrap "gui/$UID" "$plist"
  rm -f "$plist"
  printf 'Background release started for %s. Log: %s\n' "$tag" "$log"
  exit 0
fi

umask 077
cache_root="$(/usr/bin/getconf DARWIN_USER_TEMP_DIR)kurofufu-release-$UID"
mkdir -p "$cache_root"
[[ -O "$cache_root" && ! -L "$cache_root" ]] || die "unsafe local release directory: $cache_root"
exec 9>"$cache_root/release.lock"
/usr/bin/lockf -s -t 0 9 || die 'another KuroFufu release is already running on this Mac'
work_dir=
success=false
cleanup() {
  if [[ -n "$work_dir" ]]; then
    if [[ "$success" == true ]]; then
      rm -rf "$work_dir"
    else
      printf 'Local release files kept at %s\n' "$work_dir" >&2
    fi
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

retry() {
  local delay
  for delay in 2 5 10 20; do
    if "$@"; then return 0; fi
    sleep "$delay"
  done
  "$@"
}

api() {
  local path=$1 response
  shift
  # Do not let jq output from an HTTP error contaminate the next successful retry.
  response=$("$gh_bin" api --hostname github.com -H 'X-GitHub-Api-Version: 2026-03-10' "repos/$repo/$path" "$@") || return
  if [[ -n "$response" ]]; then printf '%s\n' "$response"; fi
}

check_tag() {
  local matches tagged_commit
  matches=$(retry api "git/matching-refs/tags/$tag" --jq ".[] | select(.ref == \"refs/tags/$tag\") | .object.sha")
  if [[ -n "$matches" ]]; then
    tagged_commit=$(retry api "commits/refs/tags/$tag" --jq .sha)
    [[ "$tagged_commit" == "$commit" ]] || die "$tag already points to a different commit"
  fi
}

if [[ -z "$run_id" ]]; then
  existing=$(retry api 'releases?per_page=100' --paginate --jq ".[] | select(.tag_name == \"$tag\") | .id")
  [[ -z "$existing" ]] || die "$tag already has a Release. For an unfinished draft, use --run-id with its build run."
  check_tag
  ref=$(git symbolic-ref --quiet --short HEAD) || die 'check out the branch to release first'
  pushed_commit=$(retry api commits -X GET -f "sha=$ref" -F per_page=1 --jq '.[0].sha')
  [[ "$pushed_commit" == "$commit" ]] || die "push commit $commit to $repo before starting the release"
  printf 'Starting the GitHub build for %s (%s)\n' "$tag" "$macos_runner"
  run_id=$(api actions/workflows/release.yml/dispatches -X POST -f "ref=$ref" \
    -f "inputs[release_tag]=$tag" -F 'inputs[prepare_release]=true' \
    -f "inputs[expected_commit]=$commit" -f "inputs[macos_runner]=$macos_runner" --jq .workflow_run_id) ||
    die 'could not confirm the dispatch. Check GitHub Actions before starting another run.'
fi
[[ "$run_id" =~ ^[0-9]+$ ]] || die 'GitHub did not return a build run ID'
printf 'Build run %s. To resume, run: scripts/release.sh %s --run-id %s\n' "$run_id" "$tag" "$run_id"
printf 'GitHub Actions: https://github.com/%s/actions/runs/%s\n' "$repo" "$run_id"
last_status=
last_jobs=
while :; do
  run_info=$(retry api "actions/runs/$run_id" --jq '[.head_sha, .event, .path, .status, .conclusion] | @tsv')
  IFS=$'\t' read -r run_commit run_event run_path status conclusion <<< "$run_info"
  [[ "$run_commit" == "$commit" && "$run_event" == workflow_dispatch ]] || die 'build run is for a different commit or event'
  [[ "$run_path" == .github/workflows/release.yml || "$run_path" == .github/workflows/release.yml@* ]] ||
    die 'build run belongs to a different workflow'
  if [[ "$status" != "$last_status" ]]; then
    printf 'GitHub build %s: %s\n' "$run_id" "$status"
    last_status=$status
  fi
  if jobs=$(api "actions/runs/$run_id/jobs?per_page=100" --jq '.jobs | sort_by(.name)[] |
    "  \(.name): \(.conclusion // .status)" + ([.steps[]? | select(.status == "in_progress") | " — \(.name)"] | join(""))' 2>/dev/null) &&
    [[ -n "$jobs" && "$jobs" != "$last_jobs" ]]; then
    printf '%s\n' "$jobs"
    last_jobs=$jobs
  fi
  if [[ "$status" == completed ]]; then
    [[ "$conclusion" == success ]] || die "GitHub build $run_id concluded with $conclusion"
    break
  fi
  sleep 20
done

marker="<!-- KuroFufu build: $run_id $commit -->"
check_draft() {
  local draft_info is_draft draft_target has_marker
  draft_info=$(api 'releases?per_page=100' --paginate --jq ".[] | select(.tag_name == \"$tag\") | [.id, .draft, .target_commitish, ((.body // \"\") | contains(\"$marker\"))] | @tsv") || return 1
  IFS=$'\t' read -r release_id is_draft draft_target has_marker <<< "$draft_info"
  [[ "$release_id" =~ ^[0-9]+$ && "$is_draft" == true && "$draft_target" == "$commit" && "$has_marker" == true ]]
}
release_assets() {
  retry api "releases/$release_id/assets?per_page=100" --paginate \
    --jq '.[] | select(.state == "uploaded" and .size > 0) | [.name, (.digest // "missing")] | @tsv'
}
check_platform_assets() {
  local assets="$1" file
  for file in "KuroFufu-$version-x64-setup.exe" "KuroFufu-$tag-linux-amd64.deb" "KuroFufu-$tag-linux-arm64.deb"; do
    awk -F '\t' -v name="$file" '$1 == name { found=1 } END { exit !found }' <<< "$assets" || die "draft is missing $file"
  done
}
retry check_draft || die 'the expected unpublished draft for this build was not found'
assets=$(release_assets)
check_platform_assets "$assets"

work_dir="$cache_root/$tag-$run_id"
mkdir -p "$work_dir"
[[ -O "$work_dir" && ! -L "$work_dir" ]] || die "unsafe local release directory: $work_dir"

dmg="KuroFufu-$tag-macos-arm64.dmg"
archive="KuroFufu-$tag-macos-arm64.app.tar.gz"
if [[ ! -s "$work_dir/$dmg" || ! -s "$work_dir/$archive" ]]; then
  stage=$(mktemp -d "$work_dir/build.XXXXXX")
  printf 'Downloading the macOS build\n'
  retry "$gh_bin" run download "$run_id" --repo "$repo" --name kurofufu-macos-build --dir "$stage"
  tar -xzf "$stage/KuroFufu-macos-build.app.tar.gz" -C "$stage"
  app="$stage/KuroFufu.app"
  plist="$app/Contents/Info.plist"
  [[ -d "$app" && ! -L "$app" ]] || die 'missing macOS application bundle'
  [[ $(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist") == "$bundle_id" ]] || die 'unexpected application identity'
  [[ $(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$plist") == "$version" ]] || die 'unexpected macOS build version'
  [[ $(lipo -archs "$app/Contents/MacOS/KuroFufu") == arm64 ]] || die 'the macOS build is not Apple Silicon'
  printf 'Signing the app and packaging the macOS release\n'
  "$signer" sign-local "$app" "$signing_dir"
  mkdir "$stage/dmg"
  ditto "$app" "$stage/dmg/KuroFufu.app"
  ln -s /Applications "$stage/dmg/Applications"
  hdiutil create -volname KuroFufu -srcfolder "$stage/dmg" -format UDZO "$stage/$dmg"
  tar -czf "$stage/$archive" -C "$stage" KuroFufu.app
  mv "$stage/$dmg" "$stage/$archive" "$work_dir/"
fi
printf 'Verifying the macOS packages\n'
"$signer" verify-artifact "$work_dir/$dmg" "$expected_requirement"
"$signer" verify-artifact "$work_dir/$archive" "$expected_requirement"

upload_asset() {
  local file=$1 expected_digest=$2 asset_info asset_id state size digest token
  check_draft || return 1
  asset_info=$(api "releases/$release_id/assets?per_page=100" --paginate --jq \
    ".[] | select(.name == \"$file\") | [.id, .state, .size, (.digest // \"missing\")] | @tsv") || return 1
  if [[ -n "$asset_info" ]]; then
    IFS=$'\t' read -r asset_id state size digest <<< "$asset_info"
    if [[ "$state" == uploaded ]]; then
      [[ "$size" -gt 0 && "$digest" == "$expected_digest" ]] || die "draft asset $file differs from the verified local file"
      return 0
    fi
    [[ "$state" == starter && "$size" == 0 && "$asset_id" =~ ^[0-9]+$ ]] || die "unexpected state for draft asset $file: $state"
    # A failed upload can leave an empty starter record that blocks a retry.
    api "releases/assets/$asset_id" -X DELETE || return 1
  fi

  token=$("$gh_bin" auth token --hostname github.com) || return 1
  printf 'Authorization: Bearer %s\n' "$token" | /usr/bin/curl -q --http1.1 --fail --silent --show-error \
    --connect-timeout 20 --max-time 180 --header @- --header 'Content-Type: application/octet-stream' \
    --header 'X-GitHub-Api-Version: 2026-03-10' --data-binary "@$work_dir/$file" \
    "https://uploads.github.com/repos/$repo/releases/$release_id/assets?name=$file" >/dev/null
}

for file in "$dmg" "$archive"; do
  digest="sha256:$(shasum -a 256 "$work_dir/$file" | cut -d' ' -f1)"
  printf 'Uploading %s\n' "$file"
  retry upload_asset "$file" "$digest" || die "could not upload $file"
done

assets=$(release_assets)
check_platform_assets "$assets"
for file in "$dmg" "$archive"; do
  digest=$(awk -F '\t' -v name="$file" '$1 == name { print $2 }' <<< "$assets")
  [[ "$digest" == "sha256:$(shasum -a 256 "$work_dir/$file" | cut -d' ' -f1)" ]] || die "uploaded checksum mismatch for $file"
done
check_tag
retry check_draft || die 'the expected unpublished draft for this build was not found'
printf 'Publishing %s\n' "$tag"
# The draft workflow still requires all three headings. Strip only the exact
# empty template block, preserving the verified build marker and release text.
publish_args=(-F draft=false -f make_latest=true)
placeholder=$'<!-- release-template\n## 新增\n-->'
draft_body=$(retry api "releases/$release_id" --jq .body)
if [[ "$draft_body" == *"$placeholder"* ]]; then
  [[ "$draft_body" == *"$marker"* ]] || die 'draft build marker missing'
  publish_args+=(-f "body=${draft_body/"$placeholder"/}")
fi
published_url=$(retry api "releases/$release_id" -X PATCH "${publish_args[@]}" \
  --jq ". | select(.draft == false and .tag_name == \"$tag\" and .target_commitish == \"$commit\") | .html_url")
[[ "$published_url" == "https://github.com/$repo/releases/tag/$tag" ]] || die 'GitHub did not confirm the public release URL'
success=true
printf 'Published %s\n' "$published_url"
